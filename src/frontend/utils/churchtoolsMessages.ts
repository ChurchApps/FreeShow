import { translateText } from "./language"
import type { ChurchToolsErrorCode } from "../../shared/churchtoolsErrors"

const ERROR_CODE_KEYS: Record<ChurchToolsErrorCode, string> = {
    auth: "churchtools.error_auth",
    permission: "churchtools.error_permissions",
    not_found: "churchtools.error_not_found",
    network: "churchtools.error_connection",
    timeout: "churchtools.error_timeout",
    server: "churchtools.error_server",
    rate_limit: "churchtools.error_rate_limit",
    invalid_url: "churchtools.error_address_invalid",
    insecure_url: "churchtools.https_required",
    format: "churchtools.error_format",
    provider_missing: "churchtools.provider_missing",
    no_agenda: "churchtools.no_agenda",
    event_not_found: "churchtools.event_not_found",
    missing_token: "churchtools.enter_pat",
    unknown: "churchtools.error_connection"
}

/** Translate the stable, user-facing ChurchTools diagnostics returned by the main process. */
export function translateChurchToolsMessage(message: string, errorCode?: ChurchToolsErrorCode | string | null): string {
    const prefixText = translateText("churchtools.https_assumed_failed")
    const hadAssumedHttpsPrefix = message.startsWith(prefixText)
    const cleanMessage = hadAssumedHttpsPrefix ? message.slice(prefixText.length).trim() : message
    const status = cleanMessage.match(/(?:HTTP\s*|\()([0-9]{3})\b/i)?.[1]

    let key = "churchtools.error_connection"
    if (errorCode && errorCode in ERROR_CODE_KEYS) key = ERROR_CODE_KEYS[errorCode as ChurchToolsErrorCode]
    else if (/^connection successful/i.test(cleanMessage)) key = "churchtools.connection_success"
    else if (/enter a ChurchTools address|base URL is empty/i.test(cleanMessage)) key = "churchtools.error_address_empty"
    else if (/invalid ChurchTools address|base URL is invalid|invalid URL/i.test(cleanMessage)) key = "churchtools.error_address_invalid"
    else if (/username and password|credentials.*address/i.test(cleanMessage)) key = "churchtools.error_credentials"
    else if (/only HTTP and HTTPS|unsupported_scheme/i.test(cleanMessage)) key = "churchtools.error_scheme"
    else if (status === "401" || /rejected the token|token is invalid or missing|no personal access token/i.test(cleanMessage)) key = "churchtools.error_auth"
    else if (status === "403" || /lacks the required permissions|denied access/i.test(cleanMessage)) key = "churchtools.error_permissions"
    else if (status === "404" || /endpoint not found|wrong subpath|server address/i.test(cleanMessage)) key = "churchtools.error_not_found"
    else if (/DNS|host could not be found/i.test(cleanMessage)) key = "churchtools.error_dns"
    else if (/TLS|certificate|SSL/i.test(cleanMessage)) key = "churchtools.error_tls"
    else if (/timed out|timeout/i.test(cleanMessage)) key = "churchtools.error_timeout"
    else if (/rate-limit|temporarily unavailable/i.test(cleanMessage)) key = "churchtools.error_server"
    else if (status && /^5\d\d$/.test(status)) key = "churchtools.error_server"
    else if (/all required permissions are present/i.test(cleanMessage)) key = "churchtools.permissions_ok"
    else if (/some permissions are missing/i.test(cleanMessage)) key = "churchtools.permissions_missing"

    const translated = translateText(key)
    return hadAssumedHttpsPrefix ? `${translateText("churchtools.https_assumed_failed")} ${translated}` : translated
}

/**
 * Translates the user-relevant part of an unexpected ChurchTools error.
 * Returns an empty string for internal/programming errors - their raw message
 * would not help the user and is only logged by the caller.
 */
export function translateChurchToolsErrorDetail(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error || "")
    if ((error instanceof Error && error.name === "AbortError") || /import cancelled|cancelled|aborted/i.test(message)) {
        return translateText("churchtools.import_cancelled")
    }

    // HTTP/network/auth failures have a stable translation.
    if (/401|403|404|429|5\d\d|timeout|timed out|network|fetch|dns|tls|certificate|token|permission|connection|http/i.test(message)) {
        return translateChurchToolsMessage(message)
    }
    return ""
}
