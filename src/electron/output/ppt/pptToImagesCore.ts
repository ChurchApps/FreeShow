// PowerPoint (presentation) import: every slide as a rendered image, with speaker notes and embedded video/audio.
// NOTE: this module must not import "electron" (rendering is injected), so it can be tested in plain Node.

import fs from "fs"
import os from "os"
import path from "path"
import { getAbortError, isCancelledError, raceAbort, throwIfAborted, yieldToEventLoop } from "./importControl"
import { ImportLog } from "./importLog"
import { getLibreOfficePdfOutputPath, runLibreOffice } from "./libreOffice"
import { buildExportPages, exportSlidesWithPowerPoint, isPowerPointAvailable } from "./powerPoint"
import { getSizeKey, getUniqueImageSizes, readPngSize, sanitizeTargets, type PptSize, type PptTarget } from "./pptTargets"
import { alignSlidesToPages, extractPptxMedia, hashFile, readPptxInfo, type PptxInfo, type PptxSlideInfo } from "./pptxSlideInfo"
import { buildExpandedPptx, listVirtualSlides, type VirtualSlide } from "./pptxSteps"

// "powerpoint" (engine A, Windows): PowerPoint exports every slide (and click step) to PNG itself, exactly as it looks in PowerPoint.
//   Needs the slide metadata of a .pptx (the .ppt/.odp formats use the LibreOffice engine).
// "libreoffice" (engine B): pptx -> PDF (LibreOffice) -> PNG per page, click steps are approximated.
// TODO: transitions are not imported (and PowerPoint emphasis/motion path animations are ignored by both engines).
export type PptImagesEngine = "libreoffice" | "powerpoint"

export interface PptImagesStep {
    image: string // absolute path of the PNG of this click step (for the first target)
    // the PNG of this click step for each target (aligned to PptImagesResult.targets), targets that need the same size share the file
    images: string[]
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
    // the output targets the images were rendered for (the images of a step are aligned to these)
    targets: PptImagesTarget[]
    mapping: "all" | "visible" | "sequential"
    slides: PptImagesSlide[]
}

export interface PptImagesTarget {
    outputIds: string[]
    // aspect ratio of the canvas the outputs of this target show the slide on
    canvas: PptSize
    // pixel size of the slide images of this target (the slide fitted in the canvas)
    imageSize: PptSize
}

// "cancelled": stopped by the user or by the watchdog (nothing happened for too long), the message tells which
export type PptImagesError = { error: "convert_failed" | "libreoffice_missing" | "no_pages" | "invalid_file" | "cancelled"; message?: string }

// render all pages of a PDF to PNG buffers, the size is the image size in pixels
export type RenderPdfPages = (pdfPath: string, size: { width: number; height: number }, onProgress?: (done: number, total: number) => void, signal?: AbortSignal) => Promise<Buffer[]>

export interface PptImagesOptions {
    importsFolder: string // e.g. <data>/Imports/PowerPoint
    safeName: string
    // only used by the LibreOffice engine
    render?: RenderPdfPages
    engine?: PptImagesEngine
    // the outputs the slides are shown on (an image size per target), default: one 16:9 target of 1920x1080
    targets?: PptTarget[]
    onProgress?: (progress: number, message?: string) => void // 0-100
    // stops the import (the user cancelled, or the watchdog)
    signal?: AbortSignal
    // diagnostics log (a log file in the import folder), default: a new log for this import
    log?: ImportLog
}

// default PowerPoint 16:9 size (EMU), 1 pixel at 96 dpi = 9525 EMU
const DEFAULT_SLIDE_SIZE = { width: 12192000, height: 6858000 }
const EMU_PER_PIXEL = 9525

const MANIFEST_NAME = "freeshow-import.json"
// 2: paths relative to the folder, click steps
// 3: images per output target size (no fixed resolution)
const MANIFEST_VERSION = 3
const EXPANDED_NAME = "slide-steps.pptx"
const EXPORT_FOLDER = "export-tmp"

export function getCacheFolder(importsFolder: string, safeName: string, hash: string) {
    return path.join(importsFolder, `${safeName}-${hash.slice(0, 12)}`)
}

