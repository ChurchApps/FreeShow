import { describe, expect, it, vi, beforeEach } from "vitest"
import * as fs from "fs"

// In-memory ACCESS store (replaces electron-store backed _store)
const mem = vi.hoisted(() => ({}) as Record<string, unknown>)

vi.mock("../../data/store", () => ({
    _store: {
        ACCESS: {
            get: (key: string) => mem[key],
            set: (key: string, value: unknown) => {
                mem[key] = value
            }
        }
    }
}))

// Keep the module graph light: stub IPC + sibling providers
vi.mock("../../IPC/main", () => ({ sendToMain: vi.fn(), sendMain: vi.fn() }))
vi.mock("../../IPC/responsesMain", () => ({ openURL: vi.fn(), createLog: (e: unknown) => ({ message: String(e) }), logError: () => {} }))
vi.mock("../../index", () => ({ isMac: false, isWindows: false }))
vi.mock("../../utils/files", () => ({ createFolder: () => {}, getDataFolderPath: () => "/tmp/freeshow-churchtools-test-imports", sanitizeFileName: (name: string) => name.replace(/[<>:"/\\|?*]/g, "") }))
vi.mock("../../contentProviders/amazingLife/AmazingLifeProvider", () => ({ AmazingLifeProvider: class {} }))
vi.mock("../../contentProviders/canva/CanvaProvider", () => ({ CanvaProvider: class {} }))
vi.mock("../../contentProviders/churchApps/ChurchAppsProvider", () => ({ ChurchAppsProvider: class {} }))
vi.mock("../../contentProviders/onStage/OnStageProvider", () => ({ OnStageProvider: class {} }))
vi.mock("../../contentProviders/planningCenter/PlanningCenterProvider", () => ({ PlanningCenterProvider: class {} }))

import { ChurchToolsProvider } from "./ChurchToolsProvider"
import { ChurchToolsImport } from "./ChurchToolsImport"
import type { ChurchToolsSong } from "./types"
import { normalizeChurchToolsBaseUrl } from "./ChurchToolsPatAuth"
import { ContentProviderRegistry } from "../ContentProviderRegistry"
import { getContentProviderAccess } from "../../data/contentProviders"

const BASE = "https://ct.example"
const PAT = "secret-token"

// Mock ChurchTools API with its REAL response shapes:
// - list endpoints are wrapped in { data: [...] }
// - single-resource GETs (/api/events/{id}, /api/events/{id}/agenda, /api/info) are returned directly (NOT wrapped)
const EVENT = { id: 1, name: "Gottesdienst", startDate: "2026-11-22T10:00:00Z", endDate: "2026-11-22T12:00:00Z", eventServices: [{ serviceId: 1, name: "Max Mustermann" }] }
const AGENDA = {
    id: 1,
    items: [
        { type: "header", title: "Abendmahl" },
        { type: "song", title: "Test Song", song: { songId: 5 } }
    ]
}
const SONG = { id: 5, name: "Test Song", tags: [{ id: 1, name: "Lied" }], arrangements: [] }

const defaultFetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

    if (url.endsWith("/api/info")) return json({ build: "test", version: "3.0.0" })
    if (url.includes("/agenda/songs")) return json({ data: [SONG] }) // list -> wrapped
    if (url.includes("/agenda")) return json(AGENDA) // single resource -> unwrapped
    if (/\/api\/events\/\d+/.test(url)) return json(EVENT) // single resource -> unwrapped
    if (url.includes("/api/services")) return json({ data: [{ id: 1, name: "Liturgie" }] })
    if (url.includes("/api/events")) return json({ data: [EVENT] }) // list -> wrapped
    return json({}, 404)
}
const fetchMock = vi.fn(defaultFetch)
vi.stubGlobal("fetch", fetchMock)

beforeEach(() => {
    fetchMock.mockClear()
    fetchMock.mockImplementation(defaultFetch)
    for (const key of Object.keys(mem)) delete mem[key]
})

async function patProvider() {
    const provider = new ChurchToolsProvider()
    await provider.initialize({ baseUrl: BASE, authMethod: "pat", pat: PAT })
    return provider
}

describe("ChurchTools URL normalization", () => {
    it("removes trailing slashes, query strings and fragments", () => {
        expect(normalizeChurchToolsBaseUrl("https://ct.example///?foo=bar#section")).toBe("https://ct.example")
    })

    it("preserves HTTP for local hosts and rejects public HTTP before PAT requests", () => {
        expect(normalizeChurchToolsBaseUrl("http://localhost:8080/")).toBe("http://localhost:8080")
        expect(normalizeChurchToolsBaseUrl("http://192.168.1.20")).toBe("http://192.168.1.20")
        expect(() => normalizeChurchToolsBaseUrl("http://ct.example")).toThrow(/requires HTTPS for public servers/i)
    })

    it("rejects credentials embedded in the base URL", () => {
        expect(() => normalizeChurchToolsBaseUrl("https://user:password@ct.example")).toThrow(/must be entered in the Personal Access Token field/i)
    })
})

describe("PAT auto-connect on startup (the 'save PAT every time' bug)", () => {
    it("connect() keeps a connection marker without the token, and endSession() does not wipe it", async () => {
        const provider = await patProvider()
        const auth = await provider.connect("events")
        expect(auth?.access_token).toBe(PAT)
        // persisted for the next app start - but never the token itself (ACCESS.json is plaintext):
        expect(getContentProviderAccess("churchtools", "events")).toMatchObject({ access_token: "", scope: "pat" })

        // old code called disconnect("events") after every test/get-events call, which deleted the stored token:
        provider.endSession()
        expect(getContentProviderAccess("churchtools", "events")).not.toBeNull()

        // explicit disconnect must still clear it:
        provider.disconnect("events")
        expect(getContentProviderAccess("churchtools", "events")).toBeNull()
    })

    it("registry.startupLoad reconnects automatically from the saved config even when nothing is stored yet", async () => {
        // simulate a fresh app start: ACCESS store empty -> old code returned early here
        expect(getContentProviderAccess("churchtools", "events")).toBeNull()

        // this is exactly what the frontend now sends on startup (contentProviderSync passes data.config)
        await ContentProviderRegistry.startupLoad("churchtools", "events", {
            config: { baseUrl: BASE, authMethod: "pat", pat: PAT }
        })

        expect(getContentProviderAccess("churchtools", "events")).not.toBeNull()
        expect(ContentProviderRegistry.getConnectedProviders().churchtools).toBe(true)
    })

    it("sends the PAT as 'Login' authorization header (ChurchTools PAT scheme)", async () => {
        const provider = await patProvider()
        await provider.connect("events")
        await provider.getEvents(new Date("2026-11-01"), new Date("2026-12-01"))
        const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("/api/events"))
        expect(new Headers(call?.[1]?.headers).get("Authorization")).toBe(`Login ${PAT}`)
    })
})

describe("ChurchTools connection isolation and pagination", () => {
    it("tests unsaved credentials without changing the active provider or persisting access", async () => {
        const provider = await patProvider()
        const result = await provider.testConnectionDetailed({
            baseUrl: "https://other.example",
            pat: "unsaved-token"
        })

        expect(result.success).toBe(true)
        expect(provider.getBaseUrl()).toBe(BASE)
        expect(provider.getAccessToken()).toBe(PAT)
        expect(getContentProviderAccess("churchtools", "events")).toBeNull()
        const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("other.example/api/info"))
        expect(new Headers(call?.[1]?.headers).get("Authorization")).toBe("Login unsaved-token")
    })

    it("checks permissions with temporary credentials without persisting a connection", async () => {
        fetchMock.mockImplementation(async (input) => {
            const url = String(input)
            const body = url.endsWith("/api/permissions/global") ? { data: { churchservice: { view: true }, churchcal: { view: true }, churchdb: { view: true } } } : { build: "test" }
            return new Response(JSON.stringify(body), {
                status: 200,
                headers: { "content-type": "application/json" }
            })
        })
        const provider = await patProvider()
        const permissions = await provider.getPermissionsWithConfig({ baseUrl: BASE, pat: PAT })

        expect(permissions.churchservice?.view).toBe(true)
        expect(getContentProviderAccess("churchtools", "events")).toBeNull()
        expect(provider.getAccessToken()).toBe(PAT)
    })

    it("retries transient ChurchTools gateway errors before failing an event request", async () => {
        const provider = await patProvider()
        let eventAttempts = 0
        fetchMock.mockImplementation(async (input) => {
            const url = String(input)
            if (url.includes("/api/events")) {
                eventAttempts++
                if (eventAttempts === 1) return new Response("Bad Gateway", { status: 502 })
            }
            return defaultFetch(input)
        })

        const events = await provider.getEvents(new Date("2026-11-01"), new Date("2026-12-01"))
        expect(events.map((event) => event.id)).toEqual([EVENT.id])
        expect(eventAttempts).toBe(2)
    })

    it("loads every page of the ChurchTools events response", async () => {
        const provider = await patProvider()
        const secondEvent = { ...EVENT, id: 2, name: "Zweiter Gottesdienst" }
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            const json = (body: unknown) =>
                new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { "content-type": "application/json" }
                })
            if (url.pathname.endsWith("/api/info")) return json({ build: "test" })
            if (url.pathname.endsWith("/api/events")) {
                const page = url.searchParams.get("page")
                return page === "1" ? json({ data: [EVENT], meta: { pagination: { lastPage: 2 } } }) : json({ data: [secondEvent], meta: { pagination: { lastPage: 2 } } })
            }
            return json({ data: [] })
        })

        await provider.connect("events")
        const events = await provider.getEvents(new Date("2026-11-01"), new Date("2026-12-01"))
        expect(events.map((event) => event.id)).toEqual([1, 2])
        const eventRequests = fetchMock.mock.calls.filter((call) => String(call[0]).includes("/api/events"))
        expect(eventRequests).toHaveLength(2)
        for (const [url] of eventRequests) {
            expect(new URL(String(url)).searchParams.get("limit")).toBe("100")
        }
    })

    it("loads every page of the ChurchTools song database", async () => {
        const provider = await patProvider()
        const secondSong = { ...SONG, id: 6, name: "Second Song" }
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            const json = (body: unknown) =>
                new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { "content-type": "application/json" }
                })
            if (url.pathname.endsWith("/api/info")) return json({ build: "test" })
            if (url.pathname.endsWith("/api/songs")) {
                return url.searchParams.get("page") === "1" ? json({ data: [SONG], meta: { pagination: { lastPage: 2 } } }) : json({ data: [secondSong], meta: { pagination: { lastPage: 2 } } })
            }
            return json({ data: [] })
        })

        await provider.connect("events")
        const songs = await provider.getAllSongs()
        expect(songs.map((song) => song.id)).toEqual([5, 6])
        expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes("/api/songs?"))).toHaveLength(2)
    })

    it("refreshes an expired file-download session once before retrying", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        const fileCookies: string[] = []
        let sessionCount = 0

        fetchMock.mockImplementation(async (input, init = {}) => {
            const url = new URL(String(input))
            if (url.pathname.endsWith("/api/whoami")) {
                expect(url.searchParams.get("with_session")).toBe("true")
                sessionCount++
                return new Response("{}", {
                    status: 200,
                    headers: { "set-cookie": "ct_session=session-" + sessionCount + "; Path=/; HttpOnly" }
                })
            }
            if (url.search.includes("filedownload")) {
                const cookie = String((init.headers || {}).Cookie || "")
                fileCookies.push(cookie)
                if (cookie === "ct_session=session-1") {
                    return new Response("", { status: 302, headers: { location: url.toString() } })
                }
                return new Response("file-content", { status: 200 })
            }
            throw new Error("Unexpected request: " + url.toString())
        })

        const [downloaded] = await importer.downloadAndConvertEventFiles([{ domainType: "file", domainIdentifier: "file-99", title: "test.txt", frontendUrl: BASE + "/?q=public/filedownload&id=99" }])
        expect(downloaded.type).toBe("txt")
        expect(fs.readFileSync(downloaded.localPath, "utf8")).toBe("file-content")
        expect(sessionCount).toBe(2)
        expect(fileCookies).toEqual(["ct_session=session-1", "ct_session=session-2"])
    })

    it("invalidates file-session cookies when switching ChurchTools instances", async () => {
        const provider = await patProvider()
        const fileCookies: string[] = []
        fetchMock.mockImplementation(async (input, init = {}) => {
            const url = new URL(String(input))
            if (url.pathname.endsWith("/api/whoami")) {
                return new Response("{}", {
                    status: 200,
                    headers: { "set-cookie": "ct_session=" + url.hostname + "; Path=/; HttpOnly" }
                })
            }
            if (url.search.includes("filedownload")) {
                fileCookies.push(String((init.headers || {}).Cookie || ""))
                return new Response("{verse}\nEine Zeile\n\n{chorus}\nNoch eine Zeile", {
                    status: 200,
                    headers: { "content-type": "text/plain; charset=UTF-8" }
                })
            }
            throw new Error("Unexpected request: " + url.toString())
        })

        const makeSong = (id: number): ChurchToolsSong => ({
            id,
            name: "Session test",
            author: null,
            ccli: null,
            tags: [],
            arrangements: [
                {
                    id,
                    arrangementId: id,
                    name: "Default",
                    isDefault: true,
                    sourceReference: null,
                    key: null,
                    beat: null,
                    tempo: null,
                    duration: null,
                    files: [{ name: "Session test.txt", fileUrl: "https://" + (id === 1 ? "ct.example" : "other.example") + "/?q=public/filedownload&id=" + id }]
                }
            ]
        })
        await provider.attachSngLyrics([makeSong(1)])
        await provider.initialize({ baseUrl: "https://other.example", authMethod: "pat", pat: "other-token" })
        await provider.attachSngLyrics([makeSong(2)])

        expect(fileCookies).toEqual(["ct_session=ct.example", "ct_session=other.example"])
    })
})

