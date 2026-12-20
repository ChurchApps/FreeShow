import os from "os"
import path from "path"
import { loadSherpa } from "../../setup/sherpa-onnx"
import type { DriverCallbacks, TranscriberSegment, TranscriptionDriver } from "../sttHelper"
import { isMusicAnnotation, segmentConfidence } from "../sttHelper"

const PARAKEET_FILES = {
    encoder: "encoder.int8.onnx",
    decoder: "decoder.int8.onnx",
    joiner: "joiner.int8.onnx",
    tokens: "tokens.txt",
    bpeVocab: "bpe.vocab",
    vad: "silero_vad.onnx"
} as const

export type ParakeetWorkerRequest = { type: "start"; language?: string; hotwords?: string[]; modelDir?: string; runtimeDir?: string } | { type: "audio"; data: Uint8Array } | { type: "hotwords"; hotwords: string[] } | { type: "stop" }
export type ParakeetWorkerResponse = { type: "ready" } | { type: "segment"; segment: TranscriberSegment } | { type: "interim"; text: string } | { type: "error"; message: string } | { type: "stopped" } | { type: "alive" }

const SAMPLE_RATE = 16000

// Parakeet reads a whole phrase at once, so the VAD decides when a phrase is over:
// a short pause closes it, and a long one without pauses is cut so references still arrive in time
const VAD_THRESHOLD = 0.4
const VAD_MIN_SILENCE = 0.3
const VAD_MIN_SPEECH = 0.25
const VAD_MAX_SPEECH = 6
// audio kept from before the VAD opens, so the first syllable is not clipped in the preview
const PREROLL_SAMPLES = Math.round(0.3 * SAMPLE_RATE)

// the open phrase is decoded again for the on-screen preview at most this often
const INTERIM_MIN_STEP = Math.round(0.8 * SAMPLE_RATE)
// a preview pass waits at least this many times its own decode time, so previews take at most about a third of real time
const INTERIM_COST_FACTOR = 3
// no preview this close to the forced cut: the final text of the phrase would only wait behind it
const INTERIM_CUTOFF_SAMPLES = Math.round((VAD_MAX_SPEECH - 1.2) * SAMPLE_RATE)

// half the cores for decoding, leaving the rest for the app and the outputs
const DECODE_THREADS = Math.max(2, Math.min(6, Math.floor((os.cpus()?.length || 4) / 2)))

// timing of each phrase is written to the log, with a summary this often
const STATS_EVERY = 20

// book names get this much extra weight while decoding; higher values start bending ordinary words
const HOTWORDS_SCORE = 2.0

type ParakeetOptions = DriverCallbacks & { language?: string; hotwords?: string[]; modelDir?: string; runtimeDir?: string; sherpa?: any }

export class ParakeetDriver implements TranscriptionDriver {
    private options: ParakeetOptions
    private recognizer: any = null
    private vad: any = null
    private hotwords = ""

    private stopped = false

    // the phrase in progress, for the preview only - the final text comes from the VAD's own segment
    private preroll: Float32Array[] = []
    private prerollSamples = 0
    private openChunks: Float32Array[] = []
    private openSamples = 0
    private interimAt = 0
    private interimStep = INTERIM_MIN_STEP

    // timing: when audio started arriving, how much has arrived, and decode times since the last summary
    private audioStartedAt = 0
    private receivedSamples = 0
    private stats = { phrases: 0, audioMs: 0, decodeMs: 0, maxDecodeMs: 0, interims: 0, interimMs: 0, maxBacklogMs: 0 }

    constructor(options: ParakeetOptions) {
        this.options = options
        this.setHotwords(options.hotwords || [])
    }

