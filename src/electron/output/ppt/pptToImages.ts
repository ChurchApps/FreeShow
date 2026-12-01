import { nativeImage } from "electron"
import path from "path"
import { isWindows } from "../.."
import { ToMain } from "../../../types/IPC/ToMain"
import { requestToMain, sendToMain } from "../../IPC/main"
import { openURL } from "../../IPC/responsesMain"
import { getDataFolderPath, sanitizeFileName, selectFilesDialog } from "../../utils/files"
import { LIBREOFFICE_DOWNLOAD_URL } from "./libreOffice"
import { convertPptxToImages, type PptImagesEngine, type PptImagesResult, type RenderPdfPages } from "./pptToImagesCore"

// PowerPoint (getrouw) import: exact look (slide images) + speaker notes + embedded video/audio
export async function pptToImages(data: { resolution?: { width: number; height: number }; engine?: PptImagesEngine } = {}) {
    const files = await selectFilesDialog("", { name: "PowerPoint", extensions: ["pptx", "ppt", "odp"] }, true)
    if (!files.length) return

    const importsFolder = getDataFolderPath("imports", "PowerPoint")
    const resolution = getPixelResolution(data.resolution)
    // TODO engine A ("powerpoint"): choose here when PowerPoint is installed, see pptToImagesCore.ts
    const engine: PptImagesEngine = data.engine || "libreoffice"

    sendToMain(ToMain.TOAST, "popup.importing")

    const results: PptImagesResult[] = []
    for (const filePath of files) {
        const name = path.basename(filePath, path.extname(filePath))
        const sendProgress = (progress: number, status: "importing" | "complete" | "error" = "importing", message?: string) => {
            sendToMain(ToMain.PDF_IMPORT_PROGRESS, { filePath, name, progress, total: 100, status, ...(message ? { message } : {}) })
        }

        sendProgress(0)
        const result = await convertPptxToImages(filePath, {
            importsFolder,
            safeName: sanitizeFileName(name),
            engine,
            resolution,
            render: renderPdfPages,
            onProgress: (progress) => sendProgress(Math.min(progress, 99))
        })

        if ("error" in result) {
            sendProgress(0, "error", result.message || `PowerPoint import failed: ${result.error}`)

            if (result.error === "libreoffice_missing") {
                sendToMain(ToMain.ALERT, isWindows ? "LibreOffice is not installed or not found in default location.<br>Upon LibreOffice installation, it's recommended to enable the 'Add to PATH' option." : "LibreOffice is not installed or not found")
                setTimeout(() => openURL(LIBREOFFICE_DOWNLOAD_URL), 500)
                return
            }

            // LibreOffice was found, but it could not convert this file
            if (result.error === "convert_failed") sendToMain(ToMain.ALERT, `LibreOffice could not convert "${name}".${result.message ? `<br><br>${escapeHtml(result.message.slice(0, 500))}` : ""}`)
            continue
        }

        sendProgress(100, "complete")
        results.push(result)
    }

    if (!results.length) return
    sendToMain(ToMain.IMPORT2, { channel: "powerpoint_images", data: results.map((result) => ({ name: result.name, content: result })) })
}

function escapeHtml(text: string) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

// the frontend can pass an aspect ratio (e.g. 16:9) instead of pixels: slides are 1920 px wide
function getPixelResolution(resolution?: { width: number; height: number }) {
    if (!resolution?.width || !resolution?.height) return { width: 1920, height: 1080 }
    if (resolution.width >= 320 && resolution.height >= 180) return resolution

    return { width: 1920, height: Math.round((1920 * resolution.height) / resolution.width) }
}

// render with pdf.js in the main window (same as the PDF import), and store as PNG
const renderPdfPages: RenderPdfPages = async (pdfPath, size) => {
    // large presentations can take a while
    const response: { pages?: string[] } | null = await requestToMain(ToMain.API, { action: "get_pdf_thumbnails", data: { path: pdfPath, data: { width: size.width, format: "png" } } }, undefined, 10 * 60 * 1000)

    // remove the pdf.js progress entry (keyed by the intermediate PDF path)
    sendToMain(ToMain.PDF_IMPORT_PROGRESS, { filePath: pdfPath, name: path.basename(pdfPath), progress: 100, total: 100, status: "complete" })

    const pages = response?.pages
    if (!Array.isArray(pages)) return []

    return pages.map((dataUrl) => nativeImage.createFromDataURL(dataUrl).toPNG())
}
