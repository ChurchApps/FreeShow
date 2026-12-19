import { describe, expect, it } from "vitest"
import { createTitleSlide, findKnownCCLI, getCredits, getMetaValue, hasSongMetadata, parseCCLINumber, setMetaValue } from "./titleSlide"

const labels = { words: "Words", music: "Music", both: "Words & Music" }

describe("title slide credits", () => {
    it("lists the credits of an English song", () => {
        const meta = { title: "Song", artist: "Band", author: "A", composer: "B", copyright: "2001 Label", CCLI: "123" }
        expect(getCredits(meta, { labels, license: "456" })).toEqual(["Band", "Words: A  |  Music: B", "© 2001 Label", "CCLI Song # 123  |  CCLI License # 456"])
    })

    it("uses Chinese labels matching the characters in the song, and skips duplicated names", () => {
        const meta = { title: "測試", artist: "出版", publisher: "出版", author: "甲", composer: "甲" }
        expect(getCredits(meta, { labels, sample: "這是我們的歌" })).toEqual(["詞曲：甲", "出版"])
        expect(getCredits({ title: "测试", author: "甲", composer: "乙" }, { labels, sample: "这是我们的歌" })).toEqual(["词：甲  |  曲：乙"])
    })

    it("only displays the license together with a song number, and no source links", () => {
        expect(getCredits({ title: "Song", publisher: "https://example.com" }, { labels, license: "456" })).toEqual([])
        expect(getCredits({ title: "Song", CCLI: 123, license: "9" }, { labels })).toEqual(["CCLI Song # 123  |  CCLI License # 9"])
    })

    it("does not guess who wrote the words if only the songwriters are known", () => {
        expect(getCredits({ title: "Song", author: "A | B" }, { labels })).toEqual(["A | B"])
    })

    it("creates one line per credit", () => {
        const slide = createTitleSlide("Song", ["A", "B"], "song_title")
        expect(slide.settings.template).toBe("song_title")
        expect(slide.items.map((item) => item.lines!.map((line) => line.text[0].value))).toEqual([["Song"], ["A", "B"]])
        expect(createTitleSlide("Song", [], "").items).toHaveLength(1)
    })
})

describe("metadata in text", () => {
    it("adds, changes and removes a value", () => {
        const text = "Title=Song\nArtist=Band\n\nLine 1\nLine 2"
        const added = setMetaValue(text, "CCLI", "123")
        expect(added).toBe("Title=Song\nArtist=Band\nCCLI=123\n\nLine 1\nLine 2")
        expect(getMetaValue(added, "ccli")).toBe("123")
        expect(setMetaValue(added, "CCLI", "5")).toContain("CCLI=5\n")
        expect(setMetaValue(added, "CCLI", "")).toBe(text)
        expect(setMetaValue("Line 1", "CCLI", "123")).toBe("CCLI=123\n\nLine 1")
        expect(setMetaValue("CCLI=1\n\nLine 1", "CCLI", "")).toBe("Line 1")
        expect(setMetaValue("Line 1", "CCLI", "")).toBe("Line 1")
    })

    it("finds out if the text is a song with metadata", () => {
        expect(hasSongMetadata("Title=Song\n\nLine")).toBe(true)
        expect(hasSongMetadata("Line\n\nCCLI Song # 123")).toBe(true)
        expect(hasSongMetadata("Just some text\nTitle of something")).toBe(false)
    })
})

describe("CCLI number", () => {
    it("reads the number from text or a SongSelect link", () => {
        expect(parseCCLINumber(" 1234567 ")).toBe("1234567")
        expect(parseCCLINumber("CCLI Song # 1234567")).toBe("1234567")
        expect(parseCCLINumber("https://songselect.ccli.com/songs/1234567/10000-something")).toBe("1234567")
        expect(parseCCLINumber("unknown")).toBe("")
    })

    it("finds the number used in existing shows with the same title", () => {
        const show = (name: string, CCLI?: string) => ({ name, quickAccess: { metadata: { CCLI } } })
        expect(findKnownCCLI("My Song!", [show("my song", "123"), show("My Song"), show("Other", "9"), { name: "My song" }])).toBe("123")
        expect(findKnownCCLI("雲上太陽", [show("雲上太陽", "456")])).toBe("456")
        // two different songs
        expect(findKnownCCLI("My Song", [show("My Song", "123"), show("My Song", "789")])).toBe("")
        expect(findKnownCCLI("", [show("", "123")])).toBe("")
    })
})
