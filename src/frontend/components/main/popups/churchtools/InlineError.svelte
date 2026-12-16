<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import { translateText } from "../../../../utils/language"

    export let message = ""
    export let detail = ""
    export let canRetry = false
    export let showSettings = false

    const dispatch = createEventDispatcher()
</script>

<div class="inline-error" role="alert">
    <Icon id="warning" size={1.05} white />
    <div class="error-content">
        <p class="error-message">{message}</p>
        {#if detail && detail !== message}
            <details class="error-details">
                <summary>{translateText("churchtools.technical_details")}</summary>
                <pre>{detail}</pre>
            </details>
        {/if}
        <div class="error-actions">
            {#if canRetry}
                <MaterialButton variant="text" small on:click={() => dispatch("retry")}>
                    {translateText("churchtools.retry")}
                </MaterialButton>
            {/if}
            {#if showSettings}
                <MaterialButton variant="text" small on:click={() => dispatch("settings")}>
                    {translateText("churchtools.open_settings")}
                </MaterialButton>
            {/if}
            <MaterialButton variant="text" small on:click={() => dispatch("close")}>
                {translateText("actions.close")}
            </MaterialButton>
        </div>
    </div>
</div>

<style>
    .inline-error {
        display: flex;
        align-items: flex-start;
        gap: 9px;
        flex: none;
        margin: 0 16px;
        padding: 9px 11px;
        border: 1px solid var(--error);
        border-radius: 8px;
        background: var(--primary-darker);
        color: var(--text);
    }

    .inline-error :global(svg) {
        flex-shrink: 0;
        margin-top: 2px;
        color: var(--error);
    }

    .error-content {
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
        flex: 1;
    }

    .error-message {
        margin: 0;
        font-size: 13px;
        line-height: 1.4;
        overflow-wrap: anywhere;
    }

    .error-details {
        font-size: 12px;
    }

    .error-details summary {
        cursor: pointer;
        opacity: 0.65;
    }

    .error-details pre {
        margin: 4px 0 0;
        padding: 6px 8px;
        border-radius: 5px;
        background: var(--primary-darkest);
        font-size: 11.5px;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        max-height: 140px;
        overflow-y: auto;
    }

    .error-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 2px;
        margin-inline-start: -8px;
    }
</style>
