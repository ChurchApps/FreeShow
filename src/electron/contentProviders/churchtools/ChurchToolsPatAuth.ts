/**
 * ChurchTools PAT authentication helper.
 * Stores the personal access token in memory and performs all ChurchTools API requests.
 */
import type { ChurchToolsAuthData, ChurchToolsScopes, ChurchToolsConfig } from "./types"

/**
 * ChurchTools Personal Access Token Authentication
 *
 * Alternative to OAuth 2.0 for users without admin access to create OAuth clients.
 * Uses a static Personal Access Token (PAT) from ChurchTools API settings.
 *
 * @module ChurchToolsPatAuth
 */

export interface ChurchToolsConnectionResult {
    success: boolean
    message: string
    status?: number
    errorCode?: "invalid_url" | "insecure_url" | "auth" | "permission" | "not_found" | "network" | "timeout" | "server" | "rate_limit" | "format" | "unknown"
}

import { buildChurchToolsApiUrl, normalizeChurchToolsToken, normalizeChurchToolsUrl } from "../../../shared/churchtoolsUrl"
import { redact } from "../../../shared/redact"

/** Backwards-compatible wrapper; all URL policy lives in the shared helper. */
export function normalizeChurchToolsBaseUrl(input: string | undefined): string {
    const result = normalizeChurchToolsUrl(input || "")
    if (!result.ok) {
        const messages = {
            empty: "ChurchTools base URL is empty",
            invalid: "ChurchTools base URL is invalid",
            credentials_in_url: "ChurchTools credentials must be entered in the Personal Access Token field, not embedded in the URL",
            unsupported_scheme: "ChurchTools base URL must use http:// or https://",
            insecure_http: "ChurchTools requires HTTPS for public servers because the Personal Access Token would otherwise be sent unencrypted. HTTP is allowed only for local/private network hosts."
        }
        throw new Error(messages[result.error])
    }
    return result.url
}

export class ChurchToolsPatAuth {
    private config: ChurchToolsConfig
    private pat: string | null = null

    constructor(config: ChurchToolsConfig) {
        this.config = config
        if (this.config.baseUrl) this.config.baseUrl = normalizeChurchToolsBaseUrl(this.config.baseUrl)
    }

    /**
     * Initialize with PAT from config
     */
    initialize(config: ChurchToolsConfig): void {
        this.config = config
        this.pat = normalizeChurchToolsToken(config.pat || "") || null
        if (this.config.baseUrl) this.config.baseUrl = normalizeChurchToolsBaseUrl(this.config.baseUrl)
    }

    /**
     * Check if PAT is configured
     */
    isConfigured(): boolean {
        return !!this.pat && this.pat.length > 0
    }

    /**
     * Get the PAT (used as Bearer token)
     */
    getAccessToken(): string | null {
        return this.pat
    }

    /**
     * Get base URL for API requests
     */
    getBaseUrl(): string {
        return this.config.baseUrl
    }

    /**
     * Get name replacements for person names
     */
    getReplacements(): Record<string, string> {
        return this.config.replacements || {}
    }

