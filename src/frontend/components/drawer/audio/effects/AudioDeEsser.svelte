<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { getDeEsserReduction, updateDeEsserConfig, type DeEsserConfig } from "../../../../audio/effects/audioDeEsser"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import { SpectrumAnalyzer } from "../../../../audio/spectrumAnalyzer"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: DeEsserConfig = { enabled: false, frequency: 6000, threshold: -24, ratio: 6 }
    let grValue = 0
    let grInterval: ReturnType<typeof setInterval> | null = null
    let unsubscribe: (() => void) | null = null

    let spectrumAnalyzer: SpectrumAnalyzer | null = null
    let spectrumCanvas: HTMLCanvasElement | undefined

    $: if (spectrumCanvas) {
        if (!spectrumAnalyzer) {
            spectrumAnalyzer = new SpectrumAnalyzer(channelId)
            spectrumAnalyzer.start(spectrumCanvas)
        } else {
            spectrumAnalyzer.setChannel(channelId)
        }
    }

    onMount(() => {
        unsubscribe = subscribeEffect("deEsser", (c: DeEsserConfig) => (config = { ...c }), channelId, effectId)
        grInterval = setInterval(() => (grValue = getDeEsserReduction()), 50)
    })

    onDestroy(() => {
        unsubscribe?.()
        if (grInterval !== null) clearInterval(grInterval)
        spectrumAnalyzer?.dispose()
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    let canvasW = 260
    const canvasH = 150
    const F_MIN = 20
    const F_MAX = 20000
    const DB_MIN = -60
    const DB_MAX = 0
    let svgWrapEl: HTMLElement | null = null
    let isDragging = false

    const freqToX = (f: number, w: number) => (Math.log10(Math.max(F_MIN, Math.min(F_MAX, f)) / F_MIN) / Math.log10(F_MAX / F_MIN)) * (w || 260)
    const xToFreq = (x: number, w: number) => Math.max(2000, Math.min(12000, Math.round(F_MIN * Math.pow(F_MAX / F_MIN, Math.max(0, Math.min(1, x / (w || 260)))))))
    const dbToY = (db: number) => canvasH - ((Math.max(DB_MIN, Math.min(DB_MAX, db)) - DB_MIN) / (DB_MAX - DB_MIN)) * canvasH
    const yToDb = (y: number) => Math.round(DB_MIN + Math.max(0, Math.min(1, (canvasH - y) / canvasH)) * (DB_MAX - DB_MIN))

    function handleMouseDown(e: MouseEvent) {
        if (e.button === 1) {
            e.preventDefault()
            updateDeEsserConfig({ frequency: 6000, threshold: -24, ratio: 6 }, channelId, effectId)
            return
        }
        if (e.button !== 0) return
        e.preventDefault()
        isDragging = true
        updateFromPointer(e)
        document.addEventListener("mousemove", handleMouseMove)
        document.addEventListener("mouseup", handleMouseUp)
    }

    function handleMouseMove(e: MouseEvent) {
        if (isDragging) updateFromPointer(e)
    }

    function handleMouseUp() {
        isDragging = false
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    }

    function updateFromPointer(e: MouseEvent) {
        if (!svgWrapEl) return
        const rect = svgWrapEl.getBoundingClientRect()
        updateDeEsserConfig({ frequency: xToFreq(e.clientX - rect.left, canvasW), threshold: yToDb(e.clientY - rect.top) }, channelId, effectId)
    }

    function handleWheel(e: WheelEvent) {
        e.preventDefault()
        updateDeEsserConfig({ ratio: Math.max(1, Math.min(20, Math.round((config.ratio + (e.deltaY < 0 ? 0.5 : -0.5)) * 2) / 2)) }, channelId, effectId)
    }

    $: freqX = freqToX(config.frequency, canvasW)
    $: threshY = dbToY(config.threshold)
    $: grBarHeight = Math.min(canvasH, Math.abs(grValue) * (canvasH / 24))
</script>

<div class="deesser-container" style="--accent: #ad528a;">
    <div class="viz-wrap">
        <div class="viz-svg-wrap" bind:this={svgWrapEl} bind:clientWidth={canvasW} on:mousedown={handleMouseDown} on:wheel={handleWheel} role="presentation" title="Drag for sibilance frequency & threshold • Scroll for ratio • Middle-click to reset">
            <canvas class="spectrum-canvas" bind:this={spectrumCanvas} width={canvasW} height={canvasH}></canvas>

            <svg width={canvasW} height={canvasH} class="viz-svg">
                {#each [100, 1000, 4000, 8000, 12000] as f}
                    <line x1={freqToX(f, canvasW)} y1="0" x2={freqToX(f, canvasW)} y2={canvasH} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <text x={freqToX(f, canvasW) + 2} y={canvasH - 3} fill="var(--text)" font-size="8" opacity="0.4">{f >= 1000 ? `${f / 1000}k` : f}</text>
                {/each}

                {#each [-48, -36, -24, -12] as db}
                    <line x1="0" y1={dbToY(db)} x2={canvasW} y2={dbToY(db)} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                {/each}

                <rect x={freqX} y="0" width={Math.max(0, canvasW - freqX)} height={threshY} fill="var(--accent)" opacity="0.16" />
                <line x1={freqX} y1="0" x2={freqX} y2={canvasH} stroke="var(--accent)" stroke-width="1.5" opacity="0.7" stroke-dasharray="4,3" />
                <line x1={freqX} y1={threshY} x2={canvasW} y2={threshY} stroke="var(--accent)" stroke-width="1.5" opacity="0.85" />

                <text x={Math.min(canvasW - 92, freqX + 5)} y="12" fill="var(--accent)" font-size="9" opacity="0.9">{(config.frequency / 1000).toFixed(1)}kHz • {config.threshold}dB</text>

                <circle cx={freqX} cy={threshY} r={isDragging ? 11 : 9} fill="var(--accent)" opacity="0.22" />
                <circle cx={freqX} cy={threshY} r="5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
            </svg>
        </div>

        <div class="gr-meter" title="Sibilance Reduction">
            <div class="gr-bar" style="height: {grBarHeight}px;" />
            <span class="gr-label">{grValue.toFixed(1)} dB</span>
            <span class="gr-title">DS</span>
        </div>
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.frequency" value={config.frequency} defaultValue={6000} min={2000} max={12000} step={10} logarithmic formatValue={(v) => `${(v / 1000).toFixed(1)} kHz`} on:change={(e) => updateDeEsserConfig({ frequency: e.detail }, channelId, effectId)} />
        <AudioKnob label="audio.threshold" value={config.threshold} defaultValue={-24} min={-60} max={0} step={1} unit="dB" on:change={(e) => updateDeEsserConfig({ threshold: e.detail }, channelId, effectId)} />
        <AudioKnob label="audio.ratio" value={config.ratio} defaultValue={6} min={1} max={20} step={0.5} maxDecimals={1} formatValue={(v) => `${v.toFixed(1)}:1`} on:change={(e) => updateDeEsserConfig({ ratio: e.detail }, channelId, effectId)} />
    </div>
</div>

<style>
    .deesser-container {
        display: flex;
        flex-direction: column;
        gap: 8px;
        user-select: none;
    }

    .viz-wrap {
        display: flex;
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        overflow: hidden;
        font-family: monospace;
    }

    .viz-svg-wrap {
        position: relative;
        flex: 1;
        min-width: 0;
        cursor: crosshair;
    }

    .spectrum-canvas {
        position: absolute;
        inset: 0;
        pointer-events: none;
    }

    .viz-svg {
        position: relative;
        display: block;
    }

    .gr-meter {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        width: 30px;
        height: 150px;
        flex-shrink: 0;
        background: var(--primary-darkest, var(--primary-darker));
        border-left: 1px solid var(--primary-lighter);
        position: relative;
        overflow: hidden;
    }

    .gr-bar {
        position: absolute;
        top: 0;
        left: 50%;
        transform: translateX(-50%);
        width: 14px;
        background: var(--accent);
        opacity: 0.85;
        border-radius: 0 0 2px 2px;
        transition: height 0.05s linear;
    }

    .gr-label {
        position: absolute;
        bottom: 14px;
        font-size: 8px;
        color: var(--text);
        opacity: 0.7;
        white-space: nowrap;
        z-index: 1;
    }

    .gr-title {
        position: absolute;
        bottom: 4px;
        font-size: 8px;
        font-weight: bold;
        color: var(--accent);
        z-index: 1;
    }

    .knob-rack {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-evenly;
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        padding: 8px;
    }
</style>
