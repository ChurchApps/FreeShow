import { describe, expect, it } from "vitest"
import type { Item } from "../../types/Show"
import { getTextPlacement, setTextPlacement } from "./textPlacement"

const textbox = (align: string, value = "Line", extra: Partial<Item> = {}): Item => ({ style: "top:88px;", align, lines: [{ align: "", text: [{ value, style: "" }] }], ...extra })

describe("text placement", () => {
    it("finds where a template places its text", () => {
        expect(getTextPlacement([textbox("")])).toBe("middle")
        expect(getTextPlacement([textbox("align-items:flex-start;")])).toBe("top")
        expect(getTextPlacement([textbox("text-align: left;align-items: flex-end")])).toBe("bottom")
        expect(getTextPlacement([textbox("align-items: flex-end;", "{meta_title}"), textbox("align-items: flex-start;")])).toBe("top")
        expect(getTextPlacement(undefined)).toBe("middle")
    })

    it("replaces the vertical alignment, and keeps other styles", () => {
        expect(setTextPlacement([textbox("")], "top")[0].align).toBe("align-items: flex-start;")
        expect(setTextPlacement([textbox("align-items:center;text-align: left;")], "bottom")[0].align).toBe("text-align: left;align-items: flex-end;")
        expect(setTextPlacement([textbox("text-align: left;align-items: center")], "top")[0].align).toBe("text-align: left;align-items: flex-start;")
        expect(setTextPlacement([textbox("text-align: left")], "middle")[0].align).toBe("text-align: left;align-items: center;")
    })

    it("can be applied again without changes", () => {
        const items = setTextPlacement([textbox("text-align: left;")], "bottom")
        expect(setTextPlacement(items, "bottom")).toEqual(items)
        expect(getTextPlacement(items)).toBe("bottom")
    })

    it("only changes the lyrics", () => {
        const items = [textbox("", "{meta_title}"), textbox("", "", { fromTemplate: true }), { type: "media", style: "", align: "" } as Item]
        expect(setTextPlacement(items, "top")).toEqual(items)
        expect(setTextPlacement([textbox("align-items: center;")], undefined)[0].align).toBe("align-items: center;")
    })
})
