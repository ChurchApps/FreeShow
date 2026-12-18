// Build an "expanded" copy of a pptx for the LibreOffice engine: every slide with click animation steps is
// replaced by one slide per step (without animations, later elements removed), so every step can be rendered.
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import fs from "fs"
import path from "path"
import yazl from "yazl"
import { getAbortError, throwIfAborted } from "./importControl"
import type { PptxSlideAnimation, PptxStepState } from "./pptxAnimation"
import { openZip, readEntry, resolvePartPath } from "./pptxSlideInfo"
import { attr, buildXml, childrenNamed, findPath, getShapeId, kids, parseXml, tag, type XNode } from "./pptxXml"

export interface VirtualSlide {
    slideIndex: number // index in the given slides list
    step: number // 0-based click step
}

const SLIDE_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
const REL_SLIDE_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide"
const REL_NOTES = "/relationships/notesSlide"
const SHAPE_TAGS = new Set(["p:sp", "p:pic", "p:graphicFrame", "p:grpSp", "p:cxnSp"])
// already compressed: use the fastest deflate level (LibreOffice does not accept "stored" entries written with a data descriptor)
const PRECOMPRESSED = /\.(png|jpe?g|gif|mp4|m4v|mov|wmv|avi|mpe?g|mp3|m4a|wav|wma|webm|zip)$/i

// The slides and all of their click steps, in presentation order (same order as in the expanded file).
export function listVirtualSlides(slides: { animation?: PptxSlideAnimation }[]): VirtualSlide[] {
    return slides.flatMap((slide, slideIndex) => Array.from({ length: Math.max(1, slide.animation?.stepCount || 1) }, (_, step) => ({ slideIndex, step })))
}

// Returns the list of "virtual slides" (the slides and their steps, in order) the expanded file contains,
// or null (and no file is written) if no slide has more than one step.
export async function buildExpandedPptx(srcPath: string, destPath: string, slides: { part: string; animation?: PptxSlideAnimation }[], signal?: AbortSignal): Promise<VirtualSlide[] | null> {
    if (!slides.some((slide) => (slide.animation?.stepCount || 1) > 1)) return null
    throwIfAborted(signal)

    const zip = await openZip(srcPath)
    try {
        const readXml = async (name: string) => {
            const entry = zip.entries.get(name)
            return entry ? parseXml((await readEntry(zip.file, entry)).toString("utf8")) : []
        }

        const contentTypes = await readXml("[Content_Types].xml")
        const presentation = await readXml("ppt/presentation.xml")
        const presentationRels = await readXml("ppt/_rels/presentation.xml.rels")

        const typesRoot = findPath(contentTypes, "Types")
        const presRoot = findPath(presentation, "p:presentation")
        const sldIdList = findPath(kids(presRoot), "p:sldIdLst")
        const relsRoot = findPath(presentationRels, "Relationships")
        if (!typesRoot || !sldIdList || !relsRoot) throw new Error("Invalid presentation package")

        // part name -> relationship id (for the slide order)
        const partOfRelId = new Map<string, string>()
        childrenNamed(kids(relsRoot), "Relationship").forEach((rel) => partOfRelId.set(attr(rel, "Id"), resolvePartPath("ppt/presentation.xml", attr(rel, "Target"))))

        const replacements = new Map<string, Buffer>()
        const additions: { name: string; data: Buffer }[] = []

        let nextSlideNumber = Math.max(0, ...[...zip.entries.keys()].map((name) => Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1]) || 0)) + 1
        let nextSlideId = Math.max(255, ...childrenNamed(kids(sldIdList), "p:sldId").map((node) => Number(attr(node, "id")) || 0)) + 1
        let nextRelNumber = 1

        // new slide ids (rel id + slide id), per original part
        const extraSlideIds = new Map<string, { relId: string; id: number }[]>()
        const virtual: VirtualSlide[] = []

        for (let slideIndex = 0; slideIndex < slides.length; slideIndex++) {
            const { part, animation } = slides[slideIndex]
            const stepCount = animation?.stepCount || 1
            virtual.push({ slideIndex, step: 0 })
            if (stepCount <= 1 || !animation) continue

            const slideXml = await readXml(part)
            const relsName = getRelsName(part)
            const slideRels = await readXml(relsName)

            for (let step = 0; step < stepCount; step++) {
                const nodes = structuredClone(slideXml)
                applyStep(nodes, animation.steps[step])
                const data = Buffer.from(buildXml(nodes), "utf8")

                if (step === 0) {
                    replacements.set(part, data)
                    continue
                }

                // new slide part: copy of the slide (without notes, those belong to the original slide)
                const newPart = `ppt/slides/slide${nextSlideNumber++}.xml`
                additions.push({ name: newPart, data })

                if (slideRels.length) {
                    const relsClone = structuredClone(slideRels)
                    const root = findPath(relsClone, "Relationships")
                    if (root) root.Relationships = kids(root).filter((rel) => !attr(rel, "Type").endsWith(REL_NOTES))
                    additions.push({ name: getRelsName(newPart), data: Buffer.from(buildXml(relsClone), "utf8") })
                }

                typesRoot.Types.push({ Override: [], ":@": { PartName: `/${newPart}`, ContentType: SLIDE_CONTENT_TYPE } })

                const relId = `rIdFsStep${nextRelNumber++}`
                relsRoot.Relationships.push({ Relationship: [], ":@": { Id: relId, Type: REL_SLIDE_TYPE, Target: path.posix.relative("ppt", newPart) } })

                const slideId = nextSlideId++
                extraSlideIds.set(part, [...(extraSlideIds.get(part) || []), { relId, id: slideId }])
                virtual.push({ slideIndex, step })
            }
        }

        // add the new slides right after the original slide, in presentation order
        sldIdList["p:sldIdLst"] = kids(sldIdList).flatMap((node) => {
            const extra = extraSlideIds.get(partOfRelId.get(attr(node, "r:id")) || "") || []
            return [node, ...extra.map(({ relId, id }) => ({ "p:sldId": [], ":@": { id: String(id), "r:id": relId } }))]
        })

        replacements.set("[Content_Types].xml", Buffer.from(buildXml(contentTypes), "utf8"))
        replacements.set("ppt/presentation.xml", Buffer.from(buildXml(presentation), "utf8"))
        replacements.set("ppt/_rels/presentation.xml.rels", Buffer.from(buildXml(presentationRels), "utf8"))

        await writeZip(zip, replacements, additions, destPath, signal)
        return virtual
    } finally {
        zip.file.close()
    }
}

