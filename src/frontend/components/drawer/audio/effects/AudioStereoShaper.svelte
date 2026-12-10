<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import { type StereoShaperConfig, updateStereoShaperConfig } from "../../../../audio/effects/audioStereoShaper"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: StereoShaperConfig = { enabled: false, width: 100 }
    let unsubscribe: (() => void) | null = null

    onMount(() => {
        unsubscribe = subscribeEffect("stereoShaper", (c: StereoShaperConfig) => (config = { ...c }), channelId, effectId)
    })

    onDestroy(() => {
        unsubscribe?.()
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    let canvasW = 300
    const canvasH = 130
    let svgWrapEl: HTMLElement | null = null
    let isDragging = false

    function buildField(width: number, w: number) {
        const cx = w / 2
        const cy = canvasH / 2
        const maxR = (w / 2) * 0.42
        const spread = (width / 200) * maxR
        const rx = maxR * 0.55 + spread * 0.45
        const ry = canvasH * 0.36
        return { cx, cy, lx: cx - spread, rx2: cx + spread, rx, ry, leftHandleX: cx - spread - rx, rightHandleX: cx + spread + rx }
    }

    function handleMouseDown(e: MouseEvent) {
        if (e.button === 1) {
            e.preventDefault()
            updateStereoShaperConfig({ width: 100 }, channelId, effectId)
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
        const cx = (canvasW || 300) / 2
        const dist = Math.abs(e.clientX - svgWrapEl.getBoundingClientRect().left - cx)
        updateStereoShaperConfig({ width: Math.max(0, Math.min(200, Math.round((dist / (cx * 0.85)) * 200))) }, channelId, effectId)
    }

    $: f = buildField(config.width, canvasW)
    $: widthLabel = config.width === 0 ? "Mono" : config.width === 100 ? "Stereo" : `${config.width}%`
</script>

<div class="shaper-container" style="--accent: #52adad;">
    <div class="viz-wrap">
        <div
            class="viz-svg-wrap"
            bind:this={svgWrapEl}
            bind:clientWidth={canvasW}
            on:mousedown={handleMouseDown}
            on:dblclick={() => updateStereoShaperConfig({ width: 100 }, channelId, effectId)}
            role="presentation"
            title="Drag outward/inward to adjust width • Double-click or middle-click to reset"
        >
            <svg width={canvasW} height={canvasH} class="viz-svg">
                <ellipse cx={f.lx} cy={f.cy} rx={f.rx} ry={f.ry} fill="var(--accent)" fill-opacity="0.18" stroke="var(--accent)" stroke-width="1.5" stroke-opacity="0.6" />
                <ellipse cx={f.rx2} cy={f.cy} rx={f.rx} ry={f.ry} fill="var(--accent)" fill-opacity="0.18" stroke="var(--accent)" stroke-width="1.5" stroke-opacity="0.6" />

                <line x1={f.cx} y1="4" x2={f.cx} y2={canvasH - 4} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.3" stroke-dasharray="3,3" />

                <circle cx={f.leftHandleX} cy={f.cy} r={isDragging ? 9 : 7} fill="var(--accent)" opacity="0.22" />
                <circle cx={f.leftHandleX} cy={f.cy} r="4.5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />

                <circle cx={f.rightHandleX} cy={f.cy} r={isDragging ? 9 : 7} fill="var(--accent)" opacity="0.22" />
                <circle cx={f.rightHandleX} cy={f.cy} r="4.5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />

                <text x="10" y={f.cy + 4} fill="var(--accent)" font-size="11" opacity="0.7" font-weight="bold">L</text>
                <text x={canvasW - 16} y={f.cy + 4} fill="var(--accent)" font-size="11" opacity="0.7" font-weight="bold">R</text>
                <text x={f.cx} y={canvasH - 6} fill="var(--accent)" font-size="9" text-anchor="middle" opacity="0.85">{widthLabel}</text>
            </svg>
        </div>
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.width" value={config.width} defaultValue={100} min={0} max={200} step={1} unit="%" bipolar centerValue={100} on:change={(e) => updateStereoShaperConfig({ width: e.detail }, channelId, effectId)} />
    </div>
</div>

<style>
    .shaper-container {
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
        cursor: ew-resize;
    }

    .viz-svg {
        display: block;
    }

    .knob-rack {
        display: flex;
        justify-content: center;
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        padding: 8px;
    }
</style>
