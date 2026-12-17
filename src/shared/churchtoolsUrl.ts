/** Shared, runtime-neutral ChurchTools URL and PAT normalization helpers. */

export type ChurchToolsUrlResult = { ok: true; url: string; origin: string; assumedScheme: boolean; warnings: string[] } | { ok: false; error: "empty" | "invalid" | "credentials_in_url" | "unsupported_scheme" | "insecure_http" }

function isPrivateIpv4(parts: number[]): boolean {
    const [a, b] = parts
    return (
        a === 0 || // "this network" - 0.0.0.0 reaches the local host
        a === 10 ||
        a === 127 ||
        (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
        (a === 169 && b === 254) || // link-local / cloud metadata
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 198 && (b === 18 || b === 19)) ||
        a >= 224 // multicast and reserved
    )
}

/**
 * Parses IPv4 in every notation the URL/DNS stack accepts, so shortcuts like
 * 127.1, 2130706433, 0x7f.0.0.1 or 0177.0.0.1 cannot bypass the private check.
 */
function parseIpv4Loose(host: string): number[] | null {
    const parts = host.split(".")
    if (parts.length < 1 || parts.length > 4) return null

    const values: number[] = []
    for (const part of parts) {
        if (!/^(?:0x[0-9a-f]+|\d+)$/i.test(part)) return null
        const value = /^0x/i.test(part) ? parseInt(part.slice(2), 16) : part.length > 1 && part.startsWith("0") ? parseInt(part, 8) : parseInt(part, 10)
        if (!Number.isFinite(value) || value < 0) return null
        values.push(value)
    }

    const last = values.pop()!
    if (values.some((value) => value > 255)) return null
    if (last >= 256 ** (5 - parts.length)) return null

    let address = last
    values.forEach((value, index) => {
        address += value * 256 ** (3 - index)
    })

    return [(address >>> 24) & 255, (address >>> 16) & 255, (address >>> 8) & 255, address & 255]
}

function parseIpv6Groups(host: string): number[] | null {
    const withoutZone = host.split("%")[0]
    if (!withoutZone.includes(":")) return null

    const [head, tail] = withoutZone.split("::") as [string, string | undefined]
    const toGroups = (part?: string) => (part ? part.split(":").filter((value) => value !== "") : [])
    const headGroups = toGroups(head)
    const tailGroups = tail !== undefined ? toGroups(tail) : []
    if (tail === undefined && headGroups.length !== 8) return null
    if (headGroups.length + tailGroups.length > 8) return null

    const groups = [...headGroups, ...Array(8 - headGroups.length - tailGroups.length).fill("0"), ...tailGroups].map((group) => parseInt(group, 16))
    if (groups.length !== 8 || groups.some((group) => !Number.isInteger(group) || group < 0 || group > 0xffff)) return null
    return groups
}

