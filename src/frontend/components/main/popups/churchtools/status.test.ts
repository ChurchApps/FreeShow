import { describe, expect, it, vi } from "vitest"
import type { EventFile } from "./previewTypes"

vi.mock("../../../../stores", () => ({ shows: {} }))
vi.mock("../../../../utils/language", () => ({ translateText: (key: string) => key }))

import { getAgendaIconHints, getFileIcon } from "./status"

function makeFile(overrides: Partial<EventFile>): EventFile {
    return { id: "1", title: "", domainType: "file", domainIdentifier: "1", frontendUrl: "", ...overrides } as EventFile
}

describe("getFileIcon", () => {
    it("falls back to the file name inside the URL when the title has no extension", () => {
        expect(getFileIcon(makeFile({ title: "Gottesdienst Foto", frontendUrl: "https://ct.example/?q=public/filedownload&id=1&filename=Foto.jpg" }))).toBe("image")
        expect(getFileIcon(makeFile({ title: "Ablauf", frontendUrl: "https://ct.example/files/ablauf.pdf" }))).toBe("pdf")
    })

    it("keeps the web icon for links", () => {
        expect(getFileIcon(makeFile({ domainType: "link", title: "Andacht", frontendUrl: "https://youtu.be/x" }))).toBe("web")
    })
})

describe("getAgendaIconHints", () => {
    const files = [makeFile({ id: "10", domainIdentifier: "10", title: "Gottesdienstablauf.pdf" }), makeFile({ id: "11", domainIdentifier: "11", title: "Gottesdienst Foto", frontendUrl: "https://ct.example/files/foto.jpg" }), makeFile({ id: "12", domainIdentifier: "12", title: "Andacht", domainType: "link", frontendUrl: "https://youtu.be/x" })]

    it("resolves the type icon of extension-less agenda titles from the event files", () => {
        const hints = getAgendaIconHints(
            [
                { index: 0, type: "text", title: "Gottesdienstablauf" },
                { index: 1, type: "text", title: "Gottesdienst Foto" },
                { index: 2, type: "text", title: "Begrüßung" },
                { index: 3, type: "song", title: "Lied" }
            ],
            files
        )

        expect(hints).toEqual({ 0: "pdf", 1: "image" })
    })

    it("does not override a title that already has a known extension", () => {
        const hints = getAgendaIconHints([{ index: 0, type: "text", title: "Gottesdienstablauf.pdf" }], files)
        expect(hints).toEqual({})
    })
})
