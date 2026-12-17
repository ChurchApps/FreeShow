import { describe, expect, it } from "vitest"
import { buildChurchToolsApiUrl, isPrivateChurchToolsHost, isSameChurchToolsBaseUrl, normalizeChurchToolsToken, normalizeChurchToolsUrl } from "./churchtoolsUrl"

describe("normalizeChurchToolsUrl", () => {
    it.each([
        ["mychurch.church.tools", "https://mychurch.church.tools"],
        ["https://mychurch.church.tools", "https://mychurch.church.tools"],
        ["https://mychurch.church.tools/", "https://mychurch.church.tools"],
        ["HTTPS://MyChurch.church.tools//", "https://mychurch.church.tools"],
        ["  mychurch.church.tools  ", "https://mychurch.church.tools"],
        ["https://mychurch.church.tools/api/events?x=1", "https://mychurch.church.tools"],
        ["https://mychurch.church.tools/?q=churchservice", "https://mychurch.church.tools"],
        ["http://localhost:8080", "http://localhost:8080"],
        ["localhost:8080", "https://localhost:8080"],
        ["mychurch.church.tools:8443", "https://mychurch.church.tools:8443"],
        ["http://192.168.1.20", "http://192.168.1.20"],
        ["https://example.org/churchtools/", "https://example.org/churchtools"],
        ["https://example.org/churchtools/api/events", "https://example.org/churchtools"],
        ["https://example.org/churchtools/index.php", "https://example.org/churchtools"],
        ["https://example.org/a///", "https://example.org/a"],
        ["https://münich.example", "https://xn--mnich-kva.example"]
    ])("normalizes %s", (input, expected) => {
        const result = normalizeChurchToolsUrl(input)
        expect(result).toMatchObject({ ok: true, url: expected })
    })

    it("removes whitespace, control and zero-width characters and quotes", () => {
        expect(normalizeChurchToolsUrl('  "\u200Bmychurch.church.tools\n"  ')).toMatchObject({ ok: true, url: "https://mychurch.church.tools" })
    })
    it("marks an assumed scheme", () => expect(normalizeChurchToolsUrl("mychurch.church.tools")).toMatchObject({ ok: true, assumedScheme: true }))
    it("rejects public HTTP so PATs cannot be sent in clear text", () => {
        expect(normalizeChurchToolsUrl("http://example.org")).toEqual({ ok: false, error: "insecure_http" })
        expect(normalizeChurchToolsUrl("http://fc-community.example")).toEqual({ ok: false, error: "insecure_http" })
        expect(normalizeChurchToolsUrl("http://fd-community.example")).toEqual({ ok: false, error: "insecure_http" })
        expect(() => buildChurchToolsApiUrl("http://example.org", "/api/info")).toThrow(/insecure_http/)
    })
    it.each(["http://localhost:8080", "http://127.0.0.1:8080", "http://192.168.1.20", "http://10.0.0.2", "http://172.16.0.5", "http://[::1]:8080", "http://[fc00::1]", "http://[fd12::1]", "http://[fe80::1]"])("allows private HTTP host %s for self-hosted ChurchTools", (url) => expect(normalizeChurchToolsUrl(url)).toMatchObject({ ok: true }))
    it("warns for a host without a dot", () => expect(normalizeChurchToolsUrl("https://mychurch")).toMatchObject({ ok: true, warnings: ["possible_typo:mychurch.church.tools"] }))
    it("rejects credentials, unsupported schemes and empty input", () => {
        expect(normalizeChurchToolsUrl("https://user:pass@example.org")).toEqual({ ok: false, error: "credentials_in_url" })
        expect(normalizeChurchToolsUrl("ftp://example.org")).toEqual({ ok: false, error: "unsupported_scheme" })
        expect(normalizeChurchToolsUrl("file:///etc/passwd")).toEqual({ ok: false, error: "unsupported_scheme" })
        expect(normalizeChurchToolsUrl("javascript:alert(1)")).toEqual({ ok: false, error: "unsupported_scheme" })
        expect(normalizeChurchToolsUrl("mailto:admin@example.org")).toEqual({ ok: false, error: "unsupported_scheme" })
        expect(normalizeChurchToolsUrl("  ")).toEqual({ ok: false, error: "empty" })
        expect(normalizeChurchToolsUrl("not a url")).toEqual({ ok: false, error: "invalid" })
        // Chromium's URL parser percent-encodes spaces in the host instead of
        // throwing, unlike Node. Both runtimes must reject such hostnames.
        expect(normalizeChurchToolsUrl("https://not a url")).toEqual({ ok: false, error: "invalid" })
        expect(normalizeChurchToolsUrl("foo%20bar")).toEqual({ ok: false, error: "invalid" })
        expect(normalizeChurchToolsUrl("https://exa_mple.org")).toEqual({ ok: false, error: "invalid" })
    })
})

describe("buildChurchToolsApiUrl", () => {
    it("joins endpoints with or without slashes and retains subpaths", () => {
        expect(buildChurchToolsApiUrl("https://example.org/churchtools/", "/api/events")).toBe("https://example.org/churchtools/api/events")
        expect(buildChurchToolsApiUrl("https://example.org/churchtools", "api/info")).toBe("https://example.org/churchtools/api/info")
    })
    it("supports array query parameters such as include[]", () => {
        const url = new URL(buildChurchToolsApiUrl("https://example.org", "/api/events", { "include[]": ["a", "b"], page: 2 }))
        expect(url.searchParams.getAll("include[]")).toEqual(["a", "b"])
        expect(url.searchParams.get("page")).toBe("2")
    })
})

describe("normalizeChurchToolsToken", () => {
    it.each([
        ["Login abc123", "abc123"],
        ["Bearer abc123", "abc123"],
        ['  "Login abc\n123"  ', "abc123"],
        ["abc \t 123\n", "abc123"]
    ])("normalizes token input", (input, expected) => expect(normalizeChurchToolsToken(input)).toBe(expected))
})

describe("isPrivateChurchToolsHost", () => {
    it.each(["http://127.0.0.1", "http://127.1", "http://2130706433", "http://0x7f.0.0.1", "http://0.0.0.0", "http://[::ffff:127.0.0.1]", "http://[::1]", "http://[::]", "http://[fe80::1]", "http://[fc00::1]", "http://192.168.0.1", "http://169.254.169.254", "http://10.1.2.3", "http://localhost:8080"])("classifies %s as private", (url) => expect(isPrivateChurchToolsHost(url)).toBe(true))

    it.each(["https://mychurch.church.tools", "https://example.org", "https://8.8.8.8", "https://[2001:db8::1]"])("classifies %s as public", (url) => expect(isPrivateChurchToolsHost(url)).toBe(false))
})

describe("isSameChurchToolsBaseUrl", () => {
    it("ignores case, trailing slashes and subpaths of the same origin", () => {
        expect(isSameChurchToolsBaseUrl("https://CT.example/", "https://ct.example")).toBe(true)
        expect(isSameChurchToolsBaseUrl("https://example.org/churchtools/", "https://example.org/churchtools")).toBe(true)
    })
    it("detects different servers", () => {
        expect(isSameChurchToolsBaseUrl("https://a.church.tools", "https://b.church.tools")).toBe(false)
        expect(isSameChurchToolsBaseUrl("https://a.church.tools", "https://a.church.tools.evil.example")).toBe(false)
    })
    it("never treats an empty address as a match", () => {
        expect(isSameChurchToolsBaseUrl("", "")).toBe(false)
        expect(isSameChurchToolsBaseUrl(undefined, "https://a.church.tools")).toBe(false)
    })
})
