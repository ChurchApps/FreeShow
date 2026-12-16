import { describe, expect, it } from "vitest"
import { parseSongBeamerLyrics, splitLyricsIntoSlides } from "./churchtoolsSongLyrics"

describe("parseSongBeamerLyrics", () => {
    it("splits SongBeamer sections at section markers", () => {
        const result = parseSongBeamerLyrics("{verse 1}\nLine one\nLine two\n{chorus}\nChorus line")

        expect(result).toEqual(["Line one\nLine two", "Chorus line"])
    })

    it("also accepts square bracket markers", () => {
        const result = parseSongBeamerLyrics("[Verse 1]\nLine one\n[Chorus]\nChorus line")

        expect(result).toEqual(["Line one", "Chorus line"])
    })

    it("splits slides at dash lines", () => {
        const result = parseSongBeamerLyrics("{verse 1}\nLine one\nLine two\n---\nLine three\nLine four")

        expect(result).toEqual(["Line one\nLine two", "Line three\nLine four"])
    })

    it("parses plain text when section markers are missing", () => {
        const result = parseSongBeamerLyrics("First verse\nSecond line\n\nChorus line one\nChorus line two")

        expect(result).toEqual(["First verse\nSecond line", "Chorus line one\nChorus line two"])
    })

    it("ignores SongBeamer metadata lines", () => {
        const result = parseSongBeamerLyrics("#Title=Song name\n$$Key=G\n{verse 1}\nActual lyrics")

        expect(result).toEqual(["Actual lyrics"])
    })

    it("does not create empty sections", () => {
        const result = parseSongBeamerLyrics("{verse 1}\n\n{chorus}\nWords\n")

        expect(result).toEqual(["Words"])
    })
})

describe("splitLyricsIntoSlides", () => {
    it("splits a long verse into several readable slides", () => {
        const verse = ["Verse 1", "Line 1", "Line 2", "Line 3", "Line 4", "Line 5", "Line 6", "Line 7"].join("\n")
        const result = splitLyricsIntoSlides([verse])

        expect(result.map((slide) => slide.lines)).toEqual([
            ["Line 1", "Line 2", "Line 3", "Line 4"],
            ["Line 5", "Line 6", "Line 7"]
        ])
        expect(result.every((slide) => slide.group === "Verse 1")).toBe(true)
    })

    it("starts a new slide when a new section label appears inside a section", () => {
        const result = splitLyricsIntoSlides(["Verse 1\nFirst line\nChorus 1\nSing along"])

        expect(result).toEqual([
            { group: "Verse 1", lines: ["First line"] },
            { group: "Chorus 1", lines: ["Sing along"] }
        ])
    })

    it("keeps short sections as a single slide without a group", () => {
        const result = splitLyricsIntoSlides(["First line\nSecond line", "Chorus line"])

        expect(result).toEqual([
            { group: null, lines: ["First line", "Second line"] },
            { group: null, lines: ["Chorus line"] }
        ])
    })

    it("respects the character budget for very long lines", () => {
        const longLine = "a".repeat(150)
        const result = splitLyricsIntoSlides([`${longLine}\n${longLine}`])

        expect(result).toHaveLength(2)
    })
})
