/**
 * Removes credentials and other sensitive values from log messages.
 * Used before errors are written to the error log and before they are shown.
 */
export function redact(value: string): string {
    if (!value) return value
    let text = String(value)

    // Authorization headers ("Login <token>", "Bearer <token>").
    text = text.replace(/\b(Login|Bearer)\s+[^\s"',;]+/gi, "$1 [redacted]")

    // Whole header lines that commonly carry secrets.
    text = text.replace(/\b(Authorization|Cookie|Set-Cookie|X-Auth-Token)(\s*[:=]\s*)[^\r\n]+/gi, "$1$2[redacted]")

    // Key/value pairs in messages and query strings.
    text = text.replace(/\b(pat|token|access_token|refresh_token|client_secret|password)(["']?\s*[:=]\s*["']?)[^&\s"',}]+/gi, "$1$2[redacted]")

    // URLs with query parameters can contain tokens - keep origin/path only.
    text = text.replace(/https?:\/\/[^\s"'<>]+/gi, (url: string) => {
        try {
            const parsed = new URL(url)
            return `${parsed.origin}${parsed.pathname}${parsed.search ? "?[redacted]" : ""}`
        } catch {
            const [base] = url.split("?")
            return url.includes("?") ? `${base}?[redacted]` : url
        }
    })

    return text
}
