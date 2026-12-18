import { describe, expect, it } from "vitest"
import { getImageSize, getSizeKey, getUniqueImageSizes, readPngSize, sanitizeTargets } from "./pptTargets"

const SLIDE_16_9 = { width: 12192000, height: 6858000 }
const SLIDE_4_3 = { width: 9144000, height: 6858000 }

describe("getImageSize", () => {
    it("fits the slide in the canvas pixel size", () => {
        expect(getImageSize(SLIDE_16_9, { width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 })
        expect(getImageSize(SLIDE_16_9, { width: 1440, height: 1080 })).toEqual({ width: 1440, height: 810 })
        expect(getImageSize(SLIDE_4_3, { width: 1920, height: 1080 })).toEqual({ width: 1440, height: 1080 })
    })

    it("limits the image size and keeps a minimum width", () => {
        expect(getImageSize(SLIDE_16_9, { width: 7680, height: 4320 })).toEqual({ width: 3840, height: 2160 })
        expect(getImageSize(SLIDE_16_9, { width: 320, height: 180 })).toEqual({ width: 640, height: 360 })
    })

    it("uses even sizes", () => {
        const size = getImageSize(SLIDE_16_9, { width: 1365, height: 768 })
        expect(size.width % 2).toBe(0)
        expect(size.height % 2).toBe(0)
    })
})

describe("getUniqueImageSizes", () => {
    const target = (width: number, height: number) => ({ outputIds: [], canvas: { width, height }, maxPixelSize: { width, height } })

    it("shares the images of targets that need the same size", () => {
        const { sizes, targetSizeIndex } = getUniqueImageSizes(SLIDE_16_9, [target(1920, 1080), target(3840, 2160), target(1920, 1080)])
        expect(sizes.map(getSizeKey)).toEqual(["1920x1080", "3840x2160"])
        expect(targetSizeIndex).toEqual([0, 1, 0])
    })

    it("needs a size per target with a different aspect ratio", () => {
        const { sizes } = getUniqueImageSizes(SLIDE_16_9, [target(3840, 2160), target(1440, 1080)])
        expect(sizes.map(getSizeKey)).toEqual(["3840x2160", "1440x810"])
    })
})

describe("sanitizeTargets", () => {
    it("falls back to one default 16:9 target", () => {
        expect(sanitizeTargets(undefined)).toEqual([{ outputIds: [], canvas: { width: 16, height: 9 }, maxPixelSize: { width: 1920, height: 1080 } }])
        expect(sanitizeTargets([{ outputIds: ["a"], canvas: { width: 0, height: 9 }, maxPixelSize: { width: 1920, height: 1080 } }])).toHaveLength(1)
    })

    it("keeps valid targets", () => {
        const targets = [{ outputIds: ["a"], canvas: { width: 4, height: 3 }, maxPixelSize: { width: 1440, height: 1080 } }]
        expect(sanitizeTargets(targets)).toEqual(targets)
    })
})

describe("readPngSize", () => {
    it("reads the size from the PNG header", () => {
        const png = Buffer.alloc(24)
        Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(png)
        png.writeUInt32BE(1920, 16)
        png.writeUInt32BE(1080, 20)

        expect(readPngSize(png)).toEqual({ width: 1920, height: 1080 })
        expect(readPngSize(Buffer.alloc(4))).toBeNull()
    })
})
