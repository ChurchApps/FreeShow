import { beforeEach, describe, expect, it, vi } from "vitest"
import { ToMain } from "../../../types/IPC/ToMain"

const FILE = "C:/decks/Big deck.pptx"
const h = vi.hoisted(() => ({ sent: [] as { channel: string; data: any }[], convert: vi.fn(), pdf: vi.fn() }))

vi.mock("electron", () => ({ nativeImage: { createFromDataURL: vi.fn() } }))
vi.mock("../..", () => ({ isWindows: true }))
vi.mock("../../IPC/main", () => ({
    sendToMain: (channel: string, data: any) => h.sent.push({ channel, data }),
    requestToMain: vi.fn()
}))
vi.mock("../../IPC/responsesMain", () => ({ openURL: vi.fn() }))
vi.mock("../../utils/files", () => ({
    getDataFolderPath: () => "C:/data/Imports/PowerPoint",
    sanitizeFileName: (name: string) => name,
    selectFilesDialog: async () => [FILE]
}))
vi.mock("./pptToPdf", () => ({ convertPptToPdfWithPowerPoint: (...args: any[]) => h.pdf(...args) }))
vi.mock("./pptToImagesCore", () => ({
    convertPptxToImagesWithFallback: (...args: any[]) => h.convert(...args),
    getImportEngines: () => ["powerpoint"]
}))

import { cancelPptImport, pptToImages } from "./pptToImages"

const progress = () => h.sent.filter((item) => item.channel === ToMain.PDF_IMPORT_PROGRESS).map((item) => item.data)
const alerts = () => h.sent.filter((item) => item.channel === ToMain.ALERT).map((item) => item.data)
const imported = () => h.sent.filter((item) => item.channel === ToMain.IMPORT2)
const lastStatus = () => progress().at(-1)?.status

// a conversion that only ends when the import is stopped (like a hanging PowerPoint)
function hang() {
    return (_file: string, options: any) =>
        new Promise((resolve) => {
            options.signal.addEventListener("abort", () => resolve({ error: "cancelled", message: options.signal.reason?.message }), { once: true })
        })
}

beforeEach(() => {
    h.sent.length = 0
    h.convert.mockReset()
    h.pdf.mockReset()
    h.pdf.mockResolvedValue(null)
})

describe("pptToImages", () => {
    it("ends with complete and sends the result", async () => {
        h.convert.mockImplementation(async (_file: string, options: any) => {
            options.onProgress(50)
            return { name: "Big deck", slides: [] }
        })

        await pptToImages({})
        expect(lastStatus()).toBe("complete")
        expect(progress().every((item) => item.kind === "ppt-images")).toBe(true)
        expect(imported()).toHaveLength(1)
        expect(alerts()).toHaveLength(0)
    })

    it("never leaves the entry hanging when something throws after the export (95%)", async () => {
        h.convert.mockImplementation(async (_file: string, options: any) => {
            options.onProgress(95)
            throw new Error("EBUSY: resource busy or locked")
        })

        await pptToImages({})
        const events = progress()
        expect(events.some((item) => item.progress === 95)).toBe(true)
        expect(lastStatus()).toBe("error")
        expect(events.at(-1).message).toContain("EBUSY")
        expect(alerts()[0]).toContain("EBUSY")
        expect(imported()).toHaveLength(0)
    })

    it("reports a failed conversion as an error with an alert", async () => {
        h.convert.mockResolvedValue({ error: "convert_failed", message: "PowerPoint took too long" })

        await pptToImages({})
        expect(lastStatus()).toBe("error")
        expect(alerts()[0]).toContain("PowerPoint took too long")
    })

    it("stops an import that makes no progress (watchdog)", async () => {
        h.convert.mockImplementation(hang())

        await pptToImages({ idleTimeout: 50 } as any)
        expect(lastStatus()).toBe("error")
        expect(progress().at(-1).message).toMatch(/too long/)
        expect(alerts()).toHaveLength(1)
    })

    it("keeps an import alive as long as it reports progress", async () => {
        h.convert.mockImplementation(async (_file: string, options: any) => {
            for (let i = 1; i <= 8; i++) {
                await new Promise((resolve) => setTimeout(resolve, 20))
                options.onProgress(10 + i)
            }
            return { name: "Big deck", slides: [] }
        })

        await pptToImages({ idleTimeout: 80 } as any)
        expect(lastStatus()).toBe("complete")
        expect(alerts()).toHaveLength(0)
    })

    it("is cancelled from the progress panel: no alert, the entry is removed", async () => {
        h.convert.mockImplementation(hang())

        const running = pptToImages({})
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(cancelPptImport({ filePath: FILE })).toBe(true)
        await running

        expect(lastStatus()).toBe("cancelled")
        expect(alerts()).toHaveLength(0)
        expect(imported()).toHaveLength(0)
        // nothing left to cancel
        expect(cancelPptImport({ filePath: FILE })).toBe(false)
    })

    it("without LibreOffice, falls back to a PDF saved by PowerPoint (imported as a PDF)", async () => {
        h.convert.mockResolvedValue({ error: "libreoffice_missing" })
        h.pdf.mockResolvedValue("C:/data/Imports/PowerPoint/Big deck.pdf")

        await pptToImages({})
        expect(lastStatus()).toBe("complete")
        expect(alerts()).toHaveLength(0)
        expect(imported()).toHaveLength(1)
        expect(imported()[0].data).toEqual({ channel: "pdf", data: ["C:/data/Imports/PowerPoint/Big deck.pdf"] })
    })

    it("without LibreOffice and PowerPoint, shows an alert", async () => {
        h.convert.mockResolvedValue({ error: "libreoffice_missing" })

        await pptToImages({})
        expect(lastStatus()).toBe("error")
        expect(alerts()[0]).toContain("not installed")
        expect(imported()).toHaveLength(0)
    })
})