describe("event import data chain (the 'no project created' bug)", () => {
    it("reads events, full event, agenda, songs and service leads with real ChurchTools response shapes", async () => {
        const provider = await patProvider()
        await provider.connect("events")

        // list endpoint (wrapped in { data }) still works:
        const events = await provider.getEvents(new Date("2026-11-01"), new Date("2026-12-01"))
        expect(events[0]?.id).toBe(1)
        expect(events[0]?.name).toBe("Gottesdienst")

        // single-resource endpoints are NOT wrapped by ChurchTools - before the fix these returned undefined
        // and CHURCHTOOLS_IMPORT_EVENT bailed out with "Event not found" / no agenda -> no project
        const fullEvent = await provider.getFullEvent({ id: 1 })
        expect(fullEvent?.name).toBe("Gottesdienst")

        const agenda = await provider.getEventAgenda({ id: 1 })
        expect(agenda?.items?.length).toBe(2)
        expect(agenda?.items?.[1]?.song?.songId).toBe(5)

        const songs = await provider.getSongs({ id: 1 })
        expect(songs[0]?.name).toBe("Test Song")

        const services = await provider.getServices()
        expect(services[0]?.name).toBe("Liturgie")

        const leads = await provider.getServiceLeads(fullEvent!)
        expect(leads[0]?.serviceName).toBe("Liturgie")
        expect(leads[0]?.persons?.[0]?.fullname).toBe("Max Mustermann")
    })
})

