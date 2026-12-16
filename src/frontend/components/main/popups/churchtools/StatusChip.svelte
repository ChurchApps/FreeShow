<script lang="ts">
    import Icon from "../../../helpers/Icon.svelte"
    import type { StatusTone } from "./previewTypes"

    export let text = ""
    export let tone: StatusTone = "neutral"
    export let icon = ""
    export let title = ""
</script>

<span class="chip {tone}" data-title={title || text}>
    {#if icon}
        <Icon id={icon} size={0.85} white />
    {/if}
    <span class="chip-label">{text}</span>
</span>

<style>
    .chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
        max-width: 100%;
        padding: 2px 8px;
        border: 1px solid currentColor;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 500;
        line-height: 1.35;
        white-space: nowrap;
    }

    .chip-label {
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .success {
        color: var(--success);
    }

    .warning {
        color: var(--warning);
    }

    .error {
        color: var(--error);
    }

    .neutral {
        color: var(--secondary);
    }
</style>
