<script lang="ts">
    import Icon from "../../../helpers/Icon.svelte"
    import type { StatusTone } from "./previewTypes"

    export let tone: StatusTone = "success"
    export let title = ""
    export let detail = ""

    $: icon = tone === "success" ? "check" : tone === "error" ? "warning" : "tip"
</script>

<div class="import-summary {tone}" role="status" aria-live="polite">
    <span class="summary-icon">
        <Icon id={icon} size={1.05} white />
    </span>
    <div class="summary-text">
        <p class="summary-title">{title}</p>
        {#if detail}
            <p class="summary-detail">{detail}</p>
        {/if}
    </div>
</div>

<style>
    .import-summary {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        flex: none;
        padding: 10px 16px;
        background: var(--primary-darker);
        border-top: 1px solid var(--primary-lighter);
        border-bottom: 1px solid var(--primary-lighter);
        color: var(--secondary-text);
    }

    .summary-icon {
        display: inline-flex;
        flex-shrink: 0;
        margin-top: 1px;
    }

    .success .summary-icon {
        color: var(--success);
    }

    .warning .summary-icon {
        color: var(--warning);
    }

    .error .summary-icon {
        color: var(--error);
    }

    .summary-text {
        min-width: 0;
    }

    .summary-title {
        margin: 0;
        font-size: 14px;
        font-weight: 600;
        line-height: 1.35;
    }

    .summary-detail {
        margin: 2px 0 0;
        font-size: 12.5px;
        line-height: 1.4;
        opacity: 0.65;
    }
</style>