    /**
     * Test connection with the configured PAT and return a structured result.
     * The timeout covers both the response headers and the response body.
     */
    async testConnectionDetailed(): Promise<ChurchToolsConnectionResult> {
        if (!this.pat) {
            return { success: false, errorCode: "auth", message: "No Personal Access Token configured." }
        }

        try {
            const response = await fetch(buildChurchToolsApiUrl(this.config.baseUrl, "/api/info"), {
                headers: {
                    Accept: "application/json",
                    Authorization: `Login ${this.pat}`
                },
                signal: AbortSignal.timeout(20000)
            })

            // Read the body while the timeout is still active. A server that sends
            // headers and then stalls the body must not hang the connection test.
            let bodyText = ""
            try {
                bodyText = await response.text()
            } catch {
                // The status code remains authoritative if the response body is unreadable.
            }

            if (!response.ok) {
                const errorCode = response.status === 401 ? "auth" : response.status === 403 ? "permission" : response.status === 404 ? "not_found" : response.status === 429 || response.status === 503 ? "rate_limit" : response.status >= 500 ? "server" : "unknown"
                const hint = response.status === 401 ? "The Personal Access Token is invalid or expired." : response.status === 403 ? "The token lacks the required permissions." : response.status === 429 || response.status === 503 ? "The ChurchTools server is rate-limiting or temporarily unavailable. Please wait a minute and try again." : "Check Base URL and Personal Access Token."
                return {
                    success: false,
                    status: response.status,
                    errorCode,
                    message: `Connection failed (HTTP ${response.status}). ${hint}`
                }
            }

            // A catch-all/SPA route can answer 200 with HTML - that is not ChurchTools.
            let info: unknown = null
            try {
                info = JSON.parse(bodyText)
            } catch {
                info = null
            }
            if (!info || typeof info !== "object") {
                return { success: false, status: response.status, errorCode: "format", message: "The server did not return a ChurchTools API response. Check the address (and the subpath on self-hosted servers)." }
            }

            return { success: true, status: response.status, message: "Connection successful!" }
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error)
            const errorName = error instanceof Error ? error.name : ""
            if (errorName === "TimeoutError" || errorName === "AbortError") {
                return { success: false, errorCode: "timeout", message: "Connection timed out." }
            }
            if (/certificate|cert_|tls|ssl/i.test(message)) {
                return { success: false, errorCode: "network", message: "TLS/certificate error. Check the server certificate and HTTPS address." }
            }
            if (/ENOTFOUND|EAI_AGAIN|name not resolved|getaddrinfo/i.test(message)) {
                return { success: false, errorCode: "network", message: "ChurchTools host could not be found (DNS). Check the address and network connection." }
            }
            if (message.includes("Invalid URL")) {
                return { success: false, errorCode: "invalid_url", message: "Invalid ChurchTools address." }
            }
            return { success: false, errorCode: "network", message: "Could not reach the ChurchTools server. Check the address and network connection." }
        }
    }

    /**
     * Test connection with PAT
     * Returns auth data structure compatible with OAuth flow
     */
    async testConnection(): Promise<ChurchToolsAuthData | null> {
        const result = await this.testConnectionDetailed()
        if (!result.success) return null

        // Return mock auth data structure for compatibility
        return {
            access_token: this.pat!,
            refresh_token: "",
            token_type: "Bearer",
            created_at: Date.now(),
            expires_in: 0, // PAT doesn't expire
            scope: "pat" as ChurchToolsScopes
        }
    }

    /**
     * Connect with PAT (just validates it works)
     */
    async connect(): Promise<ChurchToolsAuthData | null> {
        return this.testConnection()
    }

    /**
     * Disconnect - clear PAT
     */
    disconnect(): void {
        this.pat = null
    }

    /**
     * Check if connected
     */
    isConnected(): boolean {
        return this.isConfigured()
    }

    /**
     * Make authenticated API request
     */
    async apiRequest<T = unknown>(data: { endpoint: string; params?: Record<string, string>; method?: "GET" | "POST" | "PUT" | "DELETE"; data?: unknown }): Promise<T> {
        if (!this.pat) {
            throw new Error("PAT not configured")
        }

        const url = buildChurchToolsApiUrl(this.config.baseUrl, data.endpoint, data.params)

        const options: RequestInit = {
            method: data.method || "GET",
            headers: {
                Accept: "application/json",
                Authorization: `Login ${this.pat}`
            }
        }

        if (data.data) {
            options.body = JSON.stringify(data.data)
            options.headers = {
                ...options.headers,
                "Content-Type": "application/json"
            } as Record<string, string>
        }

        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 20000)
        let response!: Response
        let bodyText = ""
        try {
            response = await fetch(url, { ...options, signal: controller.signal })
            // Keep the timeout active until the body is fully read.
            bodyText = await response.text()
        } finally {
            clearTimeout(timer)
        }

        if (!response.ok) {
            // Server bodies can echo request details; never surface credentials.
            throw new Error(`ChurchTools API error: ${response.status} ${redact(bodyText)}`)
        }

        const contentType = response.headers.get("content-type")
        if (contentType?.includes("application/json")) {
            return (bodyText ? JSON.parse(bodyText) : null) as T
        }
        return bodyText as T
    }
}