    async start(): Promise<void> {
        if (this.stopped) throw new Error("Driver already stopped")

        const { modelDir, runtimeDir } = this.options
        if (!modelDir) throw new Error("Parakeet model files are missing")

        const sherpa = this.options.sherpa || loadSherpa(runtimeDir)

        this.recognizer = new sherpa.OfflineRecognizer({
            featConfig: { sampleRate: SAMPLE_RATE, featureDim: 128 },
            modelConfig: {
                transducer: {
                    encoder: path.join(modelDir, PARAKEET_FILES.encoder),
                    decoder: path.join(modelDir, PARAKEET_FILES.decoder),
                    joiner: path.join(modelDir, PARAKEET_FILES.joiner)
                },
                tokens: path.join(modelDir, PARAKEET_FILES.tokens),
                modelType: "nemo_transducer",
                modelingUnit: "bpe",
                bpeVocab: path.join(modelDir, PARAKEET_FILES.bpeVocab),
                numThreads: DECODE_THREADS,
                provider: "cpu"
            },
            // hotwords only work with beam search; it costs about a fifth more time than greedy
            decodingMethod: "modified_beam_search",
            maxActivePaths: 4,
            hotwordsScore: HOTWORDS_SCORE
        })

        this.vad = new sherpa.Vad(
            {
                sileroVad: {
                    model: path.join(modelDir, PARAKEET_FILES.vad),
                    threshold: VAD_THRESHOLD,
                    minSilenceDuration: VAD_MIN_SILENCE,
                    minSpeechDuration: VAD_MIN_SPEECH,
                    maxSpeechDuration: VAD_MAX_SPEECH,
                    windowSize: 512
                },
                sampleRate: SAMPLE_RATE,
                numThreads: 1,
                provider: "cpu"
            },
            60
        )

        console.info(`[parakeet] Ready: ${DECODE_THREADS} decode threads, pause ${VAD_MIN_SILENCE}s, phrase up to ${VAD_MAX_SPEECH}s`)
    }

    // sherpa-onnx takes the list as one string, one hotword per "/"
    setHotwords(hotwords: string[]) {
        this.hotwords = hotwords
            .map((word) => word.replace(/[/\n]/g, " ").trim())
            .filter(Boolean)
            .join("/")
    }

    async stop(): Promise<void> {
        if (this.stopped) return
        this.stopped = true

        try {
            if (this.vad) {
                this.vad.flush()
                this.drainSegments()
            }
        } catch (err) {
            console.error("[parakeet] Failed to flush the final phrase:", err)
        }

        this.recognizer = null
        this.vad = null
    }

    pushAudio(buffer: Uint8Array): void {
        if (this.stopped || !this.recognizer || !this.vad) return

        const samples = int16ToFloat32(buffer)
        if (!samples.length) return

        if (!this.audioStartedAt) this.audioStartedAt = Date.now()
        this.receivedSamples += samples.length

        try {
            this.vad.acceptWaveform(samples)
            this.trackOpenPhrase(samples)

            if (!this.vad.isEmpty()) {
                this.drainSegments()
                return
            }

            if (this.openSamples < INTERIM_CUTOFF_SAMPLES && this.openSamples - this.interimAt >= this.interimStep) this.emitInterim()
        } catch (err) {
            this.options.onError(String((err as Error)?.message || err))
        }
    }

    private trackOpenPhrase(samples: Float32Array) {
        if (this.vad.isDetected()) {
            if (!this.openSamples && this.prerollSamples) {
                this.openChunks.push(...this.preroll)
                this.openSamples += this.prerollSamples
            }
            this.openChunks.push(samples)
            this.openSamples += samples.length
            return
        }

        this.preroll.push(samples)
        this.prerollSamples += samples.length
        while (this.preroll.length > 1 && this.prerollSamples - this.preroll[0].length >= PREROLL_SAMPLES) {
            this.prerollSamples -= this.preroll.shift()!.length
        }
    }

    private resetOpenPhrase() {
        this.openChunks = []
        this.openSamples = 0
        this.interimAt = 0
    }

    private drainSegments() {
        while (!this.vad.isEmpty()) {
            // a copy: the default view points into native memory that pop() frees
            const segment = this.vad.front(false)
            this.vad.pop()
            this.emitPhrase(segment.samples, segment.start)
        }
        this.resetOpenPhrase()
        this.options.onInterim?.("")
    }

