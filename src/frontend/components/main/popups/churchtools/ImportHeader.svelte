<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import { translateText } from "../../../../utils/language"

    export let eventName = ""
    export let eventDate = ""
    export let calendarName = ""

    const dispatch = createEventDispatcher()
</script>

<header class="import-header">
    <MaterialButton variant="text" icon="back" style="flex-shrink:0;color:var(--secondary-text);" title={translateText("actions.back")} on:click={() => dispatch("back")} />

    <span class="header-icon"><Icon id="calendar" size={1.15} white /></span>

    <div class="event-block">
        <span class="preview-kicker">{translateText("churchtools.import_preview")}</span>
        <h3 class="event-subtitle">{eventName}</h3>
        {#if eventDate || calendarName}
            <p class="event-meta">
                {#if eventDate}<span>{eventDate}</span>{/if}
                {#if eventDate && calendarName}<span class="dot">·</span>{/if}
                {#if calendarName}<span>{calendarName}</span>{/if}
            </p>
        {/if}
    </div>
</header>

<style>
    .import-header {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: none;
        min-width: 0;
        padding: 10px 14px 10px 6px;
        background: var(--primary);
        border-bottom: 1px solid var(--primary-lighter);
    }

    .header-icon {
        display: inline-flex;
        flex-shrink: 0;
        color: var(--secondary);
    }

    .event-block {
        display: flex;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
    }

    .preview-kicker {
        color: var(--secondary-text);
        font-size: 10.5px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        opacity: 0.5;
    }

    .event-subtitle {
        margin: 0;
        color: var(--text);
        font-size: 15.5px;
        font-weight: 600;
        line-height: 1.3;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .event-meta {
        display: flex;
        align-items: center;
        gap: 5px;
        margin: 0;
        color: var(--secondary-text);
        font-size: 12px;
        line-height: 1.35;
        opacity: 0.62;
    }

    .event-meta span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .dot {
        opacity: 0.6;
    }
</style>
