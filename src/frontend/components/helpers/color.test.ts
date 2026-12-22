import { describe, expect, it } from "vitest"
import { getThemeColors } from "./color"

describe("getThemeColors", () => {
    it("replaces a transparent accent left over from a previous accent", () => {
        const colors = getThemeColors({ secondary: "#338BFF", "secondary-opacity": "rgba(240, 0, 140, 0.5)" })
        expect(colors["secondary-opacity"]).toBe("rgba(51, 139, 255, 0.5)")
    })

    it("adds the transparent accent when the theme has none", () => {
        expect(getThemeColors({ secondary: "#00FF00" })["secondary-opacity"]).toBe("rgba(0, 255, 0, 0.5)")
    })

    it("keeps the stored value when the accent is not a hex color", () => {
        const colors = { secondary: "rgb(0 0 0)", "secondary-opacity": "rgb(0 0 0 / 0.5)" }
        expect(getThemeColors(colors)).toEqual(colors)
    })

    it("does not change other colors or the theme object", () => {
        const theme = { secondary: "#338BFF", text: "#FFFFFF", hover: "rgb(255 255 255 / 0.2)", "secondary-opacity": "old" }
        expect(getThemeColors(theme)).toMatchObject({ text: "#FFFFFF", hover: "rgb(255 255 255 / 0.2)" })
        expect(theme["secondary-opacity"]).toBe("old")
    })
})
