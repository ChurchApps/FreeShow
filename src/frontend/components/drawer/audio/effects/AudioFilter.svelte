<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { subscribeEffect } from "../../../../audio/effects/audioEffectsHelpers"
    import { GAIN_FILTER_TYPES, updateFilterConfig, type FilterConfig, type FilterType } from "../../../../audio/effects/audioFilter"
    import AudioKnob from "./AudioKnob.svelte"

    export let effectId: string = ""
    export let channelId: string = ""

    let config: FilterConfig = { enabled: false, type: "lowpass", frequency: 1000, q: 1.0, gain: 0 }
    let unsubscribe: (() => void) | null = null

    onMount(() => {
        unsubscribe = subscribeEffect("filter", (c: FilterConfig) => (config = { ...c }), channelId, effectId)
    })

    onDestroy(() => {
        unsubscribe?.()
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })

    const filterTypes: { short: string; value: FilterType }[] = [
        { short: "LP", value: "lowpass" },
        { short: "HP", value: "highpass" },
        { short: "BP", value: "bandpass" },
        { short: "Notch", value: "notch" },
        { short: "Peak", value: "peaking" },
        { short: "L-Shelf", value: "lowshelf" },
        { short: "H-Shelf", value: "highshelf" }
    ]

    $: showGain = GAIN_FILTER_TYPES.includes(config.type)

    let canvasW = 300
    const canvasH = 150
    const F_MIN = 20
    const F_MAX = 20000
    const DB_MIN = -24
    const DB_MAX = 24
    let svgWrapEl: HTMLElement | null = null
    let isDragging = false

    const freqToX = (f: number, w: number) => (Math.log10(Math.max(F_MIN, Math.min(F_MAX, f || F_MIN)) / F_MIN) / Math.log10(F_MAX / F_MIN)) * (w || 300)
    const xToFreq = (x: number, w: number) => Math.round(F_MIN * Math.pow(F_MAX / F_MIN, Math.max(0, Math.min(1, x / (w || 300)))))
    const dbToY = (db: number) => canvasH - ((Math.max(DB_MIN, Math.min(DB_MAX, isNaN(db) ? 0 : db)) - DB_MIN) / (DB_MAX - DB_MIN)) * canvasH
    const yToDb = (y: number) => Math.round((DB_MIN + Math.max(0, Math.min(1, (canvasH - y) / canvasH)) * (DB_MAX - DB_MIN)) * 2) / 2
    const qToY = (q: number) => canvasH - (0.12 + (Math.log(Math.max(0.1, Math.min(30, q)) / 0.1) / Math.log(300)) * 0.76) * canvasH
    const yToQ = (y: number) => Math.round(0.1 * Math.pow(300, Math.max(0, Math.min(1, ((canvasH - y) / canvasH - 0.12) / 0.76))) * 10) / 10

    function buildResponsePath(type: FilterType, frequency: number, q: number, gain: number, w: number): string {
        const safeW = w || 300
        try {
            const ac = new OfflineAudioContext(1, 128, 48000)
            const node = ac.createBiquadFilter()
            node.type = type || "lowpass"
            node.frequency.value = Math.max(F_MIN, Math.min(F_MAX, frequency || 1000))
            node.Q.value = Math.max(0.0001, q || 1.0)
            node.gain.value = isNaN(gain) ? 0 : gain

            const N = 160
            const freqs = new Float32Array(N)
            for (let i = 0; i < N; i++) freqs[i] = F_MIN * Math.pow(F_MAX / F_MIN, i / (N - 1))
            const mag = new Float32Array(N)
            node.getFrequencyResponse(freqs, mag, new Float32Array(N))

            return Array.from(mag)
                .map((m, i) => `${i === 0 ? "M" : "L"} ${((i / (N - 1)) * safeW).toFixed(1)},${dbToY(20 * Math.log10(Math.max(0.00001, m || 0.00001))).toFixed(1)}`)
                .join(" ")
        } catch {
            return `M 0,${canvasH / 2} L ${safeW},${canvasH / 2}`
        }
    }

    function handleMouseDown(e: MouseEvent) {
        if (e.button === 1) {
            e.preventDefault()
            updateFilterConfig({ frequency: 1000, q: 1.0, gain: 0 }, channelId, effectId)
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
        const freq = xToFreq(e.clientX - rect.left, canvasW)
        const y = e.clientY - rect.top
        updateFilterConfig(showGain ? { frequency: freq, gain: yToDb(y) } : { frequency: freq, q: yToQ(y) }, channelId, effectId)
    }

    function handleWheel(e: WheelEvent) {
        e.preventDefault()
        updateFilterConfig({ q: Math.max(0.1, Math.min(30, +(config.q + (e.deltaY < 0 ? 0.25 : -0.25)).toFixed(1))) }, channelId, effectId)
    }

    $: responsePath = buildResponsePath(config.type, config.frequency, config.q, config.gain, canvasW)
    $: zeroY = dbToY(0)
    $: fillPath = `${responsePath} L ${canvasW},${zeroY} L 0,${zeroY} Z`
    $: freqX = freqToX(config.frequency, canvasW)
    $: handleY = showGain ? dbToY(config.gain) : qToY(config.q)
    $: freqText = config.frequency >= 1000 ? `${(config.frequency / 1000).toFixed(1)}kHz` : `${Math.round(config.frequency)}Hz`
</script>

<div class="filter-container" style="--accent: #52ad7a;">
    <div class="viz-wrap" class:dragging={isDragging}>
        <div
            class="viz-svg-wrap"
            bind:this={svgWrapEl}
            bind:clientWidth={canvasW}
            on:mousedown={handleMouseDown}
            on:wheel={handleWheel}
            role="presentation"
            title="Drag for frequency & {showGain ? 'gain' : 'Q'} • Scroll for Q • Middle-click to reset"
        >
            <svg width={canvasW} height={canvasH} class="viz-svg">
                {#each [-24, -12, 0, 12, 24] as db}
                    <line x1="0" y1={dbToY(db)} x2={canvasW} y2={dbToY(db)} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                {/each}
                {#each [100, 1000, 10000] as f}
                    <line x1={freqToX(f, canvasW)} y1="0" x2={freqToX(f, canvasW)} y2={canvasH} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.2" />
                    <text x={freqToX(f, canvasW) + 2} y={canvasH - 3} fill="var(--text)" font-size="8" opacity="0.35">{f >= 1000 ? `${f / 1000}k` : f}</text>
                {/each}

                <line x1="0" y1={zeroY} x2={canvasW} y2={zeroY} stroke="var(--primary-lighter)" stroke-width="1" opacity="0.45" stroke-dasharray="4,4" />
                <path d={fillPath} fill="var(--accent)" opacity="0.14" />
                <path d={responsePath} fill="none" stroke="var(--accent)" stroke-width="2" opacity="0.95" />

                <line x1={freqX} y1="0" x2={freqX} y2={canvasH} stroke="var(--accent)" stroke-width="1" opacity="0.45" stroke-dasharray="3,3" />
                <text x={Math.min(canvasW - 95, freqX + 6)} y="12" fill="var(--accent)" font-size="9" opacity="0.9">
                    {freqText} • Q:{config.q.toFixed(1)}{showGain ? ` • ${config.gain > 0 ? "+" : ""}${config.gain}dB` : ""}
                </text>

                <circle cx={freqX} cy={handleY} r={isDragging ? 11 : 9} fill="var(--accent)" opacity="0.22" />
                <circle cx={freqX} cy={handleY} r="5" fill="var(--primary-darker)" stroke="var(--accent)" stroke-width="2" />
            </svg>
        </div>
    </div>

    <div class="mode-bar">
        {#each filterTypes as opt}
            <button type="button" class="mode-btn" class:active={config.type === opt.value} on:click={() => updateFilterConfig({ type: opt.value }, channelId, effectId)}>
                {opt.short}
            </button>
        {/each}
    </div>

    <div class="knob-rack">
        <AudioKnob label="audio.frequency" value={config.frequency} defaultValue={1000} min={20} max={20000} step={1} logarithmic formatValue={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`)} on:change={(e) => updateFilterConfig({ frequency: e.detail }, channelId, effectId)} />
        <AudioKnob label="audio.q_factor" value={config.q} defaultValue={1.0} min={0.1} max={30} step={0.1} maxDecimals={1} logarithmic on:change={(e) => updateFilterConfig({ q: e.detail }, channelId, effectId)} />
        {#if showGain}
            <AudioKnob label="audio.gain" value={config.gain} defaultValue={0} min={-24} max={24} step={0.5} maxDecimals={1} unit="dB" bipolar centerValue={0} on:change={(e) => updateFilterConfig({ gain: e.detail }, channelId, effectId)} />
        {/if}
    </div>
</div>

<style>
    .filter-container {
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
        cursor: crosshair;
    }

    .viz-wrap.dragging .viz-svg-wrap {
        cursor: grabbing;
    }

    .viz-svg {
        display: block;
    }

    .mode-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        background: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 4px;
        padding: 4px;
    }

    .mode-btn {
        flex: 1;
        min-width: 42px;
        background: transparent;
        border: 1px solid transparent;
        border-radius: 3px;
        color: var(--text);
        opacity: 0.6;
        font-family: monospace;
        font-size: 10px;
        font-weight: 600;
        padding: 4px 6px;
        cursor: pointer;
    }

    .mode-btn:hover {
        opacity: 0.9;
        background: rgba(255, 255, 255, 0.05);
    }

    .mode-btn.active {
        opacity: 1;
        color: var(--accent);
        background: color-mix(in srgb, var(--accent) 16%, transparent);
        border-color: var(--accent);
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
