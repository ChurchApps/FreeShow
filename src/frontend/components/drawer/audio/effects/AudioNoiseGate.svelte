<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { AudioAnalyser } from "../../../../audio/audioAnalyser"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import { type NoiseGateConfig, updateNoiseGateConfig } from "../../../../audio/effects/audioNoiseGate"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: NoiseGateConfig = { enabled: false, threshold: -40, attack: 0.003, release: 0.1, hysteresis: 6 }
    let inputLevelDb = -80
    let pollInterval: ReturnType<typeof setInterval> | null = null
    let unsubscribe: (() => void) | null = null

    const dbMin = -80
    const dbMax = 0

    onMount(() => {
        unsubscribe = subscribeEffect("noiseGate", (c: NoiseGateConfig) => (config = { ...c }), channelId, effectId)
        pollInterval = setInterval(() => {
            inputLevelDb = Math.max(dbMin, Math.min(dbMax, AudioAnalyser.getChannelLiveVolume(channelId)))
        }, 50)
    })

    onDestroy(() => {
        unsubscribe?.()
        if (pollInterval !== null) clearInterval(pollInterval)
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    const handleChange = (key: keyof NoiseGateConfig, raw: number) => updateNoiseGateConfig({ [key]: raw }, channelId, effectId)

    let canvasW = 200
    const canvasH = 110
    let svgWrapEl: HTMLElement | null = null
    let dragMode: "threshold" | "hysteresis" | null = null

    const dbToX = (db: number, w: number) => ((db - dbMin) / (dbMax - dbMin)) * w
    const xToDb = (x: number, w: number) => dbMin + Math.max(0, Math.min(1, x / (w || 200))) * (dbMax - dbMin)

    function startDrag(mode: "threshold" | "hysteresis", e: MouseEvent) {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        dragMode = mode
        document.addEventListener("mousemove", handleMouseMove)
        document.addEventListener("mouseup", handleMouseUp)
    }

    function handleMouseMove(e: MouseEvent) {
        if (!dragMode || !svgWrapEl) return
        const db = xToDb(e.clientX - svgWrapEl.getBoundingClientRect().left, canvasW)
        if (dragMode === "threshold") {
            handleChange("threshold", Math.round(Math.max(dbMin, Math.min(dbMax, db))))
        } else {
            handleChange("hysteresis", Math.round(Math.max(0, Math.min(24, config.threshold - db))))
        }
    }

    function handleMouseUp() {
        dragMode = null
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    }

    $: gateOpen = inputLevelDb > config.threshold
    $: signalX = dbToX(inputLevelDb, canvasW)
    $: threshX = dbToX(config.threshold, canvasW)
    $: hystX = dbToX(Math.max(dbMin, config.threshold - config.hysteresis), canvasW)
</script>

<div class="gate-container" style="--accent: #ad9a52;">
    <div class="viz-wrap">
        <div class="viz-svg-wrap" bind:this={svgWrapEl} bind:clientWidth={canvasW} title="Drag threshold or hysteresis handles">
            <svg width={canvasW} height={canvasH} class="viz-svg">
                <rect x="0" y="0" width={Math.max(0, hystX)} height={canvasH} fill="#cc4444" opacity="0.08" />
                <rect x={hystX} y="0" width={Math.max(0, threshX - hystX)} height={canvasH} fill="var(--accent)" opacity="0.06" />
                <rect x={threshX} y="0" width={Math.max(0, canvasW - threshX)} height={canvasH} fill="var(--accent)" opacity="0.1" />

                {#each [-80, -60, -40, -20, 0] as db}
                    <line x1={dbToX(db, canvasW)} y1="0" x2={dbToX(db, canvasW)} y2={canvasH} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <text x={dbToX(db, canvasW) + 2} y={canvasH - 3} fill="var(--text)" font-size="8" opacity="0.4">{db}</text>
                {/each}

                <line x1={hystX} y1="0" x2={hystX} y2={canvasH} stroke="var(--accent)" stroke-width="1" opacity="0.35" stroke-dasharray="3,3" />
                <line x1={threshX} y1="0" x2={threshX} y2={canvasH} stroke="var(--accent)" stroke-width="1.5" opacity="0.7" stroke-dasharray="4,3" />
                <text x={Math.min(canvasW - 44, threshX + 4)} y="11" fill="var(--accent)" font-size="9" opacity="0.9">{config.threshold}dB</text>

                <line x1={signalX} y1="0" x2={signalX} y2={canvasH} stroke="#ffffff" stroke-width="1" opacity="0.2" />
                <circle cx={signalX} cy={canvasH / 2} r="4" fill={gateOpen ? "var(--accent)" : "#cc4444"} opacity="0.9" />

                <g class="drag-handle" on:mousedown={(e) => startDrag("hysteresis", e)} role="presentation">
                    <circle cx={hystX} cy={canvasH * 0.72} r={dragMode === "hysteresis" ? 9 : 7} fill="var(--accent)" opacity="0.2" />
                    <circle cx={hystX} cy={canvasH * 0.72} r="4" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="1.5" />
                </g>

                <g class="drag-handle" on:mousedown={(e) => startDrag("threshold", e)} role="presentation">
                    <circle cx={threshX} cy={canvasH * 0.32} r={dragMode === "threshold" ? 11 : 9} fill="var(--accent)" opacity="0.22" />
                    <circle cx={threshX} cy={canvasH * 0.32} r="5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
                </g>
            </svg>
        </div>

        <div class="gate-status" class:open={gateOpen}>
            <span>{gateOpen ? "OPEN" : "CLOSED"}</span>
        </div>
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.threshold" value={config.threshold} defaultValue={-40} min={-80} max={0} step={1} unit="dB" on:change={(e) => handleChange("threshold", e.detail)} />
        <AudioKnob label="audio.hysteresis" value={config.hysteresis} defaultValue={6} min={0} max={24} step={1} unit="dB" on:change={(e) => handleChange("hysteresis", e.detail)} />
        <AudioKnob label="audio.attack" value={Math.round(config.attack * 1000)} defaultValue={3} min={0} max={200} step={1} unit="ms" on:change={(e) => handleChange("attack", e.detail / 1000)} />
        <AudioKnob label="audio.release" value={Math.round(config.release * 1000)} defaultValue={100} min={1} max={1000} step={1} unit="ms" on:change={(e) => handleChange("release", e.detail / 1000)} />
    </div>
</div>

<style>
    .gate-container {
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
        flex: 1;
        min-width: 0;
    }

    .viz-svg {
        display: block;
    }

    .drag-handle {
        cursor: ew-resize;
    }

    .gate-status {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 110px;
        flex-shrink: 0;
        background: var(--primary-darkest, var(--primary-darker));
        border-left: 1px solid var(--primary-lighter);
        font-size: 9px;
        font-weight: bold;
        color: #cc4444;
        writing-mode: vertical-rl;
        transform: rotate(180deg);
    }

    .gate-status.open {
        color: var(--accent);
    }

    .knob-rack {
        display: flex;
        justify-content: space-evenly;
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        padding: 8px;
    }
</style>
