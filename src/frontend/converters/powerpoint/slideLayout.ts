// Layout of the PowerPoint (presentation) slide images on the outputs.
// NOTE: pure functions (no stores), so they can be unit tested.
//
// An output shows a slide on a canvas that has the aspect ratio of the output style. The item positions of a slide are always
// stored in a 1920x1080 space and are projected as a fraction of that space on the canvas of every output.
// The slide image is fitted ('contain') in the canvas: when the aspect ratios differ the image is centered with empty space around it.

import type { PptSize, PptTarget } from "../../../electron/output/ppt/pptTargets"

// the space slide item positions are stored in
export const STORAGE_SIZE = { width: 1920, height: 1080 }

export interface Rect {
    left: number
    top: number
    width: number
    height: number
}

export interface OutputCanvas {
    id: string
    canvas: PptSize // aspect ratio of the slide canvas of the output
    pixelSize: PptSize // physical size of that canvas
}

const ratioKey = (size: PptSize) => Math.round((size.width / size.height) * 1000)

// the canvas fitted in the available (physical) output size
export function getCanvasPixelSize(canvas: PptSize, available: PptSize): PptSize {
    const ratio = canvas.width / canvas.height

    let width = available.width
    let height = width / ratio
    if (height > available.height) {
        height = available.height
        width = height * ratio
    }

    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }
}

// outputs with the same canvas aspect ratio share the same targets, the pixel size is the biggest of the group
export function groupOutputTargets(outputs: OutputCanvas[]): PptTarget[] {
    const targets: PptTarget[] = []
    const keys: number[] = []

    outputs.forEach((output) => {
        const key = ratioKey(output.canvas)
        const index = keys.indexOf(key)
        if (index < 0) {
            keys.push(key)
            targets.push({ outputIds: [output.id], canvas: { ...output.canvas }, maxPixelSize: { ...output.pixelSize } })
            return
        }

        const target = targets[index]
        target.outputIds.push(output.id)
        target.maxPixelSize = { width: Math.max(target.maxPixelSize.width, output.pixelSize.width), height: Math.max(target.maxPixelSize.height, output.pixelSize.height) }
    })

    return targets
}

// where the slide image is in the canvas, as a fraction (0-1) of the canvas
export function getContainedRect(canvas: PptSize, slideSize: PptSize): Rect {
    const canvasRatio = canvas.width / canvas.height
    const slideRatio = slideSize.width / slideSize.height

    // slide is wider than the canvas: full width, empty space above & below
    if (slideRatio > canvasRatio) {
        const height = canvasRatio / slideRatio
        return { left: 0, top: (1 - height) / 2, width: 1, height }
    }

    const width = slideRatio / canvasRatio
    return { left: (1 - width) / 2, top: 0, width, height: 1 }
}

// a fraction of the canvas as a position in the storage space of the slide items
export function toStorageRect(rect: Rect): Rect {
    return { left: rect.left * STORAGE_SIZE.width, top: rect.top * STORAGE_SIZE.height, width: rect.width * STORAGE_SIZE.width, height: rect.height * STORAGE_SIZE.height }
}

// the slide image of an output target (storage space)
export function getSlideImageRect(canvas: PptSize, slideSize: PptSize): Rect {
    return toStorageRect(getContainedRect(canvas, slideSize))
}

// a shape on the slide (as a fraction 0-1 of the slide) on the slide image of an output target (storage space)
export function getMediaRect(canvas: PptSize, slideSize: PptSize, position: Rect): Rect {
    const image = getContainedRect(canvas, slideSize)
    return toStorageRect({ left: image.left + position.left * image.width, top: image.top + position.top * image.height, width: position.width * image.width, height: position.height * image.height })
}

export function getRectStyle(rect: Rect) {
    const round = (value: number) => Math.round(value * 100) / 100
    return `left:${round(rect.left)}px;top:${round(rect.top)}px;width:${round(rect.width)}px;height:${round(rect.height)}px;`
}
