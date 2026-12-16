<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../../../inputs/MaterialCheckbox.svelte"
    import StatusChip from "./StatusChip.svelte"
    import { translateText } from "../../../../utils/language"
    import { getAgendaItemIcon, getSongStatus } from "./status"
    import { getAgendaGroupImportableCount, getAgendaGroupState, isAgendaImportable, isAgendaItemCollapsed, isAgendaNote, isAgendaPlaceholder } from "./selection"
    import type { AgendaRow } from "./previewTypes"

    export let items: AgendaRow[] = []
    export let excluded: Set<number> = new Set()
    export let collapsed: Set<number> = new Set()
    export let iconHints: Record<number, string> = {}

    const dispatch = createEventDispatcher()

    function toggleCollapse(index: number) {
        dispatch("toggle-collapse", index)
    }
</script>

{#if items.length}
    <div class="agenda-toolbar">
        <p class="hint">{translateText("churchtools.import_hint")}</p>
        <div class="toolbar-actions">
            <MaterialButton variant="text" small on:click={() => dispatch("select-all", true)}>
                {translateText("actions.select_all")}
            </MaterialButton>
            <MaterialButton variant="text" small on:click={() => dispatch("select-all", false)}>
                {translateText("actions.deselect_all")}
            </MaterialButton>
        </div>
    </div>

    <div class="agenda-list">
        {#each items as item, index (item.index ?? index)}
            {#if item.type === "header"}
                {@const state = getAgendaGroupState(items, excluded, index)}
                {@const count = getAgendaGroupImportableCount(items, index)}
                {@const isCollapsed = collapsed.has(index)}
                <div class="agenda-item header" data-index={index}>
                    <button type="button" class="collapse-button" class:collapsed={isCollapsed} aria-expanded={!isCollapsed} aria-label={isCollapsed ? translateText("churchtools.agenda_expand") : translateText("churchtools.agenda_collapse")} title={isCollapsed ? translateText("churchtools.agenda_expand") : translateText("churchtools.agenda_collapse")} on:click={() => toggleCollapse(index)}>
                        <Icon id="arrow_down" size={0.9} white />
                    </button>
                    <MaterialCheckbox bare checked={state !== "none"} indeterminate={state === "partial"} disabled={count === 0} label="" ariaLabel={item.title || ""} title={item.title || ""} on:change={() => dispatch("toggle-group", index)} />
                    <Icon id="layout" size={1.1} white />
                    <span class="item-title">{item.title}</span>
                    <span class="item-count">{count}</span>
                </div>
            {:else if !isAgendaItemCollapsed(items, index, collapsed)}
                {@const placeholder = isAgendaPlaceholder(item)}
                {@const note = isAgendaNote(item)}
                {@const importable = isAgendaImportable(item)}
                {@const selected = !excluded.has(index) && importable}
                {@const status = item.type === "song" && item.song ? getSongStatus(item.song) : null}
                <div class="agenda-item {item.type}" class:excluded={!selected} class:skipped={!importable}>
                    <MaterialCheckbox bare checked={selected} disabled={!importable} label="" ariaLabel={item.title || ""} title={item.title || ""} on:change={() => dispatch("toggle-item", index)} />
                    <Icon id={iconHints[item.index ?? index] || getAgendaItemIcon(item)} size={1.05} white />
                    <span class="item-title">{item.title}</span>

                    {#if placeholder}
                        <StatusChip text={translateText("churchtools.agenda_placeholder")} tone="warning" icon="warning" title={translateText("churchtools.agenda_placeholder_tooltip")} />
                    {:else if note}
                        <StatusChip text={translateText("churchtools.agenda_note")} tone="warning" icon="info" />
                    {:else if status}
                        <StatusChip text={status.text} tone={status.tone} icon={status.icon} title={status.title} />
                    {:else if item.type === "song" && !item.song}
                        <StatusChip text={translateText("churchtools.agenda_song_unlinked")} tone="warning" icon="warning" title={translateText("churchtools.agenda_song_unlinked_tooltip")} />
                    {:else if item.bibleVerses?.length}
                        <StatusChip text={translateText("churchtools.agenda_bible")} tone="neutral" icon="scripture" />
                    {/if}
                </div>
            {/if}
        {/each}
    </div>
{:else}
    <div class="empty-state">
        <Icon id="list" size={2.2} white />
        <p>{translateText("churchtools.agenda_empty")}</p>
    </div>
{/if}

<style>
    .agenda-toolbar {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding-bottom: 4px;
    }

    .hint {
        margin: 0;
        font-size: 12.5px;
        line-height: 1.45;
        opacity: 0.62;
    }

    .toolbar-actions {
        display: inline-flex;
        gap: 2px;
        flex-shrink: 0;
    }

    .agenda-list {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .agenda-item {
        display: flex;
        align-items: center;
        gap: 9px;
        min-height: 38px;
        padding: 4px 8px;
        border-radius: 7px;
        font-size: 13.5px;
        transition:
            background-color 0.12s ease,
            opacity 0.12s ease;
    }

    .agenda-item:hover {
        background: var(--hover);
    }

    .agenda-item.header {
        margin-top: 6px;
        background: var(--primary-darker);
        font-weight: 600;
    }

    .agenda-item.header:first-child {
        margin-top: 0;
    }

    .agenda-item.song {
        padding-inline-start: 22px;
    }

    .agenda-item:not(.header) {
        padding-inline-start: 22px;
    }

    .agenda-item.excluded:not(.skipped) {
        opacity: 0.48;
    }

    .agenda-item.skipped {
        opacity: 0.6;
    }

    .agenda-item.excluded .item-title {
        text-decoration: line-through;
    }

    .agenda-item.skipped .item-title {
        font-style: italic;
    }

    .item-title {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .agenda-item.header .item-title {
        white-space: normal;
    }

    .item-count {
        flex-shrink: 0;
        min-width: 20px;
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--primary-lighter);
        color: var(--secondary-text);
        font-size: 11px;
        font-weight: 500;
        text-align: center;
        opacity: 0.75;
    }

    .collapse-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        width: 22px;
        height: 22px;
        padding: 0;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--secondary-text);
        cursor: pointer;
        transition: background-color 0.12s ease;
    }

    .collapse-button:hover {
        background: var(--hover);
    }

    .collapse-button :global(svg) {
        transition: transform 0.15s ease;
        transform: rotate(180deg);
    }

    .collapse-button.collapsed :global(svg) {
        transform: rotate(0deg);
    }

    .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 40px 20px;
        text-align: center;
        opacity: 0.65;
    }

    .empty-state p {
        margin: 0;
    }

    @media (max-width: 640px) {
        .agenda-item {
            align-items: flex-start;
            flex-wrap: wrap;
        }

        .item-title {
            white-space: normal;
        }
    }
</style>
