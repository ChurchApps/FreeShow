import { describe, expect, it } from "vitest"
import { getCanvasPixelSize, getContainedRect, getMediaRect, getRectStyle, getSlideImageRect, groupOutputTargets } from "./slideLayout"

const SLIDE_16_9 = { width: 12192000, height: 6858000 }
const SLIDE_4_3 = { width: 9144000, height: 6858000 }

describe("getSlideImageRect", () => {
    it("fills a canvas with the same aspect ratio", () => {
        expect(getSlideImageRect({ width: 16, height: 9 }, SLIDE_16_9)).toEqual({ left: 0, top: 0, width: 1920, height: 1080 })
        expect(getSlideImageRect({ width: 1920, height: 1080 }, SLIDE_16_9)).toEqual({ left: 0, top: 0, width: 1920, height: 1080 })
    })

    it("centers a 16:9 slide in a 4:3 canvas (empty space above and below)", () => {
        const rect = getContainedRect({ width: 4, height: 3 }, SLIDE_16_9)
        expect(rect.left).toBe(0)
        expect(rect.width).toBe(1)
        expect(rect.height).toBeCloseTo(0.75, 6) // (4/3) / (16/9)
        expect(rect.top).toBeCloseTo((1 - rect.height) / 2, 6)

        const storage = getSlideImageRect({ width: 4, height: 3 }, SLIDE_16_9)
        expect(storage.width).toBe(1920)
        expect(storage.height).toBeCloseTo(810, 6)
        expect(storage.top).toBeCloseTo(135, 6)
    })

    it("centers a 16:9 slide in a portrait 9:16 canvas", () => {
        const rect = getContainedRect({ width: 9, height: 16 }, SLIDE_16_9)
        expect(rect.width).toBe(1)
        expect(rect.height).toBeCloseTo(9 / 16 / (16 / 9), 6)
        expect(rect.top).toBeCloseTo((1 - rect.height) / 2, 6)
    })

    it("centers a 4:3 slide in a 16:9 canvas (empty space left and right)", () => {
        const rect = getContainedRect({ width: 16, height: 9 }, SLIDE_4_3)
        expect(rect.top).toBe(0)
        expect(rect.height).toBe(1)
        expect(rect.width).toBeCloseTo(0.75, 6)
        expect(rect.left).toBeCloseTo(0.125, 6)

        expect(getSlideImageRect({ width: 16, height: 9 }, SLIDE_4_3)).toMatchObject({ left: 240, top: 0, width: 1440, height: 1080 })
    })
})

describe("getMediaRect", () => {
    it("positions a video on the slide image, on a canvas with the same aspect ratio", () => {
        const rect = getMediaRect({ width: 16, height: 9 }, SLIDE_16_9, { left: 0.25, top: 0.5, width: 0.5, height: 0.25 })
        expect(rect).toEqual({ left: 480, top: 540, width: 960, height: 270 })
    })

    it("follows the slide image when it is centered in another aspect ratio", () => {
        // 4:3 slide in a 16:9 canvas: the image is 1440 px wide, starting at 240 px
        const rect = getMediaRect({ width: 16, height: 9 }, SLIDE_4_3, { left: 0.5, top: 0, width: 0.5, height: 0.5 })
        expect(rect.left).toBeCloseTo(240 + 720, 6)
        expect(rect.width).toBeCloseTo(720, 6)
        expect(rect.top).toBe(0)
        expect(rect.height).toBeCloseTo(540, 6)
    })

    it("covers the whole image for a full slide shape", () => {
        const image = getSlideImageRect({ width: 4, height: 3 }, SLIDE_16_9)
        const media = getMediaRect({ width: 4, height: 3 }, SLIDE_16_9, { left: 0, top: 0, width: 1, height: 1 })
        expect(media.left).toBeCloseTo(image.left, 6)
        expect(media.top).toBeCloseTo(image.top, 6)
        expect(media.width).toBeCloseTo(image.width, 6)
        expect(media.height).toBeCloseTo(image.height, 6)
    })
})

describe("getRectStyle", () => {
    it("rounds the position to 2 decimals", () => {
        expect(getRectStyle({ left: 0.123456, top: 10, width: 1920, height: 810.005 })).toBe("left:0.12px;top:10px;width:1920px;height:810.01px;")
    })
})

describe("getCanvasPixelSize", () => {
    it("fits the canvas aspect ratio in the available output size", () => {
        expect(getCanvasPixelSize({ width: 16, height: 9 }, { width: 3840, height: 2160 })).toEqual({ width: 3840, height: 2160 })
        expect(getCanvasPixelSize({ width: 16, height: 9 }, { width: 1920, height: 1200 })).toEqual({ width: 1920, height: 1080 })
        expect(getCanvasPixelSize({ width: 4, height: 3 }, { width: 1920, height: 1080 })).toEqual({ width: 1440, height: 1080 })
    })
})

describe("groupOutputTargets", () => {
    it("groups outputs with the same canvas aspect ratio and keeps the biggest size", () => {
        const targets = groupOutputTargets([
            { id: "a", canvas: { width: 16, height: 9 }, pixelSize: { width: 1920, height: 1080 } },
            { id: "b", canvas: { width: 4, height: 3 }, pixelSize: { width: 1440, height: 1080 } },
            { id: "c", canvas: { width: 1920, height: 1080 }, pixelSize: { width: 3840, height: 2160 } }
        ])

        expect(targets).toEqual([
            { outputIds: ["a", "c"], canvas: { width: 16, height: 9 }, maxPixelSize: { width: 3840, height: 2160 } },
            { outputIds: ["b"], canvas: { width: 4, height: 3 }, maxPixelSize: { width: 1440, height: 1080 } }
        ])
    })

    it("has no targets without outputs", () => {
        expect(groupOutputTargets([])).toEqual([])
    })
})
