import { derived, get } from "svelte/store"
import type { Styles } from "../../../types/Settings"
import { outputs, styles } from "../../stores"
import { createStableValue } from "./array"
import { allOutputsHasStyleTemplate, getActiveOutputs, getFirstActiveOutput, getOutputResolution, getResolution } from "./output"

const keepValue = createStableValue<ReturnType<typeof getValue>>()

/**
 * What the slide previews need to know about the outputs, calculated once for all of them.
 * The value stays the same object until something in it has changed (the outputs are updated each time a slide is shown).
 */
export const activeOutput = derived([outputs, styles], () => keepValue(getValue()))

/** The color of the first output each id is active in (same as findMatchingOut, but calculated once for a whole list). */
export const outputtedColors = derived(outputs, ($outputs) => {
    const colors = new Map<string, string>()

    getActiveOutputs($outputs, false, true, true).forEach((outputId: string) => {
        const output = $outputs[outputId]
        if (!output.enabled || !output.out) return

        const { slide, background, overlays, effects, scene } = output.out
        const ids = [slide?.id, background?.path || background?.id, ...(overlays || []), ...(effects || []), scene?.id]
        ids.forEach((id) => {
            if (id && !colors.has(id)) colors.set(id, output.color)
        })
    })

    return colors
})

function getValue() {
    // this might create an output if none exists
    const firstActive = getFirstActiveOutput()
    // stage outputs are excluded
    const normalOutputId: string = getActiveOutputs(get(outputs), true, true, true)[0]

    return {
        style: get(styles)[firstActive?.style || ""] || ({} as Styles),
        transparent: !!firstActive?.transparent,
        resolution: getResolution(),
        hasTemplate: allOutputsHasStyleTemplate(false),
        hasScriptureTemplate: allOutputsHasStyleTemplate(true),
        // includes any enabled output, even if it's not active
        enabledOutputId: getActiveOutputs(get(outputs), false, true)[0],

        normalOutputId,
        normalSlideResolution: getResolution(null, null, false, normalOutputId),
        normalOutputResolution: getOutputResolution(normalOutputId)
    }
}
