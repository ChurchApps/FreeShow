<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../../../inputs/MaterialCheckbox.svelte"
    import { translateText } from "../../../../utils/language"

    export let verses: string[] = []
    export let selected: Record<string, boolean> = {}

    const dispatch = createEventDispatcher()

    function isSelected(verse: string, index: number): boolean {
        return selected[`${index}-${verse}`] !== false
    }
</script>

{#if verses.length}
    <p class="hint">{translateText("churchtools.bible_hint")}</p>
    <div class="verse-list">
        {#each verses as verse, index (verse)}
            {@const checked = isSelected(verse, index)}
            <div class="verse-row" class:excluded={!checked}>
                <MaterialCheckbox bare {checked} label={verse} ariaLabel={verse} on:change={() => dispatch("toggle", { verse, index })} />
                <span class="verse-icon"><Icon id="scripture" size={1} white /></span>
                <span class="verse-text">{verse}</span>
            </div>
        {/each}
    </div>

    <div class="batch-actions">
        <MaterialButton variant="text" small on:click={() => dispatch("select-all", true)}>
            <Icon id="check" size={1} />
            {translateText("actions.select_all")}
        </MaterialButton>
        <MaterialButton variant="text" small on:click={() => dispatch("select-all", false)}>
            <Icon id="close" size={1} />
            {translateText("actions.deselect_all")}
        </MaterialButton>
    </div>
{:else}
    <div class="empty-state">
        <Icon id="scripture" size={2.2} white />
        <p>{translateText("churchtools.bible_empty")}</p>
    </div>
{/if}

<style>
    .hint {
        margin: 0 0 4px;
        font-size: 12.5px;
        opacity: 0.62;
    }

    .verse-list {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .verse-row {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 38px;
        padding: 6px 9px;
        border-radius: 7px;
        font-size: 13.5px;
        transition:
            background-color 0.12s ease,
            opacity 0.12s ease;
    }

    .verse-row:hover {
        background: var(--hover);
    }

    .verse-row.excluded {
        opacity: 0.48;
    }

    .verse-row.excluded .verse-text {
        text-decoration: line-through;
    }

    .verse-icon {
        display: inline-flex;
        flex-shrink: 0;
        color: var(--secondary);
    }

    .verse-text {
        min-width: 0;
        overflow-wrap: anywhere;
    }

    .batch-actions {
        display: flex;
        gap: 4px;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid var(--primary-lighter);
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
</style>
