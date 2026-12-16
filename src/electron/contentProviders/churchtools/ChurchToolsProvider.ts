/**
 * ChurchTools content provider.
 * Acts as the single entry point for all ChurchTools functionality used by FreeShow.
 * Delegates ChurchTools event data access to the import module and authentication to PAT auth.
 */
import { ContentProvider } from "../base/ContentProvider"
import { setContentProviderAccess } from "../../data/contentProviders"
import { ChurchToolsPatAuth, normalizeChurchToolsBaseUrl } from "./ChurchToolsPatAuth"
import { isSameChurchToolsBaseUrl, normalizeChurchToolsToken } from "../../../shared/churchtoolsUrl"
import type { ChurchToolsConnectionResult } from "./ChurchToolsPatAuth"
import { ChurchToolsImport } from "./ChurchToolsImport"
import { getChurchToolsCredentials } from "./ChurchToolsCredentials"
import type { ChurchToolsScopes, ChurchToolsAuthData, ChurchToolsRequestData, ChurchToolsEvent, ChurchToolsEventFull, ChurchToolsAgenda, ChurchToolsSong, ChurchToolsService, ChurchToolsPerson, ChurchToolsCalendar, ChurchToolsCalendarAppointment, ChurchToolsPermissions, ChurchToolsInfo, ChurchToolsConfig, ChurchToolsServiceLead, ChurchToolsEventFile, ChurchToolsDownloadOptions } from "./types"

export type { ChurchToolsScopes } from "./types"
export type { ChurchToolsAuthData } from "./types"
export type { ChurchToolsConfig } from "./types"

export class ChurchToolsProvider extends ContentProvider<ChurchToolsScopes, ChurchToolsAuthData> {
    private patAuth: ChurchToolsPatAuth
    private importModule: ChurchToolsImport

    constructor() {
        super({
            providerId: "churchtools",
            displayName: "ChurchTools",
            port: 5503,
            clientId: "",
            clientSecret: "",
            apiUrl: "",
            scopes: ["calendar", "services", "songs", "events", "persons", "files", "pat"] as const
        })

        this.patAuth = new ChurchToolsPatAuth(this.config as unknown as ChurchToolsConfig)
        this.importModule = new ChurchToolsImport(this)
    }

    getAuthMethod(): "pat" {
        return "pat"
    }

    getRequestHeaders(extra: Record<string, string> = {}): Record<string, string> {
        const token = this.patAuth.getAccessToken()
        return {
            Accept: "application/json",
            Authorization: token ? `Login ${token}` : "",
            ...extra
        }
    }

    getBaseUrl(): string {
        return this.patAuth.getBaseUrl()
    }

    getAccessToken(): string {
        return this.patAuth.getAccessToken() || ""
    }

    getReplacements(): Record<string, string> {
        return this.patAuth.getReplacements()
    }

    initialize(config: Partial<ChurchToolsConfig> & { baseUrl: string }): Promise<void> {
        // Reject invalid/insecure URLs before any PAT-bearing request is made.
        const normalizedBaseUrl = normalizeChurchToolsBaseUrl(config.baseUrl)
        config.baseUrl = normalizedBaseUrl
        this.patAuth.initialize(config as ChurchToolsConfig)
        // The provider instance is reused across IPC calls. Never carry a file
        // session cookie from a previous ChurchTools host or PAT into a new one.
        this.importModule.resetDownloadSession()
        return Promise.resolve()
    }

    /**
     * Detailed connection diagnostics for the settings UI.
     * Unlike connect(), this never persists credentials.
     */
    async testConnectionDetailed(config?: Partial<ChurchToolsConfig> & { baseUrl: string; pat?: string }): Promise<ChurchToolsConnectionResult> {
        if (!config) return this.patAuth.testConnectionDetailed()

        // Test unsaved form credentials in an isolated auth helper. A connection
        // test must not replace the active provider config or persist an ACCESS token.
        const testAuth = new ChurchToolsPatAuth({
            baseUrl: config.baseUrl,
            pat: normalizeChurchToolsToken(config.pat || "")
        } as ChurchToolsConfig)
        testAuth.initialize({
            baseUrl: config.baseUrl,
            pat: normalizeChurchToolsToken(config.pat || "")
        } as ChurchToolsConfig)
        return testAuth.testConnectionDetailed()
    }

    /** Reads permissions using temporary credentials without changing provider state. */
    async getPermissionsWithConfig(config: Partial<ChurchToolsConfig> & { baseUrl: string; pat?: string }): Promise<ChurchToolsPermissions> {
        const temporaryProvider = new ChurchToolsProvider()
        await temporaryProvider.initialize(config)
        return temporaryProvider.getPermissions()
    }

    isConnected(scope: ChurchToolsScopes): boolean {
        void scope
        return this.patAuth.isConnected()
    }

    async connect(scope: ChurchToolsScopes): Promise<ChurchToolsAuthData | null> {
        void scope
        const result = await this.patAuth.connect()
        this.access = result
        // Only persist a connection marker. The PAT itself is stored encrypted in
        // SETTINGS (ChurchToolsCredentials) - ACCESS.json is not encrypted.
        if (result) setContentProviderAccess("churchtools", "events" as ChurchToolsScopes, { ...result, access_token: "", refresh_token: "" })
        return result
    }

