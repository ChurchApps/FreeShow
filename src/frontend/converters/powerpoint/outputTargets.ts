import { get } from "svelte/store"
import type { PptTarget } from "../../../electron/output/ppt/pptTargets"
import { keysToID } from "../../components/helpers/array"
import { DEFAULT_BOUNDS, getResolution } from "../../components/helpers/output"
import { outputs } from "../../stores"
import { getCanvasPixelSize, groupOutputTargets, type OutputCanvas } from "./slideLayout"

// The outputs the slide images are made for: every enabled output (not stage/key outputs) shows the slide on a canvas with the
// aspect ratio of its style, at its own pixel size. Outputs with the same aspect ratio share the images.
// No outputs: undefined (the import uses a default 16:9 target).
export function getOutputTargets(): PptTarget[] | undefined {
    const outputList = keysToID(get(outputs)).filter((output) => output.enabled && !output.stageOutput && !(output as any).isKeyOutput)

    const canvases: OutputCanvas[] = outputList.map((output) => {
        const canvas = getResolution(null, null, false, output.id)

        // the physical output size (minus cropping)
        const size = output.forcedResolution?.width && output.forcedResolution?.height ? output.forcedResolution : output.bounds?.width && output.bounds?.height ? output.bounds : DEFAULT_BOUNDS
        const cropping = output.cropping
        const available = {
            width: Math.max(1, size.width - (Number(cropping?.left) || 0) - (Number(cropping?.right) || 0)),
            height: Math.max(1, size.height - (Number(cropping?.top) || 0) - (Number(cropping?.bottom) || 0))
        }

        return { id: output.id, canvas: { width: canvas.width, height: canvas.height }, pixelSize: getCanvasPixelSize(canvas, available) }
    })

    const targets = groupOutputTargets(canvases)
    return targets.length ? targets : undefined
}
