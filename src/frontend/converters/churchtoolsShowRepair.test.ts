import { describe, expect, it } from "vitest"
import type { Show } from "../../types/Show"
import { repairEmptyMediaShow } from "./churchtoolsShowRepair"

function makeShow(overrides: Partial<Show> = {}): Show {
    return {
        name: "Bild, Foto.jpg",
        origin: "churchtools",
        category: "churchtools",
        settings: { activeLayout: "layout1", template: false },
        timestamps: { created: 1, modified: null, used: null },
        meta: {},
        slides: {},
        layouts: { layout1: { name: "Main", notes: "", slides: [] } },
        media: { background1: { path: "/tmp/Foto.jpg", name: "Foto.jpg", videoType: "foreground" } },
        ...overrides
    } as Show
}

describe("repairEmptyMediaShow", () => {
    it("rebuilds the slide of an image show that lost all slides", () => {
        const show = makeShow()
        expect(repairEmptyMediaShow(show)).toBe(true)

        const slideIds = Object.keys(show.slides)
        expect(slideIds).toHaveLength(1)
        expect(show.slides[slideIds[0]]).toMatchObject({ group: ".", items: [] })
        expect(show.layouts.layout1.slides).toHaveLength(1)
        expect(show.layouts.layout1.slides[0]).toMatchObject({ id: slideIds[0], background: "background1" })
    })

    it("groups multiple rebuilt slides under the first one", () => {
        const show = makeShow({
            media: {
                background1: { path: "/tmp/a.png", name: "a.png", videoType: "foreground" },
                background2: { path: "/tmp/b.png", name: "b.png", videoType: "foreground" }
            }
        })
        expect(repairEmptyMediaShow(show)).toBe(true)

        const slideIds = Object.keys(show.slides)
        expect(slideIds).toHaveLength(2)
        expect(show.slides[slideIds[0]].children).toEqual([slideIds[1]])
        expect(show.layouts.layout1.slides).toHaveLength(1)
        expect(Object.keys(show.layouts.layout1.slides[0].children || {})).toEqual([slideIds[1]])
    })

    it("repairs a show whose layout still references deleted slides", () => {
        const show = makeShow({ layouts: { layout1: { name: "Main", notes: "", slides: [{ id: "deleted" }] } } as any })
        expect(repairEmptyMediaShow(show)).toBe(true)
        expect(show.layouts.layout1.slides).toHaveLength(1)
        expect(Object.keys(show.slides)).toHaveLength(1)
    })

    it.each([
        ["a show with existing slides", () => makeShow({ slides: { s1: { group: null, color: null, settings: {}, notes: "", items: [] } } as any })],
        ["a non ChurchTools show", () => makeShow({ origin: undefined })],
        ["a show without media", () => makeShow({ media: {} })],
        ["a show with non image media", () => makeShow({ media: { audio1: { path: "/tmp/song.mp3", name: "song.mp3", videoType: "foreground" } } as any })]
    ])("does not touch %s", (_label, create) => {
        const show = create()
        const before = JSON.stringify(show)
        expect(repairEmptyMediaShow(show)).toBe(false)
        expect(JSON.stringify(show)).toBe(before)
    })
})
