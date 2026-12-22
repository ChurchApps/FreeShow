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
    getLayoutRef: () => h.show.layouts.layout.slides.flatMap(({ id }: any) => [{ id }, ...(h.show.slides[id].children || []).map((childId: string) => ({ id: childId }))])
}))

import { formatText } from "./formatTextEditor"
import { getPlainEditorText } from "./getTextEditor"

const line = (value: string, chords: [number, string][] = []) => ({ align: "", text: [{ value, style: "color: red;" }], ...(chords.length ? { chords: chords.map(([pos, key]) => ({ id: key + pos, pos, key })) } : {}) })
const textbox = (lines: any[], extra = {}) => ({ type: "text", style: "top: 1px;", lines, ...extra })
const slide = (group: string | null, items: any[], extra = {}) => ({ group, color: null, settings: {}, notes: "note", items, ...extra })

function setShow(slides: any, layout = Object.keys(slides).filter((id) => slides[id].group !== null)) {
    h.show = { name: "Song", settings: { activeLayout: "layout" }, slides, layouts: { layout: { name: "", notes: "", slides: layout.map((id) => ({ id })) } }, media: {} }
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
                    line("how sweet")
                ])
            ])
        })
    )

    it("keeps the slides untouched when nothing changed", () => {
        const before = structuredClone(h.show)
        formatText(getPlainEditorText())
        expect(h.show).toEqual(before)
    })

    it("saves a moved chord and keeps the slide id, style and other chords", () => {
        const text = edit("[G]grace", "gr[G]ace")
        expect(getPlainEditorText()).toBe(text)
        expect(Object.keys(slides())).toEqual(["a"])
        expect(slides().a.notes).toBe("note")
        expect(slides().a.items[0].lines![0].text[0].style).toBe("color: red;")
        expect(slides().a.items[0].lines![0].chords![0].id).toBe("C0")
    })

    it("saves a repeated chord being added and removed", () => {
        const added = edit("how", "[C]how")
        expect(getPlainEditorText()).toBe(added)
        const removed = edit("[C]how", "how")
        expect(getPlainEditorText()).toBe(removed)
    })

    it("saves a moved line break when the characters are the same", () => {
        setShow({ a: slide("Verse", [textbox([line("奇異恩典"), line("何等甘甜")])]) })
        const text = edit("奇異恩典\n何等甘甜", "奇異恩\n典何等甘甜")
        expect(getPlainEditorText()).toBe(text)
        expect(slides().a.items[0].lines![1].text[0].style).toBe("color: red;")
    })

    it("saves a changed textbox language", () => {
        setShow({ a: slide("Verse", [textbox([line("Hallo")], { language: "de" }), textbox([line("Hello")], { language: "en" })]) })
        const text = edit(":de]", ":fr]")
        expect(getPlainEditorText()).toBe(text)
        expect(slides().a.items.map((a) => a.language)).toEqual(["fr", "en"])
    })

    it("saves a moved chord in a child slide without creating extra slides", () => {
        setShow({ a: slide("Verse", [textbox([line("one")])], { children: ["a1"] }), a1: slide(null, [textbox([line("two", [[0, "G"]])])]) })
        const text = edit("[G]two", "tw[G]o")
        expect(getPlainEditorText()).toBe(text)
        expect(Object.keys(slides())).toEqual(["a", "a1"])
    })

    it("keeps the change when only one of the repeated groups is edited", () => {
        setShow({ a: slide("Chorus", [textbox([line("Praise God", [[0, "C"]])])]) }, ["a", "a"])
        edit("[C]Praise", "Pr[C]aise")
        expect(slides().a.items[0].lines![0].chords![0].pos).toBe(2)
    })

    it("still updates changed words", () => {
        const text = edit("sweet", "sweet the sound")
        expect(getPlainEditorText()).toBe(text)
    })
})
