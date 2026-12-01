<script lang="ts">
    import { createEventDispatcher, onDestroy } from "svelte"
    import { translateText } from "../../../../utils/language"

    export let label: string = ""
    export let value: number = 0
    export let defaultValue: number | null = null
    export let min: number = 0
    export let max: number = 100
    export let step: number = 1
    export let unit: string = ""
    export let maxDecimals: number = 0
    export let size: number = 52
    export let logarithmic: boolean = false
    export let bipolar: boolean = false
    export let centerValue: number | null = null
    export let formatValue: ((val: number) => string) | null = null

    const dispatch = createEventDispatcher<{ change: number }>()

    const START_ANGLE = -135
    const TOTAL_ANGLE = 270
    const CX = 32
    const CY = 32
    const ARC_R = 26

    let isDragging = false
    let isEditing = false
    let editText = ""
    let inputEl: HTMLInputElement | null = null
    let startY = 0
    let startNorm = 0

    $: safeMin = logarithmic ? Math.max(0.0001, min) : min
    $: safeMax = Math.max(safeMin + 0.0001, max)
    $: clampedValue = Math.max(safeMin, Math.min(safeMax, Number(value) || 0))
    $: norm = valueToNorm(clampedValue)
    $: angle = START_ANGLE + norm * TOTAL_ANGLE

    function valueToNorm(v: number): number {
        const c = Math.max(safeMin, Math.min(safeMax, v))
        return logarithmic ? Math.log(c / safeMin) / Math.log(safeMax / safeMin) : (c - safeMin) / (safeMax - safeMin)
    }

    function normToValue(n: number): number {
        const c = Math.max(0, Math.min(1, n))
        let raw = logarithmic ? safeMin * Math.pow(safeMax / safeMin, c) : safeMin + c * (safeMax - safeMin)
        if (step > 0) raw = Math.round(raw / step) * step
        const factor = Math.pow(10, maxDecimals)
        return Math.max(safeMin, Math.min(safeMax, Math.round(raw * factor) / factor))
    }

    function polar(r: number, deg: number) {
        const rad = ((deg - 90) * Math.PI) / 180
        return { x: CX + r * Math.cos(rad), y: CY + r * Math.sin(rad) }
    }

    function arcPath(a1: number, a2: number): string {
        if (Math.abs(a2 - a1) < 0.01) return ""
        const from = Math.min(a1, a2)
        const to = Math.max(a1, a2)
        const s = polar(ARC_R, from)
        const e = polar(ARC_R, to)
        return `M ${s.x.toFixed(1)} ${s.y.toFixed(1)} A ${ARC_R} ${ARC_R} 0 ${to - from <= 180 ? 0 : 1} 1 ${e.x.toFixed(1)} ${e.y.toFixed(1)}`
    }

    const bgArc = arcPath(START_ANGLE, START_ANGLE + TOTAL_ANGLE)
    const ticks = Array.from({ length: 11 }, (_, i) => {
        const a = START_ANGLE + (i / 10) * TOTAL_ANGLE
        return { p1: polar(28.5, a), p2: polar(31, a), major: i === 0 || i === 5 || i === 10 }
    })

    $: originAngle = bipolar ? START_ANGLE + valueToNorm(centerValue ?? (safeMin + safeMax) / 2) * TOTAL_ANGLE : START_ANGLE
    $: activeArc = arcPath(originAngle, angle)
    $: displayValue = formatValue ? formatValue(clampedValue) : `${Number(clampedValue.toFixed(maxDecimals))}${unit ? ` ${unit}` : ""}`
    $: translatedLabel = label ? translateText(label) : ""

    function emit(next: number) {
        if (next !== clampedValue) dispatch("change", next)
    }

    function handleMouseDown(e: MouseEvent) {
        if (e.button === 1) {
            e.preventDefault()
            reset()
            return
        }
        if (e.button !== 0) return
        e.preventDefault()
        isDragging = true
        startY = e.clientY
        startNorm = norm
        document.addEventListener("mousemove", handleMouseMove)
        document.addEventListener("mouseup", handleMouseUp)
    }

    function handleMouseMove(e: MouseEvent) {
        if (!isDragging) return
        const sensitivity = e.shiftKey ? 500 : 150
        emit(normToValue(startNorm + (startY - e.clientY) / sensitivity))
    }

    function handleMouseUp() {
        isDragging = false
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    }

    function handleWheel(e: WheelEvent) {
        e.preventDefault()
        const dir = e.deltaY < 0 ? 1 : -1
        emit(normToValue(norm + dir * (e.shiftKey ? 0.005 : 0.025)))
    }

    function reset() {
        if (defaultValue !== null) emit(defaultValue)
    }

    function startEdit() {
        isEditing = true
        editText = String(Number(clampedValue.toFixed(maxDecimals)))
        setTimeout(() => {
            inputEl?.focus()
            inputEl?.select()
        }, 0)
    }

    function commitEdit() {
        if (!isEditing) return
        isEditing = false
        const parsed = parseFloat(editText.replace(",", "."))
        if (!isNaN(parsed)) {
            const factor = Math.pow(10, maxDecimals)
            emit(Math.max(safeMin, Math.min(safeMax, Math.round(parsed * factor) / factor)))
        }
    }

    onDestroy(() => {
        document.removeEventListener("mousemove", handleMouseMove)
        document.removeEventListener("mouseup", handleMouseUp)
    })
