import type { Item } from "../types/Show"

export function canShowStyledStageItem(item: Pick<Item, "type" | "bindings">, includeMedia = false) {
    if (item.bindings?.length && !item.bindings.includes("stage")) return false
    return item.type !== "media" || includeMedia
}
