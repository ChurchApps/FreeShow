import { describe, expect, it, vi } from "vitest"

vi.mock("../components/helpers/show", () => ({}))
vi.mock("../components/helpers/history", () => ({}))
vi.mock("../components/helpers/setShow", () => ({}))
vi.mock("../components/show/formatTextEditor", () => ({}))
vi.mock("../utils/language", () => ({}))
vi.mock("./importHelpers", () => ({}))
import { isMetadataKey } from "./txt"

describe("text metadata detection", () => {
    it("keeps repeat lines at the start and later in the first block", () => {
        const lines = ["/: First line", "Second line :/", "/: Third line", "Fourth line :/"]
        expect(lines.filter((line) => !isMetadataKey(line, ":"))).toEqual(lines)
    })

    it("keeps a repeat line after ordinary lyrics", () => {
        const lines = ["First line of the verse", "Second line of the verse", "/: This line is repeated", "Together with this line :/"]
        expect(lines.filter((line) => !isMetadataKey(line, ":"))).toEqual(lines)
    })

    it("still recognizes ordinary metadata", () => {
        expect(isMetadataKey("Artist: Example", ":")).toBe(true)
        expect(isMetadataKey("CCLI: 123456", ":")).toBe(true)
        expect(isMetadataKey("Artist=Example", "=")).toBe(true)
    })
})
