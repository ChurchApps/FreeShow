// PowerPoint (getrouw) import: every slide as a rendered image, with speaker notes and embedded video/audio.
// NOTE: this module must not import "electron" (rendering is injected), so it can be tested in plain Node.

import fs from "fs"
import os from "os"
import path from "path"
import { getLibreOfficePdfOutputPath, runLibreOffice } from "./libreOffice"
import { alignSlidesToPages, getSlideFrame, hashFile, readPptxInfo, type PptxInfo, type PptxSlideInfo } from "./pptxSlideInfo"
import { buildExpandedPptx, type VirtualSlide } from "./pptxSteps"

// "libreoffice" (engine B): pptx -> PDF (LibreOffice) -> PNG per page
// TODO engine A: "powerpoint" - export slides directly with PowerPoint (COM/AppleScript), incl. animation click-steps & transitions.
// It should produce the same PptImagesResult (slide images in the cache folder), the metadata parsing can be shared.
export type PptImagesEngine = "libreoffice"

export interface PptImagesStep {
    image: string // absolute path of the PNG of this click step
}

export interface PptImagesSlide extends Omit<PptxSlideInfo, "animation"> {
    image: string | null // absolute path of the slide PNG = first step (null if the slide was not exported, e.g. hidden)
    // one image per click step (appear/disappear animations), the first one is the slide as it is shown
    steps: PptImagesStep[]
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

export type PptImagesError = { error: "convert_failed" | "libreoffice_missing" | "no_pages" | "invalid_file"; message?: string }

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
// 2: paths relative to the folder, click steps
const MANIFEST_VERSION = 2
const EXPANDED_NAME = "slide-steps.pptx"

export function getCacheFolder(importsFolder: string, safeName: string, hash: string) {
    return path.join(importsFolder, `${safeName}-${hash.slice(0, 12)}`)
}

// the first step keeps the plain slide name
export function getSlideImageName(index: number, step = 0) {
    return `slide-${String(index + 1).padStart(3, "0")}${step ? `-s${step}` : ""}.png`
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
    progress(5, "Reading presentation...")

    // 1. metadata (+ extract embedded media into the same folder)
    let info: PptxInfo
    try {
        info = await readPptxInfo(filePath, folder)
    } catch (err) {
        console.error("Could not read PowerPoint metadata", err)
        // .ppt (binary) or broken package: still import the images without metadata
        info = { slideSize: { width: 12192000, height: 6858000 }, slides: [] }
    }

    // 2. click steps: slides with appear/disappear animations get a copy per step
    const expandedPath = path.join(folder, EXPANDED_NAME)
    let virtualSlides: VirtualSlide[] | null = null
    try {
        virtualSlides = await buildExpandedPptx(filePath, expandedPath, info.slides)
    } catch (err) {
        console.error("Could not create the click steps of the presentation, importing without", err)
        virtualSlides = null
        removeFile(expandedPath)
    }
    if (!virtualSlides) virtualSlides = info.slides.map((_, slideIndex) => ({ slideIndex, step: 0 }))
    const converting = fs.existsSync(expandedPath) ? expandedPath : filePath

    // 3. pptx -> pdf
    progress(10, "Converting with LibreOffice...")
    const converted = await convertToPdf(converting, folder, engine)
    if ("error" in converted) {
        removeFile(expandedPath)
        return converted
    }
    const pdfPath = converted.pdfPath
    progress(40)

    try {
        // 4. pdf -> png per page
        const frame = getSlideFrame(info.slideSize, resolution)
        const pages = await options.render(pdfPath, { width: frame.width, height: frame.height }, (done, total) => progress(45 + Math.round((done / Math.max(1, total)) * 45)))
        if (!pages.length) return { error: "no_pages" }

        // no metadata (e.g. .ppt): one slide per page
        if (!info.slides.length) {
            info.slides = pages.map((_, i) => ({ slideNumber: i + 1, part: "", hidden: false, title: "", notes: "", media: [] }))
            virtualSlides = info.slides.map((_, slideIndex) => ({ slideIndex, step: 0 }))
        }

        // 5. map pages to slide steps (hidden slides might not be exported)
        const { pages: pageIndexes, mode: mapping } = alignSlidesToPages(
            virtualSlides.map((virtual) => ({ hidden: info.slides[virtual.slideIndex].hidden })),
            pages.length
        )
        if (mapping === "sequential") console.warn(`PowerPoint import: ${pages.length} pages for ${virtualSlides.length} slides/steps, mapping in order`)

        const stepPages: { step: number; png: Buffer }[][] = info.slides.map(() => [])
        virtualSlides.forEach((virtual, i) => {
            const pageIndex = pageIndexes[i]
            if (pageIndex !== null) stepPages[virtual.slideIndex].push({ step: virtual.step, png: pages[pageIndex] })
        })

        // 6. save the images (steps that look the same are merged, unless a video starts in that step)
        removeStaleImages(folder)
        const slides: PptImagesSlide[] = info.slides.map((slide, i) => {
            const slideInfo: PptxSlideInfo = { ...slide }
            delete slideInfo.animation
            const { kept, stepMap } = mergeSameSteps(stepPages[i], new Set(slide.media.map((item) => item.step || 0)))

            const steps = kept.map(({ png }, stepIndex) => {
                const image = path.join(folder, getSlideImageName(i, stepIndex))
                fs.writeFileSync(image, png)
                return { image }
            })

            const media = slide.media.map((item) => ({ ...item, step: stepMap.get(item.step || 0) || 0 }))
            return { ...slideInfo, media, image: steps[0]?.image ?? null, steps }
        })

        const result: PptImagesResult = { name, filePath, hash, folder, engine, cached: false, slideSize: info.slideSize, resolution, frame, mapping, slides }
        fs.writeFileSync(path.join(folder, MANIFEST_NAME), JSON.stringify({ version: MANIFEST_VERSION, ...toManifest(result) }, null, 4))
        progress(100)

        return result
    } finally {
        // the PDF & expanded presentation are only intermediate files
        removeFile(pdfPath)
        removeFile(expandedPath)
    }
}

function removeFile(filePath: string) {
    try {
        fs.rmSync(filePath, { force: true })
    } catch {
        // ignore
    }
}

// images of a previous conversion of the same file (e.g. with another resolution)
function removeStaleImages(folder: string) {
    try {
        fs.readdirSync(folder)
            .filter((file) => /^slide-\d+(-s\d+)?\.png$/.test(file))
            .forEach((file) => removeFile(path.join(folder, file)))
    } catch {
        // ignore
    }
}

// steps with exactly the same image as the previous step are removed (e.g. an animation that only starts a video)
function mergeSameSteps(steps: { step: number; png: Buffer }[], mediaSteps: Set<number>) {
    const kept: { step: number; png: Buffer }[] = []
    // original step -> index in the kept steps
    const stepMap = new Map<number, number>()

    steps.forEach((entry) => {
        const previous = kept[kept.length - 1]
        if (!previous || mediaSteps.has(entry.step) || !previous.png.equals(entry.png)) kept.push(entry)
        stepMap.set(entry.step, kept.length - 1)
    })

    return { kept, stepMap }
}

async function convertToPdf(filePath: string, folder: string, engine: PptImagesEngine): Promise<{ pdfPath: string } | PptImagesError> {
    if (engine !== "libreoffice") return { error: "convert_failed", message: `Unsupported engine: ${engine}` }

    const pdfPath = getLibreOfficePdfOutputPath(filePath, folder)
    removeFile(pdfPath)
    // own profile, so the conversion also works if LibreOffice is already open
    const userProfileFolder = path.join(os.tmpdir(), "freeshow-libreoffice-profile")

    // include hidden slides, so they can be imported as disabled slides (LibreOffice 7.4+)
    const first = await runLibreOffice(filePath, pdfPath, folder, { exportHiddenSlides: true, userProfileFolder, timeout: 300000 })
    if (first.ok) return { pdfPath }
    if (first.notFound) return { error: "libreoffice_missing" }

    // older LibreOffice versions: plain export (hidden slides are then skipped)
    const second = await runLibreOffice(filePath, pdfPath, folder, { userProfileFolder, timeout: 300000 })
    if (second.ok) return { pdfPath }
    if (second.notFound) return { error: "libreoffice_missing" }

    return { error: "convert_failed", message: second.message || first.message }
}

/// // CACHE /////

// the manifest stores the paths relative to the import folder, so the cache keeps working when the data folder is moved
function toManifest(result: PptImagesResult) {
    const relative = (file: string) => path.relative(result.folder, file).replace(/\\/g, "/")

    const manifest: Partial<PptImagesResult> = { ...result }
    delete manifest.folder
    return {
        ...manifest,
        slides: result.slides.map((slide) => ({
            ...slide,
            image: slide.image ? relative(slide.image) : null,
            steps: slide.steps.map((step) => ({ image: relative(step.image) })),
            // linked (external) media stays absolute
            media: slide.media.map((media) => (media.path && !media.external ? { ...media, path: relative(media.path) } : media))
        }))
    }
}

function fromManifest(manifest: any, folder: string): PptImagesResult {
    const resolve = (file: string) => path.resolve(folder, file)

    return {
        ...manifest,
        folder,
        slides: (manifest.slides || []).map((slide: any) => ({
            ...slide,
            image: slide.image ? resolve(slide.image) : null,
            steps: (slide.steps || []).map((step: any) => ({ image: resolve(step.image) })),
            media: (slide.media || []).map((media: any) => (media.path && !media.external ? { ...media, path: resolve(media.path) } : media))
        }))
    }
}

function readCachedResult(folder: string, resolution: { width: number; height: number }, engine: PptImagesEngine): PptImagesResult | null {
    const manifestPath = path.join(folder, MANIFEST_NAME)
    if (!fs.existsSync(manifestPath)) return null

    try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
        if (manifest.version !== MANIFEST_VERSION || manifest.engine !== engine) return null
        if (manifest.resolution?.width !== resolution.width || manifest.resolution?.height !== resolution.height) return null

        delete manifest.version
        const result = fromManifest(manifest, folder)

        const slides = result.slides
        if (!slides.length || !slides.some((a) => a.image)) return null

        // all PNGs & extracted media must still exist
        const files = [...slides.flatMap((a) => a.steps.map((step) => step.image)), ...slides.flatMap((a) => a.media.filter((m) => !m.external).map((m) => m.path))].filter(Boolean) as string[]
        if (!files.every((file) => fs.existsSync(file))) return null

        return result
    } catch {
        return null
    }
}