function writeZip(zip: Awaited<ReturnType<typeof openZip>>, replacements: Map<string, Buffer>, additions: { name: string; data: Buffer }[], destPath: string, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const output = new yazl.ZipFile()
        const writeStream = fs.createWriteStream(destPath)

        // a big presentation (hundreds of MB) can be cancelled while it is copied
        const onAbort = () => fail(getAbortError(signal!))
        const fail = (err: unknown) => {
            signal?.removeEventListener("abort", onAbort)
            writeStream.destroy()
            reject(err)
        }
        signal?.addEventListener("abort", onAbort, { once: true })
        output.on("error", fail)
        writeStream.on("error", fail)
        writeStream.on("close", () => {
            signal?.removeEventListener("abort", onAbort)
            resolve()
        })
        output.outputStream.pipe(writeStream)

        // keep the original entry order, all other entries are copied unchanged
        zip.entries.forEach((entry, name) => {
            const replacement = replacements.get(name)
            if (replacement) {
                output.addBuffer(replacement, name)
                return
            }

            output.addReadStreamLazy(name, { compress: true, compressionLevel: PRECOMPRESSED.test(name) ? 1 : 6, size: entry.uncompressedSize, mtime: entry.getLastModDate() }, (cb) => (signal?.aborted ? cb(getAbortError(signal), undefined as any) : zip.file.openReadStream(entry, cb)))
        })
        additions.forEach(({ name, data }) => output.addBuffer(data, name))

        output.end()
    })
}

function getRelsName(part: string) {
    return path.posix.join(path.posix.dirname(part), "_rels", `${path.posix.basename(part)}.rels`)
}

/// // SLIDE STEP /////

// remove the animations & everything that is not visible yet (or anymore) in this step
function applyStep(nodes: XNode[], state: PptxStepState) {
    const sld = findPath(nodes, "p:sld")
    if (!sld) return

    sld["p:sld"] = kids(sld).filter((node) => tag(node) !== "p:timing")

    const spTree = findPath(kids(sld), "p:cSld", "p:spTree")
    if (!spTree) return

    const hiddenShapes = new Set(state.hiddenShapes)
    const hiddenParagraphs = new Map(state.hiddenParagraphs.map(({ shapeId, indexes }) => [shapeId, new Set(indexes)]))
    spTree["p:spTree"] = filterShapes(kids(spTree), hiddenShapes, hiddenParagraphs)
}

function filterShapes(nodes: XNode[], hiddenShapes: Set<string>, hiddenParagraphs: Map<string, Set<number>>): XNode[] {
    const result: XNode[] = []

    nodes.forEach((node) => {
        const name = tag(node)

        if (SHAPE_TAGS.has(name)) {
            const id = getShapeId(node)
            if (hiddenShapes.has(id)) return

            if (name === "p:sp" && hiddenParagraphs.has(id)) blankParagraphs(node, hiddenParagraphs.get(id)!)
            if (name === "p:grpSp") node[name] = filterShapes(kids(node), hiddenShapes, hiddenParagraphs)
        } else if (name === "mc:AlternateContent") {
            kids(node).forEach((choice) => {
                choice[tag(choice)] = filterShapes(kids(choice), hiddenShapes, hiddenParagraphs)
            })
        }

        result.push(node)
    })

    return result
}

// Hidden paragraphs are emptied, not removed: they keep their line height, so the visible paragraphs stay where
// they are in PowerPoint (also for vertically centered text, and bullets are not drawn for empty paragraphs).
function blankParagraphs(shape: XNode, indexes: Set<number>) {
    const txBody = findPath(kids(shape), "p:txBody")
    if (!txBody) return

    let index = 0
    kids(txBody).forEach((paragraph) => {
        if (tag(paragraph) !== "a:p") return
        if (!indexes.has(index++)) return

        const content = kids(paragraph)
        const pPr = content.find((node) => tag(node) === "a:pPr")

        // text size of the paragraph (end paragraph properties, or the properties of the first run)
        let endProps = content.find((node) => tag(node) === "a:endParaRPr")
        if (!endProps) {
            const run = content.find((node) => (tag(node) === "a:r" || tag(node) === "a:fld") && findPath(kids(node), "a:rPr"))
            const runProps = run ? findPath(kids(run), "a:rPr") : undefined
            if (runProps) endProps = { "a:endParaRPr": runProps["a:rPr"], ":@": { ...runProps[":@"] } }
        }

        paragraph["a:p"] = [...(pPr ? [pPr] : []), ...(endProps ? [endProps] : [])]
    })
}
