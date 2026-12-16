import { beforeEach, describe, expect, it, vi } from "vitest"

const { history } = vi.hoisted(() => ({ history: vi.fn() }))
vi.mock("../components/helpers/history", () => ({ history }))
vi.mock("../components/helpers/setShow", () => ({ convertOldShowValues: async (show: any) => show }))
vi.mock("../components/helpers/show", () => ({ checkName: (name: string) => name }))
vi.mock("../stores", () => ({
    actionTags: {},
    activeDrawerTab: {},
    activePopup: {},
    activeProject: {},
    activeRename: {},
    activeShow: {},
    alertMessage: {},
    categories: {},
    drawerTabsData: {},
    shows: {}
}))
vi.mock("../utils/common", () => ({ newToast: vi.fn() }))
vi.mock("./txt", () => ({ convertText: vi.fn() }))

import { fixShowIssues } from "./importHelpers"

describe("fixShowIssues", () => {
    beforeEach(() => history.mockClear())

    it("keeps slides that are referenced by a layout", () => {
        const show: any = {
            name: "Bild, Foto.jpg",
            origin: "churchtools",
            slides: { slider1: { group: null, color: null, settings: {}, notes: "", items: [] } },
            layouts: { layout1: { name: "Main", notes: "", slides: [{ id: "slider1", background: "bg1" }] } },
            settings: { activeLayout: "layout1", template: false },
            timestamps: {},
            meta: {},
            media: { bg1: { path: "/tmp/Foto.jpg" } }
        }
        const fixed = fixShowIssues(show)!
        expect(Object.keys(fixed.slides)).toEqual(["slider1"])
    })

    it("keeps layout children of a grouped parent", () => {
        const show: any = {
            name: "Anhang, Präsentation.pdf",
            origin: "churchtools",
            slides: {
                parent: { group: ".", color: "", settings: {}, notes: "", items: [], children: ["child"] },
                child: { group: null, color: null, settings: {}, notes: "", items: [] }
            },
            layouts: { layout1: { name: "Main", notes: "", slides: [{ id: "parent", children: { child: { id: "child" } } }] } },
            settings: { activeLayout: "layout1", template: false },
            timestamps: {},
            meta: {},
            media: {}
        }
        const fixed = fixShowIssues(show)!
        expect(Object.keys(fixed.slides).sort()).toEqual(["child", "parent"])
    })

    it("still removes orphaned ungrouped slides", () => {
        const show: any = {
            name: "t",
            slides: { orphan: { group: null, color: null, settings: {}, notes: "", items: [] } },
            layouts: { layout1: { name: "Main", notes: "", slides: [] } },
            settings: { activeLayout: "layout1", template: false },
            timestamps: {},
            meta: {},
            media: {}
        }
        const fixed = fixShowIssues(show)!
        expect(Object.keys(fixed.slides)).toEqual([])
    })
})
