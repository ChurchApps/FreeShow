import { describe, expect, it } from "vitest"
import { createChurchToolsPlayerProjectItems, getSafeChurchToolsLinkUrl, parseChurchToolsYouTubeLink } from "./churchtoolsLinks"

describe("parseChurchToolsYouTubeLink", () => {
    it.each(["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ", "https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"])("recognizes %s", (url) => {
        expect(parseChurchToolsYouTubeLink(url, "Test song")).toMatchObject({ type: "youtube", id: "dQw4w9WgXcQ", name: "Test song" })
    })

    it.each([
        ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=120", 120],
        ["https://youtu.be/dQw4w9WgXcQ?t=1m30s", 90],
        ["https://www.youtube.com/embed/dQw4w9WgXcQ?start=2:30&feature=share", 150],
        ["https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=1h2m3s", 3723]
    ])("preserves start time from %s", (url, startAt) => {
        expect(parseChurchToolsYouTubeLink(url)?.startAt).toBe(startAt)
    })

    it("rejects malformed, non-YouTube and unsafe URLs", () => {
        expect(parseChurchToolsYouTubeLink("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ")).toBeNull()
        expect(parseChurchToolsYouTubeLink("https://youtube.com/watch?v=short")).toBeNull()
        expect(parseChurchToolsYouTubeLink("javascript:alert(1)")).toBeNull()
        expect(getSafeChurchToolsLinkUrl("https://user:pass@example.org")).toBeNull()
        expect(getSafeChurchToolsLinkUrl("javascript:alert(1)")).toBeNull()
    })
})

describe("createChurchToolsPlayerProjectItems", () => {
    const files = [
        { id: "10", domainType: "link", title: "Video", frontendUrl: "https://youtu.be/dQw4w9WgXcQ?t=30" },
        { id: "11", domainType: "link", title: "Duplicate", frontendUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s" },
        { id: "12", domainType: "link", title: "Website", frontendUrl: "https://example.org" },
        { id: "13", domainType: "file", title: "Not a link", frontendUrl: "https://youtu.be/dQw4w9WgXcQ" }
    ]

    const song = {
        id: 24,
        name: "Song",
        author: null,
        ccli: null,
        tags: [],
        selectedArrangementId: 3,
        arrangements: [
            {
                id: 2,
                name: "Default arrangement",
                isDefault: true,
                sourceReference: null,
                key: null,
                beat: null,
                tempo: null,
                duration: null,
                files: [],
                links: [{ name: "Wrong arrangement", filename: "https://youtu.be/aaaaaaaaaaa", domainType: "arrangement", domainId: 42 }]
            },
            {
                id: 3,
                arrangementId: 300,
                name: "Selected arrangement",
                isDefault: false,
                sourceReference: null,
                key: null,
                beat: null,
                tempo: null,
                duration: null,
                files: [],
                links: [{ name: "Song video", filename: "https://www.youtube.com/watch?v=bbbbbbbbbbb&t=75", domainType: "arrangement", domainId: 43 }]
            }
        ]
    }

    it("creates native player references and removes duplicate videos", () => {
        const items = createChurchToolsPlayerProjectItems(99, files)
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({
            type: "player",
            name: "Video",
            data: { type: "youtube", id: "dQw4w9WgXcQ", startAt: 30 },
            providerItemId: "churchtools:99:link:event-10"
        })
    })

    it("imports YouTube links attached to the selected song arrangement", () => {
        const items = createChurchToolsPlayerProjectItems(99, [], [song])
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({
            type: "player",
            name: "Song video",
            data: { type: "youtube", id: "bbbbbbbbbbb", startAt: 75 },
            providerItemId: "churchtools:99:link:song-24-arrangement-300-link-43"
        })
    })

    it("uses stable references for repeated event imports", () => {
        expect(createChurchToolsPlayerProjectItems(99, files)[0].id).toBe(createChurchToolsPlayerProjectItems(99, files)[0].id)
        expect(createChurchToolsPlayerProjectItems(100, files)[0].id).not.toBe(createChurchToolsPlayerProjectItems(99, files)[0].id)
    })
})
