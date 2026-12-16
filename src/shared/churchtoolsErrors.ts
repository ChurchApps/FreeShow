/**
 * Stable error codes returned by the ChurchTools IPC handlers.
 * The frontend translates these instead of matching English error text.
 */
export type ChurchToolsErrorCode = "auth" | "permission" | "not_found" | "network" | "timeout" | "server" | "rate_limit" | "invalid_url" | "insecure_url" | "format" | "provider_missing" | "no_agenda" | "event_not_found" | "missing_token" | "unknown"
