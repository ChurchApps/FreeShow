export type AgendaItemLike = {
    type?: string
    title?: string | null
    song?: { songId?: number | null } | null
}

export type GroupSelectionState = "all" | "none" | "partial"

/** Returns a new Set with `index` toggled. Svelte needs a new Set to re-render. */
export function toggleIndex(set: Set<number>, index: number): Set<number> {
    const next = new Set(set)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    return next
}

/** All agenda indices belonging to the group that starts at `headerIndex`. */
export function getAgendaGroupIndices(items: AgendaItemLike[], headerIndex: number): number[] {
    const indices: number[] = []
    for (let index = headerIndex; index < items.length; index++) {
        if (index !== headerIndex && items[index]?.type === "header") break
        indices.push(index)
    }
    return indices
}

/** Group indices that can actually be imported (headers and notes excluded). */
function getAgendaGroupSelectableIndices(items: AgendaItemLike[], headerIndex: number): number[] {
    return getAgendaGroupIndices(items, headerIndex).filter((index) => isAgendaImportable(items[index]))
}

export function getAgendaGroupState(items: AgendaItemLike[], excluded: Set<number>, headerIndex: number): GroupSelectionState {
    const indices = getAgendaGroupSelectableIndices(items, headerIndex)
    if (!indices.length) return "none"

    const selected = indices.filter((index) => !excluded.has(index)).length
    if (selected === 0) return "none"
    if (selected === indices.length) return "all"
    return "partial"
}

/**
 * Toggles a whole agenda group. Fully excluded groups become selected,
 * everything else becomes excluded.
 */
export function toggleAgendaGroupExclusion(items: AgendaItemLike[], excluded: Set<number>, headerIndex: number): Set<number> {
    const indices = getAgendaGroupSelectableIndices(items, headerIndex)
    const next = new Set(excluded)
    const allExcluded = indices.every((index) => next.has(index))
    if (allExcluded) indices.forEach((index) => next.delete(index))
    else indices.forEach((index) => next.add(index))
    return next
}

/** Index of the header that owns the given agenda row, or -1. */
export function getAgendaHeaderIndex(items: AgendaItemLike[], index: number): number {
    for (let current = index; current >= 0; current--) {
        if (items[current]?.type === "header") return current
    }
    return -1
}

/** Rows under a collapsed header are hidden. */
export function isAgendaItemCollapsed(items: AgendaItemLike[], index: number, collapsedHeaders: Set<number>): boolean {
    if (items[index]?.type === "header") return false
    const headerIndex = getAgendaHeaderIndex(items, index)
    return headerIndex >= 0 && collapsedHeaders.has(headerIndex)
}

/** True for agenda rows that are only a generic "Lied" placeholder. */
export function isAgendaPlaceholder(item: AgendaItemLike): boolean {
    if (item.type === "song") return !item.song?.songId
    return (
        String(item.title || "")
            .trim()
            .toLowerCase() === "lied"
    )
}

/** True for "Bitte beachten" notes, which the importer intentionally skips. */
export function isAgendaNote(item: AgendaItemLike): boolean {
    if (item.type === "header" || item.type === "song") return false
    return /^bitte beachten\b/i.test(String(item.title || "").trim())
}

/**
 * True when the agenda row produces something during the import. Mirrors the
 * filtering in `buildChurchToolsAgendaSequence`: headers, generic "Lied"
 * placeholders and "Bitte beachten" notes are not imported as content.
 */
export function isAgendaImportable(item: AgendaItemLike): boolean {
    if (!item || item.type === "header") return false
    if (item.type === "song") return item.song?.songId != null

    const title = String(item.title || "").trim()
    if (!title) return false
    const normalized = title.toLowerCase()
    return normalized !== "lied" && !/^bitte beachten\b/.test(normalized)
}

/** Number of selected agenda rows that will actually be imported. */
export function getAgendaSelectedCount(items: AgendaItemLike[], excluded: Set<number>): number {
    return items.reduce((count, item, index) => count + (isAgendaImportable(item) && !excluded.has(index) ? 1 : 0), 0)
}

/** Number of agenda rows in a group that will actually be imported. */
export function getAgendaGroupImportableCount(items: AgendaItemLike[], headerIndex: number): number {
    return getAgendaGroupIndices(items, headerIndex).filter((index) => isAgendaImportable(items[index])).length
}
