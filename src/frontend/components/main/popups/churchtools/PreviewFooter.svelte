<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import { translateText } from "../../../../utils/language"

    export let selectedCount = 0
    export let skippedCount = 0
    export let loading = false
    export let disabled = false

    const dispatch = createEventDispatcher()
</script>

<footer class="popup-actions">
    <div class="summary">
        <span class="summary-count">{translateText("churchtools.selected_count", null, [String(selectedCount)])}</span>
        {#if skippedCount > 0}
            <span class="summary-skipped">{translateText("churchtools.skipped_count", null, [String(skippedCount)])}</span>
        {/if}
    </div>

    <div class="footer-actions">
        <MaterialButton variant="text" icon="back" on:click={() => dispatch("back")} disabled={loading}>
            {translateText("actions.back")}
        </MaterialButton>
        <MaterialButton variant="text" on:click={() => dispatch("cancel")} disabled={loading}>
            {translateText("popup.cancel")}
        </MaterialButton>
        <MaterialButton variant="contained" on:click={() => dispatch("confirm")} disabled={disabled || loading}>
            <Icon id={loading ? "refresh" : "check"} class={loading ? "spin" : ""} size={1.05} />
            {loading ? translateText("churchtools.importing") : translateText("churchtools.confirm_import_count", null, [String(selectedCount)])}
        </MaterialButton>
    </div>
</footer>

<style>
    .popup-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex: none;
        padding: 12px 16px;
        background: var(--primary);
        border-top: 1px solid var(--primary-lighter);
    }

    .summary {
        display: flex;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
        font-size: 12.5px;
        line-height: 1.35;
        color: var(--secondary-text);
    }

    .summary-count {
        font-weight: 550;
    }

    .summary-skipped {
        opacity: 0.55;
    }

    .footer-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
    }

    :global(.spin) {
        animation: spin 1s linear infinite;
    }

    @keyframes spin {
        to {
            transform: rotate(360deg);
        }
    }

    @media (max-width: 640px) {
        .popup-actions {
            align-items: stretch;
            flex-direction: column;
        }

        .footer-actions {
            justify-content: flex-end;
            flex-wrap: wrap;
        }
    }
</style>
