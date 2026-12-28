import { writable } from "svelte/store"
import { describe, expect, it, vi } from "vitest"

vi.mock("../../stores", () => ({ shows: writable({ a: { name: "Prayer" } }) }))
vi.mock("../../utils/language", () => ({ translateText: (text: string) => text }))
vi.mock("./array", () => ({}))
vi.mock("./get", () => ({}))
vi.mock("./history", () => ({}))
vi.mock("./setShow", () => ({}))
vi.mock("./output", () => ({}))
vi.mock("./showActions", () => ({}))
vi.mock("./shows", () => ({ _show: vi.fn() }))

import { checkName } from "./show"

describe("checkName", () => {
    it("adds a number if the name is used by another show", () => {
        expect(checkName("prayer", "b")).toBe("prayer 2")
        expect(checkName("Prayer", "a")).toBe("Prayer")
    })

    it("includes shows that are not added yet", () => {
        const newShows = [{ id: "b", show: { name: "Welcome" } }]
        expect(checkName("WELCOME", "c", newShows)).toBe("WELCOME 2")
        expect(checkName("Welcome", "b", newShows)).toBe("Welcome")
    })
})
