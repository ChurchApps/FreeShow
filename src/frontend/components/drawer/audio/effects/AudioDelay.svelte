<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { type DelayConfig, updateDelayConfig } from "../../../../audio/effects/audioDelay"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: DelayConfig = { enabled: false, delayTime: 0.5, feedback: 0.3, wet: 0.3 }
    let unsubscribe: (() => void) | null = null

    onMount(() => {
        unsubscribe = subscribeEffect("delay", (c: DelayConfig) => (config = { ...c }), channelId, effectId)
    })

    onDestroy(() => {
        unsubscribe?.()
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    const handleChange = (key: keyof DelayConfig, raw: number) => updateDelayConfig({ [key]: raw }, channelId, effectId)

    let canvasW = 200
    const canvasH = 115
    const WINDOW_SEC = 2
    let svgWrapEl: HTMLElement | null = null
    let dragMode: "tap1" | "feedback" | null = null

    function buildEchoBars(delayTime: number, feedback: number, wet: number, w: number) {
        const bars = [{ x: 4, h: (canvasH - 12) * 0.9, opacity: 1 - wet * 0.2 }]
        let amp = wet
        for (let i = 1; i <= 8; i++) {
            const t = delayTime * i
            if (t > WINDOW_SEC || amp < 0.01) break
            bars.push({ x: (t / WINDOW_SEC) * w, h: (canvasH - 12) * Math.min(1, amp), opacity: 0.85 })
            amp *= feedback
        }
        return bars
    }

    function startDrag(mode: "tap1" | "feedback", e: MouseEvent) {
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
        const ampNorm = Math.max(0, Math.min(1, (canvasH - 4 - (e.clientY - rect.top)) / (canvasH - 12)))

        if (dragMode === "tap1") {
            const delayTime = Math.max(0.01, Math.min(2, Math.round((x / (canvasW || 200)) * WINDOW_SEC * 1000) / 1000))
            updateDelayConfig({ delayTime, wet: Math.round(ampNorm * 100) / 100 }, channelId, effectId)
        } else {
            const ratio = config.wet > 0.02 ? ampNorm / config.wet : ampNorm
            handleChange("feedback", Math.max(0, Math.min(0.95, Math.round(ratio * 100) / 100)))
        }
    }

    function handleWheel(e: WheelEvent) {
        e.preventDefault()
        handleChange("feedback", Math.max(0, Math.min(0.95, Math.round((config.feedback + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100)))
    }

    $: echoBars = buildEchoBars(config.delayTime, config.feedback, config.wet, canvasW)
    $: tap1X = (config.delayTime / WINDOW_SEC) * canvasW
    $: tap1Y = canvasH - 4 - (canvasH - 12) * Math.min(1, config.wet)
    $: tap2Bar = echoBars.length > 2 ? echoBars[2] : null
    $: delayMs = Math.round(config.delayTime * 1000)
</script>

<div class="delay-container" style="--accent: #5273ad;">
    <div class="viz-wrap">
        <div class="viz-svg-wrap" bind:this={svgWrapEl} bind:clientWidth={canvasW} on:wheel={handleWheel} title="Drag first tap for delay & wet • Drag second tap or scroll for feedback">
            <svg width={canvasW} height={canvasH} class="viz-svg">
                {#each [0, 0.5, 1, 1.5, 2] as sec}
                    <line x1={(sec / 2) * canvasW} y1="0" x2={(sec / 2) * canvasW} y2={canvasH} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <text x={(sec / 2) * canvasW + 2} y={canvasH - 3} fill="var(--text)" font-size="8" opacity="0.35">{sec}s</text>
                {/each}

                {#each echoBars as bar, i}
                    <rect x={bar.x - 3} y={canvasH - bar.h - 4} width="6" height={bar.h} fill="var(--accent)" opacity={bar.opacity * (i === 0 ? 0.9 : 0.7)} rx="2" />
                {/each}

                <g class="drag-handle move" on:mousedown={(e) => startDrag("tap1", e)} role="presentation">
                    <circle cx={tap1X} cy={tap1Y} r={dragMode === "tap1" ? 11 : 9} fill="var(--accent)" opacity="0.22" />
                    <circle cx={tap1X} cy={tap1Y} r="5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
                </g>

                {#if tap2Bar}
                    <g class="drag-handle ns" on:mousedown={(e) => startDrag("feedback", e)} role="presentation">
                        <circle cx={tap2Bar.x} cy={canvasH - tap2Bar.h - 4} r={dragMode === "feedback" ? 9 : 7} fill="var(--accent)" opacity="0.18" />
                        <circle cx={tap2Bar.x} cy={canvasH - tap2Bar.h - 4} r="4" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="1.5" />
                    </g>
                {/if}

                <text x={canvasW - 4} y="12" fill="var(--accent)" font-size="9" text-anchor="end" opacity="0.85">{delayMs}ms</text>
            </svg>
        </div>
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.delay" value={delayMs} defaultValue={500} min={10} max={2000} step={1} unit="ms" on:change={(e) => handleChange("delayTime", e.detail / 1000)} />
        <AudioKnob label="audio.feedback" value={Math.round(config.feedback * 100)} defaultValue={30} min={0} max={95} step={1} unit="%" on:change={(e) => handleChange("feedback", e.detail / 100)} />
        <AudioKnob label="audio.wet" value={Math.round(config.wet * 100)} defaultValue={30} min={0} max={100} step={1} unit="%" on:change={(e) => handleChange("wet", e.detail / 100)} />
    </div>
</div>

<style>
    .delay-container {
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