    disconnect(scope?: ChurchToolsScopes): void {
        this.patAuth.disconnect()
        setContentProviderAccess("churchtools", scope || "events", null)
        this.access = null
    }

    endSession(): void {
        this.access = null
    }

    async apiRequest<T = unknown>(data: ChurchToolsRequestData & { scope: ChurchToolsScopes }): Promise<T> {
        return this.patAuth.apiRequest<T>(data)
    }

    loadServices(): Promise<void> {
        return this.importModule.loadServices()
    }

    async startupLoad(scope: ChurchToolsScopes, data?: unknown): Promise<void> {
        const startupData = data && typeof data === "object" ? (data as { config?: Partial<ChurchToolsConfig>; baseUrl?: string }) : undefined
        const cfg = (startupData?.config || startupData) as Partial<ChurchToolsConfig> | undefined
        // After a restart the renderer only knows the base URL; the token lives
        // encrypted in the main process. A stored token is only used for the
        // address it was saved for - never for a renderer-chosen origin.
        let baseUrl = cfg?.baseUrl
        let pat = cfg?.pat
        if (!baseUrl || !pat) {
            const stored = getChurchToolsCredentials()
            baseUrl = baseUrl || stored.baseUrl
            const sameBase = isSameChurchToolsBaseUrl(baseUrl, stored.baseUrl)
            pat = pat || (sameBase ? stored.pat : "")
        }
        if (baseUrl) await this.initialize({ ...(cfg || {}), baseUrl, pat } as Partial<ChurchToolsConfig> & { baseUrl: string })
        const connected = await this.connect(scope)
        if (!connected) return

        await this.importModule.loadServices()
    }

    async getEvents(fromDate: Date, toDate?: Date): Promise<ChurchToolsEvent[]> {
        return this.importModule.getEvents(fromDate, toDate)
    }
    async getNextEvent(fromDate: Date, agendaRequired = false): Promise<ChurchToolsEvent | null> {
        return this.importModule.getNextEvent(fromDate, agendaRequired)
    }
    async getFullEvent(event: Pick<ChurchToolsEvent, "id">): Promise<ChurchToolsEventFull | null> {
        return this.importModule.getFullEvent(event)
    }
    async getEventAgenda(event: Pick<ChurchToolsEvent, "id">): Promise<ChurchToolsAgenda | null> {
        return this.importModule.getEventAgenda(event)
    }
    async getSongs(event?: Pick<ChurchToolsEvent, "id">, requireTags = true): Promise<ChurchToolsSong[]> {
        return this.importModule.getSongs(event, requireTags)
    }
    async matchSongsFromAgenda(agendaItems: { title?: string; type?: string }[]): Promise<ChurchToolsSong[]> {
        return this.importModule.matchSongsFromAgenda(agendaItems)
    }
    async attachLocalLyrics(songs: ChurchToolsSong[], folderPath: string): Promise<void> {
        return this.importModule.attachLocalLyrics(songs, folderPath)
    }
    async attachSngLyrics(songs: ChurchToolsSong[]): Promise<void> {
        return this.importModule.attachSngLyrics(songs)
    }
    async downloadAndConvertEventFiles(eventFiles: ChurchToolsEventFile[], options?: ChurchToolsDownloadOptions) {
        return this.importModule.downloadAndConvertEventFiles(eventFiles, options)
    }
    async getAllSongs(): Promise<ChurchToolsSong[]> {
        return this.importModule.getAllSongs()
    }
    async getSong(songId: number): Promise<ChurchToolsSong | null> {
        return this.importModule.getSong(songId)
    }
    async getServices(): Promise<ChurchToolsService[]> {
        return this.importModule.getServices()
    }
    async getPerson(personId: string): Promise<ChurchToolsPerson | null> {
        return this.importModule.getPerson(personId)
    }
    async getCalendars(): Promise<ChurchToolsCalendar[]> {
        return this.importModule.getCalendars()
    }
    async getAppointments(fromDate: Date, toDate: Date, calendarIds: number[]): Promise<ChurchToolsCalendarAppointment[]> {
        return this.importModule.getAppointments(fromDate, toDate, calendarIds)
    }
    async getPermissions(): Promise<ChurchToolsPermissions> {
        return this.importModule.getPermissions()
    }
    async getInfo(): Promise<ChurchToolsInfo> {
        return this.importModule.getInfo()
    }
    async downloadFile(url: string, signal?: AbortSignal): Promise<Blob> {
        return this.importModule.downloadFile(url, signal)
    }
    async getServiceLeads(event: ChurchToolsEventFull): Promise<ChurchToolsServiceLead[]> {
        return this.importModule.getServiceLeads(event)
    }
    protected handleAuthCallback(): void {
        /* no OAuth */
    }
    protected refreshToken(): Promise<ChurchToolsAuthData | null> {
        const token = this.patAuth.getAccessToken()
        return Promise.resolve(token ? { access_token: token, refresh_token: "", token_type: "Bearer", created_at: Date.now(), expires_in: 0, scope: "pat" as ChurchToolsScopes } : null)
    }
    protected async authenticate(scope: ChurchToolsScopes): Promise<ChurchToolsAuthData | null> {
        void scope
        return this.patAuth.connect()
    }
}
