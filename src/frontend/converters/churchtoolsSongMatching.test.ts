import { describe, expect, it } from "vitest"
import { getSelectedChurchToolsArrangement, hasSongLyrics, matchChurchToolsSong, stripChurchToolsImportedSuffix, type FreeShowSongCandidate } from "./churchtoolsSongMatching"

const candidate = (overrides: Partial<FreeShowSongCandidate> = {}): FreeShowSongCandidate => ({
    id: "show-1",
    name: "Amazing Grace",
    artist: "John Newton",
    ccli: "1234567",
    ...overrides
})

describe("stripChurchToolsImportedSuffix", () => {
    it("removes the German and English legacy suffix only at the end", () => {
        expect(stripChurchToolsImportedSuffix("Amazing Grace (importiert)")).toBe("Amazing Grace")
        expect(stripChurchToolsImportedSuffix("Amazing Grace (Imported)  ")).toBe("Amazing Grace")
        expect(stripChurchToolsImportedSuffix("(importiert)")).toBe("")
        expect(stripChurchToolsImportedSuffix("Amazing Grace (Live) (importiert)")).toBe("Amazing Grace (Live)")
    })

    it("leaves ordinary song titles unchanged", () => {
        expect(stripChurchToolsImportedSuffix("Amazing Grace (Live)")).toBe("Amazing Grace (Live)")
    })
})

describe("getSelectedChurchToolsArrangement", () => {
    const arrangements = [
        { id: 1, arrangementId: 101, name: "Default", isDefault: true },
        { id: 2, arrangementId: 202, name: "Agenda choice", isDefault: false }
    ] as any

    it("uses the selected arrangement id", () => {
        expect(getSelectedChurchToolsArrangement({ arrangements, selectedArrangementId: 2 })?.name).toBe("Agenda choice")
    })

    it("also resolves the API relation when only arrangementId matches", () => {
        expect(getSelectedChurchToolsArrangement({ arrangements, selectedArrangementId: 202 })?.name).toBe("Agenda choice")
    })

    it("falls back to the default arrangement and then the first arrangement", () => {
        expect(getSelectedChurchToolsArrangement({ arrangements, selectedArrangementId: 999 })?.name).toBe("Default")
        expect(getSelectedChurchToolsArrangement({ arrangements: arrangements.slice(1), selectedArrangementId: 999 })?.name).toBe("Agenda choice")
    })
})

describe("matchChurchToolsSong", () => {
    it("matches a legacy imported title after removing its suffix", () => {
        const result = matchChurchToolsSong({ name: "Amazing Grace (importiert)", author: "John Newton" }, [candidate()])
        expect(result.candidate?.id).toBe("show-1")
        expect(result.matchType).toBe("title_artist")
    })

    it("matches by CCLI even when the title differs", () => {
        const result = matchChurchToolsSong({ name: "Amazing Grace (My Chains Are Gone)", author: "Chris Tomlin", ccli: "1234567" }, [candidate()])

        expect(result.candidate?.id).toBe("show-1")
        expect(result.matchType).toBe("ccli")
        expect(result.confidence).toBe(100)
    })

    it("resolves CCLI duplicates by the base title instead of giving up", () => {
        // Both library shows are the same song, but the ChurchTools title starts
        // with the main title - that show must win over the other duplicate.
        const result = matchChurchToolsSong({ name: "Ein König voller Pracht (So groß ist der Herr)", ccli: "5290068" }, [candidate({ id: "other", name: "So groß ist der Herr", artist: "", ccli: "5290068" }), candidate({ id: "main", name: "Ein König voller Pracht", artist: "", ccli: "5290068" })])

        expect(result.candidate?.id).toBe("main")
        expect(result.matchType).toBe("ccli")
        expect(result.ambiguous).toBe(false)
    })

    it("uses the artist to resolve duplicate exact titles", () => {
        const result = matchChurchToolsSong({ name: "Amazing Grace", author: "John Newton" }, [candidate({ id: "wrong", artist: "Other Artist" }), candidate()])

        expect(result.candidate?.id).toBe("show-1")
        expect(result.matchType).toBe("title_artist")
    })

    it("does not pick an arbitrary show when exact-title matches are ambiguous", () => {
        const result = matchChurchToolsSong({ name: "Amazing Grace" }, [candidate({ id: "one", artist: "" }), candidate({ id: "two", artist: "" })])

        expect(result.candidate).toBeUndefined()
        expect(result.ambiguous).toBe(true)
    })

    it("does not match short arbitrary substrings", () => {
        const result = matchChurchToolsSong({ name: "Holy" }, [candidate({ name: "Holy Forever" })])

        expect(result.candidate).toBeUndefined()
        expect(result.matchType).toBe("none")
    })

    it("allows a unique descriptive suffix", () => {
        const result = matchChurchToolsSong({ name: "Amazing Grace" }, [candidate({ name: "Amazing Grace Live" })])

        expect(result.candidate?.id).toBe("show-1")
        expect(result.confidence).toBe(75)
    })
})

describe("hasSongLyrics", () => {
    it("accepts lyric lines beyond the title", () => {
        const show = {
            name: "Amazing Grace",
            meta: { title: "Amazing Grace" },
            slides: {
                first: { items: [{ lines: [{ text: [{ style: "heading", value: "Amazing Grace" }] }] }] },
                second: { items: [{ lines: [{ text: [{ style: "", value: "How sweet the sound" }] }] }] }
            }
        } as any

        expect(hasSongLyrics(show, "Amazing Grace")).toBe(true)
    })

    it("rejects a show containing only the title", () => {
        const show = {
            name: "Amazing Grace",
            meta: { title: "Amazing Grace" },
            slides: {
                first: { items: [{ lines: [{ text: [{ style: "heading", value: "Amazing Grace" }] }] }] }
            }
        } as any

        expect(hasSongLyrics(show, "Amazing Grace")).toBe(false)
    })

    it("does not count a section label as lyric text", () => {
        const show = {
            name: "Amazing Grace",
            meta: { title: "Amazing Grace" },
            slides: {
                first: { items: [{ lines: [{ text: [{ style: "heading", value: "Amazing Grace" }] }] }] },
                second: { items: [{ lines: [{ text: [{ style: "heading", value: "Verse 1" }] }] }] }
            }
        } as any

        expect(hasSongLyrics(show, "Amazing Grace")).toBe(false)
    })

    it("does not count image values as lyric text", () => {
        const show = {
            name: "Amazing Grace",
            meta: { title: "Amazing Grace" },
            slides: {
                first: { items: [{ lines: [{ text: [{ style: "image", value: "/image.png" }] }] }] }
            }
        } as any

        expect(hasSongLyrics(show, "Amazing Grace")).toBe(false)
    })
})
