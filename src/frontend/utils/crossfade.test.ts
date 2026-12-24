import { describe, expect, it } from "vitest"
import { getStackedAlpha, isCrossfade } from "./crossfade"

describe("isCrossfade", () => {
    it("accepts fades with matching timing", () => {
        expect(isCrossfade({ type: "fade", duration: 800, easing: "sine" }, { type: "fade", duration: 800, easing: "sine" })).toBe(true)
    })

    it("uses the transition defaults for missing values", () => {
        expect(isCrossfade({}, { type: "fade", duration: 500, easing: "sine" })).toBe(true)
    })

    it("rejects fades that do not always add up to full opacity", () => {
        const fade = { type: "fade", duration: 800, easing: "sine" } as const
        expect(isCrossfade(fade, { ...fade, duration: 400 })).toBe(false)
        expect(isCrossfade(fade, { ...fade, easing: "linear" })).toBe(false)
        expect(isCrossfade(fade, { ...fade, delay: 200 })).toBe(false)
    })

    it("rejects other transition types and instant changes", () => {
        expect(isCrossfade({ type: "slide", duration: 800 }, { type: "slide", duration: 800 })).toBe(false)
        expect(isCrossfade({ type: "fade", duration: 0 }, { type: "fade", duration: 0 })).toBe(false)
    })
})

describe("getStackedAlpha", () => {
    it("keeps stacked layers at full brightness for the whole crossfade", () => {
        for (let progress = 0; progress < 1; progress += 0.05) {
            const stackedAlpha = getStackedAlpha(1 - progress, progress)
            const brightness = 200 * progress + 200 * stackedAlpha * (1 - progress)
            expect(brightness).toBeCloseTo(200)
        }
    })

    it("leaves a layer alone when nothing covers it or it is fully covered", () => {
        expect(getStackedAlpha(0.4, 0)).toBe(0.4)
        expect(getStackedAlpha(0, 1)).toBe(0)
    })
})
