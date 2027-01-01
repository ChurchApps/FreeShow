import { get, writable } from "svelte/store"
import { Main } from "../../../types/IPC/Main"
import { requestMain, sendMain } from "../../IPC/main"
import { ai } from "../../stores"
import { SttVocabulary } from "./vocabulary"

export const audioLevelStore = writable<number>(0.0)

const STT_ENGINES = ["nemotron", "parakeet"]

// an engine saved by another build (e.g. one that has since been removed) falls back to the default
export function resolveSttEngine(engine: string | undefined = get(ai)?.stt?.engine): string {
    return engine && STT_ENGINES.includes(engine) ? engine : "nemotron"
}

// engines that can be biased towards the book names of the open Bible
const HOTWORD_ENGINES = ["parakeet"]

type AudioLevelCallback = (level: number) => void

export class SpeechToText {
    private static ac: AudioContext | null = null
    private static stream: MediaStream | null = null
    private static sourceNode: MediaStreamAudioSourceNode | null = null
    private static captureNode: AudioWorkletNode | null = null
    private static listeners = new Set<AudioLevelCallback>()

    private static sessionToken = 0

    static async enable() {
        const operationId = ++this.sessionToken

        const captured = await this.restartCapture(operationId)
        if (operationId !== this.sessionToken) {
            this.stopCapture()
            return { ok: false, aborted: true }
        }
        if (!captured.ok) return captured

        const started = await this.restartEngine(operationId)
        if (operationId !== this.sessionToken) {
            this.stopCapture()
            return { ok: false, aborted: true }
        }

        if (!started.ok) {
            this.stopCapture()
            return started
        }

        return { ok: true }
    }

    static async restartEngine(operationId?: number) {
        const token = operationId ?? ++this.sessionToken
        const engine = resolveSttEngine()
        const engineOptions = { ...(get(ai)?.stt?.engineOptions?.[engine] || {}) }

        const useHotwords = HOTWORD_ENGINES.includes(engine)
        if (useHotwords) engineOptions.hotwords = await SttVocabulary.current()
        else SttVocabulary.stop()

        const result = await requestMain(Main.AI_LISTEN_START, { engine, engineOptions }, undefined, 60000)

        if (token !== this.sessionToken) return { ok: false, aborted: true }
        if (!result?.started) return { ok: false, error: result?.error }

        if (useHotwords) SttVocabulary.watch()

        return { ok: true }
    }

    static async restartCapture(operationId?: number) {
        const token = operationId ?? ++this.sessionToken
        this.stopCapture()

        const savedDeviceId = get(ai).stt?.micDeviceId || ""
        const deviceId = await this.resolveMicDeviceId(savedDeviceId)

        if (token !== this.sessionToken) return { ok: false, aborted: true }

        // Mute store update during initialization to avoid re-triggering component reactivity loop
        if (deviceId && deviceId !== savedDeviceId) {
            const currentAi = get(ai)
            if (currentAi?.stt) {
                currentAi.stt.micDeviceId = deviceId
            }
        }

        const stream = await this.getMicStream(deviceId)
        if (token !== this.sessionToken) {
            stream?.getTracks().forEach((track) => track.stop())
            return { ok: false, aborted: true }
        }

        if (!stream) return { ok: false, error: "No microphone access" }

        this.stream = stream
        const ac = await this.captureAudioContext(stream, token)

        if (token !== this.sessionToken) {
            this.stopCapture()
            return { ok: false, aborted: true }
        }

        if (!ac) return { ok: false, error: "Could not create audio context" }

        return { ok: true }
    }

    static disable() {
        this.sessionToken++
        SttVocabulary.stop()
        sendMain(Main.AI_LISTEN_STOP)
        this.stopCapture()
    }

    static async resolveMicDeviceId(saved: string): Promise<string> {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices()
            const inputs = devices.filter((d) => d.kind === "audioinput" && d.deviceId !== "default")

            if (!inputs.length) return saved
            if (saved && inputs.some((d) => d.deviceId === saved)) return saved

            const virtualDefault = devices.find((d) => d.deviceId === "default")
            const systemDefault = virtualDefault?.groupId ? inputs.find((d) => d.groupId === virtualDefault.groupId) : undefined

            return systemDefault?.deviceId || inputs[0].deviceId
        } catch (err) {
            console.error("Could not enumerate microphones:", err)
            return saved
        }
    }

    static async getMicStream(deviceId = "", retries = 3, delayMs = 150): Promise<MediaStream | null> {
        const audioConstraints: MediaTrackConstraints = {
            deviceId: deviceId ? { exact: deviceId } : undefined,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1
        }

        for (let attempt = 0; attempt < retries; attempt++) {
            try {
                return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints })
            } catch (err: any) {
                if (err?.name === "NotReadableError" && attempt < retries - 1) {
                    console.warn(`[AI STT] Mic hardware busy, retrying (${attempt + 1}/${retries})...`)
                    await new Promise((resolve) => setTimeout(resolve, delayMs))
                    continue
                }

                if (err?.name === "NotReadableError") {
                    sendMain(Main.ACCESS_MICROPHONE_PERMISSION)
                    return null
                }

                if (err?.name === "OverconstrainedError" && deviceId) {
                    return this.getMicStream("", retries, delayMs)
                }

                console.error("Error accessing microphone:", err)
                return null
            }
        }

        return null
    }

    static async captureAudioContext(stream: MediaStream, operationId?: number): Promise<AudioContext | null> {
        try {
            const ac = new AudioContext({ sampleRate: 16000 })
            this.ac = ac

            const sourceNode = ac.createMediaStreamSource(stream)
            this.sourceNode = sourceNode

            await ac.audioWorklet.addModule("./assets/stt-processor.js")

            if ((operationId && operationId !== this.sessionToken) || this.ac !== ac || ac.state === "closed") {
                ac.close().catch(() => {})
                return null
            }
            console.info("STT processor module loaded")

            const captureNode = new AudioWorkletNode(ac, "stt-processor")
            this.captureNode = captureNode

            captureNode.port.onmessage = (e) => {
                const { buffer, level } = e.data || {}
                if (buffer) {
                    sendMain(Main.AI_AUDIO_DATA, { buffer })
                }
                if (typeof level === "number") {
                    this.emitAudioLevel(level)
                }
            }

            sourceNode.connect(captureNode)
            captureNode.connect(ac.destination)

            return ac
        } catch (err) {
            console.error("Failed to capture audio context:", err)
            this.stopCapture()
            return null
        }
    }

    static onAudioLevel(callback: AudioLevelCallback): () => void {
        this.listeners.add(callback)
        return () => this.listeners.delete(callback)
    }

    private static emitAudioLevel(level: number) {
        const value = level < 0.04 ? 0 : level
        audioLevelStore.set(value)
        this.listeners.forEach((fn) => fn(value))
    }

    static stopCapture() {
        ;[this.sourceNode, this.captureNode].forEach((node) => {
            try {
                node?.disconnect()
            } catch (_) {}
        })
        this.sourceNode = this.captureNode = null

        if (this.stream) {
            this.stream.getTracks().forEach((track) => {
                track.enabled = false
                track.stop()
            })
            this.stream = null
        }

        if (this.ac) {
            if (this.ac.state !== "closed") {
                this.ac.close().catch(() => {})
            }
            this.ac = null
        }

        this.emitAudioLevel(0.0)
    }
}
