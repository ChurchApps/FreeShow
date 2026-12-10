<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { AudioAnalyser } from "../../../../audio/audioAnalyser"
    import { MAX_DB, MIN_DB } from "../../../../audio/dBUtils"
    import { getCompressorReduction, updateCompressorConfig, type CompressorConfig } from "../../../../audio/effects/audioCompressor"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: CompressorConfig = { enabled: false, threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 }
    let grValue = 0
    let inputLevelDb = -80
    let grInterval: ReturnType<typeof setInterval> | null = null
    let unsubscribe: (() => void) | null = null

    onMount(() => {
        unsubscribe = subscribeEffect("compressor", (c: CompressorConfig) => (config = { ...c }), channelId, effectId)
        grInterval = setInterval(() => {
            grValue = getCompressorReduction()
            inputLevelDb = Math.max(MIN_DB, Math.min(MAX_DB, AudioAnalyser.getChannelLiveVolume(channelId)))
        }, 50)
    })

    onDestroy(() => {
        unsubscribe?.()
        if (grInterval !== null) clearInterval(grInterval)
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    const handleChange = (key: keyof CompressorConfig, raw: number) => updateCompressorConfig({ [key]: raw }, channelId, effectId)

    let canvasW = 200
    const canvasH = 200
    let svgWrapEl: HTMLElement | null = null
    let dragMode: "threshold" | "ratio" | null = null

    const dbToX = (db: number, w: number) => ((db - MIN_DB) / (MAX_DB - MIN_DB)) * w
    const dbToY = (db: number) => canvasH - ((db - MIN_DB) / (MAX_DB - MIN_DB)) * canvasH
    const xToDb = (x: number, w: number) => MIN_DB + Math.max(0, Math.min(1, x / (w || 200))) * (MAX_DB - MIN_DB)
    const yToDb = (y: number) => MIN_DB + Math.max(0, Math.min(1, (canvasH - y) / canvasH)) * (MAX_DB - MIN_DB)

    function transferOutput(inputDb: number, threshold: number, knee: number, ratio: number): number {
        const halfKnee = knee / 2
        if (inputDb <= threshold - halfKnee || knee === 0) {
            return inputDb <= threshold ? inputDb : threshold + (inputDb - threshold) / ratio
        }
        if (inputDb >= threshold + halfKnee) return threshold + (inputDb - threshold) / ratio
        return inputDb + ((1 / ratio - 1) * Math.pow(inputDb - threshold + halfKnee, 2)) / (2 * knee)
    }

    function buildTransferPath(threshold: number, knee: number, ratio: number, w: number): string {
        const pts: string[] = []
        for (let i = 0; i <= 100; i++) {
            const inDb = MIN_DB + (i / 100) * (MAX_DB - MIN_DB)
            const outDb = Math.max(MIN_DB, Math.min(MAX_DB, transferOutput(inDb, threshold, knee, ratio)))
            pts.push(`${i === 0 ? "M" : "L"} ${dbToX(inDb, w).toFixed(1)},${dbToY(outDb).toFixed(1)}`)
        }
        return pts.join(" ")
    }

    function startDrag(mode: "threshold" | "ratio", e: MouseEvent) {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        dragMode = mode
        document.addEventListener("mousemove", handleMouseMove)
        document.addEventListener("mouseup", handleMouseUp)
    }

    function handleMouseMove(e: MouseEvent) {
        if (!dragMode || !svgWrapEl) return
        const rect = svgWrapEl.getBoundingClientRect()
        if (dragMode === "threshold") {
            handleChange("threshold", Math.round(Math.max(-60, Math.min(0, xToDb(e.clientX - rect.left, canvasW)))))
        } else {
            const headroom = Math.max(1, -config.threshold)
            const outAbove = Math.max(0.05, yToDb(e.clientY - rect.top) - config.threshold)
            handleChange("ratio", Math.max(1, Math.min(20, Math.round((headroom / outAbove) * 2) / 2)))
        }
    }

    function handleMouseUp() {
        dragMode = null
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    }

    function handleWheel(e: WheelEvent) {
        e.preventDefault()
        handleChange("knee", Math.max(0, Math.min(40, Math.round(config.knee + (e.deltaY < 0 ? 2 : -2)))))
    }

    $: transferPath = buildTransferPath(config.threshold, config.knee, config.ratio, canvasW)
    $: kneeX1 = dbToX(config.threshold - config.knee / 2, canvasW)
    $: kneeX2 = dbToX(config.threshold + config.knee / 2, canvasW)
    $: threshX = dbToX(config.threshold, canvasW)
    $: threshY = dbToY(Math.max(MIN_DB, Math.min(MAX_DB, transferOutput(config.threshold, config.threshold, config.knee, config.ratio))))
    $: ratioHandleX = Math.max(threshX + 12, canvasW - 10)
    $: ratioHandleY = dbToY(Math.max(MIN_DB, Math.min(MAX_DB, transferOutput(0, config.threshold, config.knee, config.ratio))))
    $: grBarHeight = Math.min(canvasH, Math.abs(grValue) * (canvasH / 60))
    $: signalX = dbToX(inputLevelDb, canvasW)
    $: signalY = dbToY(Math.max(MIN_DB, Math.min(MAX_DB, transferOutput(inputLevelDb, config.threshold, config.knee, config.ratio))))
</script>

<div class="compressor-container" style="--accent: #ad6852;">
    <div class="curve-wrap">
        <div class="curve-svg-wrap" bind:this={svgWrapEl} bind:clientWidth={canvasW} on:wheel={handleWheel} title="Drag threshold or ratio • Scroll to adjust knee">
            <svg width={canvasW} height={canvasH} class="curve-svg">
                {#each [-60, -48, -36, -24, -12, 0] as db}
                    <line x1={dbToX(db, canvasW)} y1="0" x2={dbToX(db, canvasW)} y2={canvasH} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <line x1="0" y1={dbToY(db)} x2={canvasW} y2={dbToY(db)} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <text x={dbToX(db, canvasW) + 2} y={canvasH - 3} fill="var(--text)" font-size="8" opacity="0.4">{db}</text>
                {/each}

                <line x1={dbToX(MIN_DB, canvasW)} y1={dbToY(MIN_DB)} x2={dbToX(MAX_DB, canvasW)} y2={dbToY(MAX_DB)} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.35" stroke-dasharray="4,4" />

                {#if config.knee > 0}
                    <rect x={kneeX1} y="0" width={Math.max(0, kneeX2 - kneeX1)} height={canvasH} fill="var(--accent)" opacity="0.07" />
                {/if}

                <line x1={threshX} y1="0" x2={threshX} y2={canvasH} stroke="var(--accent)" stroke-width="1" opacity="0.5" stroke-dasharray="4,3" />
                <text x={Math.min(canvasW - 82, threshX + 4)} y="11" fill="var(--accent)" font-size="9" opacity="0.9">{config.threshold}dB • {config.ratio}:1</text>

                <path d={transferPath} fill="none" stroke="var(--accent)" stroke-width="2" opacity="0.9" />

                <line x1={signalX} y1="0" x2={signalX} y2={canvasH} stroke="#ffffff" stroke-width="1" opacity="0.2" />
                <circle cx={signalX} cy={signalY} r="4" fill="#ffffff" opacity="0.85" />

                <g class="drag-handle ew" on:mousedown={(e) => startDrag("threshold", e)} role="presentation">
                    <circle cx={threshX} cy={threshY} r={dragMode === "threshold" ? 11 : 9} fill="var(--accent)" opacity="0.22" />
                    <circle cx={threshX} cy={threshY} r="5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
                </g>

                {#if config.threshold < -2}
                    <g class="drag-handle ns" on:mousedown={(e) => startDrag("ratio", e)} role="presentation">
                        <circle cx={ratioHandleX} cy={ratioHandleY} r={dragMode === "ratio" ? 10 : 8} fill="var(--accent)" opacity="0.22" />
                        <circle cx={ratioHandleX} cy={ratioHandleY} r="4.5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
                    </g>
                {/if}
            </svg>
        </div>

        <div class="gr-meter" title="Gain Reduction">
            <div class="gr-bar" style="height: {grBarHeight}px;" />
            <span class="gr-label">{grValue.toFixed(1)} dB</span>
            <span class="gr-title">GR</span>
        </div>
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.threshold" value={config.threshold} defaultValue={-24} min={-60} max={0} step={1} unit="dB" on:change={(e) => handleChange("threshold", e.detail)} />
        <AudioKnob label="audio.ratio" value={config.ratio} defaultValue={12} min={1} max={20} step={0.5} maxDecimals={1} formatValue={(v) => `${v.toFixed(1)}:1`} on:change={(e) => handleChange("ratio", e.detail)} />
        <AudioKnob label="audio.knee" value={config.knee} defaultValue={30} min={0} max={40} step={1} unit="dB" on:change={(e) => handleChange("knee", e.detail)} />
        <AudioKnob label="audio.attack" value={Math.round(config.attack * 1000)} defaultValue={3} min={0} max={500} step={1} unit="ms" on:change={(e) => handleChange("attack", e.detail / 1000)} />
        <AudioKnob label="audio.release" value={Math.round(config.release * 1000)} defaultValue={250} min={1} max={1000} step={1} unit="ms" on:change={(e) => handleChange("release", e.detail / 1000)} />
    </div>
</div>

<style>
    .compressor-container {
        display: flex;
        flex-direction: column;
        gap: 8px;
        user-select: none;
    }

    .curve-wrap {
        display: flex;
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        overflow: hidden;
        font-family: monospace;
    }

    .curve-svg-wrap {
        flex: 1;
        min-width: 0;
    }

    .curve-svg {
        display: block;
    }

    .drag-handle.ew {
        cursor: ew-resize;
    }

    .drag-handle.ns {
        cursor: ns-resize;
    }

    .gr-meter {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        width: 30px;
        height: 200px;
        flex-shrink: 0;
        padding: 4px 0;
        gap: 2px;
        background: var(--primary-darkest, var(--primary-darker));
        border-left: 1px solid var(--primary-lighter);
        position: relative;
        overflow: hidden;
    }

    .gr-bar {
        position: absolute;
        bottom: 0;
        left: 50%;
        transform: translateX(-50%);
        width: 14px;
        background: linear-gradient(to top, #ad6852, #e8a87c);
        border-radius: 2px 2px 0 0;
        transition: height 0.05s linear;
    }

    .gr-label {
        font-size: 8px;
        color: var(--text);
        opacity: 0.7;
        writing-mode: vertical-rl;
        transform: rotate(180deg);
        white-space: nowrap;
    }

    .gr-title {
        font-size: 9px;
        font-weight: bold;
        color: var(--accent);
        opacity: 0.8;
    }

    .knob-rack {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-evenly;
        align-items: center;
        gap: 8px;
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        padding: 8px;
    }
</style>