</script>

<div class="knob-unit" class:dragging={isDragging}>
    {#if translatedLabel}
        <span class="knob-label" title={translatedLabel}>{translatedLabel}</span>
    {/if}

    <div
        class="knob-dial"
        style="width: {size}px; height: {size}px;"
        role="slider"
        tabindex="0"
        aria-label={translatedLabel}
        aria-valuemin={safeMin}
        aria-valuemax={safeMax}
        aria-valuenow={clampedValue}
        title="{translatedLabel}: {displayValue} (Drag up/down • Shift for fine • Double-click to reset)"
        on:mousedown={handleMouseDown}
        on:dblclick={reset}
        on:wheel={handleWheel}
    >
        <svg viewBox="0 0 64 64" width={size} height={size} class="knob-svg">
            <defs>
                <radialGradient id="knobCapGrad" cx="38%" cy="32%" r="68%">
                    <stop offset="0%" stop-color="#3e424c" />
                    <stop offset="55%" stop-color="#22252c" />
                    <stop offset="100%" stop-color="#14161b" />
                </radialGradient>
                <linearGradient id="knobBevelGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stop-color="rgba(255,255,255,0.22)" />
                    <stop offset="50%" stop-color="rgba(255,255,255,0.04)" />
                    <stop offset="100%" stop-color="rgba(0,0,0,0.5)" />
                </linearGradient>
            </defs>

            {#each ticks as t}
                <line x1={t.p1.x} y1={t.p1.y} x2={t.p2.x} y2={t.p2.y} stroke="var(--text)" stroke-width={t.major ? "1.3" : "0.8"} opacity={t.major ? "0.45" : "0.2"} stroke-linecap="round" />
            {/each}

            <path d={bgArc} fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="3" stroke-linecap="round" />
            {#if activeArc}
                <path d={activeArc} fill="none" stroke="var(--accent, var(--secondary))" stroke-width="3" stroke-linecap="round" class="active-arc" />
            {/if}

            <circle cx={CX} cy={CY + 1.5} r="20.5" fill="rgba(0,0,0,0.45)" />
            <circle cx={CX} cy={CY} r="20" fill="#181a20" stroke="url(#knobBevelGrad)" stroke-width="1.5" />
            <circle cx={CX} cy={CY} r="17.5" fill="url(#knobCapGrad)" stroke="rgba(255,255,255,0.06)" stroke-width="0.75" />

            <g transform="rotate({angle} {CX} {CY})">
                <line x1={CX} y1={CY - 16} x2={CX} y2={CY - 7.5} stroke="var(--accent, #ffffff)" stroke-width="2.4" stroke-linecap="round" class="pointer-line" />
                <circle cx={CX} cy={CY - 15.2} r="1.1" fill="#ffffff" opacity="0.85" />
            </g>
        </svg>
    </div>

    {#if isEditing}
        <input
            bind:this={inputEl}
            bind:value={editText}
            class="knob-input"
            type="text"
            on:blur={commitEdit}
            on:keydown={(e) => {
                if (e.key === "Enter") commitEdit()
                else if (e.key === "Escape") isEditing = false
            }}
        />
    {:else}
        <button type="button" class="knob-value" on:click={startEdit} title="Click to type exact value">
            {displayValue}
        </button>
    {/if}
</div>

<style>
    .knob-unit {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
        min-width: 64px;
        user-select: none;
    }

    .knob-label {
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--text);
        opacity: 0.65;
        max-width: 80px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        text-align: center;
    }

    .knob-dial {
        cursor: ns-resize;
        border-radius: 50%;
        outline: none;
    }

    .knob-svg {
        display: block;
        overflow: visible;
    }

    .knob-unit:hover .active-arc,
    .knob-unit.dragging .active-arc {
        filter: drop-shadow(0 0 3px var(--accent, var(--secondary)));
    }

    .knob-value {
        background: var(--primary-darker);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 3px;
        padding: 1px 6px;
        min-width: 50px;
        font-family: monospace;
        font-size: 11px;
        color: var(--text);
        opacity: 0.85;
        text-align: center;
        cursor: text;
    }

    .knob-value:hover {
        border-color: var(--accent, var(--secondary));
        opacity: 1;
    }

    .knob-input {
        width: 54px;
        background: var(--primary-darkest, #111);
        border: 1px solid var(--accent, var(--secondary));
        border-radius: 3px;
        padding: 1px 4px;
        font-family: monospace;
        font-size: 11px;
        color: var(--text);
        text-align: center;
        outline: none;
    }
</style>
