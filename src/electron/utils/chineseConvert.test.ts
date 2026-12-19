import { describe, expect, it } from "vitest"
import { convertChinese } from "./chineseConvert"

describe("convertChinese", () => {
    it("converts between Simplified and Traditional", async () => {
        expect(await convertChinese("奇异恩典，何等甘甜", "traditional")).toBe("奇異恩典，何等甘甜")
        expect(await convertChinese("奇異恩典，何等甘甜", "simplified")).toBe("奇异恩典，何等甘甜")
        expect(await convertChinese("后来", "traditional_hk")).toBe("後來")
    })

    it("keeps the text when no conversion is set", async () => {
        expect(await convertChinese("奇异恩典", "")).toBe("奇异恩典")
    })
})
