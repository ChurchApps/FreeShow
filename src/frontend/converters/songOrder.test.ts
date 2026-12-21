import { describe, expect, it } from "vitest"
import { getSelectedHeader, labelSelectedLines } from "./labelLines"
import { applySongOrder, getAvailableCodes, parseSongOrder, type LabeledSection } from "./songOrder"

const isHeader = (line: string) => /^\[[^\]]+\]$/.test(line.trim())
const order = (labeled: LabeledSection[], code: string) => applySongOrder(labeled, code, isHeader).labeled.map((a) => a.text)

const song: LabeledSection[] = [
    { type: "verse", text: "[Verse]\nv1" },
    { type: "pre_chorus", text: "[Pre-Chorus]\np" },
    { type: "chorus", text: "[Chorus]\nc" },
    { type: "verse", text: "[Verse]\nv2" }
]

describe("song order", () => {
    it("parses letters with optional numbers", () => {
        expect(parseSongOrder("V1C v2-C x").tokens.map((a) => a.code)).toEqual(["V1", "C", "V2", "C"])
        expect(parseSongOrder("V1C v2-C x").unknown).toEqual(["x"])
    })

    it("takes the next verse in turn for a plain letter", () => {
        expect(order(song, "VPCVPCC")).toEqual(["[Verse]\nv1", "[Pre-Chorus]\np", "[Chorus]\nc", "[Verse]\nv2", "[Pre-Chorus]\np", "[Chorus]\nc", "[Chorus]\nc"])
    })

    it("uses numbers to pick a specific part, and reports missing parts", () => {
        const result = applySongOrder(song, "V2 C V1 C V3", isHeader)
        expect(result.labeled.map((a) => a.text)).toEqual(["[Verse]\nv2", "[Chorus]\nc", "[Verse]\nv1", "[Chorus]\nc"])
        expect(result.missing).toEqual(["V3"])
    })

    it("keeps the sections without a header together with the header before", () => {
        const labeled = [
            { type: "verse", text: "[Verse]\na" },
            { type: "verse", text: "b" },
            { type: "chorus", text: "[Chorus]\nc" }
        ]
        expect(order(labeled, "CV")).toEqual(["[Chorus]\nc", "[Verse]\na", "b"])
    })

    it("treats a part printed twice as the same part, and respects explicit numbers", () => {
        const labeled = [
            { type: "verse", text: "[Verse 2]\nsecond" },
            { type: "chorus", text: "[Chorus]\nc" },
            { type: "chorus", text: "[Chorus]\nc" },
            { type: "verse", text: "[Verse 1]\nfirst" }
        ]
        expect(getAvailableCodes(labeled, isHeader, { V: "verse", C: "chorus" }).map((a) => a.code)).toEqual(["V2", "C", "V1"])
        expect(order(labeled, "VCVC")).toEqual(["[Verse 1]\nfirst", "[Chorus]\nc", "[Verse 2]\nsecond", "[Chorus]\nc"])
    })

    it("works with automatically detected groups (no headers)", () => {
        const labeled = [
            { type: "verse", text: "a" },
            { type: "chorus", text: "c" },
            { type: "verse", text: "b" }
        ]
        expect(order(labeled, "V1 C V2 C C")).toEqual(["a", "c", "b", "c", "c"])
    })

    it("keeps the original order without a valid order", () => {
        expect(order(song, "")).toEqual(song.map((a) => a.text))
        expect(order(song, "Z")).toEqual(song.map((a) => a.text))
    })
})

describe("label lines", () => {
    it("puts the selected lines in their own section", () => {
        const text = "a\nb\nc\nd"
        // select "b" to the middle of "c"
        const result = labelSelectedLines(text, 2, 5, "[Chorus]")!
        expect(result.text).toBe("a\n\n[Chorus]\nb\nc\n\nd")
    })

    it("replaces an existing header", () => {
        const text = "[Verse]\na\nb\n\nc"
        const start = text.indexOf("a")
        expect(getSelectedHeader(text, start, start + 3)).toBe("[Verse]")
        expect(labelSelectedLines(text, start, start + 3, "[Chorus]")!.text).toBe("[Chorus]\na\nb\n\nc")
        expect(labelSelectedLines(text, 0, start + 3, "")!.text).toBe("a\nb\n\nc")
    })

    it("does not include the line after a selection ending at a line start", () => {
        const text = "a\nb\nc"
        expect(labelSelectedLines(text, 0, 2, "[Verse]")!.text).toBe("[Verse]\na\n\nb\nc")
    })
})
