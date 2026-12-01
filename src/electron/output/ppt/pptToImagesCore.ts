// PowerPoint (getrouw) import: every slide as a rendered image, with speaker notes and embedded video/audio.
// NOTE: this module must not import "electron" (rendering is injected), so it can be tested in plain Node.

import fs from "fs"
import os from "os"
import path from "path"
import { convertWithLibreOffice, getLibreOfficePdfOutputPath } from "./libreOffice"
import { alignSlidesToPages, getSlideFrame, hashFile, readPptxInfo, type PptxInfo, type PptxSlideInfo } from "./pptxSlideInfo"

// "libreoffice" (engine B): pptx -> PDF (LibreOffice) -> PNG per page
// TODO engine A: "powerpoint" - export slides directly with PowerPoint (COM/AppleScript), incl. animation click-steps & transitions.
// It should produce the same PptImagesResult (slide images in the cache folder), the metadata parsing can be shared.
export type PptImagesEngine = "libreoffice"

export interface PptImagesSlide extends PptxSlideInfo {
    image: string | null // absolute path of the slide PNG (null if the slide was not exported, e.g. hidden)
}

export interface PptImagesResult {
    name: string
    filePath: string
    hash: string
    folder: string
    engine: PptImagesEngine
    cached: boolean
    slideSize: PptxInfo["slideSize"] // EMU
    resolution: { width: number; height: number }
    // the slide image area inside the resolution (letterboxed when the aspect ratio differs, e.g. 4:3)
    frame: { left: number; top: number; width: number; height: number }
    mapping: "all" | "visible" | "sequential"
    slides: PptImagesSlide[]
}

export type PptImagesError = { error: "convert_failed" | "no_pages" | "invalid_file"; message?: string }

// render all pages of a PDF to PNG buffers, the width is the target image width in pixels
export type RenderPdfPages = (pdfPath: string, size: { width: number; height: number }, onProgress?: (done: number, total: number) => void) => Promise<Buffer[]>

export interface PptImagesOptions {
    importsFolder: string // e.g. <data>/Imports/PowerPoint
    safeName: string
    render: RenderPdfPages
    engine?: PptImagesEngine
    resolution?: { width: number; height: number }
    onProgress?: (progress: number, message?: string) => void // 0-100
}

const MANIFEST_NAME = "freeshow-import.json"
const MANIFEST_VERSION = 1

export function getCacheFolder(importsFolder: string, safeName: string, hash: string) {
    return path.join(importsFolder, `${safeName}-${hash.slice(0, 12)}`)
}

export function getSlideImageName(index: number) {
    return `slide-${String(index + 1).padStart(3, "0")}.png`
}

export async function convertPptxToImages(filePath: string, options: PptImagesOptions): Promise<PptImagesResult | PptImagesError> {
    const engine = options.engine || "libreoffice"
    const resolution = options.resolution || { width: 1920, height: 1080 }
    const progress = (value: number, message?: string) => options.onProgress?.(value, message)

    if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) return { error: "invalid_file", message: "Input file does not exist or is a directory" }

    const name = path.basename(filePath, path.extname(filePath))
    const hash = await hashFile(filePath)
    const folder = getCacheFolder(options.importsFolder, options.safeName || "presentation", hash)

    // CACHE: same file content was converted before
    const cached = readCachedResult(folder, resolution, engine)
    if (cached) {
        progress(100)
        return { ...cached, name, filePath, cached: true }
    }

    fs.mkdirSync(folder, { recursive: true })
    progress(5, "Converting with LibreOffice...")

    // 1. pptx -> pdf
    const pdfPath = await convertToPdf(filePath, folder, engine)
    if (!pdfPath) return { error: "convert_failed" }
    progress(40)

    try {
        // 2. metadata (+ extract embedded media into the same folder)
        let info: PptxInfo
        try {
            info = await readPptxInfo(filePath, folder)
        } catch (err) {
            console.error("Could not read PowerPoint metadata", err)
            // .ppt (binary) or broken package: still import the images without metadata
            info = { slideSize: { width: 12192000, height: 6858000 }, slides: [] }
        }

        // 3. pdf -> png per page
        const frame = getSlideFrame(info.slideSize, resolution)
        const pages = await options.render(pdfPath, { width: frame.width, height: frame.height }, (done, total) => progress(45 + Math.round((done / Math.max(1, total)) * 45)))
        if (!pages.length) return { error: "no_pages" }

        // no metadata (e.g. .ppt): one slide per page
        if (!info.slides.length) info.slides = pages.map((_, i) => ({ slideNumber: i + 1, part: "", hidden: false, title: "", notes: "", media: [] }))

        const imagePaths = pages.map((png, i) => {
            const imagePath = path.join(folder, getSlideImageName(i))
            fs.writeFileSync(imagePath, png)
            return imagePath
        })

        // 4. map pages to slides (hidden slides might not be exported)
        const { pages: pageIndexes, mode: mapping } = alignSlidesToPages(info.slides, pages.length)
        if (mapping === "sequential") console.warn(`PowerPoint import: ${pages.length} pages for ${info.slides.length} slides, mapping in order`)
        const slides: PptImagesSlide[] = info.slides.map((slide, i) => {
            const pageIndex = pageIndexes[i]
            return { ...slide, image: pageIndex === null ? null : imagePaths[pageIndex] }
        })

        const result: PptImagesResult = { name, filePath, hash, folder, engine, cached: false, slideSize: info.slideSize, resolution, frame, mapping, slides }
        fs.writeFileSync(path.join(folder, MANIFEST_NAME), JSON.stringify({ version: MANIFEST_VERSION, ...result }, null, 4))
        progress(100)

        return result
    } finally {
        // the PDF is only an intermediate file
        try {
            fs.rmSync(pdfPath, { force: true })
        } catch {
            // ignore
        }
    }
}

async function convertToPdf(filePath: string, folder: string, engine: PptImagesEngine): Promise<string | null> {
    if (engine !== "libreoffice") return null

    const pdfPath = getLibreOfficePdfOutputPath(filePath, folder)
    // own profile, so the conversion also works if LibreOffice is already open
    const userProfileFolder = path.join(os.tmpdir(), "freeshow-libreoffice-profile")

    // include hidden slides, so they can be imported as disabled slides (LibreOffice 7.4+)
    if (await convertWithLibreOffice(filePath, pdfPath, folder, { exportHiddenSlides: true, userProfileFolder, timeout: 300000 })) return pdfPath
    // older LibreOffice versions: plain export (hidden slides are then skipped)
    if (await convertWithLibreOffice(filePath, pdfPath, folder, { timeout: 300000 })) return pdfPath

    return null
}

function readCachedResult(folder: string, resolution: { width: number; height: number }, engine: PptImagesEngine): PptImagesResult | null {
    const manifestPath = path.join(folder, MANIFEST_NAME)
    if (!fs.existsSync(manifestPath)) return null

    try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
        if (manifest.version !== MANIFEST_VERSION || manifest.engine !== engine) return null
        if (manifest.resolution?.width !== resolution.width || manifest.resolution?.height !== resolution.height) return null

        const slides: PptImagesSlide[] = manifest.slides || []
        if (!slides.length || !slides.some((a) => a.image)) return null

        // all PNGs & extracted media must still exist
        const files = [...slides.map((a) => a.image), ...slides.flatMap((a) => a.media.filter((m) => !m.external).map((m) => m.path))].filter(Boolean) as string[]
        if (!files.every((file) => fs.existsSync(file))) return null

        delete manifest.version
        return manifest as PptImagesResult
    } catch {
        return null
    }
}
