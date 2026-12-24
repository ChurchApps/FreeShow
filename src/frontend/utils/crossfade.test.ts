import { get } from "svelte/store"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createCrossfades, getStackedAlpha, isCrossfade } from "./crossfade"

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

describe("createCrossfades", () => {
    const fade = { type: "fade", duration: 800, easing: "sine" } as const
    const together = { startsTogether: true }

    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it("adds the layers together until the fade has ended", () => {
        const crossfades = createCrossfades()
        crossfades.start("background", fade, fade, together)
        vi.advanceTimersByTime(800)
        expect(get(crossfades).background).toBe(true)
        vi.advanceTimersByTime(100)
        expect(get(crossfades).background).toBe(false)
    })

    it("does not add the layers together when a fade is interrupted", () => {
        const crossfades = createCrossfades()
        crossfades.start("background", fade, fade, together)
        vi.advanceTimersByTime(400)
        crossfades.start("background", fade, fade, together)
        expect(get(crossfades).background).toBe(false)

        vi.advanceTimersByTime(900)
        crossfades.start("background", fade, fade, together)
        expect(get(crossfades).background).toBe(true)
    })

    it("leaves nothing running after it is cleared", () => {
        const crossfades = createCrossfades()
        crossfades.start("background", fade, fade, together)
        crossfades.clear()

        const updates = vi.fn()
        crossfades.subscribe(updates)
        vi.advanceTimersByTime(1000)
        expect(updates).toHaveBeenCalledTimes(1)
        expect(updates).toHaveBeenCalledWith({})
    })

    it("tracks each key on its own", () => {
        const crossfades = createCrossfades()
        crossfades.start("0", fade, fade, together)
        crossfades.start("1", fade, { ...fade, duration: 400 }, together)
        crossfades.start("2", fade, fade, { startsTogether: false })
        expect(get(crossfades)).toEqual({ "0": true, "1": false, "2": false })
    })
})
