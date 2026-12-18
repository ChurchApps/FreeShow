// Read the slide metadata needed for the image based PowerPoint import ("presentation"):
// slide order, hidden state, title, speaker notes and embedded video/audio (with position).
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import crypto from "crypto"
import fs from "fs"
import path from "path"
import yauzl from "yauzl"
import { getAbortError, throwIfAborted } from "./importControl"
import { readSlideAnimation, type PptxSlideAnimation } from "./pptxAnimation"
import { attr, childrenNamed, findDeep, findPath, kids, parseXml, tag, textContent, type XNode } from "./pptxXml"

export type PptxMediaType = "video" | "audio"

export interface PptxSlideMedia {
    type: PptxMediaType
    // part name inside the package (e.g. "ppt/media/media1.mp4"), or the external URL/path when linked
    source: string
    external: boolean
    // absolute file path of the extracted media (or the linked path for external media)
    path?: string
    // shape position relative to the slide (0-1)
    position: { left: number; top: number; width: number; height: number }
    name?: string
    // shape id (p:cNvPr id), used to link animation commands to the media
    shapeId?: string
    // click step (0-based) in which the media starts playing (0: automatically when the slide is shown)
    step?: number
}

export interface PptxSlideInfo {
    slideNumber: number // 1-based, in presentation order
    part: string // e.g. "ppt/slides/slide3.xml"
    hidden: boolean
    title: string
    notes: string
    media: PptxSlideMedia[]
    // click animation steps (only used while converting, not stored in the import manifest)
    animation?: PptxSlideAnimation
}

export interface PptxInfo {
    // slide size in EMU (p:sldSz)
    slideSize: { width: number; height: number }
    slides: PptxSlideInfo[]
}

const REL_SLIDE = "/relationships/slide"
const REL_NOTES = "/relationships/notesSlide"
const REL_VIDEO = "/relationships/video"
const REL_AUDIO = "/relationships/audio"
const REL_MEDIA = "/relationships/media" // (Office 2010+ "p14:media" embed)

// default PowerPoint 16:9 size
const DEFAULT_SLIDE_SIZE = { width: 12192000, height: 6858000 }

/// // PUBLIC /////

// mediaOutputFolder: when set, embedded media referenced by slides is extracted into this folder
export async function readPptxInfo(filePath: string, mediaOutputFolder?: string): Promise<PptxInfo> {
    const zip = await openZip(filePath)

    try {
        const readXml = async (part: string) => {
            const entry = zip.entries.get(part)
            if (!entry) return []
            return parseXml((await readEntry(zip.file, entry)).toString("utf8"))
        }

        const presentationPart = "ppt/presentation.xml"
        const presentation = await readXml(presentationPart)
        const presentationRels = await readRels(readXml, presentationPart)

        const pres = findPath(presentation, "p:presentation")
        const sldSz = findPath(kids(pres), "p:sldSz")
        const slideSize = { width: Number(attr(sldSz, "cx")) || DEFAULT_SLIDE_SIZE.width, height: Number(attr(sldSz, "cy")) || DEFAULT_SLIDE_SIZE.height }

        // slide order is defined by p:sldIdLst (not by the slideN.xml file numbering)
        const slideIds = childrenNamed(kids(findPath(kids(pres), "p:sldIdLst")), "p:sldId")
        const slideParts = slideIds
            .map((sldId) => presentationRels.get(attr(sldId, "r:id")))
            .filter((rel): rel is Relationship => !!rel && rel.type.endsWith(REL_SLIDE))
            .map((rel) => rel.target)

        const slides: PptxSlideInfo[] = []
        const extracted = new Map<string, string>()

        for (let i = 0; i < slideParts.length; i++) {
            const part = slideParts[i]
            const slideXml = await readXml(part)
            const rels = await readRels(readXml, part)

            const sld = findPath(slideXml, "p:sld")
            const showAttr = attr(sld, "show")
            const hidden = showAttr === "0" || showAttr === "false"

            const spTree = findPath(kids(sld), "p:cSld", "p:spTree")
            const title = getPlaceholderText(spTree, ["title", "ctrTitle"], " ")

            // speaker notes
            let notes = ""
            const notesRel = [...rels.values()].find((rel) => rel.type.endsWith(REL_NOTES))
            if (notesRel) {
                const notesXml = await readXml(notesRel.target)
                const notesTree = findPath(notesXml, "p:notes", "p:cSld", "p:spTree")
                notes = getPlaceholderText(notesTree, ["body"], "\n")
            }

            // embedded video/audio
            const media = getSlideMedia(spTree, rels, slideSize)
            if (mediaOutputFolder) await resolveMediaPaths(zip, media, filePath, mediaOutputFolder, extracted)

            // click steps (appear/disappear effects) & the step in which media starts
            const animation = readSlideAnimation(sld)
            media.forEach((item) => {
                item.step = Math.min((item.shapeId && animation.mediaSteps[item.shapeId]) || 0, animation.stepCount - 1)
            })

            slides.push({ slideNumber: i + 1, part, hidden, title, notes, media, animation })
        }

        return { slideSize, slides }
    } finally {
        zip.file.close()
    }
}

