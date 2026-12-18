// Output targets of the image based PowerPoint import: the slide images follow the outputs.
// Every output shows the slide on a canvas with the aspect ratio of its style, at the pixel size of the output,
// so the images are rendered at the size the outputs need (and not at a fixed resolution).
// NOTE: this module must not import "electron", it is also used by the frontend.

export interface PptSize {
    width: number
    height: number
}

// the outputs that share a canvas aspect ratio
export interface PptTarget {
    outputIds: string[]
    // aspect ratio of the slide canvas of these outputs (the values are only used as a ratio)
    canvas: PptSize
    // the biggest canvas pixel size (physical output size) in this group
    maxPixelSize: PptSize
}

export const DEFAULT_TARGET: PptTarget = { outputIds: [], canvas: { width: 16, height: 9 }, maxPixelSize: { width: 1920, height: 1080 } }

// image size limits
export const MAX_IMAGE_WIDTH = 3840
export const MAX_IMAGE_HEIGHT = 2160
export const MIN_IMAGE_WIDTH = 640

const isPositive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0

// only keep valid targets (the data comes from another process), no valid target: the default 16:9 target
export function sanitizeTargets(targets?: PptTarget[] | null): PptTarget[] {
    const valid = (targets || []).filter((target) => target && isPositive(target.canvas?.width) && isPositive(target.canvas?.height) && isPositive(target.maxPixelSize?.width) && isPositive(target.maxPixelSize?.height))
    return valid.length ? valid.map((target) => ({ ...target, outputIds: Array.isArray(target.outputIds) ? target.outputIds : [] })) : [{ ...DEFAULT_TARGET, outputIds: [] }]
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2)

// the slide fitted ('contain') in the canvas pixel size, limited to a sensible image size
export function getImageSize(slideSize: PptSize, maxPixelSize: PptSize): PptSize {
    const ratio = slideSize.width / slideSize.height

    let width = maxPixelSize.width
    let height = width / ratio
    if (height > maxPixelSize.height) {
        height = maxPixelSize.height
        width = height * ratio
    }

    const scale = Math.min(1, MAX_IMAGE_WIDTH / width, MAX_IMAGE_HEIGHT / height)
    width *= scale
    height *= scale

    if (width < MIN_IMAGE_WIDTH) {
        height *= MIN_IMAGE_WIDTH / width
        width = MIN_IMAGE_WIDTH
    }

    return { width: even(width), height: even(height) }
}

export function getSizeKey(size: PptSize) {
    return `${size.width}x${size.height}`
}

// the (unique) image sizes the targets need: targets that need the same size share the images
export function getUniqueImageSizes(slideSize: PptSize, targets: PptTarget[]) {
    const sizes: PptSize[] = []
    const targetSizeIndex = targets.map((target) => {
        const size = getImageSize(slideSize, target.maxPixelSize)
        let index = sizes.findIndex((existing) => getSizeKey(existing) === getSizeKey(size))
        if (index < 0) index = sizes.push(size) - 1
        return index
    })

    return { sizes, targetSizeIndex }
}

// width and height of a PNG file
export function readPngSize(png: Buffer): PptSize | null {
    if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) return null
    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}
