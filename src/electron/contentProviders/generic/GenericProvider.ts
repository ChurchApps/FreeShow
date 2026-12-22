import type express from "express"
import { ToMain } from "../../../types/IPC/ToMain"
import { getContentProviderAccess, setContentProviderAccess } from "../../data/contentProviders"
import { sendToMain } from "../../IPC/main"
import { ContentProvider, type BaseAuthData } from "../base/ContentProvider"
import type { GenericProviderConfig, GenericProviderPublicConfig, GenericService, GenericServiceItem, LoadGenericServicesOptions } from "./types"

const CONFIG_SCOPE = "config"
const REQUEST_TIMEOUT_MS = 15000

function headersFor(apiKey?: string): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json" }
    if (apiKey?.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`
    return headers
}

async function fetchJson<T>(url: string, apiKey?: string): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
        const res = await fetch(url, { headers: headersFor(apiKey), signal: controller.signal })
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

    constructor() {
        super({ providerId: "generic", displayName: "Custom Provider", port: 0, clientId: "", clientSecret: "", apiUrl: "", scopes: [CONFIG_SCOPE] as const })
    }

    getConfig(): GenericProviderConfig | null {
        const cfg = getContentProviderAccess("generic", CONFIG_SCOPE) as GenericProviderConfig | null
        return cfg?.endpoint ? cfg : null
    }

    getPublicConfig(): GenericProviderPublicConfig | null {
        const cfg = this.getConfig()
        if (!cfg) return null
        return { endpoint: cfg.endpoint, hasApiKey: !!cfg.apiKey, name: cfg.name, website: cfg.website }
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

        let manifest: { name?: string; website?: string }
        try {
            manifest = await fetchJson(`${endpoint}/manifest`, apiKey)
        } catch (err: any) {
            return { success: false, error: err?.name === "AbortError" ? "Connection timed out" : err?.message || "Failed to connect" }
        }

        const config: GenericProviderConfig = {
            endpoint,
            apiKey,
            name: manifest?.name?.trim() || new URL(endpoint).hostname,
            website: manifest?.website?.trim() || undefined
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
        setContentProviderAccess("generic", CONFIG_SCOPE, null)
        this.access = null
    }

    async apiRequest(data: any): Promise<any> {
        const cfg = this.getConfig()
        if (!cfg) throw new Error("Custom provider is not configured")
        return fetchJson(`${cfg.endpoint}/${String(data.endpoint || "").replace(/^\/+/, "")}`, cfg.apiKey)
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
            const data = await fetchJson<{ services?: GenericService[] } | GenericService[]>(`${cfg.endpoint}/services${query}`, cfg.apiKey)
            services = Array.isArray(data) ? data : data?.services || []
        } catch (err: any) {
            const message = err?.name === "AbortError" ? "Request timed out" : err?.message || "Unknown error"
            sendToMain(ToMain.ALERT, `Could not load services from ${cfg.name}:<br>${message}`)
            return
        }

        // Client-side fallback filtering in case the provider ignores query params
        if (options?.serviceId) {
            services = services.filter((s) => s?.id === options.serviceId)
        }
        if (options?.limit && options.limit > 0) {
            services = services.slice(0, options.limit)
        }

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

    protected handleAuthCallback(_req: express.Request, _res: express.Response): void {}
    protected async refreshToken(): Promise<BaseAuthData | null> {
        return null
    }
    protected async authenticate(): Promise<BaseAuthData | null> {
        return null
    }
}