// Extracts the embedded video/audio of the slides into the folder (and sets the media paths; linked media keeps its own path).
// Large videos are streamed to disk, one by one. Already extracted files (same size) are reused.
export async function extractPptxMedia(filePath: string, info: PptxInfo, mediaOutputFolder: string, signal?: AbortSignal, log?: (message: string) => void): Promise<void> {
    if (!info.slides.some((slide) => slide.media.length)) return

    const zip = await openZip(filePath)
    try {
        const extracted = new Map<string, string>()
        for (const slide of info.slides) {
            throwIfAborted(signal)
            await resolveMediaPaths(zip, slide.media, filePath, mediaOutputFolder, extracted, signal, log)
        }
    } finally {
        zip.file.close()
    }
}

async function resolveMediaPaths(zip: OpenedZip, media: PptxSlideMedia[], pptxPath: string, outputFolder: string, extracted: Map<string, string>, signal?: AbortSignal, log?: (message: string) => void) {
    for (const item of media) {
        if (item.external) {
            item.path = getExternalMediaPath(item.source, pptxPath)
            continue
        }

        const entry = zip.entries.get(item.source)
        if (!entry) continue

        if (!extracted.has(item.source)) {
            const outputPath = path.join(outputFolder, path.posix.basename(item.source))
            const existing = await fs.promises.stat(outputPath).catch(() => null)
            // a half written file is never left at this path (it is written as .part first), but check the size anyway
            if (!existing || existing.size !== entry.uncompressedSize) {
                log?.(`extracting media ${item.source} (${Math.round(entry.uncompressedSize / 1024 / 1024)} MB)`)
                await extractEntry(zip.file, entry, outputPath, signal)
                log?.(`extracted media ${item.source}`)
            }
            extracted.set(item.source, outputPath)
        }
        item.path = extracted.get(item.source)
    }
}

// LibreOffice does not export hidden slides by default; when exporting with "ExportHiddenSlides" it does.
// Returns the PDF page index (0-based) for each slide, or null if the slide has no page.
export function alignSlidesToPages(slides: { hidden: boolean }[], pageCount: number): { pages: (number | null)[]; mode: "all" | "visible" | "sequential" } {
    if (pageCount === slides.length) return { pages: slides.map((_, i) => i), mode: "all" }

    const visibleCount = slides.filter((a) => !a.hidden).length
    if (pageCount === visibleCount) {
        let page = 0
        return { pages: slides.map((slide) => (slide.hidden ? null : page++)), mode: "visible" }
    }

    // unexpected page count: map in order as good as possible
    return { pages: slides.map((_, i) => (i < pageCount ? i : null)), mode: "sequential" }
}

export function hashFile(filePath: string, signal?: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(getAbortError(signal))

        const hash = crypto.createHash("sha256")
        const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 })
        const onAbort = () => {
            stream.destroy()
            reject(getAbortError(signal!))
        }
        signal?.addEventListener("abort", onAbort, { once: true })

        stream
            .on("error", (err) => {
                signal?.removeEventListener("abort", onAbort)
                reject(err)
            })
            .on("data", (chunk) => hash.update(chunk))
            .on("end", () => {
                signal?.removeEventListener("abort", onAbort)
                resolve(hash.digest("hex"))
            })
    })
}

