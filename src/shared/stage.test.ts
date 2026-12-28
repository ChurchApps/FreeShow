import { describe, expect, it } from "vitest"
import { canShowStyledStageItem } from "./stage"

describe("stage slides with Keep Style", () => {
    it("only shows media when enabled and bound to the stage or unrestricted", () => {
        expect(canShowStyledStageItem({ type: "media" })).toBe(false)
        expect(canShowStyledStageItem({ type: "media", bindings: ["stage"] }, false)).toBe(false)
        expect(canShowStyledStageItem({ type: "media", bindings: ["primary"] }, true)).toBe(false)
        expect(canShowStyledStageItem({ type: "media", bindings: ["primary", "stage"] }, true)).toBe(true)
        expect(canShowStyledStageItem({ type: "media" }, true)).toBe(true)
    })

    it("respects output bindings without hiding text or timers when media is off", () => {
        expect(canShowStyledStageItem({ type: "text", bindings: ["primary"] })).toBe(false)
        expect(canShowStyledStageItem({ type: "text", bindings: ["stage"] })).toBe(true)
        expect(canShowStyledStageItem({ bindings: [] })).toBe(true)
        expect(canShowStyledStageItem({ type: "timer" })).toBe(true)
    })
})
