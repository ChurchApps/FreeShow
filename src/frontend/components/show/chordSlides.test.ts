import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ show: {} as any }))

vi.mock("../../stores", () => ({ activeShow: { subscribe: (fn: any) => (fn({ id: "s" }), () => {}) } }))
vi.mock("../helpers/shows", () => ({
    _show: () => ({ get: (key?: string) => (key === "slides" ? h.show.slides : key === "settings.activeLayout" ? "l" : h.show) })
}))
vi.mock("../helpers/show", () => ({
    getLayoutRef: () => h.show.layouts.l.slides.flatMap((a: any) => [a, ...(h.show.slides[a.id].children || []).map((id: string) => ({ id }))]),
    getGlobalGroup: () => ""
}))
// keep the app's UI modules out of the node environment
vi.mock("../../show/slides", () => ({ VIRTUAL_BREAK_CHAR: "[_VB]", replaceVirtualBreaks: (text: string) => text }))
vi.mock("../../utils/language", () => ({ translateText: (text: string) => text }))
vi.mock("../helpers/output", async () => {
    const { getItemText } = await import("../edit/scripts/textStyle")
    return { isEmpty: (item: any) => !getItemText(item).length }
})
vi.mock("../helpers/history", () => ({ history: ({ newData }: any) => (h.show = newData.data) }))

import { transposeText } from "../../utils/chordTranspose"
import { formatText } from "./formatTextEditor"
import { getPlainEditorText } from "./getTextEditor"

const line = (value: string, chords: string[] = []) => ({ align: "", text: [{ value, style: "" }], ...(chords.length ? { chords: chords.map((key, i) => ({ id: key + i, pos: 0, key })) } : {}) })
const textbox = (...lines: any[]) => ({ type: "text", style: "", lines })
const slide = (group: string | null, items: any[], extra: any = {}) => ({ group, color: "", settings: {}, notes: "", items, ...extra })
const setShow = (slides: any, ids = Object.keys(slides)) => (h.show = { slides, layouts: { l: { slides: ids.map((id) => ({ id })) } }, settings: { activeLayout: "l" } })

// the text of every slide in layout order, with its chords
const contents = () =>
    h.show.layouts.l.slides.flatMap(({ id }: any) =>
        [id, ...(h.show.slides[id].children || [])].map((slideId: string) => ({
            group: h.show.slides[slideId].group,
            items: h.show.slides[slideId].items.map((item: any) =>
                item.lines
                    ? item.lines.map(
                          (l: any) =>
                              (l.chords || []).map((c: any) => `[${c.key}]`).join("") +
                              l.text
                                  .map((t: any) => t.value)
                                  .join("")
                                  .trim()
                      )
                    : item.type
            )
        }))
    )

const save = (text = getPlainEditorText("s")) => formatText(text, "s")
const transpose = () => save(transposeText(getPlainEditorText("s"), 2))

describe("chord-only slides in the text editor", () => {
    beforeEach(() => setShow({}))

    it("shows a chord-only slide and transposes it with the lyrics", () => {
        setShow({ a: slide("Intro", [textbox(line("", ["G", "C"]))]), b: slide("Verse", [textbox(line("Silent night", ["G"]))]) })
        expect(getPlainEditorText("s")).toContain("[Intro]\n[G][C]")

        transpose()
        expect(contents()).toEqual([
            { group: "Intro", items: [["[A][D]"]] },
            { group: "Verse", items: [["[A]Silent night"]] }
        ])
    })

    it("keeps slide notes and colour on an unchanged save", () => {
        setShow({ a: slide("Intro", [textbox(line("", ["G", "C"]))], { notes: "Piano only", color: "#f00" }), b: slide("Verse", [textbox(line("Silent night"), line("", ["C", "D"]))], { notes: "All in" }) })
        save()
        expect(h.show.layouts.l.slides.map(({ id }: any) => [id, h.show.slides[id].notes, h.show.slides[id].color])).toEqual([
            ["a", "Piano only", "#f00"],
            ["b", "All in", ""]
        ])
    })

    it("keeps a chord-only line between two lyric lines", () => {
        setShow({ a: slide("Verse", [textbox(line("Silent night"), line("", ["C", "D"]), line("Holy night"))]) })
        save()
        expect(contents()).toEqual([{ group: "Verse", items: [["Silent night", "[C][D]", "Holy night"]] }])
    })

    it("does not read a single chord on a following slide as a group name", () => {
        setShow({ a: slide("Intro", [textbox(line("", ["G", "C"]))], { children: ["b"] }), b: slide(null, [textbox(line("", ["D"]))]) }, ["a"])
        save()
        save()
        expect(contents()).toEqual([
            { group: "Intro", items: [["[G][C]"]] },
            { group: null, items: [["[D]"]] }
        ])
    })

    it("does not merge two slides that have the same chords in another order", () => {
        setShow({ a: slide("Instrumental", [textbox(line("", ["G", "C"]))]), b: slide("Instrumental", [textbox(line("", ["C", "G"]))]) })
        save()
        expect(contents()).toEqual([
            { group: "Instrumental", items: [["[G][C]"]] },
            { group: "Instrumental", items: [["[C][G]"]] }
        ])
    })

    it("does not merge two slides that have the same chords with another spacing", () => {
        const spaced = line("", ["G", "C"])
        spaced.chords![1].pos = 12
        setShow({ a: slide("Instrumental", [textbox(line("", ["G", "C"]))], { notes: "Fast" }), b: slide("Instrumental", [textbox(spaced)], { notes: "Slow" }) })
        save()
        expect(h.show.layouts.l.slides.map(({ id }: any) => h.show.slides[id].notes)).toEqual(["Fast", "Slow"])
        expect(contents()).toHaveLength(2)
    })

    it("does not add a textbox to a chord-only slide followed by lyrics", () => {
        setShow({ a: slide("Intro", [textbox(line("", ["G", "C"]))], { children: ["b"] }), b: slide(null, [textbox(line("Silent night"))]) }, ["a"])
        save()
        expect(contents()).toEqual([
            { group: "Intro", items: [["[G][C]"]] },
            { group: null, items: [["Silent night"]] }
        ])
    })

    it("leaves lyric, empty and image slides as they are on an unchanged save", () => {
        const image = { type: "media", src: "a.jpg", style: "" }
        setShow({ a: slide("Verse", [textbox(line("Silent night", ["G"])), image]), b: slide("Break", [textbox(line(""))]), c: slide("Picture", [image]), d: slide("Chorus", [textbox(line("Holy night"))]) })
        const before = contents()
        save()
        expect(contents()).toEqual(before)
    })
})
