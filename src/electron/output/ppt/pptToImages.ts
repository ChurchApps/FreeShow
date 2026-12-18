import { nativeImage } from "electron"
import path from "path"
import { isMac, isWindows } from "../.."
import { ToMain } from "../../../types/IPC/ToMain"
import { requestToMain, sendToMain } from "../../IPC/main"
import { openURL } from "../../IPC/responsesMain"
import { getDataFolderPath, sanitizeFileName, selectFilesDialog } from "../../utils/files"
import { createIdleWatchdog, createImportRegistry, createImportTimeoutError, getAbortError, isCancelledError } from "./importControl"
import { ImportLog } from "./importLog"
import { LIBREOFFICE_DOWNLOAD_URL } from "./libreOffice"
import { convertPptToPdfWithPowerPoint } from "./pptToPdf"
import { sanitizeTargets, type PptTarget } from "./pptTargets"
import { convertPptxToImagesWithFallback, getImportEngines, type PptImagesEngine, type PptImagesResult, type RenderPdfPages } from "./pptToImagesCore"

// no news from the import for this long: it is stopped (a big presentation can take a while, but then there is progress)
const IDLE_TIMEOUT = 5 * 60 * 1000

// the running imports, so they can be cancelled from the progress panel
const runningImports = createImportRegistry()

// PowerPoint import (the "PDF" option of the import menu): exact look (slide images) + speaker notes + click steps + embedded video/audio.
// Uses PowerPoint (Windows, .pptx) when it is installed, LibreOffice otherwise. Without LibreOffice, PowerPoint saves a PDF that is imported as before.
export async function pptToImages(data: { targets?: PptTarget[]; engine?: PptImagesEngine; idleTimeout?: number } = {}) {
    const files = await selectFilesDialog("", { name: "PowerPoint", extensions: ["pptx", "pptm", "ppt", "odp"] }, true)
    if (!files.length) return

    const importsFolder = getDataFolderPath("imports", "PowerPoint")
    // the slide images follow the outputs (size and aspect ratio), the frontend sends them
    const targets = sanitizeTargets(data.targets)

    sendToMain(ToMain.TOAST, "popup.importing")

    const results: PptImagesResult[] = []
    for (const filePath of files) {
        const result = await importFile(filePath, importsFolder, targets, data)
        if (result) results.push(result)
    }

    if (!results.length) return
    sendToMain(ToMain.IMPORT2, { channel: "powerpoint_images", data: results.map((result) => ({ name: result.name, content: result })) })
}

// Cancels a running import. Returns false when there is none (the progress entry of a stuck import is removed by the UI anyway).
export function cancelPptImport(data: { filePath: string }) {
    return runningImports.cancel(data.filePath)
}