describe("ChurchTools event attachment downloads", () => {
    it("recognizes image attachments from their bytes when the ChurchTools title has no extension", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            if (url.pathname.endsWith("/api/whoami")) {
                return new Response("{}", { status: 200, headers: { "set-cookie": "ct_session=image-test; Path=/; HttpOnly" } })
            }
            if (url.searchParams.get("q") === "public/filedownload") {
                return new Response(pngSignature, { status: 200, headers: { "content-type": "application/octet-stream" } })
            }
            throw new Error(`Unexpected request: ${url.toString()}`)
        })

        const files = await importer.downloadAndConvertEventFiles([
            {
                domainType: "file",
                domainIdentifier: "image-88",
                title: "Gottesdienst Banner",
                frontendUrl: `${BASE}/?q=public/filedownload&id=88`
            }
        ])

        expect(files).toHaveLength(1)
        expect(files[0]).toMatchObject({ id: "image-88", title: "Gottesdienst Banner", type: "png", originalType: "png" })
        expect(files[0].localPath).toMatch(/Gottesdienst Banner\.png$/)
        expect(fs.readFileSync(files[0].localPath)).toEqual(pngSignature)
        fs.rmSync("/tmp/freeshow-churchtools-test-imports", { recursive: true, force: true })
    })

    it("rejects unsupported attachment file types", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            if (url.pathname.endsWith("/api/whoami")) {
                return new Response("{}", { status: 200, headers: { "set-cookie": "ct_session=type-test; Path=/; HttpOnly" } })
            }
            if (url.searchParams.get("q") === "public/filedownload") {
                return new Response(Buffer.from("MZ executable"), { status: 200, headers: { "content-type": "application/octet-stream" } })
            }
            throw new Error(`Unexpected request: ${url.toString()}`)
        })

        const files = await importer.downloadAndConvertEventFiles([
            {
                domainType: "file",
                domainIdentifier: "exe-90",
                title: "setup.exe",
                frontendUrl: `${BASE}/?q=public/filedownload&id=90`
            }
        ])

        expect(files).toHaveLength(1)
        expect(files[0]).toMatchObject({ id: "exe-90", type: "error", localPath: "" })
        expect(files[0].error).toMatch(/file type not supported/i)
        expect(fs.readdirSync("/tmp/freeshow-churchtools-test-imports").filter((name) => name.startsWith("setup"))).toEqual([])
        fs.rmSync("/tmp/freeshow-churchtools-test-imports", { recursive: true, force: true })
    })

    it("never overwrites two attachments with the same name", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            if (url.pathname.endsWith("/api/whoami")) {
                return new Response("{}", { status: 200, headers: { "set-cookie": "ct_session=duplicate-test; Path=/; HttpOnly" } })
            }
            if (url.searchParams.get("q") === "public/filedownload") {
                return new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]), { status: 200, headers: { "content-type": "image/png" } })
            }
            throw new Error(`Unexpected request: ${url.toString()}`)
        })

        const files = await importer.downloadAndConvertEventFiles([
            { domainType: "file", domainIdentifier: "dup-1", title: "Gleicher Name.png", frontendUrl: `${BASE}/?q=public/filedownload&id=91` },
            { domainType: "file", domainIdentifier: "dup-2", title: "Gleicher Name.png", frontendUrl: `${BASE}/?q=public/filedownload&id=92` }
        ])

        expect(files).toHaveLength(2)
        expect(files[0].localPath).not.toBe(files[1].localPath)
        expect(fs.existsSync(files[0].localPath)).toBe(true)
        expect(fs.existsSync(files[1].localPath)).toBe(true)
        fs.rmSync("/tmp/freeshow-churchtools-test-imports", { recursive: true, force: true })
    })

    it("refuses insecure or private foreign download addresses", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        fetchMock.mockImplementation(async () => {
            throw new Error("no network request expected")
        })

        const files = await importer.downloadAndConvertEventFiles([
            { domainType: "file", domainIdentifier: "foreign-http", title: "a.png", frontendUrl: "http://cdn.example/a.png" },
            { domainType: "file", domainIdentifier: "foreign-private", title: "b.png", frontendUrl: "https://127.0.0.1/b.png" }
        ])

        expect(files).toHaveLength(2)
        expect(files[0]).toMatchObject({ id: "foreign-http", type: "error" })
        expect(files[0].error).toMatch(/insecure address/i)
        expect(files[1]).toMatchObject({ id: "foreign-private", type: "error" })
        expect(files[1].error).toMatch(/private network address/i)
        fs.rmSync("/tmp/freeshow-churchtools-test-imports", { recursive: true, force: true })
    })

    it("rejects attachment responses larger than the configured limit", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            if (url.pathname.endsWith("/api/whoami")) {
                return new Response("{}", { status: 200, headers: { "set-cookie": "ct_session=oversize-test; Path=/; HttpOnly" } })
            }
            if (url.searchParams.get("q") === "public/filedownload") {
                const body = Buffer.alloc(2 * 1024 * 1024, "a")
                return new Response(body, {
                    status: 200,
                    headers: { "content-type": "application/octet-stream", "content-length": String(body.length) }
                })
            }
            throw new Error(`Unexpected request: ${url.toString()}`)
        })

        const files = await importer.downloadAndConvertEventFiles(
            [
                {
                    domainType: "file",
                    domainIdentifier: "large-89",
                    title: "Large attachment.bin",
                    frontendUrl: `${BASE}/?q=public/filedownload&id=89`
                }
            ],
            { maxAttachmentSizeMB: 1 }
        )

        expect(files).toHaveLength(1)
        expect(files[0]).toMatchObject({ id: "large-89", type: "error", localPath: "" })
        expect(files[0].error).toMatch(/exceeds maximum attachment size/i)
        fs.rmSync("/tmp/freeshow-churchtools-test-imports", { recursive: true, force: true })
    })
})

