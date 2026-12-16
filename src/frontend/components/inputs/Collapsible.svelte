<script lang="ts">
    import { onMount } from "svelte"
    import Icon from "../helpers/Icon.svelte"

    export let label = ""
    export let title = ""
    export let subtitle = ""
    export let icon = ""
    export let open = false
    export let defaultOpen = false

    function toggle() {
        open = !open
    }

    onMount(() => {
        if (defaultOpen) open = true
    })
</script>

<div class="collapsible">
    <button class="collapsible-header" on:click={toggle} aria-expanded={open} type="button">
        {#if icon}
            <span class="collapsible-icon"><Icon id={icon} size={1} /></span>
        {/if}
        <span class="collapsible-title">
            <span class="collapsible-label">{title || label}</span>
            {#if subtitle}
                <span class="collapsible-subtitle">{subtitle}</span>
            {/if}
        </span>
        <span class="collapsible-chevron" class:rotated={open}>
            <Icon id="arrow_down" size={0.9} />
        </span>
    </button>

    <div class="collapsible-content-wrapper" class:open>
        <div class="collapsible-content">
            <slot></slot>
        </div>
    </div>
</div>

<style>
    .collapsible {
        border: 1px solid var(--border);
        border-radius: 8px;
        overflow: hidden;
        background: var(--primary);
    }

    .collapsible-header {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 12px 16px;
        background: transparent;
        border: none;
        cursor: pointer;
        text-align: left;
        color: var(--text);
        font-size: 0.95em;
        font-weight: 500;
        font-family: inherit;
    }

    .collapsible-header:hover {
        background: var(--hover);
    }

    .collapsible-header:focus-visible {
        outline: 2px solid var(--secondary);
        outline-offset: -2px;
    }

    .collapsible-icon,
    .collapsible-chevron {
        display: inline-flex;
        flex-shrink: 0;
        align-items: center;
    }

    .collapsible-icon {
        color: var(--secondary);
    }

    .collapsible-title {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex: 1;
        min-width: 0;
    }

    .collapsible-label {
        min-width: 0;
    }

    .collapsible-subtitle {
        font-size: 0.8em;
        font-weight: 400;
        opacity: 0.65;
        background: var(--primary-lightest);
        padding: 2px 8px;
        border-radius: 12px;
        white-space: nowrap;
    }

    .collapsible-chevron {
        color: var(--secondary-text);
        transition: transform 0.2s ease;
    }

    .collapsible-chevron.rotated {
        transform: rotate(180deg);
    }

    .collapsible-content-wrapper {
        display: grid;
        grid-template-rows: 0fr;
        transition: grid-template-rows 0.25s ease-out;
    }

    .collapsible-content-wrapper.open {
        grid-template-rows: 1fr;
    }

    .collapsible-content {
        overflow: hidden;
        min-height: 0;
        padding: 0 16px;
        transition: padding-bottom 0.25s ease-out;
    }

    .collapsible-content-wrapper.open .collapsible-content {
        padding-bottom: 16px;
    }
</style>
