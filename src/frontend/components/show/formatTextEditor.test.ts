import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Show } from "../../../types/Show"

// the text editor pulls in stores + heavy collaborators; stub them so the parsing can run on a plain show object
const h = vi.hoisted(() => ({ show: null as any }))

vi.mock("../../stores", () => ({ activeShow: { subscribe: (fn: (v: unknown) => void) => (fn({ id: "show" }), () => {}) } }))
vi.mock("../../show/slides", () => ({ VIRTUAL_BREAK_CHAR: "[_VB]", replaceVirtualBreaks: (a: string) => a }))
vi.mock("../../utils/language", () => ({ translateText: (a: string) => a }))
vi.mock("../edit/scripts/chords", () => ({ createChord: (pos: number, key: string) => ({ id: "new", pos, key }) }))
vi.mock("../helpers/output", () => ({ isEmpty: (item: any) => !item?.lines?.some((line: any) => line.text?.some((a: any) => a.value)) }))
vi.mock("../helpers/history", () => ({ history: (data: any) => (h.show = data.newData.data) }))
vi.mock("../helpers/shows", () => ({ _show: () => ({ get: (key = "") => (key ? key.split(".").reduce((value, a) => value?.[a], h.show) : h.show) }) }))
vi.mock("../helpers/show", () => ({
    getGlobalGroup: (group: string) => group.toLowerCase(),
    getLayoutRef: () => h.show.layouts.layout.slides.filter(Boolean).flatMap(({ id }: any) => [{ id }, ...(h.show.slides[id].children || []).map((childId: string) => ({ id: childId }))])
}))

import { formatText } from "./formatTextEditor"
import { getPlainEditorText } from "./getTextEditor"

const line = (value: string, chords: [number, string][] = []) => ({ align: "", text: [{ value, style: "color: red;" }], ...(chords.length ? { chords: chords.map(([pos, key]) => ({ id: key + pos, pos, key })) } : {}) })
const textbox = (lines: any[], extra = {}) => ({ type: "text", style: "top: 1px;", lines, ...extra })
const slide = (group: string | null, items: any[], extra = {}) => ({ group, color: null, settings: {}, notes: "note", items, ...extra })

function setShow(slides: any, layout = Object.keys(slides).filter((id) => slides[id].group !== null)) {
    h.show = { name: "Amazing Grace", settings: { activeLayout: "layout" }, slides, layouts: { layout: { name: "", notes: "", slides: layout.map((id) => ({ id })) } }, media: {} }
}

function edit(from: string, to: string) {
    const text = getPlainEditorText()
    expect(text).toContain(from)
    const newText = text.replace(from, to)
    formatText(newText)
    return newText
}

const slides = () => (h.show as Show).slides

describe("formatText", () => {
    beforeEach(() =>
        setShow({
            a: slide("Verse", [
                textbox([
                    line("Amazing grace", [
                        [0, "C"],
                        [8, "G"]
                    ]),
                    line("how sweet the sound")
                ])
            ])
        })
    )

    it("keeps slides untouched when nothing changed", () => {
        const before = structuredClone(h.show)
        formatText(getPlainEditorText())
        expect(h.show).toEqual(before)
    })

    it("updates changed words", () => {
        const text = edit("sweet the sound", "sweet it sounds")
        expect(getPlainEditorText()).toBe(text)
    })

    it("saves moved and repeated chords while keeping id and style", () => {
        const moved = edit("[G]grace", "gr[G]ace")
        expect(getPlainEditorText()).toBe(moved)
        expect(Object.keys(slides())).toEqual(["a"])
        expect(slides().a.notes).toBe("note")
        expect(slides().a.items[0].lines![0].text[0].style).toBe("color: red;")
        expect(slides().a.items[0].lines![0].chords![0].id).toBe("C0")

        const added = edit("how", "[C]how")
        expect(getPlainEditorText()).toBe(added)
        const removed = edit("[C]how", "how")
        expect(getPlainEditorText()).toBe(removed)
    })

    it("saves a changed textbox language", () => {
        setShow({
            a: slide("Verse", [textbox([line("Amazing grace")], { language: "en" }), textbox([line("Grâce merveilleuse")], { language: "fr" })])
        })
        const text = edit(":fr]", ":de]")
        expect(getPlainEditorText()).toBe(text)
        expect(slides().a.items.map((a) => a.language)).toEqual(["en", "de"])
    })

    it("saves edits in a child slide without creating extra slides", () => {
        setShow({
            a: slide("Verse", [textbox([line("Amazing grace")])], { children: ["a1"] }),
            a1: slide(null, [textbox([line("how sweet", [[0, "G"]])])])
        })
        const text = edit("[G]how", "ho[G]w")
        expect(getPlainEditorText()).toBe(text)
        expect(Object.keys(slides())).toEqual(["a", "a1"])
    })

    it("keeps edits when only one copy of a repeated group is changed", () => {
        setShow({ a: slide("Verse", [textbox([line("Amazing grace", [[0, "C"]])])]) }, ["a", "a"])
        edit("[C]Amazing", "Am[C]azing")
        expect(slides().a.items[0].lines![0].chords![0].pos).toBe(2)
    })

    it("splits [Verse] and [Chorus] into multiple slides", () => {
        const text = "[Verse]\nAmazing grace\n\nhow sweet the sound\n\n[Chorus]\nI once was lost\n\nbut now am found"
        formatText(text)
        const layoutSlides = (h.show as Show).layouts.layout.slides
        expect(layoutSlides).toHaveLength(2)

        const verse = slides()[layoutSlides[0].id]
        expect(verse.group).toBe("Verse")
        expect(verse.children).toHaveLength(1)

        const chorus = slides()[layoutSlides[1].id]
        expect(chorus.group).toBe("Chorus")
        expect(chorus.children).toHaveLength(1)

        expect(getPlainEditorText()).toBe(text)
    })

    it("saves when a layout has an empty slide or no slides", () => {
        h.show.layouts.layout.slides.push(null)
        h.show.layouts.other = { name: "Other", notes: "" }
        const text = edit("sweet the sound", "sweet it sounds")
        expect(getPlainEditorText()).toBe(text)
    })

    it("drops the calculated font size when the text changes", () => {
        setShow({ a: slide("Verse", [textbox([line("one")], { textFit: "shrinkToFit", autoFontSize: 77 })]), b: slide("Chorus", [textbox([line("two")], { textFit: "shrinkToFit", autoFontSize: 88 })]) })
        edit("one", "one with a lot more text")
        const items = Object.values(slides()).map((a) => a.items[0])
        expect(items.map((a) => a.textFit)).toEqual(["shrinkToFit", "shrinkToFit"])
        expect(items.map((a) => a.autoFontSize)).toEqual([undefined, 88])
    })
})