// the first step keeps the plain slide name, the size is part of the name (slide images exist in the sizes the outputs need)
export function getSlideImageName(index: number, step = 0, size?: PptSize) {
    return `slide-${String(index + 1).padStart(3, "0")}${step ? `-s${step}` : ""}${size ? `_${getSizeKey(size)}` : ""}.png`
}

export async function convertPptxToImages(filePath: string, options: PptImagesOptions): Promise<PptImagesResult | PptImagesError> {
    const log = options.log || new ImportLog()
    const ownLog = !options.log

    try {
        return await runConversion(filePath, options, log)
    } catch (err: any) {
        // a cancelled import (by the user, or by the watchdog) or an unexpected error: always a result, never a thrown error
        if (isCancelledError(err)) {
            log.info(`cancelled: ${err.message}`)
            return { error: "cancelled", message: err.message }
        }

        log.error("the import failed", err)
        return { error: "convert_failed", message: String(err?.message || err) }
    } finally {
        if (ownLog) await log.close()
    }
}

async function runConversion(filePath: string, options: PptImagesOptions, log: ImportLog): Promise<PptImagesResult | PptImagesError> {
    const engine = options.engine || "libreoffice"
    const targets = sanitizeTargets(options.targets)
    const signal = options.signal
    const progress = (value: number, message?: string) => options.onProgress?.(value, message)

    if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) return { error: "invalid_file", message: "Input file does not exist or is a directory" }
    throwIfAborted(signal)

    const name = path.basename(filePath, path.extname(filePath))
    log.info(`import of "${name}" (${engine} engine)`)
    const hash = await hashFile(filePath, signal)
    const folder = getCacheFolder(options.importsFolder, options.safeName || "presentation", hash)
    log.info(`hashed, folder: ${folder}`)

    // CACHE: same file content was converted before (with the same image sizes)
    const cached = readCachedResult(folder, targets, engine)
    if (cached) {
        log.info("cache hit")
        progress(100)
        return { ...cached, name, filePath, cached: true }
    }

    const folderExisted = fs.existsSync(folder)
    await fs.promises.mkdir(folder, { recursive: true })
    log.setFolder(folder)
    progress(5, "Reading presentation...")

    try {
        // 1. metadata (the embedded media is extracted at the end: only when the import succeeds)
        log.info("reading the slide information")
        let info: PptxInfo
        try {
            info = await readPptxInfo(filePath)
        } catch (err) {
            log.warn(`could not read the PowerPoint metadata: ${(err as Error)?.message || err}`)
            // .ppt (binary) or broken package: still import the images without metadata
            info = { slideSize: { ...DEFAULT_SLIDE_SIZE }, slides: [] }
        }
        throwIfAborted(signal)
        log.info(`${info.slides.length} slides`)

        // the image sizes are calculated from the slide size that is known before rendering
        const requestSlideSize = { ...info.slideSize }
        const { sizes, targetSizeIndex } = getUniqueImageSizes(requestSlideSize, targets)

        // 2. render every slide (and click step) to an image, in the size of each output target
        const rendered = engine === "powerpoint" ? await renderWithPowerPoint(filePath, folder, info, sizes, progress, log, signal) : await renderWithLibreOffice(filePath, folder, info, sizes, options.render, progress, log, signal)
        if ("error" in rendered) return rendered
        throwIfAborted(signal)
        const { pages, virtualSlides, pageIndexes, mapping } = rendered

        // the real image sizes (the LibreOffice/pdf.js pages decide their own height)
        const imageSizes = sizes.map((size, i) => {
            const first = pages.find((page) => page.length)
            return (first && readPngSize(first[i])) || size
        })
        // without slide information (.ppt/.odp) the slide size is the aspect ratio of the pages
        if (!info.slides.length) info.slideSize = { width: Math.round(imageSizes[0].width * EMU_PER_PIXEL), height: Math.round(imageSizes[0].height * EMU_PER_PIXEL) }

        const stepPages: { step: number; pngs: Buffer[] }[][] = info.slides.map(() => [])
        virtualSlides.forEach((virtual, i) => {
            const pageIndex = pageIndexes[i]
            if (pageIndex !== null) stepPages[virtual.slideIndex].push({ step: virtual.step, pngs: pages[pageIndex] })
        })

        // 3. the embedded video/audio, now that the slides are rendered (a problem with the media does not stop the import)
        try {
            await extractPptxMedia(filePath, info, folder, signal, (message) => log.info(message))
        } catch (err) {
            if (isCancelledError(err)) throw err
            log.error("could not extract the media of the slides", err)
        }
        throwIfAborted(signal)

        // 4. save the images (steps that look the same are merged, unless a video starts in that step)
        log.info("saving the images")
        await removeStaleImages(folder)
        const slides: PptImagesSlide[] = []
        for (let i = 0; i < info.slides.length; i++) {
            throwIfAborted(signal)
            // the main process stays responsive while many (large) images are compared and written
            await yieldToEventLoop()

            const slide = info.slides[i]
            const slideInfo: PptxSlideInfo = { ...slide }
            delete slideInfo.animation
            const { kept, stepMap } = mergeSameSteps(stepPages[i], new Set(slide.media.map((item) => item.step || 0)))

            const steps: PptImagesStep[] = []
            for (let stepIndex = 0; stepIndex < kept.length; stepIndex++) {
                const files: string[] = []
                for (let sizeIndex = 0; sizeIndex < sizes.length; sizeIndex++) {
                    const image = path.join(folder, getSlideImageName(i, stepIndex, sizes[sizeIndex]))
                    await fs.promises.writeFile(image, kept[stepIndex].pngs[sizeIndex])
                    files.push(image)
                }
                steps.push({ image: files[targetSizeIndex[0]], images: targetSizeIndex.map((sizeIndex) => files[sizeIndex]) })
            }

            const media = slide.media.map((item) => ({ ...item, step: stepMap.get(item.step || 0) || 0 }))
            slides.push({ ...slideInfo, media, image: steps[0]?.image ?? null, steps })
        }
        log.info(`${slides.reduce((count, slide) => count + slide.steps.length, 0)} slide images saved`)

        const resultTargets: PptImagesTarget[] = targets.map((target, t) => ({ outputIds: target.outputIds, canvas: target.canvas, imageSize: imageSizes[targetSizeIndex[t]] }))
        const result: PptImagesResult = { name, filePath, hash, folder, engine, cached: false, slideSize: info.slideSize, targets: resultTargets, mapping, slides }
        log.info("writing the manifest")
        await fs.promises.writeFile(path.join(folder, MANIFEST_NAME), JSON.stringify({ version: MANIFEST_VERSION, requestSlideSize, imageSizes, ...toManifest(result, targetSizeIndex) }, null, 4))
        progress(100)
        log.info("import finished")

        return result
    } catch (err) {
        // a cancelled import leaves nothing behind (the folder of an earlier import stays); the log of a failed import is kept
        if (isCancelledError(err) && !folderExisted) {
            await log.close()
            await removeFolderQuietly(folder)
        }
        throw err
    }
}

