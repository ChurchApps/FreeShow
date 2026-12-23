import { describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({ app: {}, net: {} }))
vi.mock("../utils/files", () => ({}))

import { getCreditsText, getDownloadUrl, getNewBackgrounds, getSourceUrl, starterBackgrounds } from "./starterBackgrounds"

describe("starter backgrounds", () => {
    it("has unique names that are valid file names", () => {
        const names = starterBackgrounds.map((a) => a.name)
        expect(new Set(names).size).toBe(names.length)
        expect(names.every((name) => /^[\w ]+$/.test(name))).toBe(true)
    })

    it("encodes file names and credits every picture", () => {
        expect(getDownloadUrl("A, b (c)?.jpg")).toBe("https://commons.wikimedia.org/wiki/Special:FilePath/A%2C%20b%20(c)%3F.jpg?width=1920")
        const credits = getCreditsText()
        starterBackgrounds.forEach((a) => expect(credits).toContain(`${a.name} - ${a.artist}`))
    })

    it("only downloads pictures that are not already credited", () => {
        expect(getNewBackgrounds("")).toEqual(starterBackgrounds)
        expect(getNewBackgrounds(getCreditsText())).toEqual([])

        const added = starterBackgrounds[starterBackgrounds.length - 1]
        const oldCredits = getCreditsText().replace(getSourceUrl(added.file), "")
        expect(getNewBackgrounds(oldCredits)).toEqual([added])
    })
})

describe("drawn Bible backgrounds", () => {
    it("are valid pictures with unique names", async () => {
        const { bibleBackgrounds } = await import("./bibleBackgrounds")
        const names = [...starterBackgrounds, ...bibleBackgrounds].map((a) => a.name)
        expect(new Set(names).size).toBe(names.length)

        bibleBackgrounds.forEach(({ name, create }) => {
            expect(name).toMatch(/^[\w ]+$/)
            const svg = create()
            expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
            expect(svg).not.toMatch(/NaN|undefined/)
            // every opened tag is closed
            const opened = svg.match(/<[a-zA-Z][^>]*?(?<!\/)>/g)?.length || 0
            const closed = svg.match(/<\/[a-zA-Z]+>/g)?.length || 0
            expect(opened).toBe(closed)
        })
    })
})
