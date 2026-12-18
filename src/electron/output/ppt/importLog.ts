// Log of a PowerPoint (presentation) import: to the console and to `freeshow-import.log` in the import folder,
// so the place where an import got stuck can be seen afterwards. The file is replaced at every import.
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import fs from "fs"
import path from "path"

export const IMPORT_LOG_NAME = "freeshow-import.log"
// the log of one import stays small
const MAX_LOG_SIZE = 256 * 1024

export class ImportLog {
    private stream: fs.WriteStream | null = null
    private buffer: string[] = []
    private size = 0
    private startTime = Date.now()
    private truncated = false
    filePath = ""

    // the folder is known after the file was hashed: earlier lines are written then
    setFolder(folder: string) {
        if (this.stream) return
        try {
            this.filePath = path.join(folder, IMPORT_LOG_NAME)
            this.stream = fs.createWriteStream(this.filePath, { flags: "w" })
            // never an unhandled 'error' event (e.g. read only folder)
            this.stream.on("error", () => (this.stream = null))
            this.buffer.forEach((line) => this.write(line))
            this.buffer = []
        } catch {
            this.stream = null
        }
    }

    info(message: string) {
        this.add("INFO", message)
    }

    warn(message: string) {
        this.add("WARN", message)
    }

    error(message: string, err?: unknown) {
        const details = err ? ` | ${(err as any)?.stack || (err as any)?.message || String(err)}` : ""
        this.add("ERROR", message + details)
    }

    close(): Promise<void> {
        return new Promise((resolve) => {
            const stream = this.stream
            this.stream = null
            if (!stream) return resolve()
            stream.end(() => resolve())
        })
    }

    private add(level: string, message: string) {
        const line = `${new Date().toISOString()} +${((Date.now() - this.startTime) / 1000).toFixed(1)}s ${level} ${message}\n`
        if (level === "ERROR") console.error(`[PowerPoint import] ${message}`)
        // eslint-disable-next-line no-console
        else console.log(`[PowerPoint import] ${message}`)

        if (this.stream) this.write(line)
        else if (this.buffer.length < 500) this.buffer.push(line)
    }

    private write(line: string) {
        if (!this.stream) return
        if (this.size + line.length > MAX_LOG_SIZE) {
            if (!this.truncated) {
                this.truncated = true
                this.stream.write("... log truncated\n")
            }
            return
        }

        this.size += line.length
        this.stream.write(line)
    }
}