// count pages in a PDF without a PDF library (works for LibreOffice output)
export function countPdfPages(pdfPath: string): number {
    const content = fs.readFileSync(pdfPath).toString("latin1")
    return (content.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length
}

/// // SLIDE CONTENT /////

// text of the placeholder(s) of the given type(s), paragraphs joined with the separator
function getPlaceholderText(spTree: XNode | undefined, types: string[], separator: string) {
    const texts: string[] = []

    walkShapes(kids(spTree), (shape) => {
        if (tag(shape) !== "p:sp") return
        const ph = findPath(kids(shape), "p:nvSpPr", "p:nvPr", "p:ph")
        if (!ph) return
        // placeholder without type is "body" (obj)
        const type = attr(ph, "type") || "body"
        if (!types.includes(type)) return

        const txBody = findPath(kids(shape), "p:txBody")
        const paragraphs = childrenNamed(kids(txBody), "a:p").map(getParagraphText)
        const text = paragraphs.join(separator).trim()
        if (text) texts.push(text)
    })

    return texts.join(separator)
}

function getParagraphText(paragraph: XNode) {
    let text = ""
    kids(paragraph).forEach((node) => {
        const name = tag(node)
        if (name === "a:r" || name === "a:fld") text += textContent(findPath(kids(node), "a:t"))
        else if (name === "a:br") text += "\n"
    })
    return text
}

function getSlideMedia(spTree: XNode | undefined, rels: Map<string, Relationship>, slideSize: { width: number; height: number }) {
    const media: PptxSlideMedia[] = []

    walkShapes(kids(spTree), (shape, transform) => {
        if (tag(shape) !== "p:pic") return

        const nvPr = findPath(kids(shape), "p:nvPicPr", "p:nvPr")
        const videoFile = findPath(kids(nvPr), "a:videoFile")
        const audioFile = findPath(kids(nvPr), "a:audioFile")
        if (!videoFile && !audioFile) return
        const type: PptxMediaType = videoFile ? "video" : "audio"

        // prefer the embedded media (p14:media r:embed), fallback to the a:videoFile/a:audioFile link
        let rel: Relationship | undefined
        const p14Media = findDeep(kids(nvPr), "p14:media")
        if (p14Media) rel = rels.get(attr(p14Media, "r:embed")) || rels.get(attr(p14Media, "r:link"))
        if (!rel) rel = rels.get(attr(videoFile || audioFile, "r:link")) || rels.get(attr(videoFile || audioFile, "r:embed"))
        if (!rel || !(rel.type.endsWith(REL_VIDEO) || rel.type.endsWith(REL_AUDIO) || rel.type.endsWith(REL_MEDIA))) return

        const xfrm = findPath(kids(shape), "p:spPr", "a:xfrm")
        const box = transform(getXfrmBox(xfrm))
        const position = {
            left: box.x / slideSize.width,
            top: box.y / slideSize.height,
            width: box.cx / slideSize.width,
            height: box.cy / slideSize.height
        }

        const cNvPr = findPath(kids(shape), "p:nvPicPr", "p:cNvPr")
        const name = attr(cNvPr, "name")
        const shapeId = attr(cNvPr, "id")
        media.push({ type, source: rel.target, external: rel.external, position, ...(name ? { name } : {}), ...(shapeId ? { shapeId } : {}) })
    })

    return media
}

type Box = { x: number; y: number; cx: number; cy: number }
function getXfrmBox(xfrm: XNode | undefined): Box {
    const off = findPath(kids(xfrm), "a:off")
    const ext = findPath(kids(xfrm), "a:ext")
    return { x: Number(attr(off, "x")) || 0, y: Number(attr(off, "y")) || 0, cx: Number(attr(ext, "cx")) || 0, cy: Number(attr(ext, "cy")) || 0 }
}

// walk all shapes (also inside groups), with the transform from group child space to slide space
function walkShapes(nodes: XNode[], callback: (shape: XNode, toSlide: (box: Box) => Box) => void, transform: (box: Box) => Box = (box) => box) {
    nodes.forEach((node) => {
        const name = tag(node)
        if (name === "p:grpSp") {
            const xfrm = findPath(kids(node), "p:grpSpPr", "a:xfrm")
            const box = getXfrmBox(xfrm)
            const chOff = findPath(kids(xfrm), "a:chOff")
            const chExt = findPath(kids(xfrm), "a:chExt")
            const ch = { x: Number(attr(chOff, "x")) || 0, y: Number(attr(chOff, "y")) || 0, cx: Number(attr(chExt, "cx")) || box.cx, cy: Number(attr(chExt, "cy")) || box.cy }
            const scaleX = ch.cx ? box.cx / ch.cx : 1
            const scaleY = ch.cy ? box.cy / ch.cy : 1

            const groupTransform = (b: Box) => transform({ x: box.x + (b.x - ch.x) * scaleX, y: box.y + (b.y - ch.y) * scaleY, cx: b.cx * scaleX, cy: b.cy * scaleY })
            walkShapes(kids(node), callback, groupTransform)
            return
        }

        // content of p:AlternateContent (prefer mc:Choice)
        if (name === "mc:AlternateContent") {
            const choice = findPath(kids(node), "mc:Choice") || findPath(kids(node), "mc:Fallback")
            walkShapes(kids(choice), callback, transform)
            return
        }

        callback(node, transform)
    })
}

function getExternalMediaPath(source: string, pptxPath: string) {
    if (/^https?:\/\//i.test(source)) return source

    let filePath = source
    if (/^file:/i.test(filePath)) {
        try {
            filePath = decodeURIComponent(new URL(filePath).pathname)
            if (/^\/[a-zA-Z]:\//.test(filePath)) filePath = filePath.slice(1)
        } catch {
            // keep as is
        }
    }
    if (!path.isAbsolute(filePath)) filePath = path.resolve(path.dirname(pptxPath), filePath)
    return filePath
}

/// // RELATIONSHIPS /////

type Relationship = { type: string; target: string; external: boolean }

async function readRels(readXml: (partName: string) => Promise<XNode[]>, part: string) {
    const relsPart = path.posix.join(path.posix.dirname(part), "_rels", `${path.posix.basename(part)}.rels`)
    const xml = await readXml(relsPart)

    const rels = new Map<string, Relationship>()
    childrenNamed(kids(findPath(xml, "Relationships")), "Relationship").forEach((rel) => {
        const id = attr(rel, "Id")
        const target = attr(rel, "Target") || ""
        const external = attr(rel, "TargetMode") === "External"
        if (!id) return

        rels.set(id, { type: attr(rel, "Type") || "", target: external ? target : resolvePartPath(part, target), external })
    })

    return rels
}

export function resolvePartPath(fromPart: string, target: string) {
    if (target.startsWith("/")) return target.slice(1)
    return path.posix.normalize(path.posix.join(path.posix.dirname(fromPart), target))
}

/// // ZIP /////

export type OpenedZip = { file: yauzl.ZipFile; entries: Map<string, yauzl.Entry> }

export function openZip(filePath: string): Promise<OpenedZip> {
    return new Promise((resolve, reject) => {
        yauzl.open(filePath, { lazyEntries: true, autoClose: false }, (err, zipfile) => {
            if (err || !zipfile) return reject(err || new Error("Invalid or unsupported zip format"))

            const entries = new Map<string, yauzl.Entry>()
            zipfile.on("entry", (entry: yauzl.Entry) => {
                if (!entry.fileName.endsWith("/")) entries.set(entry.fileName.replace(/\\/g, "/"), entry)
                zipfile.readEntry()
            })
            zipfile.on("end", () => resolve({ file: zipfile, entries }))
            zipfile.on("error", reject)
            zipfile.readEntry()
        })
    })
}

export function readEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        zipfile.openReadStream(entry, (err, stream) => {
            if (err || !stream) return reject(err || new Error("Could not read zip entry"))
            const chunks: Buffer[] = []
            stream.on("data", (chunk: Buffer) => chunks.push(chunk))
            stream.on("end", () => resolve(Buffer.concat(chunks)))
            stream.on("error", reject)
        })
    })
}

// stream to disk (videos can be large)
export function extractEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry, outputPath: string, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(getAbortError(signal))

        zipfile.openReadStream(entry, (err, stream) => {
            if (err || !stream) return reject(err || new Error("Could not read zip entry"))
            const tempPath = `${outputPath}.part`
            const writeStream = fs.createWriteStream(tempPath)

            const removePart = () => fs.rm(tempPath, { force: true }, () => undefined)
            const fail = (error: Error) => {
                signal?.removeEventListener("abort", onAbort)
                stream.destroy()
                writeStream.destroy()
                removePart()
                reject(error)
            }
            const onAbort = () => fail(getAbortError(signal!))
            signal?.addEventListener("abort", onAbort, { once: true })

            stream.on("error", fail)
            writeStream.on("error", fail)
            writeStream.on("finish", () => {
                signal?.removeEventListener("abort", onAbort)
                // async: a big file is not blocking the main thread
                fs.rename(tempPath, outputPath, (renameError) => (renameError ? fail(renameError) : resolve()))
            })
            stream.pipe(writeStream)
        })
    })
}
