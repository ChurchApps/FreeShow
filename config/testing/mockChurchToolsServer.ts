/**
 * Local ChurchTools API mock for the Playwright UI tests.
 *
 * The tests must run without real credentials or network access. Every
 * response is deterministic; individual routes can be overridden per test to
 * simulate 401/403/404/500, timeouts or an HTML page instead of JSON.
 */
import http from "http"
import type { AddressInfo } from "net"

type Json = Record<string, unknown> | unknown[]

export type MockResponseOverride = {
    status?: number
    body?: Json | string
    html?: string
    delayMs?: number
    headers?: Record<string, string>
}

type MockRequest = { method: string; path: string; authorized: boolean }

export type MockChurchToolsServer = {
    baseUrl: string
    token: string
    eventName: string
    secondEventName: string
    songs: Json[]
    eventSongs: Json[]
    requests: MockRequest[]
    setResponse(pathPrefix: string, override: MockResponseOverride | null): void
    resetResponses(): void
    close(): Promise<void>
}

const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")

const SNG_LYRICS = `#Title=Amazing Grace
#Author=John Newton
[1]
Amazing grace how sweet the sound
---
[2]
That saved a wretch like me
`

export async function startMockChurchToolsServer(): Promise<MockChurchToolsServer> {
    const token = "mock-pat-token"
    const eventName = "Mock Gottesdienst"
    const secondEventName = "Mock Gebetsabend"
    const startDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const endDate = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString()

    const arrangements = [
        {
            id: 2011,
            name: "Standard",
            isDefault: true,
            key: "G",
            files: [{ name: "Amazing Grace.sng", fileUrl: "/files/amazing-grace.sng" }],
            links: [{ name: "YouTube", fileUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }]
        }
    ]
    const songs: Json[] = [
        { id: 201, name: "Amazing Grace", author: "John Newton", ccli: "12345", arrangements, tags: [] },
        { id: 202, name: "Neues Lied ohne Text", author: null, ccli: null, arrangements: [], tags: [] }
    ]
    // The event only contains the first song; the second one is available in
    // the library but has no lyrics file, which exercises the skip warning.
    const eventSongs: Json[] = [songs[0], songs[1]]

    // Yesterday's service: the last event that normally has a complete agenda.
    const pastStart = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString()
    const pastEnd = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000 + 90 * 60 * 1000).toISOString()
    const events = [
        { id: 1001, name: eventName, startDate, endDate, calendar: { domainIdentifier: "cal-1", title: "Gottesdienst" } },
        { id: 1002, name: secondEventName, startDate, endDate, calendar: { domainIdentifier: "cal-1", title: "Gebet" } },
        { id: 1003, name: "Mock Adventskonzert", startDate: pastStart, endDate: pastEnd, calendar: { domainIdentifier: "cal-1", title: "Konzert" } }
    ]

    const fullEvent = {
        ...events[0],
        eventFiles: [
            { id: "file-1", title: "Folie.png", domainType: "file", domainIdentifier: "event-file-1", frontendUrl: "/files/folie.png" },
            { id: "file-2", title: "Clip.mp4", domainType: "file", domainIdentifier: "event-file-2", frontendUrl: "/files/clip.mp4" },
            { id: "link-1", title: "YouTube Andacht", domainType: "link", domainIdentifier: "event-link-1", frontendUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }
        ],
        eventServices: [{ serviceId: 1, person: { domainIdentifier: "person-1" } }]
    }

    const agenda = {
        id: 77,
        items: [
            { title: "Begrüßung", type: "header", meta: { modifiedDate: startDate } },
            { title: "Worship", type: "text", meta: { modifiedDate: startDate } },
            { title: "Amazing Grace", type: "song", meta: { modifiedDate: startDate }, song: { songId: 201, arrangementId: 2011, title: "Amazing Grace", arrangement: "Standard", key: "G", isDefault: true } },
            { title: "Lied", type: "song", meta: { modifiedDate: startDate } },
            { title: "Bitte beachten: Mikrofon leise", type: "text", meta: { modifiedDate: startDate } },
            { title: "Predigt", type: "header", meta: { modifiedDate: startDate } },
            { title: "Predigttext Johannes 3,16", type: "text", meta: { modifiedDate: startDate } }
        ]
    }

    const pastAgenda = {
        id: 78,
        items: [
            { title: "Gottesdienst", type: "header", meta: { modifiedDate: pastStart } },
            { title: "Begrüßung", type: "text", meta: { modifiedDate: pastStart } },
            { title: "Amazing Grace", type: "song", meta: { modifiedDate: pastStart }, song: { songId: 201, arrangementId: 2011, title: "Amazing Grace", arrangement: "Standard", key: "G", isDefault: true } },
            { title: "Worship", type: "header", meta: { modifiedDate: pastStart } },
            { title: "Lied", type: "song", meta: { modifiedDate: pastStart } },
            { title: "Predigt", type: "header", meta: { modifiedDate: pastStart } },
            { title: "Predigttext Johannes 3,16", type: "text", meta: { modifiedDate: pastStart } },
            { title: "Gottesdienstablauf.pdf", type: "file", meta: { modifiedDate: pastStart } },
            { title: "Segen und Verabschiedung", type: "text", meta: { modifiedDate: pastStart } }
        ]
    }

    const services = [
        { id: 1, name: "Predigt" },
        { id: 2, name: "Worship" }
    ]
    const person = { id: 1, firstName: "Max", lastName: "Mustermann", nickname: null, image: { name: null, imageUrl: null } }
    const permissions = {
        churchdb: { view: true, "view alldata": [], "security level person": [] },
        churchcal: { view: true, "view category": [] },
        churchservice: { "edit events": [], view: true, "view servicegroup": [], "view history": true, "view events": [], "view agenda": [], "view songcategory": [] }
    }

    const overrides = new Map<string, MockResponseOverride>()
    const requests: MockRequest[] = []

    function findOverride(pathname: string): MockResponseOverride | undefined {
        for (const [prefix, override] of overrides) {
            if (pathname === prefix || pathname.startsWith(prefix)) return override
        }
        return undefined
    }

    function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
        res.writeHead(status, { "Content-Type": "application/json", ...headers })
        res.end(JSON.stringify(body))
    }

    function sendFile(res: http.ServerResponse, name: string): void {
        if (name.endsWith(".png")) {
            res.writeHead(200, { "Content-Type": "image/png" })
            res.end(PNG_1PX)
            return
        }
        if (name.endsWith(".mp4")) {
            res.writeHead(200, { "Content-Type": "video/mp4" })
            res.end(
                Buffer.from(
                    "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAN3bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAAMgAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAqF0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAAMgAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAKAAAAB4AAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAADIAAAEAAABAAAAAAIZbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAyAAAACgBVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABxG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAYRzdGJsAAAAwHN0c2QAAAAAAAAAAQAAALBhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAKAAeABIAAAASAAAAAAAAAABFUxhdmM2MC4zMS4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANmF2Y0MBZAAL/+EAGWdkAAus2UKEflwEQAAAAwBAAAAMg8UKZYABAAZo6+PLIsD9+PgAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAfQAAAH0AAAAAGHN0dHMAAAAAAAAAAQAAAAUAAAIAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAA4Y3R0cwAAAAAAAAAFAAAAAQAABAAAAAABAAAKAAAAAAEAAAQAAAAAAQAAAAAAAAABAAACAAAAABxzdHNjAAAAAAAAAAEAAAABAAAABQAAAAEAAAAoc3RzegAAAAAAAAAAAAAABQAAAuoAAAAPAAAADQAAAA0AAAANAAAAFHN0Y28AAAAAAAAAAQAAA6cAAABidWR0YQAAAFptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAC1pbHN0AAAAJal0b28AAAAdZGF0YQAAAAEAAAAATGF2ZjYwLjE2LjEwMAAAAAhmcmVlAAADKG1kYXQAAAKuBgX//6rcRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MSByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9NCBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTMgYl9weXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49MjUgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAA0ZYiEADP//t8y+BTWhQ50QjNkdLzCXHY3F3KsUvzWH+PthhyzDAY5VSLqwgDlAAcQL5i8rwAAAAtBmiRsQr/+OEAOiAAAAAlBnkJ4hf8Ak4EAAAAJAZ5hdEK/AMmAAAAACQGeY2pCvwDJgQ==",
                    "base64"
                )
            )
            return
        }
        if (name.endsWith(".sng")) {
            res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
            res.end(SNG_LYRICS)
            return
        }
        res.writeHead(404, { "Content-Type": "text/plain" })
        res.end("not found")
    }

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url || "/", "http://127.0.0.1")
        const pathname = url.pathname
        const authorized = req.headers.authorization === `Login ${token}`
        requests.push({ method: req.method || "GET", path: pathname + url.search, authorized })

        const override = findOverride(pathname)
        if (override?.delayMs) await new Promise((resolve) => setTimeout(resolve, override.delayMs))
        if (override) {
            if (override.html !== undefined) {
                res.writeHead(override.status || 200, { "Content-Type": "text/html", ...(override.headers || {}) })
                res.end(override.html)
                return
            }
            if (typeof override.body === "string") {
                res.writeHead(override.status || 200, { "Content-Type": "text/plain", ...(override.headers || {}) })
                res.end(override.body)
                return
            }
            if (override.body !== undefined) {
                sendJson(res, override.status || 200, override.body, override.headers)
                return
            }
            res.writeHead(override.status || 200, override.headers || {})
            res.end()
            return
        }

        if (pathname.startsWith("/files/")) {
            sendFile(res, pathname.slice("/files/".length))
            return
        }

        if (pathname.startsWith("/api/") && !authorized) {
            sendJson(res, 401, { error: "unauthorized" })
            return
        }

        const eventMatch = pathname.match(/^\/api\/events\/(\d+)$/)
        const agendaMatch = pathname.match(/^\/api\/events\/(\d+)\/agenda$/)
        const eventSongsMatch = pathname.match(/^\/api\/events\/(\d+)\/agenda\/songs$/)
        const songMatch = pathname.match(/^\/api\/songs\/(\d+)$/)
        const personMatch = pathname.match(/^\/api\/persons\/([^/]+)$/)

        if (pathname === "/api/info") return sendJson(res, 200, { data: { version: "1.0.0-mock" } })
        if (pathname === "/api/whoami") {
            sendJson(res, 200, { data: { id: 1, firstName: "Mock", lastName: "User" } }, { "Set-Cookie": "ChurchToolsV2_session=mock-session; Path=/" })
            return
        }
        if (pathname === "/api/permissions/global") return sendJson(res, 200, { data: permissions })
        if (pathname === "/api/services") return sendJson(res, 200, { data: services })
        if (pathname === "/api/calendars") return sendJson(res, 200, { data: [{ id: 1, name: "Gottesdienst" }] })
        if (pathname === "/api/calendars/appointments") return sendJson(res, 200, { data: [] })
        if (pathname === "/api/songs") return sendJson(res, 200, { data: songs, meta: { pagination: { current: 1, last_page: 1 } } })
        if (songMatch) {
            const song = songs.find((entry) => (entry as { id: number }).id === Number(songMatch[1]))
            return song ? sendJson(res, 200, { data: song }) : sendJson(res, 404, { error: "song not found" })
        }
        if (personMatch) return sendJson(res, 200, { data: person })
        if (eventSongsMatch) {
            const id = Number(eventSongsMatch[1])
            if (id !== 1001 && id !== 1003) return sendJson(res, 200, { data: [] })
            return sendJson(res, 200, { data: eventSongs })
        }
        if (agendaMatch) {
            const id = Number(agendaMatch[1])
            if (id === 1001) return sendJson(res, 200, { data: agenda })
            if (id === 1003) return sendJson(res, 200, { data: pastAgenda })
            return sendJson(res, 404, { error: "agenda not found" })
        }
        if (eventMatch) {
            const id = Number(eventMatch[1])
            const event = events.find((entry) => entry.id === id)
            if (!event) return sendJson(res, 404, { error: "event not found" })
            return sendJson(res, 200, { data: id === 1001 ? fullEvent : { ...event, eventFiles: [], eventServices: [] } })
        }
        if (pathname === "/api/events") {
            const from = url.searchParams.get("from") || ""
            const to = url.searchParams.get("to") || ""
            const inRange = events.filter((event) => (!from || event.startDate.slice(0, 10) >= from) && (!to || event.startDate.slice(0, 10) <= to))
            return sendJson(res, 200, { data: inRange, meta: { pagination: { current: 1, last_page: 1 } } })
        }

        sendJson(res, 404, { error: `mock has no route for ${pathname}` })
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`

    return {
        baseUrl,
        token,
        eventName,
        secondEventName,
        songs,
        eventSongs,
        requests,
        setResponse: (pathPrefix, override) => {
            if (override) overrides.set(pathPrefix, override)
            else overrides.delete(pathPrefix)
        },
        resetResponses: () => overrides.clear(),
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.closeAllConnections?.()
                server.close((error) => (error ? reject(error) : resolve()))
            })
    }
}
