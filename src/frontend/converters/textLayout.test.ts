import { describe, expect, it } from "vitest"
import { contrastRatio, getAlpha, getAutoTextColor, getAverageColor, getBoxColor, getFilterBrightness, getTextColorSuggestions, MIN_CONTRAST, parseColor, resolveTextColor, setStyleBoxColor, setStyleColor } from "./textColor"
import { getBreakableParts, textWidth, wrapText } from "./textWidth"

describe("text width", () => {
    it("counts Chinese characters as twice as wide as Latin letters", () => {
        expect(textWidth("abc")).toBe(3)
        expect(textWidth("神爱世人")).toBe(8)
        expect(textWidth("「神」，")).toBe(8)
    })

    it("breaks Chinese text anywhere, but keeps words together", () => {
        expect(getBreakableParts("神爱 世人 God so loved")).toEqual(["神", "爱", "世", "人", "God", "so", "loved"])
    })

    it("wraps a long Chinese verse over multiple lines", () => {
        // John 3:16 (CUV), 60 characters = 120 half width units
        const verse = "神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。"
        const width = textWidth(verse)
        // the old estimate counted the whole verse as one word on one line
        expect(wrapText(verse, 40).newLines).toBe(Math.ceil(width / 40) - 1)
    })

    it("wraps English by words", () => {
        expect(wrapText("aaa bbb ccc", 7)).toEqual({ newLines: 1, width: 3 })
        expect(wrapText("aaa", 10, 5)).toEqual({ newLines: 0, width: 9 })
    })

    it("breaks a word longer than a line", () => {
        expect(wrapText("a".repeat(25), 10)).toEqual({ newLines: 2, width: 5 })
    })
})

describe("text color", () => {
    const black = parseColor("#000")!
    const white = parseColor("#fff")!
    const chalkboard = parseColor("#2F4A3A")!
    const parchment = parseColor("#E9D8B4")!

    it("parses colors & transparency", () => {
        expect(parseColor("#FF8800")).toEqual({ r: 255, g: 136, b: 0 })
        expect(parseColor("rgb(255 255 255 / 0.6)")).toEqual({ r: 255, g: 255, b: 255 })
        expect(parseColor("rgba(1, 2, 3, 0.5)")).toEqual({ r: 1, g: 2, b: 3 })
        expect(getAlpha("rgb(255 255 255 / 0.6)")).toBe(0.6)
        expect(getAlpha("rgba(1, 2, 3, 0.5)")).toBe(0.5)
        expect(getAlpha("rgb(1, 2, 3)")).toBe(1)
        expect(getAlpha("#FFFFFF80")).toBe(0.5)
    })

    it("uses white on dark & black on light backgrounds", () => {
        expect(contrastRatio(black, white)).toBe(21)
        expect(getAutoTextColor(chalkboard)).toBe("#FFFFFF")
        expect(getAutoTextColor(parchment)).toBe("#000000")
        expect(getAutoTextColor(null)).toBe("#FFFFFF")
        expect(resolveTextColor("auto", parchment)).toBe("#000000")
        expect(resolveTextColor("#FFD166", chalkboard)).toBe("#FFD166")
    })

    it("only suggests readable colors, including colorful ones", () => {
        for (const bg of [black, white, chalkboard, parchment, parseColor("#1D2A5C")!]) {
            const suggestions = getTextColorSuggestions(bg)
            expect(suggestions.length).toBeGreaterThan(2)
            suggestions.forEach((a) => expect(contrastRatio(parseColor(a.color)!, bg)).toBeGreaterThanOrEqual(MIN_CONTRAST))
            expect(suggestions.some((a) => !["#FFFFFF", "#000000"].includes(a.color))).toBe(true)
        }
        expect(getTextColorSuggestions(chalkboard)[0].color).toBe("#FFFFFF")
        expect(getTextColorSuggestions(parchment).map((a) => a.color)).not.toContain("#FFFFFF")
    })

    it("finds the average color of a picture, with the brightness filter", () => {
        const pixels = [0, 0, 0, 255, 200, 100, 50, 255, 255, 255, 255, 0]
        expect(getAverageColor(pixels)).toEqual({ r: 100, g: 50, b: 25 })
        expect(getAverageColor(pixels, 0.5)).toEqual({ r: 50, g: 25, b: 12.5 })
        expect(getFilterBrightness("blur(2px) brightness(0.7)")).toBe(0.7)
        expect(getFilterBrightness("brightness(80%)")).toBe(0.8)
        expect(getFilterBrightness("")).toBe(1)
    })

    it("changes text colors, keeping the transparency of less important text", () => {
        expect(setStyleColor("font-size: 80px;", "#FFD166")).toBe("font-size: 80px;color: #FFD166;")
        expect(setStyleColor("font-size: 55px;color: rgb(255 255 255 / 0.8);", "#000000")).toBe("font-size: 55px;text-shadow: none;color: rgb(0 0 0 / 0.8);")
        expect(setStyleColor("background-color: red;color: #fff", "#FFD166")).toBe("background-color: red;color: #FFD166;")
    })

    it("changes a translucent text box to fit the text color", () => {
        expect(getBoxColor("#000000")).toBe("rgb(255 255 255 / 0.45)")
        expect(setStyleBoxColor("top: 30px;background-color: rgb(0 0 0 / 0.4);border-radius: 20px;", "#000000")).toBe("top: 30px;background-color: rgb(255 255 255 / 0.45);border-radius: 20px;")
        // a solid box is kept
        expect(setStyleBoxColor("background-color: #000000;", "#000000")).toBe("background-color: #000000;")
    })
})

describe("verse number color", () => {
    it("uses the last color & keeps numbers less visible", () => {
        expect(setStyleColor("font-size: 80px;color: #fff;font-size: 40px;color: rgb(255 255 255 / 0.6);", "#000000")).toBe("font-size: 80px;font-size: 40px;text-shadow: none;color: rgb(0 0 0 / 0.6);")
        expect(setStyleColor("color: #fff;", "#FFD166", 0.4)).toBe("color: rgb(255 209 102 / 0.6);")
    })
})