// Tries the engines in the given order, the next one is used when an engine fails.
// The error of the last engine is returned when all of them fail. A cancelled import is not retried with another engine.
export async function convertPptxToImagesWithFallback(filePath: string, options: Omit<PptImagesOptions, "engine">, engines: PptImagesEngine[]): Promise<PptImagesResult | PptImagesError> {
    const log = options.log || new ImportLog()
    const ownLog = !options.log
    let lastError: PptImagesError = { error: "convert_failed", message: "No conversion engine available" }

    try {
        for (let i = 0; i < engines.length; i++) {
            if (options.signal?.aborted) return { error: "cancelled", message: getAbortError(options.signal).message }

            const result = await convertPptxToImages(filePath, { ...options, log, engine: engines[i] })
            if (!("error" in result) || result.error === "invalid_file" || result.error === "cancelled") return result

            lastError = result
            if (i < engines.length - 1) log.warn(`the ${engines[i]} engine failed (${result.message || result.error}), trying ${engines[i + 1]}`)
        }
    } finally {
        if (ownLog) await log.close()
    }

    return lastError
}

// The engines to try, in order: PowerPoint (exact look) when it is installed and the file is an OOXML presentation,
// LibreOffice otherwise or when PowerPoint fails. An engine that is asked for explicitly goes first.
export function getImportEngines(filePath: string, requested?: PptImagesEngine): PptImagesEngine[] {
    if (requested === "libreoffice") return ["libreoffice"]
    if (requested === "powerpoint") return ["powerpoint", "libreoffice"]

    const isPptx = [".pptx", ".pptm", ".ppsx"].includes(path.extname(filePath).toLowerCase())
    return isPptx && isPowerPointAvailable() ? ["powerpoint", "libreoffice"] : ["libreoffice"]
}

