import { describe, expect, it } from "vitest"
import { insertGroups, moveGroup, removeGroup } from "./arrangement"

const layout = () => [{ id: "verse" }, { id: "chorus", background: "bg" }, { id: "bridge" }, { id: "chorus" }]
const ids = (slides: { id: string }[]) => slides.map(({ id }) => id)

describe("arrangement", () => {
    it("inserts groups at a position", () => {
        expect(ids(insertGroups(layout(), [{ id: "tag" }], 0))).toEqual(["tag", "verse", "chorus", "bridge", "chorus"])
        expect(ids(insertGroups(layout(), [{ id: "tag" }, { id: "verse" }], 4))).toEqual(["verse", "chorus", "bridge", "chorus", "tag", "verse"])
    })

    it("moves a group down, up, and to the end", () => {
        expect(ids(moveGroup(layout(), 0, 2))).toEqual(["chorus", "verse", "bridge", "chorus"])
        expect(ids(moveGroup(layout(), 2, 0))).toEqual(["bridge", "verse", "chorus", "chorus"])
        expect(ids(moveGroup(layout(), 0, 4))).toEqual(["chorus", "bridge", "chorus", "verse"])
    })

    it("keeps the order when dropped on either side of itself", () => {
        expect(moveGroup(layout(), 1, 1)).toEqual(layout())
        expect(moveGroup(layout(), 1, 2)).toEqual(layout())
    })

    it("keeps the layout data of the moved occurrence", () => {
        expect(moveGroup(layout(), 1, 4)[3]).toEqual({ id: "chorus", background: "bg" })
    })

    it("removes only the given occurrence", () => {
        expect(removeGroup(layout(), 3)).toEqual(layout().slice(0, 3))
    })

    it("does not change the original", () => {
        const slides = layout()
        insertGroups(slides, [{ id: "tag" }], 1)
        moveGroup(slides, 0, 3)
        removeGroup(slides, 0)
        expect(slides).toEqual(layout())
    })
})
