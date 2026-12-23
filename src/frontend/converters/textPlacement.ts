// Vertical placement of the lyrics in new songs. Kept free of store imports so it can be unit tested.

import type { Item } from "../../types/Show"

export type TextPlacement = "top" | "middle" | "bottom"

const ALIGN_VALUES: { [key in TextPlacement]: string } = { top: "flex-start", middle: "center", bottom: "flex-end" }
const ALIGN_ITEMS = /(^|;)\s*align-items\s*:\s*([^;]*);?/g

const isTextbox = (item: Item) => (item?.type || "text") === "text"
// e.g. a textbox displaying the song title or credits
const hasDynamicValue = (item: Item) => !!item.lines?.some((line) => line.text?.some((text) => text.value?.includes("{")))

/** where a template places its text */
export function getTextPlacement(items: Item[] = []): TextPlacement {
    const align = items.find((item) => isTextbox(item) && !hasDynamicValue(item))?.align || ""
    const value = [...align.matchAll(ALIGN_ITEMS)].pop()?.[2].trim()
    if (value === "flex-start" || value === "start") return "top"
    if (value === "flex-end" || value === "end") return "bottom"
    return "middle"
}

/** move the lyrics inside of their textboxes, anything added by the template is not changed */
export function setTextPlacement(items: Item[], placement: TextPlacement | undefined): Item[] {
    const value = placement && ALIGN_VALUES[placement]
    if (!value) return items

    return items.map((item) => {
        if (!isTextbox(item) || item.fromTemplate || hasDynamicValue(item)) return item
        const otherStyles = (item.align || "").replace(ALIGN_ITEMS, "$1").replace(/^;+/, "")
        const separator = otherStyles && !otherStyles.trim().endsWith(";") ? ";" : ""
        return { ...item, align: `${otherStyles}${separator}align-items: ${value};` }
    })
}
