import { describe, expect, it, vi } from "vitest"

vi.mock("../components/helpers/history", () => ({ history: vi.fn() }))
vi.mock("../components/helpers/setShow", () => ({ loadShows: vi.fn() }))
vi.mock("../stores", () => ({}))

import { getFreeEmptyShowId, getProviderItemIds, getShowIdsInUse, mergeProviderProjectItems } from "./providerItemLinks"

const item = (id: string, hash = id): any => ({ id, type: "show", providerItemId: id, providerHash: hash })
const local = (id: string): any => ({ id, type: "show" })
const ids = (items: any[]) => items.map((a) => a.id)

describe("mergeProviderProjectItems", () => {
    const cloud = [item("A"), item("B"), item("C")]
    const previous = getProviderItemIds(cloud)

    it("does not bring back locally removed items", () => {
        expect(ids(mergeProviderProjectItems([item("A"), item("C")], cloud, previous))).toEqual(["A", "C"])
        expect(ids(mergeProviderProjectItems([item("A"), item("C")], [item("A"), item("B", "changed"), item("C")], previous))).toEqual(["A", "C"])
    })

    it("does not bring back anything when all items are removed", () => {
        expect(mergeProviderProjectItems([], cloud, previous)).toEqual([])
    })

    it("adds new provider items and keeps local items", () => {
        expect(ids(mergeProviderProjectItems([item("A"), local("X"), item("C")], [...cloud, item("D")], previous))).toEqual(["A", "X", "C", "D"])
    })

    it("only removes one when an item is used multiple times", () => {
        const twice = [item("A"), item("B"), item("A")]
        expect(ids(mergeProviderProjectItems([item("A"), item("B")], twice, getProviderItemIds(twice)))).toEqual(["A", "B"])
        expect(ids(mergeProviderProjectItems(twice, twice, getProviderItemIds(twice)))).toEqual(["A", "B", "A"])
    })

    it("adds all items when the last sync is unknown", () => {
        expect(ids(mergeProviderProjectItems([item("A"), item("C")], cloud))).toEqual(["A", "B", "C"])
        expect(ids(mergeProviderProjectItems([local("A")], cloud))).toEqual(["A", "B", "C"])
    })
})

describe("empty shows", () => {
    const now = new Date("2026-01-04T12:00:00Z").getTime()
    const day = 24 * 60 * 60 * 1000
    const project = (showId: string, scheduledTo?: number, deleted = false): any => ({ shows: [{ id: showId }], scheduledTo, deleted })
    const getId = (used: string[], existing: { [id: string]: "empty" | "filled" }) =>
        getFreeEmptyShowId(
            "a",
            new Set(used),
            (id) => !!existing[id],
            (id) => existing[id] === "empty"
        )

    it("reuses an empty show that is not in use", () => {
        expect(getId([], {})).toBe("a")
        expect(getId([], { a: "empty" })).toBe("a")
        expect(getId(["a"], { a: "empty", a_2: "empty" })).toBe("a_2")
    })

    it("does not share a show with content or in another service", () => {
        expect(getId([], { a: "filled" })).toBe("a_2")
        expect(getId(["a"], { a: "empty" })).toBe("a_2")
        expect(getId(["a", "a_3"], { a: "empty", a_2: "filled", a_3: "empty" })).toBe("a_4")
    })

    it("only frees shows from services that are over", () => {
        const projects = [project("past", now - 7 * day), project("today", now - day / 4), project("next", now + 7 * day), project("local"), project("deleted", undefined, true)]
        expect([...getShowIdsInUse(projects, now)]).toEqual(["today", "next", "local"])
    })
})
