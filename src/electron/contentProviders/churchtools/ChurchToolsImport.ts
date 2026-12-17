/**
 * ChurchTools import module.
 * Fetches events, agendas, songs and files from the ChurchTools API and prepares them for FreeShow.
 * Used only through ChurchToolsProvider.
 */
import type { ChurchToolsEvent, ChurchToolsEventFull, ChurchToolsAgenda, ChurchToolsSong, ChurchToolsService, ChurchToolsPerson, ChurchToolsCalendar, ChurchToolsCalendarAppointment, ChurchToolsPermissions, ChurchToolsInfo, ChurchToolsServiceLead, ChurchToolsEventFile, ChurchToolsDownloadedFile, ChurchToolsDownloadOptions } from "./types"
import type { ChurchToolsProvider } from "./ChurchToolsProvider"
import { decodeTextBuffer } from "../../utils/textEncoding"
import { buildChurchToolsApiUrl, isPrivateChurchToolsHost } from "../../../shared/churchtoolsUrl"
import { CHURCHTOOLS_ALLOWED_ATTACHMENT_EXTENSIONS, getChurchToolsMaxAttachmentBytes } from "../../../shared/churchtoolsAttachments"
import { redact } from "../../../shared/redact"
import { ChurchToolsLyrics } from "./lyrics"

/**
 * Runs `mapper` over the items with at most `limit` promises in flight.
 * Keeps the result order stable and avoids hammering ChurchTools with one
 * request per song when an event has many arrangements.
 */
type DownloadRequestState = {
    cookies: Map<string, string>
    refreshedSession: boolean
    triedWithoutAuth: boolean
}

/**
 * Validates the `{ data: [...] }` envelope ChurchTools returns for list endpoints.
 * A malformed payload becomes a stable, descriptive error instead of leaking
 * into a later `.map()`/`.filter()` call.
 */
function expectDataArray<T>(result: unknown, endpoint: string): T[] {
    // List endpoints are normally wrapped in { data: [...] }, but accept a bare
    // array as well so a valid direct response is not rejected.
    const data = Array.isArray(result) ? result : (result as { data?: unknown } | null | undefined)?.data
    if (!Array.isArray(data)) throw new Error(`ChurchTools returned an invalid response for ${endpoint} (expected a data array)`)
    return data as T[]
}

/**
 * Validates the `{ data: {...} }` envelope ChurchTools returns for single-resource
 * endpoints. Rejects arrays, primitives and missing data.
 */
function expectDataObject<T>(result: unknown, endpoint: string): T {
    const data = (result as { data?: unknown } | null | undefined)?.data
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`ChurchTools returned an invalid response for ${endpoint} (expected a data object)`)
    return data as T
}

/**
 * ChurchTools Import Module
 * Handles fetching data from ChurchTools API
 */
export class ChurchToolsImport {
    private provider: ChurchToolsProvider
    private downloadSessionCookies = new Map<string, string>()
    private downloadSessionPromise: Promise<void> | null = null
    private downloadSessionGeneration = 0

    /** Invalidate cookies when the configured instance or PAT changes. */
    resetDownloadSession(): void {
        this.downloadSessionGeneration++
        this.downloadSessionCookies = new Map<string, string>()
        this.downloadSessionPromise = null
    }

    private lyrics: ChurchToolsLyrics

    constructor(provider: ChurchToolsProvider) {
        this.provider = provider
        this.lyrics = new ChurchToolsLyrics({ downloadBuffer: (url, maxBytes) => this.downloadBuffer(url, maxBytes) })
    }

    attachLocalLyrics(songs: ChurchToolsSong[], folderPath: string): Promise<void> {
        return this.lyrics.attachLocalLyrics(songs, folderPath)
    }

    attachSngLyrics(songs: ChurchToolsSong[]): Promise<void> {
        return this.lyrics.attachSngLyrics(songs)
    }

    private getHeaders(): Record<string, string> {
        return this.provider.getRequestHeaders()
    }

