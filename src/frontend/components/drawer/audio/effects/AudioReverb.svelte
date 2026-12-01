<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import { type ReverbConfig, updateReverbConfig } from "../../../../audio/effects/audioReverb"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: ReverbConfig = { enabled: false, roomSize: 0.5, dampening: 0.5, wet: 0.25 }
    let unsubscribe: (() => void) | null = null

    onMount(() => {
        unsubscribe = subscribeEffect("reverb", (c: ReverbConfig) => (config = { ...c }), channelId, effectId)
    })

    onDestroy(() => {
        unsubscribe?.()
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    const handleChange = (key: keyof ReverbConfig, raw: number) => updateReverbConfig({ [key]: raw }, channelId, effectId)

    let canvasW = 200
    const canvasH = 115
    const maxDuration = 4.0
    let svgWrapEl: HTMLElement | null = null
    let dragMode: "decay" | "wet" | null = null

    function buildDecayCurve(roomSize: number, dampening: number, w: number) {
        const duration = 0.1 + roomSize * 3.9
        const decay = 1 + dampening * 7
        const usableW = w - 16
        const pts: string[] = []
        for (let i = 0; i <= 80; i++) {
            const t = i / 80
            const x = t * (duration / maxDuration) * usableW
            const y = canvasH - Math.pow(1 - t, decay) * (canvasH - 12)
            pts.push(`${i === 0 ? "M" : "L"} ${x.toFixed(1)},${y.toFixed(1)}`)
        }
        const stroke = pts.join(" ")
        const endX = (duration / maxDuration) * usableW
        return { stroke, fill: `${stroke} L ${endX.toFixed(1)},${canvasH} L 0,${canvasH} Z`, endX }
    }

    function startDrag(mode: "decay" | "wet", e: MouseEvent) {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        dragMode = mode
        updateFromPointer(e)
        document.addEventListener("mousemove", handleMouseMove)
        document.addEventListener("mouseup", handleMouseUp)
    }

    function handleMouseMove(e: MouseEvent) {
        if (dragMode) updateFromPointer(e)
    }

    function handleMouseUp() {
        dragMode = null
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    }

    function updateFromPointer(e: MouseEvent) {
        if (!svgWrapEl) return
        const rect = svgWrapEl.getBoundingClientRect()
        const x = Math.max(0, Math.min(canvasW, e.clientX - rect.left))
        const y = Math.max(0, Math.min(canvasH, e.clientY - rect.top))

        if (dragMode === "decay") {
            const dur = Math.max(0.1, Math.min(maxDuration, (x / Math.max(20, canvasW - 16)) * maxDuration))
            const roomSize = Math.max(0, Math.min(1, Math.round(((dur - 0.1) / 3.9) * 100) / 100))
            const dampening = Math.max(0, Math.min(1, Math.round((y / canvasH) * 100) / 100))
            updateReverbConfig({ roomSize, dampening }, channelId, effectId)
        } else {
            handleChange("wet", Math.max(0, Math.min(1, Math.round(((canvasH - y) / canvasH) * 100) / 100)))
        }
    }

    $: durationSec = (0.1 + config.roomSize * 3.9).toFixed(1)
    $: curve = buildDecayCurve(config.roomSize, config.dampening, canvasW)
    $: wetPct = Math.round(config.wet * 100)
</script>

<div class="reverb-container" style="--accent: #9952ad;">
    <div class="viz-wrap">
        <div class="viz-svg-wrap" bind:this={svgWrapEl} bind:clientWidth={canvasW} title="Drag envelope for room size & dampening • Drag right bar for wet mix">
            <svg width={canvasW} height={canvasH} class="viz-svg">
                <path d={curve.fill} fill="var(--accent)" opacity="0.18" />
                <path d={curve.stroke} fill="none" stroke="var(--accent)" stroke-width="1.8" opacity="0.85" />

                <g class="drag-handle move" on:mousedown={(e) => startDrag("decay", e)} role="presentation">
                    <circle cx={curve.endX} cy={canvasH - 14} r={dragMode === "decay" ? 11 : 9} fill="var(--accent)" opacity="0.22" />
                    <circle cx={curve.endX} cy={canvasH - 14} r="5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
                </g>

                <text x={canvasW - 16} y="12" fill="var(--accent)" font-size="9" text-anchor="end" opacity="0.85">{durationSec}s</text>

                <g class="drag-handle ns" on:mousedown={(e) => startDrag("wet", e)} role="presentation">
                    <rect x={canvasW - 12} y="0" width="12" height={canvasH} fill="transparent" />
                    <rect x={canvasW - 8} y="0" width="6" height={canvasH} fill="rgba(255,255,255,0.05)" rx="2" />
                    <rect x={canvasW - 8} y={canvasH - config.wet * canvasH} width="6" height={config.wet * canvasH} fill="var(--accent)" opacity="0.7" rx="2" />
                </g>
                <text x={canvasW - 14} y={canvasH - 4} fill="var(--accent)" font-size="8" text-anchor="end" opacity="0.7">{wetPct}%</text>
            </svg>
        </div>
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.room_size" value={Math.round(config.roomSize * 100)} defaultValue={50} min={0} max={100} step={1} unit="%" on:change={(e) => handleChange("roomSize", e.detail / 100)} />
        <AudioKnob label="audio.dampening" value={Math.round(config.dampening * 100)} defaultValue={50} min={0} max={100} step={1} unit="%" on:change={(e) => handleChange("dampening", e.detail / 100)} />
        <AudioKnob label="audio.wet" value={wetPct} defaultValue={25} min={0} max={100} step={1} unit="%" on:change={(e) => handleChange("wet", e.detail / 100)} />
    </div>
</div>

<style>
    .reverb-container {
        display: flex;
        flex-direction: column;
        gap: 8px;
        user-select: none;
    }

    .viz-wrap {
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        overflow: hidden;
        font-family: monospace;
    }

    .viz-svg-wrap {
        width: 100%;
    }

    .viz-svg {
        display: block;
    }

    .drag-handle.move {
        cursor: move;
    }

    .drag-handle.ns {
        cursor: ns-resize;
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
