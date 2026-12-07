<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { AudioAnalyser } from "../../../../audio/audioAnalyser"
    import { MAX_DB, MIN_DB } from "../../../../audio/dBUtils"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import { type LimiterConfig, getLimiterReduction, updateLimiterConfig } from "../../../../audio/effects/audioLimiter"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: LimiterConfig = { enabled: false, ceiling: -3, release: 0.05 }
    let grValue = 0
    let inputLevelDb = -80
    let grInterval: ReturnType<typeof setInterval> | null = null
    let unsubscribe: (() => void) | null = null

    onMount(() => {
        unsubscribe = subscribeEffect("limiter", (c: LimiterConfig) => (config = { ...c }), channelId, effectId)
        grInterval = setInterval(() => {
            grValue = getLimiterReduction()
            inputLevelDb = Math.max(MIN_DB, Math.min(MAX_DB, AudioAnalyser.getChannelLiveVolume(channelId)))
        }, 50)
    })

    onDestroy(() => {
        unsubscribe?.()
        if (grInterval !== null) clearInterval(grInterval)
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    const handleChange = (key: keyof LimiterConfig, raw: number) => updateLimiterConfig({ [key]: raw }, channelId, effectId)

    let canvasW = 200
    const canvasH = 200
    let svgWrapEl: HTMLElement | null = null
    let isDragging = false

    const dbToX = (db: number, w: number) => ((db - MIN_DB) / (MAX_DB - MIN_DB)) * w
    const dbToY = (db: number) => canvasH - ((db - MIN_DB) / (MAX_DB - MIN_DB)) * canvasH
    const xToDb = (x: number, w: number) => MIN_DB + Math.max(0, Math.min(1, x / (w || 200))) * (MAX_DB - MIN_DB)
    const transferOutput = (inDb: number, ceiling: number) => (inDb <= ceiling ? inDb : ceiling + (inDb - ceiling) / 20)

    function buildTransferPath(ceiling: number, w: number): string {
        const pts: string[] = []
        for (let i = 0; i <= 100; i++) {
            const inDb = MIN_DB + (i / 100) * (MAX_DB - MIN_DB)
            const outDb = Math.max(MIN_DB, Math.min(MAX_DB, transferOutput(inDb, ceiling)))
            pts.push(`${i === 0 ? "M" : "L"} ${dbToX(inDb, w).toFixed(1)},${dbToY(outDb).toFixed(1)}`)
        }
        return pts.join(" ")
    }

    function handleMouseDown(e: MouseEvent) {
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
        const x = e.clientX - svgWrapEl.getBoundingClientRect().left
        handleChange("ceiling", Math.max(-30, Math.min(0, Math.round(xToDb(x, canvasW) * 2) / 2)))
    }

    $: transferPath = buildTransferPath(config.ceiling, canvasW)
    $: ceilX = dbToX(config.ceiling, canvasW)
    $: ceilY = dbToY(config.ceiling)
    $: grBarHeight = Math.min(canvasH, Math.abs(grValue) * (canvasH / 60))
    $: signalX = dbToX(inputLevelDb, canvasW)
    $: signalY = dbToY(Math.max(MIN_DB, Math.min(MAX_DB, transferOutput(inputLevelDb, config.ceiling))))
</script>

<div class="limiter-container" style="--accent: #ad5252;">
    <div class="curve-wrap">
        <div class="curve-svg-wrap" bind:this={svgWrapEl} bind:clientWidth={canvasW} on:mousedown={handleMouseDown} role="presentation" title="Drag horizontally to adjust ceiling">
            <svg width={canvasW} height={canvasH} class="curve-svg">
                {#each [-60, -48, -36, -24, -12, 0] as db}
                    <line x1={dbToX(db, canvasW)} y1="0" x2={dbToX(db, canvasW)} y2={canvasH} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <line x1="0" y1={dbToY(db)} x2={canvasW} y2={dbToY(db)} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <text x={dbToX(db, canvasW) + 2} y={canvasH - 3} fill="var(--text)" font-size="8" opacity="0.4">{db}</text>
                {/each}

                <line x1={dbToX(MIN_DB, canvasW)} y1={dbToY(MIN_DB)} x2={dbToX(MAX_DB, canvasW)} y2={dbToY(MAX_DB)} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.35" stroke-dasharray="4,4" />
                <rect x={ceilX} y="0" width={Math.max(0, canvasW - ceilX)} height={canvasH} fill="var(--accent)" opacity="0.08" />

                <line x1={ceilX} y1="0" x2={ceilX} y2={canvasH} stroke="var(--accent)" stroke-width="1" opacity="0.6" stroke-dasharray="4,3" />
                <text x={Math.min(canvasW - 42, ceilX + 4)} y="11" fill="var(--accent)" font-size="9" opacity="0.9">{config.ceiling}dB</text>

                <path d={transferPath} fill="none" stroke="var(--accent)" stroke-width="2" opacity="0.9" />

                <line x1={signalX} y1="0" x2={signalX} y2={canvasH} stroke="#ffffff" stroke-width="1" opacity="0.2" />
                <circle cx={signalX} cy={signalY} r="4" fill="#ffffff" opacity="0.85" />

                <circle cx={ceilX} cy={ceilY} r={isDragging ? 11 : 9} fill="var(--accent)" opacity="0.22" />
                <circle cx={ceilX} cy={ceilY} r="5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
            </svg>
        </div>

        <div class="gr-meter" title="Gain Reduction">
            <div class="gr-bar" style="height: {grBarHeight}px;" />
            <span class="gr-label">{grValue.toFixed(1)} dB</span>
            <span class="gr-title">GR</span>
        </div>
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.ceiling" value={config.ceiling} defaultValue={-3} min={-30} max={0} step={0.5} maxDecimals={1} unit="dB" on:change={(e) => handleChange("ceiling", e.detail)} />
        <AudioKnob label="audio.release" value={Math.round(config.release * 1000)} defaultValue={50} min={1} max={500} step={1} unit="ms" on:change={(e) => handleChange("release", e.detail / 1000)} />
    </div>
</div>

<style>
    .limiter-container {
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
        cursor: ew-resize;
    }

    .curve-svg {
        display: block;
    }

    .gr-meter {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        width: 30px;
        height: 200px;
        flex-shrink: 0;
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
        background: var(--accent);
        opacity: 0.8;
        border-radius: 2px 2px 0 0;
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
