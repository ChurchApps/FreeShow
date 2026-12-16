<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import { translateText } from "../../../../utils/language"
    import Icon from "../../../helpers/Icon.svelte"
    import type { TabId, TabItem } from "./previewTypes"

    export let tabs: TabItem[] = []
    export let active: TabId

    const dispatch = createEventDispatcher()

    function select(id: TabId) {
        if (id === active) return
        dispatch("change", id)
    }

    function onKeyDown(event: KeyboardEvent) {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
        const tabList = event.currentTarget as HTMLElement
        const buttons = [...tabList.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
        if (!buttons.length) return

        const current = buttons.findIndex((button) => button.getAttribute("aria-selected") === "true")
        let next = current
        if (event.key === "Home") next = 0
        else if (event.key === "End") next = buttons.length - 1
        else if (event.key === "ArrowRight") next = (current + 1) % buttons.length
        else if (event.key === "ArrowLeft") next = (current - 1 + buttons.length) % buttons.length

        event.preventDefault()
        buttons[next]?.focus()
        buttons[next]?.click()
    }
</script>

<div class="tab-bar" role="tablist" tabindex="-1" aria-label={translateText("churchtools.import_preview")} on:keydown={onKeyDown}>
    {#each tabs as tab (tab.id)}
        <button type="button" class="tab" class:active={tab.id === active} role="tab" id={`churchtools-tab-${tab.id}`} aria-selected={tab.id === active} aria-controls={`churchtools-tabpanel-${tab.id}`} tabindex={tab.id === active ? 0 : -1} data-title={tab.title || tab.label} on:click={() => select(tab.id)}>
            <span class="tab-label">{tab.label}{tab.count && tab.count > 0 ? ` (${tab.count})` : ""}</span>
            {#if tab.tone}
                <span class="tab-alert {tab.tone}" title={tab.title || ""}>
                    <Icon id="warning" size={0.7} white />
                </span>
            {/if}
        </button>
    {/each}
</div>

<style>
    .tab-bar {
        display: flex;
        align-items: stretch;
        flex: none;
        gap: 2px;
        padding: 0 8px;
        overflow-x: auto;
        overflow-y: hidden;
        background: var(--primary);
        border-bottom: 1px solid var(--primary-lighter);
        scrollbar-width: none;
    }

    .tab-bar::-webkit-scrollbar {
        display: none;
    }

    .tab {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex: 0 0 auto;
        min-height: 40px;
        padding: 0 10px;
        border: none;
        border-bottom: 2px solid transparent;
        border-radius: 0;
        background: transparent;
        color: var(--secondary-text);
        opacity: 0.62;
        font-family: inherit;
        font-size: 13px;
        font-weight: 500;
        white-space: nowrap;
        cursor: pointer;
        transition:
            background-color 0.15s ease,
            opacity 0.15s ease,
            border-color 0.15s ease;
    }

    .tab:hover {
        background: var(--hover);
        opacity: 0.9;
    }

    .tab.active {
        opacity: 1;
        border-bottom-color: var(--secondary);
        color: var(--secondary-text);
    }

    .tab:focus-visible {
        outline: 2px solid var(--secondary);
        outline-offset: -2px;
    }

    .tab-alert {
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
    }

    .tab-alert.warning {
        color: var(--warning);
    }

    .tab-alert.error {
        color: var(--error);
    }
</style>
