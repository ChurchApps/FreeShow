import { describe, expect, it } from "vitest"
import { decodeTextBuffer } from "../../electron/utils/textEncoding"

function utf16le(text: string): Buffer {
    const buf = Buffer.alloc(text.length * 2 + 2)
    buf[0] = 0xff
    buf[1] = 0xfe
    for (let i = 0; i < text.length; i++) buf.writeUInt16LE(text.charCodeAt(i), 2 + i * 2)
    return buf
}

describe("decodeTextBuffer", () => {
    it("decodes UTF-8 with BOM", () => {
        const text = "#Title=Grüße\n---\nVers 1"
        const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf8")])
        expect(decodeTextBuffer(buf)).toBe(text)
    })

    it("decodes UTF-16LE with BOM", () => {
        const text = "#Title=Lobet den Herrn\n---\nVers 1\nHerr, ich lobe dich"
        expect(decodeTextBuffer(utf16le(text))).toBe(text)
    })

    it("decodes BOM-less UTF-16LE via NUL heuristic", () => {
        const text = "#Title=Test\n---\nHallo Welt"
        const buf = utf16le(text)
        expect(decodeTextBuffer(buf.subarray(2))).toBe(text)
    })

    it("falls back to windows-1252 for ANSI umlauts", () => {
        const text = "#Title=Grüße aus Köln"
        const buf = Buffer.from(text, "latin1") // cp1252-compatible for these chars
        expect(decodeTextBuffer(buf)).toBe(text)
    })

    it("keeps valid UTF-8 as UTF-8", () => {
        const text = "#Title=Müller\nLiedtext äöü"
        expect(decodeTextBuffer(Buffer.from(text, "utf8"))).toBe(text)
    })
})
