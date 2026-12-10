import { createEffectIntegration, safelyDisconnect } from "./audioEffectsHelpers"

export interface DeEsserConfig {
    enabled: boolean
    frequency: number // 2000 to 12000 Hz, default 6000
    threshold: number // -60 to 0 dB, default -24
    ratio: number // 1 to 20, default 6
}

export const DEFAULT_DE_ESSER_CONFIG: DeEsserConfig = {
    enabled: false,
    frequency: 6000,
    threshold: -24,
    ratio: 6
}

/**
 * Sidechain dynamic-EQ De-Esser.
 * Keeps the main audio in a single clean path through a high-shelf BiquadFilterNode
 * (zero phase-cancellation or compressor lookahead distortion) and dynamically dips
 * its gain only when the high-passed sidechain detector exceeds `threshold`.
 */
export class AudioDeEsser {
    readonly input: GainNode
    readonly output: GainNode
    private sibilanceFilter: BiquadFilterNode
    private detectFilter: BiquadFilterNode
    private analyser: AnalyserNode
    private buffer: Float32Array
    private ac: AudioContext
    private config: DeEsserConfig
    private currentReduction = 0
    private timer: ReturnType<typeof setInterval> | null = null

    constructor(ac: AudioContext, config: DeEsserConfig) {
        this.ac = ac
        this.config = { ...config }

        this.input = ac.createGain()
        this.output = ac.createGain()

        // Main audio path: single transparent high-shelf filter (0 dB when idle)
        this.sibilanceFilter = ac.createBiquadFilter()
        this.sibilanceFilter.type = "highshelf"
        this.sibilanceFilter.gain.value = 0

        this.input.connect(this.sibilanceFilter)
        this.sibilanceFilter.connect(this.output)

        // Sidechain detector path (never routed to output)
        this.detectFilter = ac.createBiquadFilter()
        this.detectFilter.type = "highpass"
        this.detectFilter.Q.value = 0.707

        this.analyser = ac.createAnalyser()
        this.analyser.fftSize = 256
        this.buffer = new Float32Array(this.analyser.fftSize)

        this.input.connect(this.detectFilter)
        this.detectFilter.connect(this.analyser)

        this.applyParams()
        this.timer = setInterval(() => this.processDetector(), 16)
    }

    private applyParams() {
        const t = this.ac.currentTime
        const freq = Math.max(2000, Math.min(12000, this.config.frequency || 6000))
        this.sibilanceFilter.frequency.setTargetAtTime(freq, t, 0.01)
        this.detectFilter.frequency.setTargetAtTime(freq, t, 0.01)

        if (!this.config.enabled) {
            this.currentReduction = 0
            this.sibilanceFilter.gain.setTargetAtTime(0, t, 0.02)
        }
    }

    private processDetector() {
        if (!this.config.enabled) return

        this.analyser.getFloatTimeDomainData(this.buffer)
        let sumSq = 0
        for (let i = 0; i < this.buffer.length; i++) {
            sumSq += this.buffer[i] * this.buffer[i]
        }
        const rms = Math.sqrt(sumSq / this.buffer.length)
        const levelDb = rms > 0.00001 ? 20 * Math.log10(rms) : -100

        const threshold = Math.max(-60, Math.min(0, this.config.threshold))
        const ratio = Math.max(1, Math.min(20, this.config.ratio))

        let targetReduction = 0
        if (levelDb > threshold) {
            const over = levelDb - threshold
            targetReduction = Math.max(-24, -over * (1 - 1 / ratio))
        }

        const timeConstant = targetReduction < this.currentReduction ? 0.005 : 0.05
        this.currentReduction = targetReduction
        this.sibilanceFilter.gain.setTargetAtTime(targetReduction, this.ac.currentTime, timeConstant)
    }

    getReduction(): number {
        return this.config.enabled ? this.currentReduction : 0
    }

    updateConfig(config: Partial<DeEsserConfig>) {
        this.config = { ...this.config, ...config }
        this.applyParams()
    }

    setEnabled(enabled: boolean) {
        this.updateConfig({ enabled })
    }

    getConfig(): DeEsserConfig {
        return { ...this.config }
    }

    dispose() {
        if (this.timer !== null) {
            clearInterval(this.timer)
            this.timer = null
        }
        safelyDisconnect(this.input, this.sibilanceFilter, this.detectFilter, this.analyser, this.output)
    }
}

const integration = createEffectIntegration("deEsser", DEFAULT_DE_ESSER_CONFIG, AudioDeEsser)
export const initializeDeEsser = integration.initialize
export const updateDeEsserConfig = integration.updateConfig
export const setDeEsserEnabled = integration.setEnabled
export const getDeEsserReduction = (): number => integration.getInstance()?.getReduction() ?? 0
