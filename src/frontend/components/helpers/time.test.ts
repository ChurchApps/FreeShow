import { describe, expect, it } from "vitest"
import { getMonthName } from "./time"

describe("getMonthName", () => {
    it("uses the zero-based month from Date across the year boundary", () => {
        const december = new Date(2026, 11, 31)
        const january = new Date(2027, 0, 1)

        expect(getMonthName(december.getMonth(), {}, false, "en")).toBe("December")
        expect(getMonthName(january.getMonth(), {}, false, "en")).toBe("January")
    })

    it("uses one-based month keys in the dictionary fallback", () => {
        expect(getMonthName(11, { month: { 12: "Disyembre" } }, false, "invalid!")).toBe("Disyembre")
    })
})
