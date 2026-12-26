import type { SlideData } from "../../../../types/Show"

// An arrangement is the ordered list of slide groups in a layout.
// These return a new list, so the result can be sent to history without changing the current layout.

/** Insert groups before the given position */
export function insertGroups(slides: SlideData[], newSlides: SlideData[], index: number): SlideData[] {
    return [...slides.slice(0, index), ...newSlides, ...slides.slice(index)]
}

/** Move a group. "to" is the gap it's dropped in, counted before the group is taken out (0 = first, slides.length = last) */
export function moveGroup(slides: SlideData[], from: number, to: number): SlideData[] {
    const moved = slides[from]
    if (!moved) return slides

    const remaining = slides.filter((_, i) => i !== from)
    return insertGroups(remaining, [moved], to > from ? to - 1 : to)
}

/** Remove one occurrence of a group. The slides are kept in the show */
export function removeGroup(slides: SlideData[], index: number): SlideData[] {
    return slides.filter((_, i) => i !== index)
}
