/**
 * ChurchTools Calendar Integration
 *
 * Syncs ChurchTools events to FreeShow's official calendar feature.
 * Events are added with origin "churchtools" so they appear in the calendar
 * drawer alongside other calendar sources (ICS, etc.).
 *
 * @module drawer/calendar/churchtoolsCalendar
 */

import { get } from "svelte/store"
import type { Event } from "../../../../types/Calendar"
import type { ChurchToolsEvent } from "../../../../electron/contentProviders/churchtools/types"
import { requestMain } from "../../../IPC/main"
import { Main } from "../../../../types/IPC/Main"
import { calendars, contentProviderData, events } from "../../../stores"
import { getAvailableColor } from "./calendars"
import { normalizeChurchToolsUrl } from "../../../../shared/churchtoolsUrl"
import { translateText } from "../../../utils/language"
import { queueChurchToolsSync } from "../../../utils/churchtoolsSync"

type ChurchToolsCalendarEvent = Event & { churchtoolsEventId?: string }

/** Translates a key, but keeps the readable fallback if the dictionary is not loaded yet. */
function translateOr(key: string, fallback: string, values: string[] = []): string {
    const translated = translateText(key, null, values)
    return translated === key ? fallback : translated
}

/** ChurchTools calendar origin identifier */
export const CHURCHTOOLS_CALENDAR_ORIGIN = "churchtools"

/** Default color for ChurchTools calendar */
export const CHURCHTOOLS_CALENDAR_COLOR = "#4a90d9"

/** How many days ahead to sync events */
const SYNC_DAYS_AHEAD = 90

/**
 * Extracts the ChurchTools event id from a calendar event, if it originated
 * from ChurchTools. Returns undefined for non-ChurchTools events.
 */
export function getChurchToolsEventId(event: ChurchToolsCalendarEvent | null | undefined): string | undefined {
    if (!event || event.origin !== CHURCHTOOLS_CALENDAR_ORIGIN) return undefined
    if (event.churchtoolsEventId) return String(event.churchtoolsEventId)
    const key = event.id
    if (typeof key === "string" && key.startsWith("churchtools_")) {
        const parts = key.split("_")
        // churchtools_<id> or churchtools_<id>_<start>
        if (parts.length >= 2) return parts[1]
    }
    return undefined
}

/**
 * Ensures a "ChurchTools" calendar exists in the calendars store.
 * Returns the calendar ID.
 */
export function ensureChurchToolsCalendar(): string {
    const calId = CHURCHTOOLS_CALENDAR_ORIGIN
    const currentCalendars = get(calendars)

    if (!currentCalendars[calId]) {
        const color = getAvailableColor(calId, get(events), new Map())
        calendars.update((s) => {
            s[calId] = {
                id: calId,
                name: translateOr("settings.churchtools", "ChurchTools"),
                color: color || CHURCHTOOLS_CALENDAR_COLOR,
                custom: false
            }
            return s
        })
    }
    return calId
}

/**
 * Removes all existing ChurchTools-origin events from the calendar.
 */
export function removeChurchToolsEvents(): void {
    events.update((a) => {
        Object.keys(a).forEach((k) => {
            if (a[k]?.origin === CHURCHTOOLS_CALENDAR_ORIGIN) {
                delete a[k]
            }
        })
        return a
    })
}

/**
 * Converts a ChurchTools event to a FreeShow calendar Event.
 */
function churchToolsEventToCalendarEvent(ctEvent: ChurchToolsEvent): ChurchToolsCalendarEvent {
    if (ctEvent?.id == null) throw new Error("ChurchTools event is missing its ID")
    const from = new Date(ctEvent.startDate)
    const to = new Date(ctEvent.endDate)
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) {
        throw new Error("ChurchTools event " + ctEvent.id + " has an invalid start or end date")
    }

    const calendarEvent: ChurchToolsCalendarEvent = {
        churchtoolsEventId: String(ctEvent.id),
        type: "event",
        name: ctEvent.name || translateOr("churchtools.event_fallback", "ChurchTools event"),
        color: CHURCHTOOLS_CALENDAR_COLOR,
        notes: ctEvent.calendar?.title ? translateOr("churchtools.calendar_label", `Calendar: ${ctEvent.calendar.title}`, [ctEvent.calendar.title]) : undefined,
        location: ctEvent.calendar?.title || undefined,
        from: from.toISOString(),
        to: to.toISOString(),
        time: true,
        repeat: false,
        origin: CHURCHTOOLS_CALENDAR_ORIGIN
    }
    calendarEvent.churchtoolsEventId = String(ctEvent.id)
    return calendarEvent
}

/**
 * Outcome of a calendar sync. Callers can distinguish a successful (possibly
 * empty) sync from a running/queued one and from the concrete failure reason
 * instead of interpreting an ambiguous -1.
 */
export type ChurchToolsCalendarSyncResult = { status: "success"; count: number } | { status: "error"; reason: "invalid_config" | "request_failed" | "invalid_payload" | "invalid_events" | "exception"; detail?: string }

let activeSync: Promise<ChurchToolsCalendarSyncResult> | null = null
let lastSyncStartedAt = 0

/** Timestamp of the last queued calendar sync, used by the startup auto-sync. */
export function getLastChurchToolsCalendarSyncAt(): number {
    return lastSyncStartedAt
}

