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
 * Split-band dynamic De-Esser.
 * Splits the signal at `frequency`: the low band passes untouched while the
 * high (sibilance) band is dynamically attenuated by a fast compressor.
 */
export class AudioDeEsser {
    readonly input: GainNode
    readonly output: GainNode
    private lowFilter: BiquadFilterNode
    private highFilter: BiquadFilterNode
    private sibilanceComp: DynamicsCompressorNode
    private dryGain: GainNode
    private wetGain: GainNode
    private ac: AudioContext
    private config: DeEsserConfig

    constructor(ac: AudioContext, config: DeEsserConfig) {
        this.ac = ac
        this.config = { ...config }

        this.input = ac.createGain()
        this.output = ac.createGain()
        this.dryGain = ac.createGain()
        this.wetGain = ac.createGain()

        this.lowFilter = ac.createBiquadFilter()
        this.lowFilter.type = "lowpass"
        this.lowFilter.Q.value = 0.707

        this.highFilter = ac.createBiquadFilter()
        this.highFilter.type = "highpass"
        this.highFilter.Q.value = 0.707

        this.sibilanceComp = ac.createDynamicsCompressor()
        this.sibilanceComp.knee.value = 6
        this.sibilanceComp.attack.value = 0.001
        this.sibilanceComp.release.value = 0.05

        // Bypass path
        this.input.connect(this.dryGain)
        this.dryGain.connect(this.output)

        // Split-band wet path
        this.input.connect(this.lowFilter)
        this.lowFilter.connect(this.wetGain)

        this.input.connect(this.highFilter)
        this.highFilter.connect(this.sibilanceComp)
        this.sibilanceComp.connect(this.wetGain)

        this.wetGain.connect(this.output)

        this.applyParams()
    }

    private applyParams() {
        const t = this.ac.currentTime
        const freq = Math.max(2000, Math.min(12000, this.config.frequency || 6000))
        this.lowFilter.frequency.setValueAtTime(freq, t)
        this.highFilter.frequency.setValueAtTime(freq, t)
        this.sibilanceComp.threshold.setValueAtTime(Math.max(-60, Math.min(0, this.config.threshold)), t)
        this.sibilanceComp.ratio.setValueAtTime(Math.max(1, Math.min(20, this.config.ratio)), t)

        this.dryGain.gain.setValueAtTime(this.config.enabled ? 0 : 1, t)
        this.wetGain.gain.setValueAtTime(this.config.enabled ? 1 : 0, t)
    }

    getReduction(): number {
        return this.config.enabled ? this.sibilanceComp.reduction : 0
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
        safelyDisconnect(this.input, this.lowFilter, this.highFilter, this.sibilanceComp, this.dryGain, this.wetGain, this.output)
    }
}

const integration = createEffectIntegration("deEsser", DEFAULT_DE_ESSER_CONFIG, AudioDeEsser)
export const initializeDeEsser = integration.initialize
export const updateDeEsserConfig = integration.updateConfig
export const setDeEsserEnabled = integration.setEnabled
export const getDeEsserReduction = (): number => integration.getInstance()?.getReduction() ?? 0