/// // RENDER /////

type Rendered = {
    // the PNGs of every page, one per image size
    pages: Buffer[][]
    // the slides + click steps the pages belong to (in order)
    virtualSlides: VirtualSlide[]
    // page index per virtual slide (null: not exported)
    pageIndexes: (number | null)[]
    mapping: PptImagesResult["mapping"]
}
type ProgressCallback = (value: number, message?: string) => void

// engine A: PowerPoint exports the slide images (hidden slides included)
async function renderWithPowerPoint(filePath: string, folder: string, info: PptxInfo, sizes: PptSize[], progress: ProgressCallback, log: ImportLog, signal?: AbortSignal): Promise<Rendered | PptImagesError> {
    if (!isPowerPointAvailable()) return { error: "convert_failed", message: "PowerPoint is not installed" }
    // without slide information (.ppt/.odp or a broken package) the pages can not be planned: use the LibreOffice engine
    if (!info.slides.length) return { error: "convert_failed", message: "The PowerPoint engine needs a readable .pptx file" }

    const virtualSlides = listVirtualSlides(info.slides)
    const exportFolder = path.join(folder, EXPORT_FOLDER)
    await fs.promises.rm(exportFolder, { recursive: true, force: true })
    await fs.promises.mkdir(exportFolder, { recursive: true })

    try {
        progress(10, "Exporting with PowerPoint...")
        log.info("exporting with PowerPoint")
        const exportPages = buildExportPages(info.slides, virtualSlides, sizes)
        await exportSlidesWithPowerPoint({
            pptxPath: filePath,
            outputFolder: exportFolder,
            pages: exportPages,
            signal,
            log: (message) => log.info(message),
            onProgress: (done, total) => progress(10 + Math.round((done / Math.max(1, total)) * 85))
        })
        throwIfAborted(signal)

        log.info("reading the exported images")
        const pages: Buffer[][] = []
        for (const page of exportPages) {
            pages.push(await Promise.all(page.outputs.map((output) => fs.promises.readFile(path.join(exportFolder, output.name)))))
            throwIfAborted(signal)
        }
        return { pages, virtualSlides, pageIndexes: pages.map((_, i) => i), mapping: "all" }
    } catch (err: any) {
        if (isCancelledError(err)) throw err
        log.error("the PowerPoint export failed", err)
        return { error: "convert_failed", message: String(err?.message || err) }
    } finally {
        await fs.promises.rm(exportFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
    }
}

// engine B: pptx (with a copy of the slide per click step) -> pdf -> png per page
async function renderWithLibreOffice(filePath: string, folder: string, info: PptxInfo, sizes: PptSize[], render: RenderPdfPages | undefined, progress: ProgressCallback, log: ImportLog, signal?: AbortSignal): Promise<Rendered | PptImagesError> {
    if (!render) return { error: "convert_failed", message: "No PDF renderer available" }

    // click steps: slides with appear/disappear animations get a copy per step
    const expandedPath = path.join(folder, EXPANDED_NAME)
    let virtualSlides: VirtualSlide[] | null = null
    try {
        log.info("creating the click steps")
        virtualSlides = await buildExpandedPptx(filePath, expandedPath, info.slides, signal)
    } catch (err) {
        virtualSlides = null
        await removeFile(expandedPath)
        if (isCancelledError(err)) throw err
        log.error("could not create the click steps of the presentation, importing without", err)
    }
    throwIfAborted(signal)
    if (!virtualSlides) virtualSlides = info.slides.map((_, slideIndex) => ({ slideIndex, step: 0 }))
    const converting = fs.existsSync(expandedPath) ? expandedPath : filePath

    // pptx -> pdf
    progress(10, "Converting with LibreOffice...")
    log.info("converting with LibreOffice")
    // LibreOffice reports nothing while it works: this keeps the import alive (the conversion has its own time limit)
    const heartbeat = setInterval(() => progress(10, "Converting with LibreOffice..."), 15000)
    let converted: { pdfPath: string } | PptImagesError
    try {
        converted = await convertToPdf(converting, folder, signal, log)
    } finally {
        clearInterval(heartbeat)
    }
    if ("error" in converted) {
        await removeFile(expandedPath)
        return converted
    }
    const pdfPath = converted.pdfPath
    progress(40)

    try {
        throwIfAborted(signal)
        // pdf -> png per page, once for every image size
        const rendersBySize: Buffer[][] = []
        for (let sizeIndex = 0; sizeIndex < sizes.length; sizeIndex++) {
            log.info(`rendering the pages (${sizes[sizeIndex].width}x${sizes[sizeIndex].height})`)
            // (a renderer that does not stop by itself is not waited for when the import is cancelled)
            const pagesOfSize = await raceAbort(
                render(pdfPath, sizes[sizeIndex], (done, total) => progress(45 + Math.round(((sizeIndex + done / Math.max(1, total)) / sizes.length) * 45)), signal),
                signal
            )
            throwIfAborted(signal)
            if (!pagesOfSize.length || (rendersBySize.length && pagesOfSize.length !== rendersBySize[0].length)) return { error: "no_pages" }
            rendersBySize.push(pagesOfSize)
        }
        const pages = rendersBySize[0].map((_, pageIndex) => rendersBySize.map((pagesOfSize) => pagesOfSize[pageIndex]))

        // no metadata (e.g. .ppt): one slide per page
        if (!info.slides.length) {
            info.slides = pages.map((_, i) => ({ slideNumber: i + 1, part: "", hidden: false, title: "", notes: "", media: [] }))
            virtualSlides = info.slides.map((_, slideIndex) => ({ slideIndex, step: 0 }))
        }

        // map pages to slide steps (hidden slides might not be exported)
        const { pages: pageIndexes, mode: mapping } = alignSlidesToPages(
            virtualSlides.map((virtual) => ({ hidden: info.slides[virtual.slideIndex].hidden })),
            pages.length
        )
        if (mapping === "sequential") log.warn(`${pages.length} pages for ${virtualSlides.length} slides/steps, mapping in order`)

        return { pages, virtualSlides, pageIndexes, mapping }
    } finally {
        // the PDF & expanded presentation are only intermediate files
        await removeFile(pdfPath)
        await removeFile(expandedPath)
    }
}

async function removeFile(filePath: string) {
    try {
        await fs.promises.rm(filePath, { force: true })
    } catch {
        // ignore
    }
}

async function removeFolderQuietly(folder: string) {
    try {
        await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
        // ignore
    }
}

// images of a previous conversion of the same file (e.g. with another resolution)
async function removeStaleImages(folder: string) {
    try {
        const files = (await fs.promises.readdir(folder)).filter((file) => /^slide-\d+(-s\d+)?(_\d+x\d+)?\.png$/.test(file))
        for (const file of files) await removeFile(path.join(folder, file))
    } catch {
        // ignore
    }
}

// steps with exactly the same image as the previous step are removed (e.g. an animation that only starts a video)
function mergeSameSteps(steps: { step: number; pngs: Buffer[] }[], mediaSteps: Set<number>) {
    const kept: { step: number; pngs: Buffer[] }[] = []
    // original step -> index in the kept steps
    const stepMap = new Map<number, number>()

    steps.forEach((entry) => {
        const previous = kept[kept.length - 1]
        if (!previous || mediaSteps.has(entry.step) || !previous.pngs.every((png, i) => png.equals(entry.pngs[i]))) kept.push(entry)
        stepMap.set(entry.step, kept.length - 1)
    })

    return { kept, stepMap }
}

async function convertToPdf(filePath: string, folder: string, signal: AbortSignal | undefined, log: ImportLog): Promise<{ pdfPath: string } | PptImagesError> {
    const pdfPath = getLibreOfficePdfOutputPath(filePath, folder)
    await removeFile(pdfPath)
    // own profile, so the conversion also works if LibreOffice is already open
    const userProfileFolder = path.join(os.tmpdir(), "freeshow-libreoffice-profile")

    // include hidden slides, so they can be imported as disabled slides (LibreOffice 7.4+)
    const first = await runLibreOffice(filePath, pdfPath, folder, { exportHiddenSlides: true, userProfileFolder, timeout: 300000, signal })
    if (first.aborted) throw getAbortError(signal!)
    if (first.ok) return { pdfPath }
    if (first.notFound) return { error: "libreoffice_missing" }
    log.warn(`LibreOffice could not convert with the hidden slides option: ${first.message}`)

    // older LibreOffice versions: plain export (hidden slides are then skipped)
    const second = await runLibreOffice(filePath, pdfPath, folder, { userProfileFolder, timeout: 300000, signal })
    if (second.aborted) throw getAbortError(signal!)
    if (second.ok) return { pdfPath }
    if (second.notFound) return { error: "libreoffice_missing" }

    return { error: "convert_failed", message: second.message || first.message }
}

/// // CACHE /////

// the manifest stores the paths relative to the import folder, so the cache keeps working when the data folder is moved.
// The images are stored per image size (not per target): the targets (outputs) are linked again at every import.
function toManifest(result: PptImagesResult, targetSizeIndex: number[]) {
    const relative = (file: string) => path.relative(result.folder, file).replace(/\\/g, "/")

    const manifest: Partial<PptImagesResult> = { ...result }
    delete manifest.folder
    delete manifest.targets
    return {
        ...manifest,
        slides: result.slides.map((slide) => {
            const slideData: Partial<PptImagesSlide> = { ...slide }
            delete slideData.image
            return {
                ...slideData,
                // the file of every image size
                steps: slide.steps.map((step) => ({ files: uniqueBySize(step.images, targetSizeIndex).map(relative) })),
                // linked (external) media stays absolute
                media: slide.media.map((media) => (media.path && !media.external ? { ...media, path: relative(media.path) } : media))
            }
        })
    }
}

// the files by image size index, from the files of the targets
function uniqueBySize(files: string[], targetSizeIndex: number[]) {
    const bySize: string[] = []
    targetSizeIndex.forEach((sizeIndex, targetIndex) => (bySize[sizeIndex] = files[targetIndex]))
    return bySize
}

function fromManifest(manifest: any, folder: string, targets: PptTarget[], targetSizeIndex: number[]): PptImagesResult {
    const resolve = (file: string) => path.resolve(folder, file)
    const imageSizes: PptSize[] = manifest.imageSizes || []

    return {
        ...manifest,
        folder,
        targets: targets.map((target, t) => ({ outputIds: target.outputIds, canvas: target.canvas, imageSize: imageSizes[targetSizeIndex[t]] })),
        slides: (manifest.slides || []).map((slide: any) => {
            const steps: PptImagesStep[] = (slide.steps || []).map((step: any) => {
                const files: string[] = (step.files || []).map(resolve)
                const images = targetSizeIndex.map((sizeIndex) => files[sizeIndex])
                return { image: images[0], images }
            })

            return {
                ...slide,
                image: steps[0]?.image ?? null,
                steps,
                media: (slide.media || []).map((media: any) => (media.path && !media.external ? { ...media, path: resolve(media.path) } : media))
            }
        })
    }
}

function readCachedResult(folder: string, targets: PptTarget[], engine: PptImagesEngine): PptImagesResult | null {
    const manifestPath = path.join(folder, MANIFEST_NAME)
    if (!fs.existsSync(manifestPath)) return null

    try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
        if (manifest.version !== MANIFEST_VERSION || manifest.engine !== engine) return null

        // the cache is valid for the image sizes the targets need (the output ids do not matter)
        const { sizes, targetSizeIndex } = getUniqueImageSizes(manifest.requestSlideSize || manifest.slideSize, targets)
        if (!Array.isArray(manifest.imageSizes) || manifest.imageSizes.length !== sizes.length) return null
        if (!manifest.slides?.every((slide: any) => (slide.steps || []).every((step: any) => step.files?.length === sizes.length))) return null

        delete manifest.version
        const result = fromManifest(manifest, folder, targets, targetSizeIndex)

        const slides = result.slides
        if (!slides.length || !slides.some((a) => a.image)) return null

        // all PNGs & extracted media must still exist
        const files = [...slides.flatMap((a) => a.steps.flatMap((step) => step.images)), ...slides.flatMap((a) => a.media.filter((m) => !m.external).map((m) => m.path))].filter(Boolean) as string[]
        if (!files.every((file) => fs.existsSync(file))) return null

        return result
    } catch {
        return null
    }
}
