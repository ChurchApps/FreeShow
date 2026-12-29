<script lang="ts">
    import { createEventDispatcher, type Snippet } from "svelte"
    import { translateText } from "../../utils/language"
    import { elementEvents } from "../../utils/sharedEvents"
    import Icon from "../helpers/Icon.svelte"
    import { dictionary } from "../../stores"

    interface Props {
        variant?: "contained" | "outlined" | "text"
        title?: string
        info?: string
        icon?: string
        iconSize?: number
        white?: boolean
        isActive?: boolean
        showOutline?: boolean
        showHighlight?: boolean
        disabled?: boolean
        gradient?: boolean
        small?: boolean
        tab?: boolean
        red?: boolean
        id?: string | number
        class?: string
        style?: string
        children?: Snippet
        [key: string]: any
    }
    let { variant = "text", title = "", info = "", icon = "", iconSize = 1, white = false, isActive = false, showOutline = false, showHighlight = false, disabled = false, gradient = false, small = false, tab = false, red = false, id, class: className = "", style = "", children, "data-testid": testId }: Props = $props()
    let button: HTMLButtonElement

    // automatically do white icon if no content
    const isWhite = $derived(white || !children)

    let ripples: { x: number; y: number; size: number; id: number }[] = $state.raw([])

    let dispatch = createEventDispatcher()
    function click(e, double = false) {
        if (e.target?.closest(".edit")) return
        if (e.target?.closest("button") !== button) return

        const ctrl = e.ctrlKey || e.metaKey
        const shift = e.shiftKey
        const alt = e.altKey
        const doubleClick = e.detail === 2
        const target = e.target

        // defocus button to avoid accidental space/enter presses
        if (document.activeElement?.tagName === "BUTTON") {
            ;(document.activeElement as HTMLElement)?.blur()
        }

        dispatch(double ? "dblclick" : "click", { ctrl, shift, alt, doubleClick, target })
    }

    function dblclick(e: any) {
        click(e, true)
    }

    function triggerRipple(e) {
        if (disabled) return
        if (e.target?.closest(".edit")) return
        if (e.target?.closest("button") !== button) return

        const rect = button.getBoundingClientRect()
        const size = Math.max(rect.width, rect.height)
        const x = (e.clientX ?? rect.width / 2) - rect.left - size / 2
        const y = (e.clientY ?? rect.height / 2) - rect.top - size / 2

        const ripple = {
            x,
            y,
            size,
            id: Date.now() + Math.random()
        }

        ripples = [...ripples, ripple]
    }

    function handleKey(e) {
        if (disabled) return
        if (e.target?.closest("button") !== button) return

        if (e.key === "Enter" || e.key === " ") {
            click(e)
        }
    }

    function handleAnimationEnd(id) {
        ripples = ripples.filter((r) => r.id !== id)
    }
</script>

<button
    id={id?.toString()}
    data-testid={testId}
    bind:this={button}
    class="{variant} {className || ''}"
    tabindex={disabled ? -1 : 0}
    aria-disabled={disabled}
    data-title={translateText(title, $dictionary)}
    class:isActive
    class:showOutline
    class:showHighlight
    class:white={isWhite}
    class:small
    class:tab
    class:red
    {disabled}
    style="
    background: {variant === 'contained' ? (gradient ? 'linear-gradient(160deg, #8000f0 0%, #9000f0 10%, #b300f0 30%, #d100db 50%, #f0008c 100%)' : 'var(--secondary)') : variant === 'outlined' ? 'var(--primary-darkest)' : 'transparent'};
    color: {variant === 'contained' ? 'var(--secondary-text)' : 'var(--text)'};
    border-color: {isWhite ? 'rgb(255 255 255 / 0.08)' : variant === 'outlined' ? 'var(--primary-lighter)' : 'transparent'};
    {style || ''}
  "
    use:elementEvents={{ mousedown: triggerRipple, keydown: handleKey, click, dblclick }}
