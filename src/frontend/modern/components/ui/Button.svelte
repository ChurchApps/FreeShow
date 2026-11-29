<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import { dictionary } from "../../../stores"
    import { translateText } from "../../../utils/language"

    export let variant: "primary" | "secondary" | "ghost" | "outline" | "danger" = "secondary"
    export let size: "sm" | "md" | "icon" = "md"
    export let title = ""
    export let disabled = false
    export let active = false
    export let full = false

    const dispatch = createEventDispatcher()

    function click(e: MouseEvent) {
        if (disabled) return
        dispatch("click", e)
    }
</script>

<button type="button" class="ui-button {variant} {size} {$$props.class || ''}" class:active class:full {disabled} data-title={translateText(title, $dictionary)} on:click={click}>
    <slot />
</button>

<style>
    .ui-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;

        height: var(--ui-control);
        padding: 0 11px;

        font-family: inherit;
        font-size: var(--ui-fs-md);
        font-weight: var(--ui-weight);
        line-height: 1;
        letter-spacing: 0;
        white-space: nowrap;

        color: var(--ui-text);
        background: transparent;
        border: 1px solid transparent;
        border-radius: var(--ui-radius-sm);

        cursor: pointer;
        user-select: none;

        transition:
            background-color var(--ui-transition),
            border-color var(--ui-transition),
            color var(--ui-transition),
            box-shadow var(--ui-transition);
    }

    .ui-button.sm {
        height: var(--ui-control-sm);
        padding: 0 8px;
        gap: 5px;
        font-size: var(--ui-fs-sm);
    }

    .ui-button.icon {
        width: var(--ui-control);
        min-width: var(--ui-control);
        padding: 0;
    }

    .ui-button.full {
        width: 100%;
    }

    .ui-button:disabled {
        opacity: 0.4;
        pointer-events: none;
    }

    .ui-button:focus-visible {
        outline: none;
        box-shadow: 0 0 0 2px var(--ui-accent-border);
    }

    /* variants */

    .ui-button.primary {
        color: var(--ui-accent-text);
        background: var(--ui-accent);
    }
    .ui-button.primary:hover:not(:disabled) {
        filter: brightness(1.08);
    }

    .ui-button.secondary {
        background: var(--ui-panel-raised);
        border-color: var(--ui-border);
    }
    .ui-button.secondary:hover:not(:disabled) {
        background: color-mix(in srgb, var(--ui-text) 8%, var(--ui-panel-raised));
        border-color: var(--ui-border-strong);
    }

    .ui-button.outline {
        border-color: var(--ui-border-strong);
    }
    .ui-button.outline:hover:not(:disabled) {
        background: var(--ui-hover);
    }

    .ui-button.ghost:hover:not(:disabled) {
        background: var(--ui-hover);
    }

    .ui-button.danger {
        color: #fff;
        background: var(--ui-danger);
    }
    .ui-button.danger:hover:not(:disabled) {
        filter: brightness(1.08);
    }

    .ui-button.active {
        background: var(--ui-selection);
        color: var(--ui-text);
    }

    .ui-button :global(svg) {
        flex-shrink: 0;
    }
</style>
