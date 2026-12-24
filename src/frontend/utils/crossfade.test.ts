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

    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it("adds the layers together until the fade has ended", () => {
        const crossfades = createCrossfades()
        crossfades.start("background", fade)
        vi.advanceTimersByTime(800)
        expect(get(crossfades).background).toBe(true)
        vi.advanceTimersByTime(100)
        expect(get(crossfades).background).toBe(false)
    })

    it("keeps going until the last fade has ended when a fade is interrupted", () => {
        const crossfades = createCrossfades()
        crossfades.start("background", fade)
        vi.advanceTimersByTime(400)
        crossfades.start("background", fade)
        vi.advanceTimersByTime(800)
        expect(get(crossfades).background).toBe(true)
        vi.advanceTimersByTime(100)
        expect(get(crossfades).background).toBe(false)
    })

    it("keeps its state and stops updating when cancelled", () => {
        const crossfades = createCrossfades()
        crossfades.start("background", fade)
        crossfades.cancel()

        const updates = vi.fn()
        crossfades.subscribe(updates)
        vi.advanceTimersByTime(1000)
        expect(updates).toHaveBeenCalledTimes(1)
        expect(updates).toHaveBeenCalledWith({ background: true })
    })

    it("stops one crossfade without affecting the others", () => {
        const crossfades = createCrossfades()
        crossfades.start("0", fade)
        crossfades.start("1", fade)
        crossfades.stop("0")
        expect(get(crossfades)).toEqual({ "0": false, "1": true })
    })
})