/**
 * Syncs upcoming ChurchTools events to the FreeShow calendar.
 * Fetches events for the next SYNC_DAYS_AHEAD days and replaces existing
 * ChurchTools events in the calendar.
 *
 * Concurrent callers share the same in-flight promise, so a second call never
 * silently reports failure while the first one is still running. All
 * ChurchTools work is serialized through `queueChurchToolsSync`.
 */
export function syncChurchToolsToCalendar(): Promise<ChurchToolsCalendarSyncResult> {
    if (activeSync) return activeSync

    lastSyncStartedAt = Date.now()
    const sync = queueChurchToolsSync(runChurchToolsCalendarSync).finally(() => {
        if (activeSync === sync) activeSync = null
    })
    activeSync = sync
    return sync
}

async function runChurchToolsCalendarSync(): Promise<ChurchToolsCalendarSyncResult> {
    try {
        const config = get(contentProviderData).churchtools || {}
        const normalizedUrl = normalizeChurchToolsUrl(config.baseUrl || "")
        if (!normalizedUrl.ok) {
            console.warn("ChurchTools calendar sync: invalid baseUrl")
            return { status: "error", reason: "invalid_config" }
        }

        // Calculate date range: from today to SYNC_DAYS_AHEAD days ahead
        const fromDate = new Date()
        const toDate = new Date(Date.now() + SYNC_DAYS_AHEAD * 24 * 60 * 60 * 1000)

        // Request events from ChurchTools via main process
        const result = await requestMain(Main.CHURCHTOOLS_GET_EVENTS, {
            fromDate: fromDate.toISOString(),
            toDate: toDate.toISOString()
        })

        // Only replace the calendar entries when the request definitively succeeded.
        // An empty event list is a valid result and may clear old entries, but a
        // failed/unauthorized request must never delete the user's existing events.
        if (!result || result.success !== true) {
            const detail = result && "error" in result ? result.error : "no response"
            console.warn("ChurchTools calendar sync failed:", detail)
            return { status: "error", reason: "request_failed", detail }
        }
        if (!Array.isArray(result.events)) {
            console.warn("ChurchTools calendar sync: invalid events payload")
            return { status: "error", reason: "invalid_payload" }
        }

        // Build and validate the complete replacement before touching the store.
        // A malformed item must not erase a previously valid calendar snapshot.
        const newEvents: Record<string, Event> = {}
        const seenOccurrences = new Set<string>()
        const seenIds = new Set<string>()
        for (const ctEvent of result.events) {
            const occurrenceKey = String(ctEvent?.id) + ":" + String(ctEvent?.startDate || "")
            if (seenOccurrences.has(occurrenceKey)) continue
            seenOccurrences.add(occurrenceKey)

            let eventId = "churchtools_" + ctEvent.id
            if (seenIds.has(eventId)) {
                // Recurring occurrences share a ChurchTools event ID; include their start time.
                eventId = "churchtools_" + ctEvent.id + "_" + String(ctEvent.startDate || "").replace(/[^0-9]/g, "")
            }
            seenIds.add(eventId)
            const ev = churchToolsEventToCalendarEvent(ctEvent)
            ev.churchtoolsEventId = String(ctEvent.id)
            newEvents[eventId] = ev
        }

        // Keep the previous snapshot intact if ChurchTools returned non-empty but
        // unusable data. An actually empty, successful response remains authoritative.
        if (result.events.length > 0 && Object.keys(newEvents).length === 0) return { status: "error", reason: "invalid_events" }

        ensureChurchToolsCalendar()
        // Replace all ChurchTools events in one store update, avoiding an empty
        // intermediate state and ensuring validation has completed first.
        events.update((current) => {
            for (const id of Object.keys(current)) {
                if (current[id]?.origin === CHURCHTOOLS_CALENDAR_ORIGIN) delete current[id]
            }
            Object.assign(current, newEvents)
            return current
        })

        return { status: "success", count: Object.keys(newEvents).length }
    } catch (error) {
        console.error("ChurchTools calendar sync error:", error)
        return { status: "error", reason: "exception", detail: error instanceof Error ? error.message : String(error) }
    }
}

/**
 * Adds a single ChurchTools event to the calendar (used during import).
 * This is called from the import converter to add the imported event.
 */
export function addChurchToolsEventToCalendar(ctEvent: ChurchToolsEvent, agendaNotes?: string): void {
    if (!ctEvent || !ctEvent.id) return

    ensureChurchToolsCalendar()

    const eventId = `churchtools_${ctEvent.id}`
    const from = new Date(ctEvent.startDate)
    const to = new Date(ctEvent.endDate)

    const calendarEvent: ChurchToolsCalendarEvent = {
        churchtoolsEventId: String(ctEvent.id),
        type: "event",
        name: ctEvent.name || translateOr("churchtools.event_fallback", "ChurchTools event"),
        color: CHURCHTOOLS_CALENDAR_COLOR,
        notes: agendaNotes || undefined,
        location: ctEvent.calendar?.title || undefined,
        from: from.toISOString(),
        to: to.toISOString(),
        time: true,
        repeat: false,
        origin: CHURCHTOOLS_CALENDAR_ORIGIN
    }

    events.update((a) => {
        a[eventId] = calendarEvent
        return a
    })
}
