// LibreOffice (soffice) helpers
// NOTE: this module must not import "electron", so the conversion logic can be tested in plain Node.

import { execFile } from "child_process"
import fs from "fs"
import path from "path"
import { pathToFileURL } from "url"
import { promisify } from "util"
import { getAbortError, raceAbort } from "./importControl"
import { killProcessTree } from "./processUtils"

const execFileAsync = promisify(execFile)

const DEFAULT_SOFFICE_PATHS: Record<string, string[]> = {
    win32: [path.join(process.env.PROGRAMFILES || "C:\\Program Files", "LibreOffice", "program", "soffice.exe"), path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "LibreOffice", "program", "soffice.exe")],
    darwin: ["/Applications/LibreOffice.app/Contents/MacOS/soffice"],
    linux: ["/usr/bin/soffice", "/usr/bin/libreoffice"]
}

export function getSofficePath(): string {
    const paths = DEFAULT_SOFFICE_PATHS[process.platform] || []
    return paths.find((p) => fs.existsSync(p)) || "soffice"
}

export const LIBREOFFICE_DOWNLOAD_URL = "https://www.libreoffice.org/download/"

type LibreOfficeOptions = {
    // export hidden slides as well (JSON filter options, LibreOffice 7.4+)
    exportHiddenSlides?: boolean
    // separate user profile, so the conversion also works while LibreOffice is open in the GUI
    userProfileFolder?: string
    timeout?: number
    // stops the conversion (soffice and its child processes)
    signal?: AbortSignal
}

// soffice always names the output after the input file: <outputFolder>/<input basename>.pdf
export function getLibreOfficePdfOutputPath(inputPath: string, outputFolder: string) {
    return path.join(outputFolder, `${path.basename(inputPath, path.extname(inputPath))}.pdf`)
}

export type LibreOfficeResult = {
    ok: boolean
    // soffice could not be started (not installed / not found)
    notFound?: boolean
    // reason when the conversion failed (stderr or error message)
    message?: string
    // the conversion was stopped by the abort signal
    aborted?: boolean
}

export async function runLibreOffice(inputPath: string, outputPath: string, outputFolder: string, options: LibreOfficeOptions = {}): Promise<LibreOfficeResult> {
    if (options.signal?.aborted) return { ok: false, aborted: true, message: getAbortError(options.signal).message }

    let aborted = false
    let timedOut = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined

    try {
        const sofficePath = getSofficePath()

        let filter = "pdf"
        if (options.exportHiddenSlides) filter = 'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}'

        const args = ["--headless", "--norestore", "--convert-to", filter, "--outdir", outputFolder, inputPath]
        if (options.userProfileFolder) args.unshift(`-env:UserInstallation=${pathToFileURL(options.userProfileFolder).href}`)

        // no execFile timeout/signal: those only stop soffice.exe, not the soffice.bin process that does the work
        const execution = execFileAsync(sofficePath, args)
        const childPid = (execution as any).child?.pid as number | undefined

        timer = setTimeout(() => {
            timedOut = true
            killProcessTree(childPid)
        }, options.timeout || 120000)
        if (options.signal) {
            onAbort = () => {
                aborted = true
                killProcessTree(childPid)
            }
            options.signal.addEventListener("abort", onAbort, { once: true })
        }

        // (also stops waiting when the process could not be killed)
        const { stderr } = await raceAbort(execution, options.signal)
        if (fs.existsSync(outputPath)) return { ok: true }
        return { ok: false, message: String(stderr || "").trim() || "LibreOffice did not create a PDF file" }
    } catch (err: any) {
        if (aborted) return { ok: false, aborted: true, message: options.signal ? getAbortError(options.signal).message : "Cancelled" }
        if (err?.code === "ENOENT") return { ok: false, notFound: true, message: "LibreOffice (soffice) was not found" }
        if (timedOut || err?.killed) return { ok: false, message: "LibreOffice took too long to convert the file" }
        return { ok: false, message: String(err?.stderr || err?.message || err).trim() }
    } finally {
        if (timer) clearTimeout(timer)
        if (onAbort) options.signal?.removeEventListener("abort", onAbort)
    }
}

export async function convertWithLibreOffice(inputPath: string, outputPath: string, outputFolder: string, options: LibreOfficeOptions = {}): Promise<boolean> {
    return (await runLibreOffice(inputPath, outputPath, outputFolder, options)).ok
}
