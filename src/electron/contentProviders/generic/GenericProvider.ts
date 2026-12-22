import crypto from "crypto"
import { shell } from "electron"
import type express from "express"
import { ToMain } from "../../../types/IPC/ToMain"
import { getContentProviderAccess, setContentProviderAccess } from "../../data/contentProviders"
import { sendToMain } from "../../IPC/main"
import { ContentProvider, type BaseAuthData } from "../base/ContentProvider"
import { PKCEHelper } from "../base/OAuth2Helper"
import type { GenericOAuthConfig, GenericProviderConfig, GenericProviderPublicConfig, GenericService, GenericServiceItem, GenericTokenData, LoadGenericServicesOptions } from "./types"

const CONFIG_SCOPE = "config"
const OAUTH_PORT = 5504
const REQUEST_TIMEOUT_MS = 15000

function headersFor(token?: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json" }
    if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`
    return headers
}

async function fetchJson<T>(url: string, token?: string): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
        const res = await fetch(url, { headers: headersFor(token), signal: controller.signal })
        if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim())
        return (await res.json()) as T
    } finally {
        clearTimeout(timer)
    }
}

function buildShow(item: GenericServiceItem, categoryName: string) {
    const sections = (item.lyrics || item.description || "").trim().split(/\r?\n\s*\r?\n/).filter(Boolean)
    const slides: Record<string, any> = {}
    const layoutSlides: { id: string }[] = []

    const blocks = sections.length ? sections : [item.title]
    blocks.forEach((block, i) => {
        const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
        if (!lines.length) return

        let group: string | null = i === 0 ? "Verse" : null
        let bodyLines = lines
        if (lines.length > 1 && (/^\[.+\]$/.test(lines[0]) || /^[^:]{1,30}:$/.test(lines[0]))) {
            group = lines[0].replace(/^\[|\]$|:$/g, "").trim()
            bodyLines = lines.slice(1)
        }

        const slideId = `generic-${item.id}-${i + 1}`
        slides[slideId] = {
            group,
            color: "",
            settings: {},
            notes: "",
            items: [{ type: "text", lines: bodyLines.map((value) => ({ align: "", text: [{ value, style: "" }] })), style: "top:120px;left:50px;height:840px;width:1820px;" }]
        }
        layoutSlides.push({ id: slideId })
    })

    const layoutId = `layout-${item.id}`
    return {
        id: `generic_${item.id}`,
        name: item.title,
        category: categoryName,
        timestamps: { created: Date.now(), modified: Date.now(), used: null },
        meta: { title: item.title, ...(item.artist ? { artist: item.artist } : {}), ...(item.ccli_number ? { CCLI: item.ccli_number } : {}), ...(item.key ? { key: item.key } : {}) },
        settings: { activeLayout: layoutId, template: null },
        layouts: { [layoutId]: { name: "Default", notes: item.description || "", slides: layoutSlides } },
        slides,
        media: {},
        origin: "generic"
    }
}

export class GenericProvider extends ContentProvider<"config", BaseAuthData> {
    hasContentLibrary = false
    private pendingOAuth?: {
        resolve: (token: GenericTokenData | null) => void
        codeVerifier: string
        state: string
        auth: GenericOAuthConfig
        server: any
    }

    constructor() {
        super({ providerId: "generic", displayName: "Custom Provider", port: OAUTH_PORT, clientId: "", clientSecret: "", apiUrl: "", scopes: [CONFIG_SCOPE] as const })
    }

    getConfig(): GenericProviderConfig | null {
        const cfg = getContentProviderAccess("generic", CONFIG_SCOPE) as GenericProviderConfig | null
        return cfg?.endpoint ? cfg : null
    }

    getPublicConfig(): GenericProviderPublicConfig | null {
        const cfg = this.getConfig()
        if (!cfg) return null
        return {
            endpoint: cfg.endpoint,
            hasApiKey: !!cfg.apiKey,
            hasAuth: cfg.auth?.type === "oauth2_pkce" ? !!cfg.token?.access_token : !!cfg.apiKey,
            authType: cfg.auth?.type === "oauth2_pkce" ? "oauth2_pkce" : "bearer",
            name: cfg.name,
            website: cfg.website
        }
    }

    private async getValidToken(cfg: GenericProviderConfig): Promise<string | undefined> {
        if (cfg.auth?.type !== "oauth2_pkce") return cfg.apiKey

        const token = cfg.token
        if (!token?.access_token) return undefined

        if (!token.expires_at || Date.now() < token.expires_at - 30000) {
            return token.access_token
        }

        if (!token.refresh_token) return undefined

        const body = new URLSearchParams({
            grant_type: "refresh_token",
            client_id: cfg.auth.client_id,
            refresh_token: token.refresh_token
        })
        const res = await fetch(cfg.auth.token_url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
            body: body.toString()
        })
        if (!res.ok) return undefined

        const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number }
        const refreshed: GenericTokenData = {
            access_token: data.access_token,
            refresh_token: data.refresh_token || token.refresh_token,
            expires_at: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined
        }
        setContentProviderAccess("generic", CONFIG_SCOPE, { ...cfg, token: refreshed })
        return refreshed.access_token
    }

    private startOAuthFlow(auth: GenericOAuthConfig): Promise<GenericTokenData | null> {
        const redirectUri = `http://localhost:${OAUTH_PORT}/auth/complete`
        const codeVerifier = PKCEHelper.generateCodeVerifier()
        const codeChallenge = PKCEHelper.generateCodeChallenge(codeVerifier)
        const state = crypto.randomBytes(16).toString("hex")

        const url = new URL(auth.authorization_url)
        url.searchParams.set("response_type", "code")
        url.searchParams.set("client_id", auth.client_id)
        url.searchParams.set("redirect_uri", redirectUri)
        url.searchParams.set("code_challenge", codeChallenge)
        url.searchParams.set("code_challenge_method", "S256")
        url.searchParams.set("state", state)
        if (auth.scopes?.length) url.searchParams.set("scope", auth.scopes.join(" "))

        return new Promise((resolve) => {
            this.pendingOAuth?.server?.close?.()
            const server = this.app.listen(OAUTH_PORT, "127.0.0.1", () => {
                shell.openExternal(url.toString())
            })
            this.pendingOAuth = { resolve, codeVerifier, state, auth, server }
        })
    }

    protected async handleAuthCallback(req: express.Request, res: express.Response): Promise<void> {
        const pending = this.pendingOAuth
        this.pendingOAuth = undefined
        if (!pending) {
            res.status(400).send(this.errorHtml.replace("{error_msg}", "No pending authorization"))
            return
        }

        const { code, state, error } = req.query as Record<string, string | undefined>
        if (error || !code || state !== pending.state) {
            res.status(400).send(this.errorHtml.replace("{error_msg}", error || "Invalid OAuth callback"))
            pending.server.close()
            pending.resolve(null)
            return
        }

        try {
            const body = new URLSearchParams({
                grant_type: "authorization_code",
                client_id: pending.auth.client_id,
                code,
                redirect_uri: `http://localhost:${OAUTH_PORT}/auth/complete`,
                code_verifier: pending.codeVerifier
            })
            const tokenRes = await fetch(pending.auth.token_url, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
                body: body.toString()
            })
            if (!tokenRes.ok) throw new Error(`HTTP ${tokenRes.status}`)

            const data = (await tokenRes.json()) as { access_token: string; refresh_token?: string; expires_in?: number }
            res.send(this.successHtml)
            pending.server.close()
            pending.resolve({
                access_token: data.access_token,
                refresh_token: data.refresh_token,
                expires_at: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined
            })
        } catch (err: any) {
            res.status(500).send(this.errorHtml.replace("{error_msg}", err?.message || "Token exchange failed"))
            pending.server.close()
            pending.resolve(null)
        }
    }

    async setConfig(input: { endpoint: string; apiKey?: string } | null): Promise<{ success: boolean; config?: GenericProviderPublicConfig; error?: string }> {
        if (!input) {
            this.disconnect()
            return { success: true }
        }

        const endpoint = (input.endpoint || "").trim().replace(/\/+$/, "")
        if (!/^https?:\/\//i.test(endpoint)) return { success: false, error: "Endpoint URL must start with http:// or https://" }

        const existing = this.getConfig()
        const apiKey = input.apiKey?.trim() || (existing?.endpoint === endpoint ? existing.apiKey : undefined)

        let manifest: { name?: string; website?: string; auth?: GenericOAuthConfig }
        try {
            manifest = await fetchJson(`${endpoint}/manifest`, apiKey)
        } catch (err: any) {
            return { success: false, error: err?.name === "AbortError" ? "Connection timed out" : err?.message || "Failed to connect" }
        }

        let token = existing?.endpoint === endpoint ? existing.token : undefined
        const auth = manifest?.auth?.type === "oauth2_pkce" ? manifest.auth : undefined
        if (auth) {
            const result = await this.startOAuthFlow(auth)
            if (!result) return { success: false, error: "OAuth2 sign-in was cancelled or failed" }
            token = result
        }

        const config: GenericProviderConfig = {
            endpoint,
            apiKey: auth ? undefined : apiKey,
            name: manifest?.name?.trim() || new URL(endpoint).hostname,
            website: manifest?.website?.trim() || undefined,
            auth,
            token
        }

        setContentProviderAccess("generic", CONFIG_SCOPE, config)
        return { success: true, config: this.getPublicConfig() || undefined }
    }

    isConnected(): boolean {
        return !!this.getConfig()
    }

    async connect(): Promise<BaseAuthData | null> {
        return null
    }

    disconnect(): void {
        this.pendingOAuth?.server?.close?.()
        this.pendingOAuth = undefined
        setContentProviderAccess("generic", CONFIG_SCOPE, null)
        this.access = null
    }

    async apiRequest(data: any): Promise<any> {
        const cfg = this.getConfig()
        if (!cfg) throw new Error("Custom provider is not configured")
        const token = await this.getValidToken(cfg)
        return fetchJson(`${cfg.endpoint}/${String(data.endpoint || "").replace(/^\/+/, "")}`, token)
    }

    async loadServices(options?: LoadGenericServicesOptions): Promise<void> {
        const cfg = this.getConfig()
        if (!cfg) return

        sendToMain(ToMain.TOAST, `Getting schedules from ${cfg.name}`)

        const params = new URLSearchParams()
        if (options?.fromDate) params.set("from", options.fromDate)
        if (options?.limit) params.set("limit", String(options.limit))
        if (options?.serviceId) params.set("id", options.serviceId)
        const query = params.toString() ? `?${params.toString()}` : ""

        let services: GenericService[]
        try {
            const token = await this.getValidToken(cfg)
            const data = await fetchJson<{ services?: GenericService[] } | GenericService[]>(`${cfg.endpoint}/services${query}`, token)
            services = Array.isArray(data) ? data : data?.services || []
        } catch (err: any) {
            const message = err?.name === "AbortError" ? "Request timed out" : err?.message || "Unknown error"
            sendToMain(ToMain.ALERT, `Could not load services from ${cfg.name}:<br>${message}`)
            return
        }

        if (options?.serviceId) services = services.filter((s) => s?.id === options.serviceId)
        if (options?.limit && options.limit > 0) services = services.slice(0, options.limit)

        const shows: any[] = []
        const seen = new Set<string>()
        const projects = services
            .filter((s) => s?.id)
            .map((s) => {
                const items = s.items || []
                for (const item of items) {
                    if (!item?.id || item.type === "header" || item.type === "section") continue
                    if (!seen.has(item.id)) {
                        seen.add(item.id)
                        shows.push(buildShow(item, cfg.name))
                    }
                }
                const scheduled = s.scheduled_time ? new Date(s.scheduled_time).getTime() : undefined
                const updatedAt = s.updated_at ? new Date(s.updated_at).getTime() : undefined
                return {
                    id: `generic_${s.id}`,
                    name: s.title,
                    created: scheduled && !Number.isNaN(scheduled) ? scheduled : Date.now(),
                    modified: updatedAt && !Number.isNaN(updatedAt) ? updatedAt : Date.now(),
                    scheduledTo: scheduled && !Number.isNaN(scheduled) ? scheduled : undefined,
                    parent: cfg.name,
                    folderPath: s.folder,
                    shows: items.map((item) => (item.type === "header" || item.type === "section" ? { id: `section_${item.id}`, type: "section" as const, name: item.title, notes: item.description || "" } : { id: `generic_${item.id}`, name: item.title, type: "show" as const }))
                }
            })

        sendToMain(ToMain.TOAST, `Loaded ${projects.length} service(s) from ${cfg.name}`)
        sendToMain(ToMain.PROVIDER_PROJECTS, { providerId: "generic", categoryName: cfg.name, shows, projects })
    }

    async startupLoad(): Promise<void> {
        if (this.isConnected()) await this.loadServices()
    }

    protected async refreshToken(): Promise<BaseAuthData | null> {
        return null
    }
    protected async authenticate(): Promise<BaseAuthData | null> {
        return null
    }
}