describe("plain-text agenda song matching", () => {
    it("keeps the source agenda position and loads arrangements for matched songs", async () => {
        const provider = await patProvider()
        await provider.connect("events")
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })

            if (url.pathname === "/api/songs" && url.searchParams.has("ids[]")) return json({ data: [{ id: 42, tags: [] }] })
            if (url.pathname === "/api/songs" && url.searchParams.has("page")) return json({ data: [{ id: 42, name: "Amazing Grace", tags: [] }] })
            if (url.pathname === "/api/songs/42") {
                return json({
                    data: {
                        id: 42,
                        name: "Amazing Grace",
                        arrangements: [{ id: 420, arrangementId: 42, name: "Default", isDefault: true, key: "G", files: [] }]
                    }
                })
            }
            throw new Error("Unexpected request: " + url.toString())
        })

        const songs = await provider.matchSongsFromAgenda([
            { type: "header", title: "Lobpreis" },
            { type: "text", title: "Lied: Amazing Grace" },
            { type: "text", title: "Gebet" }
        ])

        expect(songs).toHaveLength(1)
        expect(songs[0]).toMatchObject({
            id: 42,
            agendaItemIndex: 1,
            arrangements: [{ id: 420, name: "Default", isDefault: true }]
        })
    })
})

describe("ChurchTools arrangement lyric downloads", () => {
    it("creates a download session and falls back from an HTML .sng response to a valid .txt lyric file", async () => {
        const provider = await patProvider()
        const requested: { url: string; headers: Record<string, string> }[] = []
        fetchMock.mockImplementation(async (input, init = {}) => {
            const url = String(input)
            const headers = (init.headers || {}) as Record<string, string>
            requested.push({ url, headers })

            if (url.includes("/api/whoami?with_session=true")) {
                return new Response(JSON.stringify({ data: { id: 7 } }), {
                    status: 200,
                    headers: {
                        "content-type": "application/json",
                        "set-cookie": "ChurchToolsV2_ct_example=qa-session; Path=/; SameSite=None; Secure"
                    }
                })
            }
            if (url.includes("filedownload") && url.includes("id=1")) {
                return new Response("<!DOCTYPE html><html><body>ChurchTools login</body></html>", {
                    status: 200,
                    headers: { "content-type": "text/html; charset=UTF-8" }
                })
            }
            if (url.includes("filedownload") && url.includes("id=2")) {
                return new Response("Song title\n\n{verse 1}\nÄpfel, Öl und Grüße\nZweite Zeile\n\n{chorus}\nLicht für alle\nNoch eine Zeile\n", {
                    status: 200,
                    headers: { "content-type": "text/plain; charset=UTF-8" }
                })
            }
            throw new Error(`Unexpected test request: ${url}`)
        })

        const song: ChurchToolsSong = {
            id: 12,
            name: "Song title",
            author: null,
            ccli: null,
            tags: [],
            arrangements: [
                {
                    id: 20,
                    name: "Default",
                    isDefault: true,
                    sourceReference: null,
                    key: null,
                    beat: null,
                    tempo: null,
                    duration: null,
                    files: [
                        { name: "Song title.sng", fileUrl: `${BASE}/?q=public/filedownload&id=1&filename=song.sng` },
                        { name: "Song title.txt", fileUrl: `${BASE}/?q=public/filedownload&id=2&filename=song.txt` }
                    ]
                }
            ]
        }
        await provider.attachSngLyrics([song])

        expect(song.sngLyrics).toEqual(["Äpfel, Öl und Grüße\nZweite Zeile", "Licht für alle\nNoch eine Zeile"])
        expect(requested[0].url).toContain("/api/whoami?with_session=true")
        const fileRequests = requested.filter((request) => request.url.includes("filedownload"))
        expect(fileRequests).toHaveLength(2)
        expect(fileRequests.every((request) => request.headers.Cookie?.includes("ChurchToolsV2_ct_example=qa-session"))).toBe(true)
        expect(fileRequests.every((request) => !request.headers.Authorization)).toBe(true)
    })

    it("never assigns an HTML response as song lyrics when no valid arrangement file exists", async () => {
        const provider = await patProvider()
        fetchMock.mockImplementation(async (input) => {
            const url = String(input)
            if (url.includes("/api/whoami?with_session=true")) {
                return new Response(JSON.stringify({ data: { id: 7 } }), {
                    status: 200,
                    headers: {
                        "content-type": "application/json",
                        "set-cookie": "ChurchToolsV2_ct_example=qa-session; Path=/; SameSite=None; Secure"
                    }
                })
            }
            if (url.includes("filedownload")) {
                return new Response("<!DOCTYPE html><html><body>ChurchTools login</body></html>", {
                    status: 200,
                    headers: { "content-type": "text/html; charset=UTF-8" }
                })
            }
            throw new Error(`Unexpected test request: ${url}`)
        })
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
        try {
            const song: ChurchToolsSong = {
                id: 13,
                name: "HTML error response",
                author: null,
                ccli: null,
                tags: [],
                arrangements: [{ id: 21, name: "Default", isDefault: true, sourceReference: null, key: null, beat: null, tempo: null, duration: null, files: [{ name: "song.sng", fileUrl: `${BASE}/?q=public/filedownload&id=3&filename=song.sng` }] }]
            }
            await provider.attachSngLyrics([song])
            expect(song.sngLyrics).toBeUndefined()
        } finally {
            warn.mockRestore()
        }
    })
})

