import fs from "fs"
import os from "os"
import path from "path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { IMPORT_LOG_NAME, ImportLog } from "./importLog"

let folder: string
beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "freeshow-log-test-"))
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(folder, { recursive: true, force: true })
})

describe("ImportLog", () => {
    it("writes the lines from before the folder was known, and the later ones", async () => {
        const log = new ImportLog()
        log.info("hashing")
        log.setFolder(folder)
        log.warn("slow")
        log.error("failed", new Error("boom"))
        await log.close()

        const text = fs.readFileSync(path.join(folder, IMPORT_LOG_NAME), "utf8")
        expect(text).toMatch(/INFO hashing/)
        expect(text).toMatch(/WARN slow/)
        expect(text).toMatch(/ERROR failed \| Error: boom/)
        // (the stack of an error continues on the following lines)
        expect(text.split("\n").filter((line) => /^\d{4}-\d{2}-\d{2}T/.test(line))).toHaveLength(3)
    })

    it("replaces the log of an earlier import", async () => {
        fs.writeFileSync(path.join(folder, IMPORT_LOG_NAME), "old log\n")

        const log = new ImportLog()
        log.setFolder(folder)
        log.info("new")
        await log.close()

        const text = fs.readFileSync(path.join(folder, IMPORT_LOG_NAME), "utf8")
        expect(text).not.toContain("old log")
        expect(text).toContain("new")
    })

    it("stays small", async () => {
        const log = new ImportLog()
        log.setFolder(folder)
        for (let i = 0; i < 20000; i++) log.info(`line ${i} ${"x".repeat(50)}`)
        await log.close()

        const size = fs.statSync(path.join(folder, IMPORT_LOG_NAME)).size
        expect(size).toBeLessThan(300 * 1024)
        expect(fs.readFileSync(path.join(folder, IMPORT_LOG_NAME), "utf8")).toContain("log truncated")
    })

    it("does not throw without a folder or when the folder can not be written", async () => {
        const log = new ImportLog()
        log.info("only the console")
        log.setFolder(path.join(folder, "does", "not", "exist"))
        log.info("still fine")
        await expect(log.close()).resolves.toBeUndefined()
    })
})