>
    {#if icon}
        <Icon id={icon} size={iconSize} white={isWhite || isActive || variant === "contained"} />
    {/if}

    {@render children?.()}

    {#if info || showHighlight || ripples.length}
        {#if info}
            <span class="info">{info}</span>
        {/if}

        {#if showHighlight}
            <div class="highlight" class:active={isActive}></div>
        {/if}

        {#each ripples as { x, y, size, id } (id)}
            <span class="ripple" style="top: {y}px; left: {x}px; width: {size}px; height: {size}px;" on:animationend={() => handleAnimationEnd(id)} />
        {/each}
    {/if}
</button>

<style>
    button {
        position: relative;
        overflow: hidden;
        outline: none;
        border: none;
        padding: 0.75rem 1.25rem;
        /* font-size: 1.05rem; */
        font-size: 0.9em;
        font-weight: 500;
        font-family: inherit;
        border-radius: 4px;
        cursor: pointer;
        transition:
            opacity 0.4s ease,
            box-shadow 0.2s ease,
            background 0.2s ease,
            border 0.1s ease;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        user-select: none;
        appearance: none;

        gap: 8px;
        white-space: nowrap;

        min-height: 25px;
    }
    button.small {
        padding: 0.25rem 1.25rem;
        font-size: 0.9em;
    }

    /* highlight */
    button.showHighlight {
        padding-bottom: 0.9rem;
    }
    .highlight {
        position: absolute;
        bottom: 5px;
        left: 50%;
        transform: translateX(-50%);

        height: 2px;
        width: 50%;

        background-color: var(--primary-lighter);
        transition: 0.2s background-color ease;
    }
    .highlight.active {
        background-color: var(--secondary);

        box-shadow: 0 0 3px rgb(255 255 255 / 0.2);
    }

    button.isActive:not(.showHighlight) {
        background-color: var(--primary-darkest) !important;
        /* background-color: var(--primary-lighter) !important; */
        border-bottom: 2px solid var(--secondary) !important;
        cursor: default;
    }

    button.tab.isActive {
        border: none !important;
        border-left: 4px solid var(--secondary) !important;
    }
    button.tab:not(.outlined) {
        border-left: 4px solid var(--primary-darker);
        border-radius: 0;

        justify-content: space-between;
    }

    button.showOutline {
        --outline-color: var(--secondary);
        outline: 2px solid var(--outline-color);
        outline-offset: -2px;
    }

    button:not(.contained):not(.isActive):not(:disabled):hover {
        background: rgba(255, 255, 255, 0.01) !important;
    }
    button:not(.contained):not(.isActive):not(:disabled):active {
        background: rgba(255, 255, 255, 0.04) !important;
    }
    button:not(.contained):not(.isActive):not(:disabled):active:hover {
        background: rgba(255, 255, 255, 0.06) !important;
    }
    button.contained:not(:disabled):hover {
        filter: brightness(1.05);
    }
    button.contained:not(:disabled):active {
        filter: brightness(1.09);
    }
    button.contained:not(:disabled):active:hover {
        filter: brightness(1.13);
    }

    button.contained {
        color: var(--secondary-text);
        filter: saturate(0.8);
    }

    button.outlined {
        background: transparent;
        border: 1px solid currentColor;
    }

    button.text {
        background: transparent;
        color: inherit;
    }

    button:disabled {
        opacity: 0.5;
        pointer-events: none;
    }

    button.contained:disabled {
        background: var(--primary-lighter) !important;
    }
    button:not(.white).outlined:disabled {
        /* border-color: var(--primary-darkest) !important; */
        /* border-color: var(--text) !important; */
        color: var(--text) !important;
    }
    button:not(.white).outlined:disabled :global(svg) {
        fill: var(--text) !important;
    }

    button:hover:not(:disabled) {
        box-shadow: 0px 3px 6px rgba(0, 0, 0, 0.2);
    }

    button:focus-visible:not(:disabled) {
        outline: 2px solid var(--secondary);
        outline-offset: 2px;
    }

    button.white :global(svg) {
        fill: currentColor;
    }

    .ripple {
        position: absolute;
        border-radius: 50%;
        background-color: rgba(255, 255, 255, 0.25);
        transform: scale(0);
        animation: ripple 600ms ease-out forwards;
        pointer-events: none;
        will-change: transform, opacity;
    }

    @keyframes ripple {
        to {
            transform: scale(2.5);
            opacity: 0;
        }
    }

    .info {
        opacity: 0.7;
        font-size: 0.9em;
        margin-inline-start: 2px;
        font-weight: normal;
    }

    /* red */

    button.red:not(:disabled) {
        background-color: var(--red) !important;
    }
    button.red:not(.contained):not(.isActive):not(:disabled):hover {
        background: rgba(255, 0, 0, 0.2) !important;
    }
    button.red:not(.contained):not(.isActive):not(:disabled):active {
        background: rgba(255, 0, 0, 0.3) !important;
    }
    button.red:not(.contained):not(.isActive):not(:disabled):active:hover {
        background: rgba(255, 0, 0, 0.35) !important;
    }
</style>