// One file: always ends with a progress status of "complete", "error" or "cancelled", also when something unexpected goes wrong.
async function importFile(filePath: string, importsFolder: string, targets: PptTarget[], data: { engine?: PptImagesEngine; idleTimeout?: number }): Promise<PptImagesResult | null> {
    const name = path.basename(filePath, path.extname(filePath))
    const sendProgress = (progress: number, status: "importing" | "complete" | "error" | "cancelled" = "importing", message?: string) => {
        sendToMain(ToMain.PDF_IMPORT_PROGRESS, { filePath, name, progress, total: 100, status, kind: "ppt-images", ...(message ? { message } : {}) })
    }

    const controller = runningImports.start(filePath)
    const log = new ImportLog()
    let timedOut = false
    // nothing happened for too long: stop the import with an error (the PowerPoint export has its own, shorter time limit)
    const watchdog = createIdleWatchdog(data.idleTimeout || IDLE_TIMEOUT, () => {
        timedOut = true
        log.error(`no progress for ${Math.round((data.idleTimeout || IDLE_TIMEOUT) / 1000)}s, stopping the import`)
        controller.abort(createImportTimeoutError())
    })

    try {
        sendProgress(0)
        // PowerPoint (exact look) when it is installed, LibreOffice otherwise or when PowerPoint fails
        const result = await convertPptxToImagesWithFallback(
            filePath,
            {
                importsFolder,
                safeName: sanitizeFileName(name),
                targets,
                render: renderPdfPages,
                signal: controller.signal,
                log,
                onProgress: (progress) => {
                    watchdog.poke()
                    sendProgress(Math.min(progress, 99))
                }
            },
            getImportEngines(filePath, data.engine)
        )

        if (!("error" in result)) {
            sendProgress(100, "complete")
            return result
        }

        if (result.error === "cancelled") {
            if (timedOut) {
                const message = result.message || "The import stopped because nothing happened for too long"
                sendProgress(0, "error", message)
                sendToMain(ToMain.ALERT, `PowerPoint import of "${escapeHtml(name)}" stopped.<br><br>${escapeHtml(message)}`)
            } else {
                // cancelled by the user: the entry is just removed
                sendProgress(0, "cancelled")
            }
            return null
        }

        if (result.error === "libreoffice_missing") {
            // no LibreOffice: PowerPoint can still save a PDF (e.g. PowerPoint for Mac), that is imported as a PDF (without notes, video and click steps)
            const pdfPath = await convertPptToPdfWithPowerPoint(filePath, importsFolder, sanitizeFileName(name))
            if (pdfPath && !controller.signal.aborted) {
                sendProgress(100, "complete")
                sendToMain(ToMain.IMPORT2, { channel: "pdf", data: [pdfPath] })
                return null
            }

            sendProgress(0, "error", result.message || "LibreOffice is not installed")
            sendToMain(ToMain.ALERT, isWindows ? "LibreOffice or PowerPoint is not installed or not found in default location.<br>Upon LibreOffice installation, it's recommended to enable the 'Add to PATH' option." : isMac ? "LibreOffice or PowerPoint is not installed or not found" : "LibreOffice is not installed or not found")
            setTimeout(() => openURL(LIBREOFFICE_DOWNLOAD_URL), 500)
            return null
        }

        sendProgress(0, "error", result.message || `PowerPoint import failed: ${result.error}`)

        // LibreOffice was found, but it could not convert this file
        if (result.error === "convert_failed") sendToMain(ToMain.ALERT, `PowerPoint import of "${escapeHtml(name)}" failed.${result.message ? `<br><br>${escapeHtml(result.message.slice(0, 500))}` : ""}`)
        return null
    } catch (err: any) {
        // nothing is allowed to leave the progress entry hanging
        log.error("unexpected error in the import", err)
        if (isCancelledError(err) && !timedOut) {
            sendProgress(0, "cancelled")
            return null
        }

        const message = String(err?.message || err)
        sendProgress(0, "error", message)
        sendToMain(ToMain.ALERT, `PowerPoint import of "${escapeHtml(name)}" failed.<br><br>${escapeHtml(message.slice(0, 500))}`)
        return null
    } finally {
        watchdog.stop()
        runningImports.finish(filePath, controller)
        await log.close()
    }
}

function escapeHtml(text: string) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// render with pdf.js in the main window (same as the PDF import), and store as PNG
const renderPdfPages: RenderPdfPages = async (pdfPath, size, onProgress, signal) => {
    if (signal?.aborted) throw getAbortError(signal)

    // pdf.js reports nothing to this process while it renders: a heartbeat keeps the import alive (the request has its own time limit)
    const heartbeat = setInterval(() => onProgress?.(0, 1), 15000)
    onProgress?.(0, 1)

    // cancelling: the request itself can not be stopped, but the import does not wait for it
    let onAbort: (() => void) | undefined
    const cancelled = new Promise<never>((_, reject) => {
        if (!signal) return
        onAbort = () => reject(getAbortError(signal))
        signal.addEventListener("abort", onAbort, { once: true })
    })

    try {
        // large presentations can take a while
        const request = requestToMain(ToMain.API, { action: "get_pdf_thumbnails", data: { path: pdfPath, data: { width: size.width, format: "png" } } }, undefined, 10 * 60 * 1000)
        // (a result that arrives after cancelling is ignored)
        request.catch(() => undefined)
        const response = await Promise.race([request, cancelled])

        // remove the pdf.js progress entry (keyed by the intermediate PDF path)
        sendToMain(ToMain.PDF_IMPORT_PROGRESS, { filePath: pdfPath, name: path.basename(pdfPath), progress: 100, total: 100, status: "complete" })

        const pages = response?.pages
        if (!Array.isArray(pages)) return []

        return pages.map((dataUrl) => nativeImage.createFromDataURL(dataUrl).toPNG())
    } catch (err) {
        // the pdf.js progress entry of an import that is stopped is removed as well
        sendToMain(ToMain.PDF_IMPORT_PROGRESS, { filePath: pdfPath, name: path.basename(pdfPath), progress: 0, total: 100, status: "cancelled" })
        throw err
    } finally {
        clearInterval(heartbeat)
        if (onAbort) signal?.removeEventListener("abort", onAbort)
    }
}
