import { describe, expect, it, vi } from "vitest"

// the PowerPoint availability check (registry) is replaced, so the engine choice does not depend on the machine
const h = vi.hoisted(() => ({ available: true }))
vi.mock("./powerPoint", async (importOriginal) => {
    const original = await importOriginal<typeof import("./powerPoint")>()
    return { ...original, isPowerPointAvailable: () => h.available }
})

import type { PptxSlideAnimation } from "./pptxAnimation"
import { buildExportPages, buildExportPlan, getPowerShellArgs, parseTasklist } from "./powerPoint"
import { getImportEngines } from "./pptToImagesCore"
import { listVirtualSlides } from "./pptxSteps"

const animation: PptxSlideAnimation = {
    stepCount: 3,
    steps: [
        { hiddenShapes: ["4"], hiddenParagraphs: [{ shapeId: "3", indexes: [0, 1, 2] }] },
        { hiddenShapes: [], hiddenParagraphs: [{ shapeId: "3", indexes: [1, 2] }] },
        { hiddenShapes: [], hiddenParagraphs: [] }
    ],
    mediaSteps: {}
}

describe("listVirtualSlides", () => {
    it("lists every slide with all of its click steps, in order", () => {
        expect(listVirtualSlides([{}, { animation }, {}])).toEqual([
            { slideIndex: 0, step: 0 },
            { slideIndex: 1, step: 0 },
            { slideIndex: 1, step: 1 },
            { slideIndex: 1, step: 2 },
            { slideIndex: 2, step: 0 }
        ])
    })
})

describe("buildExportPages", () => {
    it("plans one page per slide step, with what is hidden in that step", () => {
        const slides = [{}, { animation }]
        const pages = buildExportPages(slides, listVirtualSlides(slides))

        expect(pages).toHaveLength(4)
        expect(pages[0]).toMatchObject({ slideIndex: 0, step: 0, hiddenShapes: [], hiddenParagraphs: {} })
        expect(pages[1]).toMatchObject({ slideIndex: 1, step: 0, hiddenShapes: [4], hiddenParagraphs: { 3: [0, 1, 2] } })
        expect(pages[2]).toMatchObject({ slideIndex: 1, step: 1, hiddenShapes: [], hiddenParagraphs: { 3: [1, 2] } })
        expect(pages[3]).toMatchObject({ slideIndex: 1, step: 2, hiddenShapes: [], hiddenParagraphs: {} })
    })

    it("exports every page in all image sizes", () => {
        const slides = [{}]
        const [page] = buildExportPages(slides, listVirtualSlides(slides), [
            { width: 3840, height: 2160 },
            { width: 1440, height: 1080 }
        ])

        expect(page.outputs).toEqual([
            { name: "export-0001_3840x2160.png", width: 3840, height: 2160 },
            { name: "export-0001_1440x1080.png", width: 1440, height: 1080 }
        ])
    })

    it("uses unique output names without path separators", () => {
        const slides = [{ animation }, { animation }]
        const names = buildExportPages(slides, listVirtualSlides(slides)).flatMap((page) => page.outputs.map((output) => output.name))

        expect(new Set(names).size).toBe(names.length)
        names.forEach((name) => expect(name).toMatch(/^[\w.-]+\.png$/))
    })
})

describe("buildExportPlan", () => {
    it("is a plain JSON structure for the script (paths only as data)", () => {
        const pages = buildExportPages([{ animation }], listVirtualSlides([{ animation }]), [{ width: 1919.6, height: 1080 }])
        const plan = buildExportPlan('C:\\My Files\\it\'s a "deck".pptx', "C:\\out", pages)

        expect(plan.pages[0].outputs).toEqual([{ name: "export-0001_1920x1080.png", width: 1920, height: 1080 }])
        expect(plan.pptxPath).toBe('C:\\My Files\\it\'s a "deck".pptx')
        expect(plan.pages[0].hiddenParagraphs).toEqual([{ shapeId: 3, indexes: [0, 1, 2] }])
        expect(JSON.parse(JSON.stringify(plan))).toEqual(plan)
    })
})

describe("getPowerShellArgs", () => {
    it("passes the script and plan as separate arguments (no command line text)", () => {
        const args = getPowerShellArgs("C:\\temp dir\\export.ps1", "C:\\temp dir\\plan.json")

        expect(args).toEqual(expect.arrayContaining(["-STA", "-NoProfile", "-NonInteractive", "-File", "C:\\temp dir\\export.ps1", "-PlanFile", "C:\\temp dir\\plan.json"]))
        expect(args).not.toContain("-Command")
    })
})

describe("getImportEngines", () => {
    it("prefers PowerPoint for presentations when it is installed", () => {
        h.available = true
        expect(getImportEngines("C:\\a\\deck.pptx")).toEqual(["powerpoint", "libreoffice"])
        expect(getImportEngines("C:\\a\\deck.PPTX")).toEqual(["powerpoint", "libreoffice"])
    })

    it("uses LibreOffice without PowerPoint and for formats without slide information", () => {
        h.available = false
        expect(getImportEngines("C:\\a\\deck.pptx")).toEqual(["libreoffice"])

        h.available = true
        expect(getImportEngines("C:\\a\\deck.ppt")).toEqual(["libreoffice"])
        expect(getImportEngines("C:\\a\\deck.odp")).toEqual(["libreoffice"])
    })

    it("follows an explicit choice, PowerPoint always falls back to LibreOffice", () => {
        h.available = true
        expect(getImportEngines("C:\\a\\deck.pptx", "libreoffice")).toEqual(["libreoffice"])
        expect(getImportEngines("C:\\a\\deck.ppt", "powerpoint")).toEqual(["powerpoint", "libreoffice"])
    })
})

describe("parseTasklist", () => {
    it("reads the pids (and window titles) of PowerPoint processes", () => {
        const output = ['"POWERPNT.EXE","24264","Console","3","358.144 K","Running","PC\\user","0:00:12","Deck.pptx - PowerPoint"', '"POWERPNT.EXE","1234","Console","3","100 K","Running","PC\\user","0:00:01","N/A"', '"other.exe","99","Console","3","100 K","Running","PC\\user","0:00:01","N/A"', ""].join("\r\n")

        expect(parseTasklist(output)).toEqual([
            { pid: 24264, title: "Deck.pptx - PowerPoint" },
            { pid: 1234, title: "N/A" }
        ])
    })

    it("also reads the short (non verbose) format, and nothing from the 'no tasks' message", () => {
        expect(parseTasklist('"POWERPNT.EXE","555","Console","3","100 K"')).toEqual([{ pid: 555, title: "" }])
        expect(parseTasklist("INFO: No tasks are running which match the specified criteria.")).toEqual([])
    })
})