function isPrivateIpv6(groups: number[]): boolean {
    if (groups.every((group) => group === 0)) return true // ::
    if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return true // ::1
    if ((groups[0] & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
    if ((groups[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link local
    if ((groups[0] & 0xff00) === 0xff00) return true // multicast

    // IPv4-mapped (::ffff:a.b.c.d) and the deprecated IPv4-compatible form
    const zeroPrefix = groups.slice(0, 5).every((group) => group === 0)
    if (zeroPrefix && (groups[5] === 0xffff || groups[5] === 0)) {
        const ipv4 = [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255]
        return isPrivateIpv4(ipv4)
    }

    return false
}

function isPrivateHost(hostname: string): boolean {
    const host = hostname
        .toLowerCase()
        .replace(/^\[|\]$/g, "")
        .replace(/\.$/, "")
    if (host === "localhost" || host.endsWith(".localhost")) return true

    if (host.includes(":")) {
        const groups = parseIpv6Groups(host)
        return groups ? isPrivateIpv6(groups) : false
    }

    const ipv4 = parseIpv4Loose(host)
    return ipv4 ? isPrivateIpv4(ipv4) : false
}

export function normalizeChurchToolsUrl(input: string): ChurchToolsUrlResult {
    let raw = String(input ?? "")
        .replace(/[\u200B-\u200D\uFEFF\u2060\u0000-\u001F\u007F]/g, "")
        .trim()
    raw = raw.replace(/^["']+|["']+$/g, "").trim()
    if (!raw) return { ok: false, error: "empty" }

    const schemeMatch = raw.match(/^([a-z][a-z\d+.-]*):/i)
    const afterColon = schemeMatch ? raw.slice(schemeMatch[0].length) : ""
    // A colon followed by a numeric port is a host:port form, not a URI scheme.
    const explicitScheme = !!schemeMatch && (afterColon.startsWith("//") || !/^\d+(?:[/?#]|$)/.test(afterColon))
    const assumedScheme = !explicitScheme
    if (assumedScheme) raw = `https://${raw}`

    let url: URL
    try {
        url = new URL(raw)
    } catch {
        return { ok: false, error: "invalid" }
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "unsupported_scheme" }
    if (url.username || url.password) return { ok: false, error: "credentials_in_url" }
    if (!url.hostname) return { ok: false, error: "invalid" }

    // URL() percent-encodes spaces and accepts other characters that can never
    // be a DNS hostname ("not a url" -> "not%20a%20url"). Reject them instead of
    // building a plausible-looking but unreachable address. IPv6 literals are
    // wrapped in brackets and contain colons, so they are checked separately.
    if (!url.hostname.startsWith("[") && !/^[a-z0-9.-]+$/i.test(url.hostname)) return { ok: false, error: "invalid" }

    // A PAT is sent in the Authorization header. Never allow it over public
    // plain HTTP; warn-only validation would still disclose credentials in transit.
    if (url.protocol === "http:" && !isPrivateHost(url.hostname)) return { ok: false, error: "insecure_http" }

    const warnings: string[] = []
    if (!url.hostname.includes(".") && url.hostname.toLowerCase() !== "localhost" && !url.hostname.startsWith("[")) {
        warnings.push(`possible_typo:${url.hostname}.church.tools`)
    }

    // Preserve self-hosted subpaths, but discard pasted API routes and legacy front controllers.
    let pathname = url.pathname.replace(/\/+$/, "")
    const removedSuffix = pathname.match(/\/(api(?:\/.*)?|index\.php)$/i)?.[0]
    if (removedSuffix) warnings.push(`removed_suffix:${removedSuffix}`)
    pathname = pathname.replace(/\/(?:api(?:\/.*)?|index\.php)$/i, "").replace(/\/+$/, "")
    url.pathname = pathname
    url.search = ""
    url.hash = ""

    return {
        ok: true,
        url: url.toString().replace(/\/+$/, ""),
        origin: url.origin,
        assumedScheme,
        warnings
    }
}

export function buildChurchToolsApiUrl(baseUrl: string, endpoint: string, params?: Record<string, string | number | boolean | Array<string | number | boolean>>): string {
    const normalized = normalizeChurchToolsUrl(baseUrl)
    if (!normalized.ok) throw new Error(`Invalid ChurchTools base URL: ${normalized.error}`)
    const path = String(endpoint || "").replace(/^\/+/, "")
    const url = new URL(path, `${normalized.url}/`)
    if (params) {
        for (const [key, value] of Object.entries(params)) {
            url.searchParams.delete(key)
            for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(item))
        }
    }
    return url.toString()
}

export function isPrivateChurchToolsHost(input: string): boolean {
    const normalized = normalizeChurchToolsUrl(input)
    return normalized.ok && isPrivateHost(new URL(normalized.url).hostname)
}

/** True when both addresses point at the same ChurchTools base URL. */
export function isSameChurchToolsBaseUrl(first?: string, second?: string): boolean {
    const a = normalizeChurchToolsUrl(first || "")
    const b = normalizeChurchToolsUrl(second || "")
    if (a.ok && b.ok) return a.url === b.url
    const fallback = (value?: string) =>
        String(value || "")
            .trim()
            .replace(/\/+$/, "")
            .toLowerCase()
    return !!fallback(first) && fallback(first) === fallback(second)
}

export function normalizeChurchToolsToken(input: string): string {
    return String(input ?? "")
        .trim()
        .replace(/^["']+|["']+$/g, "")
        .replace(/^(?:Login|Bearer)\s+/i, "")
        .replace(/\s+/g, "")
}
