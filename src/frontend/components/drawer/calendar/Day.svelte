<script lang="ts">
    import { onDestroy } from "svelte"
    import { activeDays, activePopup, calendars, eventEdit, events, special } from "../../../stores"
    import { triggerClickOnEnterSpace } from "../../../utils/clickable"
    import { actionData } from "../../actions/actionData"
    import { getActionName } from "../../actions/actions"
    import { sortByTime } from "../../helpers/array"
    import Icon from "../../helpers/Icon.svelte"
    import { openChurchToolsEventPreview } from "../../../converters/churchtools"
    import { getChurchToolsEventId } from "./churchtoolsCalendar"
    import T from "../../helpers/T.svelte"
    import { getMonthName } from "../../helpers/time"
    import Center from "../../system/Center.svelte"
    import { copyDate, endsMidnightNextDay, getTime, isBetween, isSameDay } from "./calendar"
    import { isCalendarHidden } from "./calendars"

    export let type = "event"

    let current = new Date($activeDays[0])
    let currentEvents: any[] = []

    $: updateEvents({ type, $activeDays, $events, calendars: $calendars, hideUnlabeled: $special?.hideUnlabeledCalendar })

    function updateEvents(_updater: any) {
        current = new Date($activeDays[0])
        let tempEvents: any[] = []

        Object.entries($events).forEach(([id, a]) => {
            if (isCalendarHidden($calendars, $special?.hideUnlabeledCalendar, a.origin)) return
            const toDate = a.to ? new Date(a.to) : new Date(a.from)
            if (isBetween(new Date(a.from), toDate, copyDate(current))) tempEvents.push({ ...a, id })
        })

        // sort
        tempEvents = tempEvents.filter((a) => a.type === type)
        currentEvents = tempEvents.sort(sortByTime)
    }

    function getEventIcon(type: string, { actionId }) {
        if (type === "event") return "calendar"
        if (type === "action") return actionData[actionId]?.icon || "actions"
        return type
    }
    // A single click opens the event editor, but it must wait briefly so a
    // double-click on a ChurchTools event can open the import preview instead.
    let eventClickTimer: ReturnType<typeof setTimeout> | null = null
    let pendingEvent: unknown = null

    function clearEventClickTimer(): void {
        if (eventClickTimer) clearTimeout(eventClickTimer)
        eventClickTimer = null
        pendingEvent = null
    }

    function handleEventClick(calendarEvent: Parameters<typeof getChurchToolsEventId>[0] & { id?: string }): void {
        // Regular events keep their immediate single-click behavior. Only
        // ChurchTools entries need the delay to distinguish click from dblclick.
        if (!getChurchToolsEventId(calendarEvent)) {
            eventEdit.set(calendarEvent.id || null)
            activePopup.set("edit_event")
            return
        }

        // Second click on the same entry: a dblclick handler will decide what happens.
        if (eventClickTimer && pendingEvent === calendarEvent) {
            clearEventClickTimer()
            return
        }
        clearEventClickTimer()
        pendingEvent = calendarEvent
        eventClickTimer = setTimeout(() => {
            eventClickTimer = null
            pendingEvent = null
            eventEdit.set(calendarEvent.id || null)
            activePopup.set("edit_event")
        }, 220)
    }

    /** Double-click on a ChurchTools service opens the import preview for it. */
    function openChurchToolsEvent(calendarEvent: Parameters<typeof getChurchToolsEventId>[0] & { id?: string }): void {
        clearEventClickTimer()
        const churchToolsEventId = getChurchToolsEventId(calendarEvent)
        // Regular events already opened the editor on the first click.
        if (churchToolsEventId) openChurchToolsEventPreview(churchToolsEventId)
    }

    onDestroy(clearEventClickTimer)
</script>

{#if $activeDays.length}
    <div class="main">
        <span class="date">
            {current.getDate()}. {getMonthName(current.getMonth())}
            {current.getFullYear()}
        </span>

        <div class="scroll">
            {#if currentEvents.length}
                {#each currentEvents as event}
                    {@const eventIcon = getEventIcon(event.type, { actionId: event.action?.id })}
                    {@const customName = type === "action" ? getActionName(event.action?.id, event.action?.data) : ""}

                    <div class="event context #event" style="color: {event.color || 'unset'}" id={event.id} data-title={customName} role="button" tabindex="0" on:click={() => handleEventClick(event)} on:dblclick={() => openChurchToolsEvent(event)} on:keydown={triggerClickOnEnterSpace}>
                        {#if event.time}
                            <span class="time">
                                {#if isSameDay(new Date(event.from), current)}
                                    {getTime(new Date(event.from))}
                                {/if}
                                {#if type !== "action" && (!isSameDay(new Date(event.from), current) || new Date(event.to).getTime() > new Date(event.from).getTime())}
                                    {#if isSameDay(new Date(event.to), current) || endsMidnightNextDay(current, new Date(event.to))}
                                        {#if isSameDay(new Date(event.from), current)}
                                            -
                                        {/if}
                                        {getTime(new Date(event.to))}
                                    {/if}
                                {/if}
                            </span>
                        {/if}

                        <div style="display: flex;align-items: center;overflow: hidden;">
                            <Icon id={eventIcon} right white />
                            <p>
                                {#if event.name}
                                    {#if customName}
                                        {event.name}: {customName}
                                    {:else}
                                        {event.name}
                                    {/if}
                                {:else}
                                    <span style="opacity: 0.5;">
                                        <T id="main.unnamed" />
                                    </span>
                                {/if}
                            </p>
                        </div>
                    </div>
                {/each}
            {:else}
                <Center faded>
                    <T id="empty.events" />
                </Center>
            {/if}
        </div>
    </div>
{/if}

<style>
    .main {
        display: flex;
        flex-direction: column;
        overflow-y: auto;
        overflow-x: hidden;
        height: 100%;
        padding: 10px;
    }

    .date {
        font-size: 1.6em;
        display: flex;
        justify-content: center;
        font-weight: 600;
        white-space: nowrap;
        margin-bottom: 10px;
    }

    .scroll {
        height: 100%;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        /* gap: 5px; */
    }

    .event {
        background-color: var(--primary-darker);
        padding: 10px;
        display: flex;
        cursor: pointer;
    }
    .event:hover {
        background-color: var(--hover);
    }
    .event:focus {
        outline: 2px solid var(--secondary);
        outline-offset: 2px;
    }

    .time {
        padding-inline-end: 10px;
        color: var(--text);
        opacity: 0.9;
        white-space: nowrap;
    }
</style>