    private decode(samples: Float32Array) {
        const stream = this.hotwords ? this.recognizer.createStream(this.hotwords) : this.recognizer.createStream()
        stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples })
        this.recognizer.decode(stream)
        const result = this.recognizer.getResult(stream)
        return {
            text: (result.text || "").trim(),
            tokens: (result.tokens || []) as string[],
            logProbs: (result.ys_log_probs || []) as number[]
        }
    }

    private emitInterim() {
        const startedAt = Date.now()
        const { text } = this.decode(concat(this.openChunks, this.openSamples))
        this.interimAt = this.openSamples

        // keep the preview from eating the CPU the next phrase needs
        const spentMs = Date.now() - startedAt
        this.interimStep = Math.max(INTERIM_MIN_STEP, Math.round((spentMs / 1000) * SAMPLE_RATE * INTERIM_COST_FACTOR))
        this.stats.interims++
        this.stats.interimMs += spentMs

        this.options.onInterim?.(text)
    }

    private emitPhrase(samples: Float32Array, startSample: number) {
        if (!samples?.length) return

        const startedAt = Date.now()
        const { text, tokens, logProbs } = this.decode(samples)
        this.recordPhrase(samples.length, Date.now() - startedAt)
        if (!text) return

        const segment: TranscriberSegment = {
            text,
            startMs: Math.round((startSample / SAMPLE_RATE) * 1000),
            endMs: Math.round(((startSample + samples.length) / SAMPLE_RATE) * 1000),
            utteranceEnd: true
        }

        // with hotwords the token scores include their bonus and no longer say how sure the model was
        const confidence = this.hotwords ? undefined : segmentConfidence(tokens, logProbs, text, 0, text.length)
        if (confidence !== undefined) segment.confidence = confidence
        if (isMusicAnnotation(text)) segment.music = true
        if (this.options.language) segment.language = this.options.language

        this.options.onSegment(segment)
    }

    // backlog: how far audio processing is behind the microphone (it grows when decoding is slower than speech)
    private backlogMs() {
        if (!this.audioStartedAt) return 0
        return Math.max(0, Date.now() - this.audioStartedAt - (this.receivedSamples / SAMPLE_RATE) * 1000)
    }

    private recordPhrase(samples: number, decodeMs: number) {
        const audioMs = Math.round((samples / SAMPLE_RATE) * 1000)
        const backlogMs = Math.round(this.backlogMs())
        const s = this.stats
        s.phrases++
        s.audioMs += audioMs
        s.decodeMs += decodeMs
        s.maxDecodeMs = Math.max(s.maxDecodeMs, decodeMs)
        s.maxBacklogMs = Math.max(s.maxBacklogMs, backlogMs)

        // one summary line per STATS_EVERY phrases, so decode speed can be checked without flooding the log
        if (s.phrases < STATS_EVERY) return

        const avgInterim = s.interims ? Math.round(s.interimMs / s.interims) : 0
        console.info(`[parakeet] last ${s.phrases} phrases: avg decode ${Math.round(s.decodeMs / s.phrases)}ms (max ${s.maxDecodeMs}ms), real-time factor ${(s.decodeMs / Math.max(1, s.audioMs)).toFixed(2)}, ${s.interims} previews avg ${avgInterim}ms, max backlog ${s.maxBacklogMs}ms`)
        this.stats = { phrases: 0, audioMs: 0, decodeMs: 0, maxDecodeMs: 0, interims: 0, interimMs: 0, maxBacklogMs: 0 }
    }
}

function concat(chunks: Float32Array[], length: number): Float32Array {
    const out = new Float32Array(length)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.length
    }
    return out
}

export function int16ToFloat32(buffer: Uint8Array): Float32Array {
    const count = Math.floor(buffer.byteLength / 2)
    const samples = new Float32Array(count)
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    for (let i = 0; i < count; i++) {
        samples[i] = view.getInt16(i * 2, true) / 32768
    }
    return samples
}

// IPC Utility Process Worker Entrypoint
const parentPort = (process as any).parentPort
if (parentPort) {
    let driver: ParakeetDriver | null = null
    const post = (msg: ParakeetWorkerResponse) => parentPort.postMessage(msg)

    setInterval(() => post({ type: "alive" }), 5000).unref?.()

    parentPort.on("message", async ({ data }: { data: ParakeetWorkerRequest }) => {
        try {
            if (data.type === "start") {
                driver = new ParakeetDriver({
                    language: data.language,
                    hotwords: data.hotwords,
                    modelDir: data.modelDir,
                    runtimeDir: data.runtimeDir,
                    onSegment: (segment) => post({ type: "segment", segment }),
                    onInterim: (text) => post({ type: "interim", text }),
                    onError: (message) => post({ type: "error", message })
                })
                await driver.start()
                post({ type: "ready" })
            } else if (data.type === "audio") {
                driver?.pushAudio(data.data)
            } else if (data.type === "hotwords") {
                driver?.setHotwords(data.hotwords)
            } else if (data.type === "stop") {
                await driver?.stop()
                driver = null
                post({ type: "stopped" })
            }
        } catch (err) {
            post({ type: "error", message: String((err as Error)?.message || err) })
        }
    })
}
