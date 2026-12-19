import { describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({ app: {}, net: {} }))
vi.mock("../utils/files", () => ({}))

import { getCreditsText, getDownloadUrl, starterBackgrounds } from "./starterBackgrounds"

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
})