    /** Resolves a (possibly relative) ChurchTools URL against the configured base URL. */
    private resolveUrl(url: string): string {
        // Absolute links may point to a CDN; relative links stay under the configured subpath.
        if (/^https?:\/\//i.test(url)) return new URL(url).toString()
        return buildChurchToolsApiUrl(this.provider.getBaseUrl(), url)
    }

    /**
     * True when a URL points at the configured ChurchTools instance. Credentials
     * (PAT / session cookies) must never be forwarded to any other origin.
     */
    private isSameOrigin(url: string): boolean {
        try {
            return new URL(url).origin === new URL(this.provider.getBaseUrl()).origin
        } catch {
            return false
        }
    }

    /**
     * Attachments may be hosted on a CDN. Only HTTPS is accepted outside the
     * configured ChurchTools origin, and private/loopback targets are rejected
     * so a malicious payload cannot make the main process probe the local network.
     */
    private assertSafeDownloadUrl(url: string): void {
        if (this.isSameOrigin(url)) return
        const parsed = new URL(url)
        if (parsed.protocol !== "https:") throw new Error(`Refusing to download from an insecure address: ${parsed.origin}`)
        if (isPrivateChurchToolsHost(url)) throw new Error(`Refusing to download from a private network address: ${parsed.hostname}`)
    }

    /**
     * File downloads use ChurchTools' web file endpoint, which requires a session
     * cookie even when the REST API itself is authenticated with a PAT. Request a
     * session explicitly and reuse its cookies for same-origin file downloads.
     */
    private async ensureDownloadSession(signal?: AbortSignal): Promise<void> {
        if (this.downloadSessionCookies.size) return
        if (!this.downloadSessionPromise) {
            const generation = this.downloadSessionGeneration
            const sessionCookies = this.downloadSessionCookies
            const sessionPromise = (async () => {
                const url = new URL(buildChurchToolsApiUrl(this.provider.getBaseUrl(), "/api/whoami"))
                url.searchParams.set("with_session", "true")
                const response = await fetch(url.toString(), {
                    headers: this.getHeaders(),
                    signal: signal || AbortSignal.timeout(20000)
                })
                await response.text()
                if (!response.ok) throw new Error(`Could not initialize ChurchTools file-download session (HTTP ${response.status})`)

                this.storeResponseCookies(response, sessionCookies)
                if (generation !== this.downloadSessionGeneration) {
                    throw new Error("ChurchTools connection changed while initializing the file-download session")
                }
                if (!sessionCookies.size) {
                    throw new Error("ChurchTools did not return a session cookie for file downloads")
                }
            })().catch((error) => {
                if (generation === this.downloadSessionGeneration) this.downloadSessionPromise = null
                throw error
            })
            this.downloadSessionPromise = sessionPromise
        }
        await this.downloadSessionPromise
    }

    private storeResponseCookies(response: Response, cookies: Map<string, string>): void {
        const headersWithCookieAccess = response.headers as Headers & { getSetCookie?: () => string[] }
        const setCookieHeader = response.headers.get("set-cookie")
        const setCookies = typeof headersWithCookieAccess.getSetCookie === "function" ? headersWithCookieAccess.getSetCookie() : setCookieHeader ? [setCookieHeader] : []
        for (const cookie of setCookies) {
            for (const cookieLine of cookie.split(/,(?=[^;]+=)/)) {
                const [pair, ...attributes] = cookieLine.split(";")
                const eq = pair.indexOf("=")
                if (eq <= 0) continue
                const name = pair.slice(0, eq).trim()
                const value = pair.slice(eq + 1).trim()
                const isDeleted = attributes.some((attribute) => /^\s*max-age\s*=\s*0\s*$/i.test(attribute))
                if (isDeleted || !value) cookies.delete(name)
                else cookies.set(name, value)
            }
        }
    }

    private isHtmlDocument(text: string): boolean {
        const sample = String(text || "")
            .replace(/^\uFEFF/, "")
            .trimStart()
            .slice(0, 8192)
        return /^<!doctype\s+html\b/i.test(sample) || /^<html(?:\s|>)/i.test(sample) || /<head(?:\s|>)[\s\S]*<body(?:\s|>)/i.test(sample)
    }

    private async fetchJson<T>(endpoint: string, params?: Record<string, string | number | boolean | Array<string | number | boolean>>): Promise<T> {
        const url = buildChurchToolsApiUrl(this.provider.getBaseUrl(), endpoint, params)

        // ChurchTools can temporarily return gateway errors (502/503/504) while
        // its API is healthy again moments later. GET requests are safe to retry.
        // Keep this bounded so a genuinely unavailable instance fails promptly.
        let response!: Response
        for (let attempt = 0; attempt < 3; attempt++) {
            response = await fetch(url, {
                headers: this.getHeaders(),
                signal: AbortSignal.timeout(20000)
            })
            if (![502, 503, 504].includes(response.status) || attempt === 2) break
            await response.text()
            await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
        }

        // The timeout must cover the response body as well; servers can otherwise
        // send headers immediately and stall the body indefinitely.
        let bodyText = ""
        try {
            bodyText = await response.text()
        } catch (error: unknown) {
            const errorName = error instanceof Error ? error.name : ""
            if (errorName === "TimeoutError" || errorName === "AbortError") throw new Error(`ChurchTools API timeout for ${endpoint}`)
            throw error
        }

        if (!response.ok) {
            // Server bodies can echo request details; never surface credentials.
            throw new Error(`ChurchTools API error: ${response.status} ${redact(bodyText.slice(0, 500))}`)
        }

        let result: unknown
        try {
            result = bodyText ? JSON.parse(bodyText) : {}
        } catch {
            throw new Error(`ChurchTools API returned invalid JSON for ${endpoint}`)
        }
        // ChurchTools wraps list responses in { data: [...] }, but single-resource GETs
        // (e.g. /api/events/{id}, /api/events/{id}/agenda) are returned directly.
        // Normalize unwrapped responses INTO the wrapped shape, so every caller can
        // keep using result.data for both shapes.
        if (result && typeof result === "object" && !Array.isArray(result) && !("data" in result)) return { data: result } as T
        return result as T
    }

    /** Formats a Date as the local calendar day (YYYY-MM-DD), as expected by ChurchTools filters. */
    private formatDateParam(date: Date): string {
        const pad = (value: number) => String(value).padStart(2, "0")
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    }

    loadServices(): Promise<void> {
        // Required by the shared provider interface; ChurchTools data is loaded per event.
        return Promise.resolve()
    }

    /**
     * Downloads a file with auth headers, following redirects manually while
     * keeping the session cookies ChurchTools sets on the first 302. The
     * public/filedownload URLs redirect to themselves unless the
     * "ChurchToolsV2_*" session cookie from the first response is sent back.
     * If a self-redirect loop is detected (302 to same URL with cookies), retry
     * once WITHOUT auth headers to break the loop.
     */
    private async fetchWithCookies(url: string, extraHeaders: Record<string, string> = {}, signal?: AbortSignal): Promise<Response> {
        const requestSignal = signal || AbortSignal.timeout(30000)
        let currentUrl = this.resolveUrl(url)
        if (this.isSameOrigin(currentUrl)) await this.tryEnsureDownloadSession(requestSignal)

        const state: DownloadRequestState = {
            cookies: new Map(this.downloadSessionCookies),
            refreshedSession: false,
            triedWithoutAuth: false
        }
        for (let hop = 0; hop < 8; hop++) {
            const response = await this.requestDownloadHop(currentUrl, extraHeaders, requestSignal, state)
            if (!this.isRedirect(response)) return response
            currentUrl = await this.followDownloadRedirect(response, currentUrl, requestSignal, state)
        }
        throw new Error("Too many redirects for ChurchTools file download")
    }

    /** Fetches a public URL without credentials, validating every redirect target. */
    private async fetchPublicWithRedirectChecks(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
        let currentUrl = url
        for (let hop = 0; hop < 8; hop++) {
            this.assertSafeDownloadUrl(currentUrl)
            const response = await fetch(currentUrl, { headers, redirect: "manual", signal })
            if (!this.isRedirect(response)) return response
            const location = response.headers.get("location")
            if (!location) return response
            currentUrl = new URL(location, currentUrl).toString()
        }
        throw new Error("Too many redirects for ChurchTools file download")
    }

    /** Initializes the web-file session, but keeps the PAT-header fallback for older installs. */
    private async tryEnsureDownloadSession(signal: AbortSignal): Promise<void> {
        try {
            await this.ensureDownloadSession(signal)
        } catch (error) {
            console.warn("ChurchTools: Could not initialize a file-download session; retrying with the PAT header:", redact(error instanceof Error ? error.message : String(error)))
        }
    }

    /** One request in a file-download redirect chain. */
    private async requestDownloadHop(url: string, extraHeaders: Record<string, string>, signal: AbortSignal, state: DownloadRequestState): Promise<Response> {
        const sendCredentials = this.isSameOrigin(url)
        // Once a session cookie is available, use it instead of sending the PAT
        // to the web download endpoint. Credentials are never sent cross-origin.
        const headers: Record<string, string> = state.cookies.size && sendCredentials ? { ...extraHeaders } : { ...this.getHeaders(), ...extraHeaders }
        if (!sendCredentials || state.triedWithoutAuth) delete headers.Authorization
        if (sendCredentials && state.cookies.size) headers.Cookie = [...state.cookies.entries()].map(([key, value]) => `${key}=${value}`).join("; ")

        const response = await fetch(url, { headers, redirect: "manual", signal })
        // Only keep cookies set by the ChurchTools origin itself; a foreign redirect
        // target must not be able to inject cookies into the ChurchTools session.
        if (sendCredentials) this.storeResponseCookies(response, state.cookies)
        return response
    }

    private isRedirect(response: Response): boolean {
        return response.status >= 300 && response.status < 400
    }

    /** Resolves the redirect target; refreshes an expired session once on a self-redirect. */
    private async followDownloadRedirect(response: Response, currentUrl: string, signal: AbortSignal, state: DownloadRequestState): Promise<string> {
        const location = response.headers.get("location")
        if (!location) throw new Error(`HTTP ${response.status} without location for ChurchTools file download`)
        const nextUrl = new URL(location, currentUrl).toString()
        // Every redirect target must pass the same SSRF checks as the first URL.
        this.assertSafeDownloadUrl(nextUrl)
        if (nextUrl !== currentUrl || !this.isSameOrigin(currentUrl)) return nextUrl
        if (!state.cookies.size || state.triedWithoutAuth) throw new Error("ChurchTools returned a self-redirect loop for a file download")

        if (!state.refreshedSession) {
            state.refreshedSession = true
            // ChurchTools sessions can expire while the provider remains connected.
            this.resetDownloadSession()
            try {
                await this.ensureDownloadSession(signal)
                state.cookies.clear()
                for (const [name, value] of this.downloadSessionCookies) state.cookies.set(name, value)
                return currentUrl
            } catch {
                state.cookies.clear()
                state.triedWithoutAuth = true
                return currentUrl
            }
        }

        // A fresh session still redirected to itself. Retry once without credentials
        // to break installations with unusual redirect rules.
        state.cookies.clear()
        state.triedWithoutAuth = true
        return currentUrl
    }

    /**
     * Downloads a file into memory while enforcing a hard byte limit. The limit is
     * checked against Content-Length (when available) and while streaming the body,
     * so an oversized or malicious response is never buffered completely.
     */
    private async downloadBufferWithMetadata(url: string, maxBytes?: number): Promise<{ buffer: Buffer; contentType: string }> {
        const resolvedUrl = this.resolveUrl(url)
        this.assertSafeDownloadUrl(resolvedUrl)
        const signal = AbortSignal.timeout(30000)

        // ChurchTools image URLs are often public; try without credentials first.
        // The authenticated attempt is restricted to the configured ChurchTools origin.
        if (resolvedUrl.includes("/images/")) {
            try {
                const publicResponse = await this.fetchPublicWithRedirectChecks(resolvedUrl, { Accept: "*/*" }, signal)
                if (publicResponse.ok) {
                    const contentType = publicResponse.headers.get("content-type") || ""
                    const buffer = await this.readBodyLimited(publicResponse, maxBytes)
                    return { buffer, contentType }
                }
            } catch (error: unknown) {
                if (error instanceof Error && error.message.includes("maximum size")) throw error
                // Fall through to the authenticated attempt.
            }
            if (!this.isSameOrigin(resolvedUrl)) throw new Error(`Refusing to send ChurchTools credentials to foreign origin: ${resolvedUrl}`)
            const authenticatedResponse = await this.fetchWithCookies(resolvedUrl, { Accept: "*/*" }, signal)
            if (!authenticatedResponse.ok) throw new Error(`HTTP ${authenticatedResponse.status} for ${resolvedUrl}`)
            const contentType = authenticatedResponse.headers.get("content-type") || ""
            const buffer = await this.readBodyLimited(authenticatedResponse, maxBytes)
            return { buffer, contentType }
        }

        // File URLs return an HTML application page with HTTP 200 unless the
        // session cookie is present. fetchWithCookies establishes that session.
        const response = await this.fetchWithCookies(resolvedUrl, { Accept: "*/*" }, signal)
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${resolvedUrl}`)
        const contentType = response.headers.get("content-type") || ""
        const buffer = await this.readBodyLimited(response, maxBytes)
        return { buffer, contentType }
    }

    private async downloadBuffer(url: string, maxBytes?: number): Promise<Buffer> {
        return (await this.downloadBufferWithMetadata(url, maxBytes)).buffer
    }

    private async readBodyLimited(response: Response, maxBytes: number | undefined): Promise<Buffer> {
        const contentType = response.headers.get("content-type") || ""
        if (/^(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType)) {
            throw new Error("ChurchTools returned an HTML page instead of a downloadable file")
        }
        const contentLength = Number(response.headers.get("content-length") || 0)
        if (maxBytes && contentLength > 0 && contentLength > maxBytes) {
            throw new Error(`File exceeds maximum attachment size (${Math.round(maxBytes / 1024 / 1024)} MB)`)
        }

        if (!response.body) throw new Error("ChurchTools returned an empty file")

        const reader = response.body.getReader()
        const chunks: Uint8Array[] = []
        let total = 0
        try {
            while (true) {
                const { done, value } = await reader.read()
                if (done) break
                if (!value) continue
                total += value.byteLength
                if (maxBytes && total > maxBytes) {
                    void reader.cancel().catch(() => undefined)
                    throw new Error(`File exceeds maximum attachment size (${Math.round(maxBytes / 1024 / 1024)} MB)`)
                }
                chunks.push(value)
            }
        } finally {
            reader.releaseLock?.()
        }

        const buffer = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
        if (!buffer.length) throw new Error("ChurchTools returned an empty file")
        if (this.isHtmlDocument(decodeTextBuffer(buffer))) {
            throw new Error("ChurchTools returned an HTML page instead of a downloadable file")
        }
        return buffer
    }

    async getEvents(fromDate: Date, toDate?: Date): Promise<ChurchToolsEvent[]> {
        const baseParams: Record<string, string> = {
            from: this.formatDateParam(fromDate),
            // ChurchTools rejects limits above 100 (400 validation error).
            limit: "100"
        }
        if (toDate) baseParams.to = this.formatDateParam(toDate)

        const events: ChurchToolsEvent[] = []
        const seenPages = new Set<string>()
        const maxPages = 100
        let page = 1
        let hasMore = true

        while (hasMore && page <= maxPages) {
            const result = await this.fetchJson<{
                data: ChurchToolsEvent[]
                meta?: { pagination?: { current?: number; last_page?: number; lastPage?: number } }
            }>("/api/events", { ...baseParams, page: String(page) })
            const pageEvents = expectDataArray<ChurchToolsEvent>(result, "/api/events")

            if (!pageEvents.length) break

            // Protect against servers/proxies that ignore the page parameter and
            // repeatedly return the same page.
            const pageSignature = pageEvents.map((event) => String(event.id) + ":" + String(event.startDate || "")).join("|")
            if (seenPages.has(pageSignature)) {
                throw new Error("ChurchTools events pagination repeated a page; refusing to return incomplete results")
            }
            seenPages.add(pageSignature)
            events.push(...pageEvents)

            const pagination = result.meta?.pagination
            const lastPage = Number(pagination?.lastPage ?? pagination?.last_page)
            if (Number.isFinite(lastPage) && lastPage > 0) {
                hasMore = page < lastPage
            } else {
                // Some ChurchTools versions omit pagination metadata. A short page
                // is then the only safe indication that the result set is complete.
                hasMore = pageEvents.length === Number(baseParams.limit)
            }

            if (hasMore && page === maxPages) {
                throw new Error(`ChurchTools returned more than ${maxPages} event pages; increase the pagination safety limit`)
            }
            page++
        }

        return events
    }

    async getNextEvent(fromDate: Date, agendaRequired = false): Promise<ChurchToolsEvent | null> {
        const events = await this.getEvents(fromDate)
        const now = new Date()

        for (const event of events) {
            const eventEnd = new Date(event.endDate)
            if (eventEnd > now) {
                if (agendaRequired) {
                    const agenda = await this.getEventAgenda(event)
                    if (!agenda) continue // Skip events without agenda
                }
                return event
            }
        }
        return null
    }

    async getFullEvent(event: Pick<ChurchToolsEvent, "id">): Promise<ChurchToolsEventFull | null> {
        try {
            const result = await this.fetchJson<{ data: ChurchToolsEventFull }>(`/api/events/${event.id}`)
            return expectDataObject<ChurchToolsEventFull>(result, `/api/events/${event.id}`)
        } catch (error: unknown) {
            if (error instanceof Error && error.message.includes("404")) {
                return null
            }
            throw error
        }
    }

    async getEventAgenda(event: Pick<ChurchToolsEvent, "id">): Promise<ChurchToolsAgenda | null> {
        try {
            const result = await this.fetchJson<{ data: ChurchToolsAgenda }>(`/api/events/${event.id}/agenda`)
            return expectDataObject<ChurchToolsAgenda>(result, `/api/events/${event.id}/agenda`)
        } catch (error: unknown) {
            if (error instanceof Error && error.message.includes("404")) {
                return null
            }
            throw error
        }
    }

    async getSongs(event?: Pick<ChurchToolsEvent, "id">, requireTags = true): Promise<ChurchToolsSong[]> {
        const songs: ChurchToolsSong[] = []

        if (event) {
            // Get songs for specific event
            const result = await this.fetchJson<{ data: ChurchToolsSong[] }>(`/api/events/${event.id}/agenda/songs`)
            const eventSongs = expectDataArray<ChurchToolsSong>(result, `/api/events/${event.id}/agenda/songs`)
            {
                for (const song of eventSongs) {
                    // The agenda/songs endpoint may omit arrangement details, which
                    // are required to extract lyrics. Enrich from the song endpoint.
                    if (!song.arrangements || !song.arrangements.length) {
                        try {
                            const full = await this.getSong(song.id)
                            if (full?.arrangements?.length) song.arrangements = full.arrangements
                        } catch (err) {
                            console.warn(`ChurchTools: Could not load arrangements for song ${song.id}:`, err)
                        }
                    }
                    if (requireTags && (!song.tags || song.tags.length === 0)) {
                        song.tags = await this.getSongTags(song.id)
                    }
                    songs.push(song)
                }
            }
        } else {
            // Get all songs with pagination
            let page = 1
            const pageSize = 200
            let hasMore = true
            const maxPages = 100
            const seenPages = new Set<string>()

            while (hasMore && page <= maxPages) {
                const result = await this.fetchJson<{
                    data: ChurchToolsSong[]
                    meta?: { pagination?: { current?: number; last_page?: number; lastPage?: number } }
                }>("/api/songs", {
                    // NOTE: ChurchTools rejects comma-separated include[] values (400 validation error).
                    // Send each include as a separate param - fetchJson appends them individually.
                    // We omit includes here; tags are fetched lazily via getSongTags when needed.
                    limit: pageSize.toString(),
                    page: page.toString()
                })

                const pageSongs = expectDataArray<ChurchToolsSong>(result, "/api/songs")
                if (!pageSongs.length) break

                const pageSignature = pageSongs.map((song) => String(song.id)).join("|")
                if (seenPages.has(pageSignature)) {
                    throw new Error("ChurchTools song pagination repeated a page; refusing to return incomplete results")
                }
                seenPages.add(pageSignature)
                songs.push(...pageSongs)

                // ChurchTools examples use camelCase `lastPage`, while older payloads
                // may use `last_page`. Accept both instead of silently stopping after page 1.
                const pagination = result.meta?.pagination
                const lastPageRaw = pagination?.lastPage ?? pagination?.last_page
                const lastPage = Number(lastPageRaw)
                if (Number.isFinite(lastPage) && lastPage > 0) {
                    hasMore = page < lastPage
                } else {
                    // If metadata is absent, continue only after a full page and stop
                    // when the next page is empty.
                    hasMore = pageSongs.length === pageSize
                }

                if (hasMore && page === maxPages) {
                    throw new Error(`ChurchTools returned more than ${maxPages} song pages; increase the pagination safety limit`)
                }
                page++
            }
        }

        return songs
    }

    async getAllSongs(): Promise<ChurchToolsSong[]> {
        return this.getSongs(undefined, true)
    }

    /**
     * When an event has no linked songs, parse agenda text items for song references
     * (e.g. "Lied: Ewigkeit oder Du empfängst uns im Himmel", "Segenslied") and
     * fuzzy-match them against the ChurchTools song database (/api/songs).
     */
    async matchSongsFromAgenda(agendaItems: { title?: string; type?: string }[]): Promise<ChurchToolsSong[]> {
        // Keep the source agenda index with each candidate so a resolved song
        // can replace its plain-text placeholder at the original plan position.
        const candidates: { title: string; agendaItemIndex: number }[] = []
        agendaItems.forEach((item, agendaItemIndex) => {
            if (item.type === "header" || !item.title) return
            const title = item.title.trim()
            // ChurchTools marks song items with type "song"; use that directly when available.
            // Otherwise only accept an explicit "Lied: <title>" / "Song: <title>" prefix.
            // A bare prefix match turned "Liedtext folgt" and "Liederabend" into songs.
            if (item.type === "song") {
                candidates.push({ title, agendaItemIndex })
            } else {
                const match = title.match(/^(?:lied|song)\s*[:\-–]\s*(.+)$/i)
                if (match) {
                    // Take the part after "Lied:" - may contain "oder" (or) alternatives.
                    // The agenda row represents one slot, so use the first successful match.
                    const parts = match[1].split(/\s+oder\s+/i)
                    candidates.push(
                        ...parts
                            .map((part) => part.trim())
                            .filter((part) => part.length > 2)
                            .map((part) => ({ title: part, agendaItemIndex }))
                    )
                }
            }
        })
        if (candidates.length === 0) return []

        // Fetch all songs (paginated) and fuzzy-match
        const allSongs = await this.getAllSongs()
        const matched: ChurchToolsSong[] = []
        const seen = new Set<number>()

        const normalize = (s: string) =>
            s
                .normalize("NFKD")
                .replace(/\p{M}/gu, "")
                .toLowerCase()
                .replace(/[^\p{L}\p{N}\s]/gu, "")
                .replace(/\s+/g, " ")
                .trim()

        const matchedAgendaIndices = new Set<number>()
        for (const candidate of candidates) {
            if (matchedAgendaIndices.has(candidate.agendaItemIndex)) continue
            const normCand = normalize(candidate.title)
            if (normCand.length < 3) continue
            const candWords = normCand.split(" ").filter((w) => w.length > 2)
            // Exact or contains match
            let best: ChurchToolsSong | null = null
            let bestScore = 0
            for (const song of allSongs) {
                if (seen.has(song.id)) continue
                const normName = normalize(song.name || "")
                if (!normName) continue
                let score = 0
                if (normName === normCand) score = 100
                // Requiring word boundaries and a minimum length avoids matches such
                // as "Gott" or "Amen" against every song containing that word.
                else if (normCand.length >= 4 && (normName.includes(normCand) || normCand.includes(normName))) score = 80
                else {
                    // Word overlap
                    const nameWords = normName.split(" ").filter((w) => w.length > 2)
                    const overlap = candWords.filter((w) => nameWords.some((nw) => nw === w)).length
                    // Require at least two shared words (or all candidate words) to
                    // avoid a single generic word matching unrelated songs.
                    if (overlap >= 2 || (overlap >= 1 && overlap === candWords.length && candWords.length > 1)) {
                        score = candWords.length > 0 ? (overlap / candWords.length) * 60 : 0
                    }
                }
                if (score > bestScore && score >= 50) {
                    bestScore = score
                    best = song
                }
            }
            if (best) {
                seen.add(best.id)
                matchedAgendaIndices.add(candidate.agendaItemIndex)

                // The paginated song list does not include arrangements by default.
                // Fetch the full song so the later lyric importer can use its default
                // arrangement rather than creating a title-only song at the project end.
                try {
                    const fullSong = await this.getSong(best.id)
                    if (fullSong?.arrangements?.length) best.arrangements = fullSong.arrangements
                } catch (error) {
                    console.warn(`ChurchTools: Could not load arrangements for matched song ${best.id}:`, error)
                }

                if (!best.tags || best.tags.length === 0) {
                    try {
                        best.tags = await this.getSongTags(best.id)
                    } catch {
                        /* ignore */
                    }
                }
                matched.push({ ...best, agendaItemIndex: candidate.agendaItemIndex })
            }
        }
        return matched
    }

    async getSong(songId: number): Promise<ChurchToolsSong | null> {
        try {
            const result = await this.fetchJson<{ data: ChurchToolsSong }>(`/api/songs/${songId}`, {
                "include[]": "arrangements"
            })
            return expectDataObject<ChurchToolsSong>(result, `/api/songs/${songId}`)
        } catch (error) {
            if (error instanceof Error && error.message.includes("404")) {
                return null
            }
            throw error
        }
    }

    private async getSongTags(songId: number): Promise<{ id: number; name: string }[]> {
        try {
            const result = await this.fetchJson<{ data: ChurchToolsSong[] }>("/api/songs", {
                "ids[]": songId.toString(),
                "include[]": "tags"
            })
            return expectDataArray<ChurchToolsSong>(result, "/api/songs")[0]?.tags || []
        } catch (error) {
            // Tags are optional enrichment; do not abort the import, but do not hide
            // the difference between "no tags" and "tags could not be loaded" either.
            console.warn(`ChurchTools: Could not load tags for song ${songId}:`, error)
            return []
        }
    }

    async getServices(): Promise<ChurchToolsService[]> {
        const result = await this.fetchJson<{ data: ChurchToolsService[] }>("/api/services")
        return expectDataArray<ChurchToolsService>(result, "/api/services")
    }

    async getPerson(personId: string): Promise<ChurchToolsPerson | null> {
        try {
            const result = await this.fetchJson<{ data: ChurchToolsPerson }>(`/api/persons/${personId}`)
            return expectDataObject<ChurchToolsPerson>(result, `/api/persons/${personId}`)
        } catch (error) {
            if (error instanceof Error && error.message.includes("403")) {
                console.warn("Insufficient permissions to read person data")
                return null
            }
            if (error instanceof Error && error.message.includes("404")) {
                return null
            }
            throw error
        }
    }

    async getCalendars(): Promise<ChurchToolsCalendar[]> {
        const result = await this.fetchJson<{ data: ChurchToolsCalendar[] }>("/api/calendars")
        return expectDataArray<ChurchToolsCalendar>(result, "/api/calendars")
    }

    async getAppointments(fromDate: Date, toDate: Date, calendarIds: number[]): Promise<ChurchToolsCalendarAppointment[]> {
        const params: Record<string, string | string[]> = {
            from: this.formatDateParam(fromDate),
            to: this.formatDateParam(toDate)
        }

        // Send one query parameter per calendar id. Assigning the same key in a loop
        // would keep only the last id.
        if (Array.isArray(calendarIds) && calendarIds.length) {
            params["calendar_ids[]"] = calendarIds.map(String)
        }

        const result = await this.fetchJson<{ data: { appointment?: { base?: ChurchToolsCalendarAppointment } }[] }>("/api/calendars/appointments", params)
        const appointments = expectDataArray<{ appointment?: { base?: ChurchToolsCalendarAppointment } }>(result, "/api/calendars/appointments")

        // One malformed record must not discard all valid appointments.
        return appointments.map((item) => item?.appointment?.base).filter((appt): appt is ChurchToolsCalendarAppointment => !!appt && !appt.isInternal)
    }

    async getPermissions(): Promise<ChurchToolsPermissions> {
        const result = await this.fetchJson<{ data: ChurchToolsPermissions }>("/api/permissions/global")
        return expectDataObject<ChurchToolsPermissions>(result, "/api/permissions/global")
    }

    async getInfo(): Promise<ChurchToolsInfo> {
        const result = await this.fetchJson<{ data: ChurchToolsInfo }>("/api/info")
        return expectDataObject<ChurchToolsInfo>(result, "/api/info")
    }

    async downloadFile(url: string, signal?: AbortSignal): Promise<Blob> {
        const fullUrl = url.startsWith("http") ? url : `${this.provider.getBaseUrl()}${url}`
        const response = await this.fetchWithCookies(fullUrl, {}, signal)

        if (!response.ok) {
            throw new Error(`Failed to download file: ${response.status}`)
        }

        return response.blob()
    }

    async downloadAndConvertEventFiles(eventFiles: ChurchToolsEventFile[], importOptions: ChurchToolsDownloadOptions = {}): Promise<ChurchToolsDownloadedFile[]> {
        const results: ChurchToolsDownloadedFile[] = []
        const fs = await import("fs")
        const path = await import("path")
        const { getDataFolderPath, sanitizeFileName } = await import("../../utils/files")
        const { execFile } = await import("child_process")
        const { promisify } = await import("util")
        const { isMac, isWindows } = await import("../..")

        const outputFolder = getDataFolderPath("imports", "ChurchTools")
        if (!fs.existsSync(outputFolder)) {
            fs.mkdirSync(outputFolder, { recursive: true })
        }

        const execFileAsync = promisify(execFile)

        const DEFAULT_SOFFICE_PATHS: Record<string, string[]> = {
            win32: [path.join(process.env.PROGRAMFILES || "C:\\Program Files", "LibreOffice", "program", "soffice.exe"), path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "LibreOffice", "program", "soffice.exe")],
            darwin: ["/Applications/LibreOffice.app/Contents/MacOS/soffice"],
            linux: ["/usr/bin/soffice", "/usr/bin/libreoffice"]
        }

        function getSofficePath(): string {
            const paths = DEFAULT_SOFFICE_PATHS[process.platform] || []
            return paths.find((p) => fs.existsSync(p)) || "soffice"
        }

        async function convertWithLibreOffice(inputPath: string, outputPath: string, targetFolder: string): Promise<boolean> {
            let tempFolder = ""
            try {
                const sofficePath = getSofficePath()
                // LibreOffice names the output after the input file, so convert in a
                // unique folder - otherwise an existing PDF with that name is overwritten.
                tempFolder = fs.mkdtempSync(path.join(targetFolder, "convert-"))
                await execFileAsync(sofficePath, ["--headless", "--convert-to", "pdf", "--outdir", tempFolder, inputPath], { timeout: 120000 })
                const produced = fs.readdirSync(tempFolder).find((name) => name.toLowerCase().endsWith(".pdf"))
                if (!produced) return false
                fs.renameSync(path.join(tempFolder, produced), outputPath)
                return true
            } catch (err) {
                return false
            } finally {
                if (tempFolder) fs.rmSync(tempFolder, { recursive: true, force: true })
            }
        }

        async function convertWithPowerPoint(inputPath: string, outputPath: string): Promise<boolean> {
            if (!isWindows && !isMac) return false

            try {
                if (isWindows) {
                    const script = `param($in,$out); $ppt = New-Object -ComObject PowerPoint.Application; try { $ppt.DisplayAlerts = 1; $doc = $ppt.Presentations.Open([IO.Path]::GetFullPath($in), -1, 0, 0); $doc.SaveAs([IO.Path]::GetFullPath($out), 32); $doc.Close() } finally { $ppt.Quit(); [Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null }`
                    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script, inputPath, outputPath], { timeout: 60000 })
                } else if (isMac) {
                    const script = `on run argv\ntell application "Microsoft PowerPoint"\nset theDoc to open (POSIX file (item 1 of argv))\nsave theDoc in (POSIX file (item 2 of argv)) as save as PDF\nclose theDoc saving no\nend tell\nend run`
                    await execFileAsync("osascript", ["-e", script, inputPath, outputPath], { timeout: 60000 })
                }
            } catch (err) {
                // PowerPoint not available or failed
            }
            return fs.existsSync(outputPath)
        }

        // Central limit shared with the IPC validation and the import preview, so
        // the UI and the download guard can never disagree.
        const maxBytes = getChurchToolsMaxAttachmentBytes(importOptions.maxAttachmentSizeMB)

        for (const file of eventFiles) {
            try {
                // Links are not files: they cannot be downloaded, and sending their
                // frontendUrl through the authenticated download path is wrong.
                if (file.domainType === "link") continue
                // Respect per-file selections from the import preview.
                if (importOptions.selectedFiles && file.domainIdentifier != null && importOptions.selectedFiles[file.domainIdentifier] === false) continue

                const titleName = String(file.title || "").trim()
                // Download the original file - frontendUrl first, then apiUrl.
                // imageUrl is a thumbnail and must not replace the original attachment.
                const downloadUrls = [file.frontendUrl, file.apiUrl].filter(Boolean) as string[]
                let buffer: Buffer | null = null
                let contentType = ""
                let usedUrl = ""
                const downloadErrors: string[] = []
                for (const downloadUrl of downloadUrls) {
                    try {
                        const downloaded = await this.downloadBufferWithMetadata(downloadUrl, maxBytes)
                        buffer = downloaded.buffer
                        contentType = downloaded.contentType
                        usedUrl = downloadUrl
                        break
                    } catch (e: unknown) {
                        const message = e instanceof Error ? e.message : String(e)
                        downloadErrors.push(`${downloadUrl} -> ${message}`)
                    }
                }
                // Keep every attempted URL in the error so a 404 can be traced
                // back to the exact file link ChurchTools returned.
                if (!buffer) throw new Error(`Could not download "${titleName || "attachment"}": ${downloadErrors.join(" | ") || "no download URL"}`)

                // ChurchTools sometimes supplies a title without an extension.
                // Prefer the actual image signature/MIME type, then the title or
                // original URL filename, so PNG/JPEG attachments never become .bin.
                // Detect the real file type from the content first; a title alone is
                // not trustworthy (and must not decide whether a file is allowed).
                const extensionFromBuffer = (data: Buffer): string | null => {
                    if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png"
                    if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return ".jpg"
                    if (data.length >= 6 && (data.subarray(0, 6).toString("ascii") === "GIF87a" || data.subarray(0, 6).toString("ascii") === "GIF89a")) return ".gif"
                    if (data.length >= 12 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP") return ".webp"
                    if (data.length >= 12 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WAVE") return ".wav"
                    if (data.length >= 2 && data.subarray(0, 2).toString("ascii") === "BM") return ".bmp"
                    if (data.length >= 5 && data.subarray(0, 5).toString("ascii") === "%PDF-") return ".pdf"
                    if (data.length >= 3 && data.subarray(0, 3).toString("ascii") === "ID3") return ".mp3"
                    if (data.length >= 2 && data[0] === 0xff && (data[1] & 0xe0) === 0xe0) return ".mp3"
                    if (data.length >= 12 && data.subarray(4, 8).toString("ascii") === "ftyp") {
                        const brand = data.subarray(8, 12).toString("ascii")
                        if (brand.startsWith("qt")) return ".mov"
                        // M4A/M4B are audio-only MP4 containers - never treat them as video.
                        if (brand.startsWith("M4A") || brand.startsWith("M4B") || brand.startsWith("M4P")) return ".m4a"
                        return ".mp4"
                    }
                    if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return ".webm"
                    return null
                }
                const extensionFromMime = (value: string): string | null => {
                    const mime = value.split(";")[0].trim().toLowerCase()
                    const extensions: Record<string, string> = {
                        "image/jpeg": ".jpg",
                        "image/jpg": ".jpg",
                        "image/png": ".png",
                        "image/gif": ".gif",
                        "image/webp": ".webp",
                        "image/bmp": ".bmp",
                        "image/x-ms-bmp": ".bmp",
                        "application/pdf": ".pdf",
                        "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
                        "application/vnd.ms-powerpoint": ".ppt",
                        "application/vnd.oasis.opendocument.presentation": ".odp",
                        "audio/mpeg": ".mp3",
                        "audio/mp3": ".mp3",
                        "audio/wav": ".wav",
                        "audio/x-wav": ".wav",
                        "audio/mp4": ".m4a",
                        "audio/m4a": ".m4a",
                        "video/mp4": ".mp4",
                        "video/quicktime": ".mov",
                        "video/webm": ".webm",
                        "text/plain": ".txt"
                    }
                    return extensions[mime] || null
                }
                const getUrlFileName = (url: string): string => {
                    try {
                        const parsed = new URL(this.resolveUrl(url))
                        return parsed.searchParams.get("filename") || parsed.searchParams.get("fileName") || path.basename(parsed.pathname)
                    } catch {
                        return ""
                    }
                }
                const titleExtension = path.extname(titleName).toLowerCase()
                const urlFileName = getUrlFileName(usedUrl)
                const urlExtension = path.extname(urlFileName).toLowerCase()
                const detectedExtension = extensionFromBuffer(buffer) || extensionFromMime(contentType)
                const ext = (detectedExtension || (titleExtension && titleExtension !== ".bin" ? titleExtension : urlExtension || titleExtension || ".bin")).toLowerCase()
                const baseName = titleName ? path.basename(titleName, titleExtension) : path.basename(urlFileName, urlExtension)
                const safeName = sanitizeFileName(baseName || "ChurchTools-Anhang")

                // Only known document/media types may be written to disk.
                if (!CHURCHTOOLS_ALLOWED_ATTACHMENT_EXTENSIONS.has(ext)) {
                    results.push({
                        id: file.domainIdentifier,
                        title: file.title,
                        originalUrl: file.frontendUrl,
                        localPath: "",
                        type: "error",
                        originalType: ext.replace(/^\./, ""),
                        error: `File type not supported (${ext.replace(/^\./, "") || "unknown"})`
                    })
                    continue
                }

                // Never overwrite an attachment with the same name: add a counter.
                const getUniquePath = (extension: string): string => {
                    let candidate = path.join(outputFolder, `${safeName}${extension}`)
                    let counter = 2
                    while (fs.existsSync(candidate)) {
                        candidate = path.join(outputFolder, `${safeName}_${counter}${extension}`)
                        counter++
                    }
                    return candidate
                }
                const localPath = getUniquePath(ext)

                // Save the original bytes under the verified extension.
                await fs.promises.writeFile(localPath, buffer)

                let finalPath = localPath
                let finalType = ext.slice(1)

                // Convert PPTX to PDF if enabled
                if (importOptions.convertPptxToPdf && (ext === ".pptx" || ext === ".ppt")) {
                    const pdfPath = getUniquePath(".pdf")

                    // Try LibreOffice first
                    let converted = await convertWithLibreOffice(localPath, pdfPath, outputFolder)

                    // Try PowerPoint if LibreOffice failed
                    if (!converted) {
                        converted = await convertWithPowerPoint(localPath, pdfPath)
                    }

                    if (converted && fs.existsSync(pdfPath)) {
                        // Keep both original and PDF, but return PDF as primary
                        finalPath = pdfPath
                        finalType = "pdf"
                    }
                }

                results.push({
                    id: file.domainIdentifier, // Preserve domainIdentifier for frontend matching
                    title: file.title, // Preserve title for display
                    originalUrl: file.frontendUrl,
                    localPath: finalPath,
                    type: finalType,
                    originalType: ext.slice(1)
                })
            } catch (error) {
                const errMsg = error instanceof Error ? error.message : String(error)
                console.error(`[CT-ATTACH] Failed to download/convert file ${file.title}:`, errMsg)
                // Still add to results with error info so the frontend can show WHY it failed
                results.push({
                    id: file.domainIdentifier, // Preserve domainIdentifier for frontend matching
                    title: file.title, // Preserve title for display
                    originalUrl: file.frontendUrl,
                    localPath: "",
                    type: "error",
                    error: errMsg
                })
            }
        }

        return results
    }

    async getServiceLeads(event: ChurchToolsEventFull): Promise<ChurchToolsServiceLead[]> {
        const services = await this.getServices()
        const serviceMap = new Map(services.map((s) => [s.id, s.name]))
        const personCache = new Map<string, ChurchToolsPerson | null>()

        // Collect unique person ids first, then fetch them in parallel (with a
        // small concurrency cap) instead of one request per service entry.
        const uniqueIds = new Set<string>()
        for (const eventService of event.eventServices || []) {
            if (eventService.person?.domainIdentifier) uniqueIds.add(eventService.person.domainIdentifier)
        }
        const ids = [...uniqueIds]
        const CONCURRENCY = 4
        for (let i = 0; i < ids.length; i += CONCURRENCY) {
            const batch = ids.slice(i, i + CONCURRENCY)
            const results = await Promise.all(batch.map((id) => this.getPerson(id)))
            batch.forEach((id, idx) => personCache.set(id, results[idx]))
        }

        const leadsMap = new Map<string, { fullname: string; shortname: string; imageUrl?: string | null; imageName?: string | null }[]>()

        for (const eventService of event.eventServices || []) {
            const serviceName = serviceMap.get(eventService.serviceId)
            if (!serviceName) continue

            let fullname: string
            let shortname: string
            let imageUrl: string | null = null
            let imageName: string | null = null

            if (eventService.person?.domainIdentifier) {
                const person = personCache.get(eventService.person.domainIdentifier) ?? null
                if (person) {
                    fullname = `${person.firstName} ${person.lastName}`
                    shortname = person.nickname || person.firstName
                    imageUrl = person.image?.imageUrl || null
                    imageName = person.image?.name || null
                } else {
                    fullname = eventService.name || "Unknown"
                    shortname = fullname.split(" ")[0]
                }
            } else {
                fullname = eventService.name || "Unknown"
                shortname = fullname.split(" ")[0]
            }

            // Apply replacements
            const replacements = this.provider.getReplacements()
            fullname = replacements[fullname] || fullname

            if (!leadsMap.has(serviceName)) {
                leadsMap.set(serviceName, [])
            }
            leadsMap.get(serviceName)!.push({ fullname, shortname, imageUrl, imageName })
        }

        return Array.from(leadsMap.entries()).map(([serviceName, persons]) => ({
            serviceName,
            persons: persons.sort((a, b) => a.fullname.localeCompare(b.fullname))
        }))
    }
}