describe("ChurchTools robustness", () => {
    it("surfaces a timeout instead of hanging", async () => {
        const provider = await patProvider()
        fetchMock.mockImplementation(async () => {
            const error = new Error("The operation was aborted")
            error.name = "TimeoutError"
            throw error
        })

        await expect(provider.getEvents(new Date())).rejects.toThrow(/aborted|timeout/i)
    })

    it("rejects an HTML page where JSON is expected", async () => {
        const provider = await patProvider()
        fetchMock.mockImplementation(async () => new Response("<!DOCTYPE html><html><body>ChurchTools login</body></html>", { status: 200, headers: { "content-type": "text/html" } }))

        await expect(provider.getEvents(new Date())).rejects.toThrow(/invalid JSON/i)
    })
})

describe("ChurchTools file download redirects", () => {
    const sessionResponse = () => new Response("{}", { status: 200, headers: { "set-cookie": "ChurchToolsV2_ct_example=qa-session; Path=/; Secure" } })

    it("retries a self-redirect once with a fresh session", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        let fileAttempts = 0
        let sessionRequests = 0
        fetchMock.mockImplementation(async (input) => {
            const url = String(input)
            if (url.includes("/api/whoami?with_session=true")) {
                sessionRequests++
                return sessionResponse()
            }
            fileAttempts++
            if (fileAttempts === 1) return new Response(null, { status: 302, headers: { location: url } })
            return new Response("lyrics", { status: 200, headers: { "content-type": "text/plain" } })
        })

        const blob = await importer.downloadFile(`${BASE}/?q=public/filedownload&id=1`)
        expect(await blob.text()).toBe("lyrics")
        expect(fileAttempts).toBe(2)
        expect(sessionRequests).toBeGreaterThanOrEqual(2)
    })

    it("never forwards the PAT or cookies to a foreign redirect target", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        const requests: { url: string; headers: Record<string, string> }[] = []
        fetchMock.mockImplementation(async (input, init = {}) => {
            const url = String(input)
            requests.push({ url, headers: Object.fromEntries(new Headers(init.headers).entries()) })
            if (url.includes("/api/whoami?with_session=true")) return sessionResponse()
            if (url.startsWith(BASE)) return new Response(null, { status: 302, headers: { location: "https://other.example/file.txt" } })
            return new Response("foreign", { status: 200, headers: { "content-type": "text/plain" } })
        })

        const blob = await importer.downloadFile(`${BASE}/?q=public/filedownload&id=2`)
        expect(await blob.text()).toBe("foreign")
        const foreign = requests.find((request) => request.url.startsWith("https://other.example"))
        expect(foreign).toBeTruthy()
        expect(foreign!.headers.Authorization).toBeUndefined()
        expect(foreign!.headers.Cookie).toBeUndefined()
    })

    it("stops after too many redirects", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        fetchMock.mockImplementation(async (input) => {
            const url = new URL(String(input))
            if (url.pathname.endsWith("/api/whoami")) return sessionResponse()
            const hop = Number(url.searchParams.get("hop") || 0)
            return new Response(null, { status: 302, headers: { location: `${BASE}/?q=public/filedownload&id=3&hop=${hop + 1}` } })
        })

        await expect(importer.downloadFile(`${BASE}/?q=public/filedownload&id=3&hop=0`)).rejects.toThrow(/too many redirects/i)
    })

    it("aborts a stalled download when the signal expires", async () => {
        const provider = await patProvider()
        const importer = new ChurchToolsImport(provider)
        fetchMock.mockImplementation((input, init = {}) => {
            const url = String(input)
            if (url.includes("/api/whoami?with_session=true")) return Promise.resolve(sessionResponse())
            return new Promise((_resolve, reject) => {
                init.signal?.addEventListener("abort", () => {
                    const error = new Error("The operation was aborted")
                    error.name = "AbortError"
                    reject(error)
                })
            })
        })

        await expect(importer.downloadFile(`${BASE}/?q=public/filedownload&id=4`, AbortSignal.timeout(5))).rejects.toThrow(/abort/i)
    })
})
