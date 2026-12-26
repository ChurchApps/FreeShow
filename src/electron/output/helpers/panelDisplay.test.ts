import { describe, expect, it } from "vitest"
import { fillsDisplayWithPanel } from "./panelDisplay"

const withPanel = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 32, width: 1920, height: 1048 } }
const projector = { bounds: { x: 1920, y: 0, width: 1280, height: 720 }, workArea: { x: 1920, y: 0, width: 1280, height: 720 } }

describe("fillsDisplayWithPanel", () => {
    it("matches an output filling the display with the panel", () => {
        expect(fillsDisplayWithPanel({ ...withPanel.bounds }, [projector, withPanel])).toBe(true)
    })

    it("ignores displays without a panel", () => {
        expect(fillsDisplayWithPanel({ ...projector.bounds }, [withPanel, projector])).toBe(false)
    })

    it("ignores outputs covering only a part of the display", () => {
        expect(fillsDisplayWithPanel({ x: 0, y: 0, width: 1280, height: 720 }, [withPanel, projector])).toBe(false)
    })
})
