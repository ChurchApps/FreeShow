import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ exec: vi.fn() }))

vi.mock("child_process", async () => {
    const { promisify } = await import("util")
    const execFile: any = vi.fn()
    // promisify(execFile) resolves { stdout, stderr }
    execFile[promisify.custom] = (...args: any[]) => h.exec(...args)
    return { execFile, default: { execFile } }
})

import { convertWithLibreOffice, runLibreOffice } from "./libreOffice"

beforeEach(() => {
    h.exec.mockReset()
})

describe("runLibreOffice", () => {
    it("reports that LibreOffice is not installed", async () => {
        h.exec.mockRejectedValue(Object.assign(new Error("spawn soffice ENOENT"), { code: "ENOENT" }))

        const result = await runLibreOffice("in.pptx", "out.pdf", ".")
        expect(result.ok).toBe(false)
        expect(result.notFound).toBe(true)
    })

    it("reports the reason when LibreOffice is found but the conversion fails", async () => {
        h.exec.mockRejectedValue(Object.assign(new Error("Command failed"), { code: 1, stderr: "Error: source file could not be loaded\n" }))

        const result = await runLibreOffice("in.pptx", "out.pdf", ".")
        expect(result).toEqual({ ok: false, message: "Error: source file could not be loaded" })
    })

    it("reports a timeout", async () => {
        h.exec.mockRejectedValue(Object.assign(new Error("timed out"), { killed: true }))
        expect((await runLibreOffice("in.pptx", "out.pdf", ".")).message).toContain("too long")
    })

    it("fails when no PDF was created, and the boolean variant wraps it", async () => {
        h.exec.mockResolvedValue({ stdout: "", stderr: "" })

        expect((await runLibreOffice("in.pptx", "does-not-exist.pdf", ".")).ok).toBe(false)
        expect(await convertWithLibreOffice("in.pptx", "does-not-exist.pdf", ".")).toBe(false)
    })
})
