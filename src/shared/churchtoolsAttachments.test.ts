import { describe, expect, it } from "vitest"
import { CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB, CHURCHTOOLS_MAX_ATTACHMENT_SIZE_MB, getChurchToolsMaxAttachmentBytes, normalizeChurchToolsMaxAttachmentSizeMB } from "./churchtoolsAttachments"

describe("ChurchTools attachment limits", () => {
    it("falls back to the default for missing or invalid values", () => {
        for (const value of [undefined, null, "", "abc", 0, -5, NaN, Infinity]) {
            expect(normalizeChurchToolsMaxAttachmentSizeMB(value)).toBe(CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB)
        }
    })

    it("rounds and clamps valid values to the supported range", () => {
        expect(normalizeChurchToolsMaxAttachmentSizeMB(1.4)).toBe(1)
        expect(normalizeChurchToolsMaxAttachmentSizeMB(12.6)).toBe(13)
        expect(normalizeChurchToolsMaxAttachmentSizeMB(1000)).toBe(CHURCHTOOLS_MAX_ATTACHMENT_SIZE_MB)
        expect(normalizeChurchToolsMaxAttachmentSizeMB("25")).toBe(25)
    })

    it("converts to bytes using the same normalized limit", () => {
        expect(getChurchToolsMaxAttachmentBytes(2)).toBe(2 * 1024 * 1024)
        expect(getChurchToolsMaxAttachmentBytes(undefined)).toBe(CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB * 1024 * 1024)
        expect(getChurchToolsMaxAttachmentBytes(1000)).toBe(CHURCHTOOLS_MAX_ATTACHMENT_SIZE_MB * 1024 * 1024)
    })
})
