import type { Display, Rectangle } from "electron"

/** True if the bounds fill a display that reserves space for a desktop panel */
export function fillsDisplayWithPanel(bounds: Rectangle, displays: Pick<Display, "bounds" | "workArea">[]): boolean {
    const display = displays.find((d) => isSame(d.bounds, bounds))
    return !!display && !isSame(display.workArea, display.bounds)
}

function isSame(a: Rectangle, b: Rectangle) {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
