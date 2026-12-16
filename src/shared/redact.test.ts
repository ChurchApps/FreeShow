import { describe, expect, it } from "vitest"
import { redact } from "./redact"

describe("redact", () => {
    it("masks tokens in authorization headers", () => {
        const result = redact("Request failed: Authorization: Login secret-token")
        expect(result).not.toContain("secret-token")
        expect(result).toContain("[redacted]")
    })

    it("masks bearer tokens and token key/value pairs", () => {
        const result = redact("Bearer abc.def.ghi and pat=super-secret&x=1")
        expect(result).not.toContain("abc.def.ghi")
        expect(result).not.toContain("super-secret")
        expect(result).toContain("x=1")
    })

    it("strips query parameters from URLs", () => {
        const result = redact("GET https://ct.example/api/info?token=secret-value&page=2 failed")
        expect(result).toBe("GET https://ct.example/api/info?[redacted] failed")
    })

    it("keeps ordinary messages intact", () => {
        expect(redact("Connection failed (HTTP 500). Check Base URL and token.")).toBe("Connection failed (HTTP 500). Check Base URL and token.")
    })
})
