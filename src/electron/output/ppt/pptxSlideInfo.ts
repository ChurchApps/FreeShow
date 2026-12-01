// Read the slide metadata needed for the image based PowerPoint import ("getrouw"):
// slide order, hidden state, title, speaker notes and embedded video/audio (with position).
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import crypto from "crypto"
import { XMLParser } from "fast-xml-parser"
import fs from "fs"
import path from "path"
import yauzl from "yauzl"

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
}

export interface PptxSlideInfo {
    slideNumber: number // 1-based, in presentation order
    part: string // e.g. "ppt/slides/slide3.xml"
    hidden: boolean
    title: string
    notes: string
    media: PptxSlideMedia[]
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
            if (mediaOutputFolder) {
                for (const item of media) {
                    if (item.external) {
                        item.path = getExternalMediaPath(item.source, filePath)
                        continue
                    }

                    const entry = zip.entries.get(item.source)
                    if (!entry) continue

                    if (!extracted.has(item.source)) {
                        const outputPath = path.join(mediaOutputFolder, path.posix.basename(item.source))
                        if (!fs.existsSync(outputPath)) await extractEntry(zip.file, entry, outputPath)
                        extracted.set(item.source, outputPath)
                    }
                    item.path = extracted.get(item.source)
                }
            }

            slides.push({ slideNumber: i + 1, part, hidden, title, notes, media })
        }

        return { slideSize, slides }
    } finally {
        zip.file.close()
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

// fit the slide inside the output resolution (keeping aspect ratio), centered
export function getSlideFrame(slideSize: { width: number; height: number }, resolution = { width: 1920, height: 1080 }) {
    const slideRatio = slideSize.width / slideSize.height
    const outputRatio = resolution.width / resolution.height

    let width = resolution.width
    let height = resolution.height
    if (slideRatio > outputRatio) height = Math.round(width / slideRatio)
    else width = Math.round(height * slideRatio)

    return { width, height, left: Math.round((resolution.width - width) / 2), top: Math.round((resolution.height - height) / 2) }
}

export function hashFile(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash("sha256")
        fs.createReadStream(filePath)
            .on("error", reject)
            .on("data", (chunk) => hash.update(chunk))
            .on("end", () => resolve(hash.digest("hex")))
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

        const name = attr(findPath(kids(shape), "p:nvPicPr", "p:cNvPr"), "name")
        media.push({ type, source: rel.target, external: rel.external, position, ...(name ? { name } : {}) })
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

function resolvePartPath(fromPart: string, target: string) {
    if (target.startsWith("/")) return target.slice(1)
    return path.posix.normalize(path.posix.join(path.posix.dirname(fromPart), target))
}

/// // XML /////

// fast-xml-parser "preserveOrder" output: [{ "tag": [children], ":@": { attributes } }, { "#text": "" }]
type XNode = Record<string, any>

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    preserveOrder: true,
    allowBooleanAttributes: true,
    ignoreDeclaration: true,
    trimValues: false,
    parseTagValue: false,
    parseAttributeValue: false
})

function parseXml(xml: string): XNode[] {
    try {
        return parser.parse(xml)
    } catch (err) {
        console.error("Could not parse PowerPoint XML", err)
        return []
    }
}

function tag(node: XNode | undefined) {
    if (!node) return ""
    return Object.keys(node).find((key) => key !== ":@") || ""
}

function kids(node: XNode | undefined): XNode[] {
    const name = tag(node)
    const value = name ? node![name] : null
    return Array.isArray(value) ? value : []
}

function attr(node: XNode | undefined, name: string): string {
    return node?.[":@"]?.[name] ?? ""
}

function childrenNamed(nodes: XNode[], name: string) {
    return nodes.filter((node) => tag(node) === name)
}

function findPath(nodes: XNode[], ...names: string[]): XNode | undefined {
    let current: XNode | undefined
    let list = nodes
    for (const name of names) {
        current = list.find((node) => tag(node) === name)
        if (!current) return undefined
        list = kids(current)
    }
    return current
}

function findDeep(nodes: XNode[], name: string): XNode | undefined {
    for (const node of nodes) {
        if (tag(node) === name) return node
        const found = findDeep(kids(node), name)
        if (found) return found
    }
    return undefined
}

function textContent(node: XNode | undefined): string {
    if (!node) return ""
    return kids(node)
        .map((child) => (child["#text"] !== undefined ? String(child["#text"]) : textContent(child)))
        .join("")
}

/// // ZIP /////

type OpenedZip = { file: yauzl.ZipFile; entries: Map<string, yauzl.Entry> }

function openZip(filePath: string): Promise<OpenedZip> {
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

function readEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry): Promise<Buffer> {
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
function extractEntry(zipfile: yauzl.ZipFile, entry: yauzl.Entry, outputPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
        zipfile.openReadStream(entry, (err, stream) => {
            if (err || !stream) return reject(err || new Error("Could not read zip entry"))
            const tempPath = `${outputPath}.part`
            const writeStream = fs.createWriteStream(tempPath)
            stream.on("error", reject)
            writeStream.on("error", reject)
            writeStream.on("finish", () => {
                fs.renameSync(tempPath, outputPath)
                resolve()
            })
            stream.pipe(writeStream)
        })
    })
}
