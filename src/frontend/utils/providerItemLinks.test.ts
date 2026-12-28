import { describe, expect, it, vi } from "vitest"

vi.mock("../components/helpers/history", () => ({ history: vi.fn() }))
vi.mock("../components/helpers/setShow", () => ({ loadShows: vi.fn() }))
vi.mock("../stores", () => ({}))

import { hashProviderShow } from "./providerItemLinks"

// the provider generates new slide, layout and chord ids every time a song is synced
function syncedShow(ids: { slide: string; layout: string; chord: string }, value = "Amazing grace", template: string | null = null, key = "G"): any {
    return {
        id: "pcosong_1",
        name: "Amazing Grace",
        category: "planning_center",
        timestamps: { created: 1, modified: 2, used: null },
        meta: { title: "Amazing Grace" },
        settings: { activeLayout: ids.layout, template },
        layouts: { [ids.layout]: { name: "Default", notes: "", slides: [{ id: ids.slide }] } },
        slides: { [ids.slide]: { group: "Verse", color: null, settings: {}, notes: "", items: [{ style: "", lines: [{ align: "", text: [{ style: "", value }], chords: [{ id: ids.chord, pos: 0, key }] }] }] } },
        media: {}
    }
}

describe("hashProviderShow", () => {
    const first = hashProviderShow(syncedShow({ slide: "s1", layout: "l1", chord: "c1" }))

    it("is stable when an unchanged song is synced again", () => {
        expect(hashProviderShow(syncedShow({ slide: "s2", layout: "l2", chord: "c2" }))).toBe(first)
    })

    it("changes when the lyrics change", () => {
        expect(hashProviderShow(syncedShow({ slide: "s2", layout: "l2", chord: "c2" }, "Amazing love"))).not.toBe(first)
    })

    it("changes when a chord changes", () => {
        expect(hashProviderShow(syncedShow({ slide: "s2", layout: "l2", chord: "c2" }, undefined, undefined, "D"))).not.toBe(first)
    })

    it("changes when other settings change", () => {
        expect(hashProviderShow(syncedShow({ slide: "s2", layout: "l2", chord: "c2" }, undefined, "template"))).not.toBe(first)
    })
})
