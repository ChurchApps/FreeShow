import fs from "fs"
import os from "os"
import path from "path"
import yazl from "yazl"
import { afterAll, describe, expect, it } from "vitest"
import { readSlideAnimation } from "./pptxAnimation"
import { openZip, readEntry, readPptxInfo } from "./pptxSlideInfo"
import { buildExpandedPptx } from "./pptxSteps"
import { buildXml, findPath, kids, parseXml } from "./pptxXml"

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "freeshow-pptx-steps-"))
afterAll(() => fs.rmSync(tempRoot, { recursive: true, force: true }))

/// // SYNTHETIC PACKAGE /////

let counter = 100
const id = () => ++counter

const effect = (presetClass: string, shapeId: string, paragraphs?: string) => {
    const [st, end] = paragraphs ? paragraphs.split("-") : []
    const range = paragraphs ? `<p:txEl><p:pRg st="${st}" end="${end ?? st}"/></p:txEl>` : ""
    return `<p:par><p:cTn id="${id()}" presetID="1" presetClass="${presetClass}" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="${id()}" dur="1" fill="hold"/><p:tgtEl><p:spTgt spid="${shapeId}">${range}</p:spTgt></p:tgtEl></p:cBhvr><p:to><p:strVal val="${presetClass === "entr" ? "visible" : "hidden"}"/></p:to></p:set></p:childTnLst></p:cTn></p:par>`
}
const playCommand = (shapeId: string) => `<p:par><p:cTn id="${id()}" presetClass="mediacall" fill="hold" nodeType="clickEffect"><p:childTnLst><p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${id()}" dur="500"/><p:tgtEl><p:spTgt spid="${shapeId}"/></p:tgtEl></p:cBhvr></p:cmd></p:childTnLst></p:cTn></p:par>`
const click = (inner: string, auto = false) => `<p:par><p:cTn id="${id()}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${auto ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : ""}</p:stCondLst><p:childTnLst><p:par><p:cTn id="${id()}" fill="hold"><p:childTnLst>${inner}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`
const timing = (pars: string) => `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${pars}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const shape = (shapeId: string, name: string, paragraphs: string[]) => `<p:sp><p:nvSpPr><p:cNvPr id="${shapeId}" name="${name}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p>${paragraphs.map((text) => `<a:r><a:rPr sz="2800"/><a:t>${text}</a:t></a:r>`).join("</a:p><a:p>")}</a:p></p:txBody></p:sp>`
const video = `<p:pic><p:nvPicPr><p:cNvPr id="9" name="Video"/><p:cNvPicPr/><p:nvPr><a:videoFile r:link="rId10"/></p:nvPr></p:nvPicPr><p:blipFill/><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr></p:pic>`
const slide = (shapes: string, extra = "", attrs = "") => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld ${NS}${attrs}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld>${extra}</p:sld>`
const rels = (...items: [string, string, string][]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([rid, type, target]) => `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("")}</Relationships>`

function createPptx(fileName: string) {
    const files: Record<string, string> = {
        "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`,
        "ppt/presentation.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="300" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
        "ppt/_rels/presentation.xml.rels": rels(["rId1", "slide", "slides/slide1.xml"], ["rId2", "slide", "slides/slide2.xml"]),
        // slide 1 (hidden): title, a list with a paragraph build, a shape that appears and a video that starts on click
        "ppt/slides/slide1.xml": slide(shape("2", "Title", ["Title &amp; more"]) + shape("3", "List", ["one", "two", "three"]) + shape("4", "Later", ["later"]) + video, timing(click(effect("entr", "3", "1-1")) + click(playCommand("9") + effect("entr", "4")) + click(effect("entr", "3", "2-2") + effect("exit", "2"))), ' show="0"'),
        "ppt/slides/_rels/slide1.xml.rels": rels(["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "notesSlide", "../notesSlides/notesSlide1.xml"], ["rId10", "video", "../media/clip.mp4"]),
        "ppt/slides/slide2.xml": slide(shape("2", "Plain", ["plain"])),
        "ppt/media/clip.mp4": "not a video"
    }

    const zipPath = path.join(tempRoot, fileName)
    return new Promise<string>((resolve) => {
        const zip = new yazl.ZipFile()
        Object.entries(files).forEach(([name, content]) => zip.addBuffer(Buffer.from(content, "utf8"), name))
        zip.end()
        zip.outputStream.pipe(fs.createWriteStream(zipPath)).on("close", () => resolve(zipPath))
    })
}

async function readParts(zipPath: string) {
    const zip = await openZip(zipPath)
    try {
        const parts = new Map<string, string>()
        for (const [name, entry] of zip.entries) parts.set(name, (await readEntry(zip.file, entry)).toString("utf8"))
        return parts
    } finally {
        zip.file.close()
    }
}

/// // TESTS /////

describe("readSlideAnimation", () => {
    it("reads click steps, auto start effects and paragraph builds", () => {
        const sld = findPath(
            parseXml(
                slide(
                    "",
                    timing(
                        click(effect("entr", "5"), true) + // starts automatically: visible in the first state
                            click(effect("entr", "6", "0-1")) +
                            click(effect("exit", "7") + effect("entr", "8"))
                    )
                )
            ),
            "p:sld"
        )

        const animation = readSlideAnimation(sld)
        expect(animation.stepCount).toBe(3)
        // shape 5 is shown by the automatic effect, 6 appears with the first click, 7 disappears with the second click
        expect(animation.steps[0]).toEqual({ hiddenShapes: ["8"], hiddenParagraphs: [{ shapeId: "6", indexes: [0, 1] }] })
        expect(animation.steps[1]).toEqual({ hiddenShapes: ["8"], hiddenParagraphs: [] })
        expect(animation.steps[2]).toEqual({ hiddenShapes: ["7"], hiddenParagraphs: [] })
    })

    it("a slide without animation has one step", () => {
        const animation = readSlideAnimation(findPath(parseXml(slide("")), "p:sld"))
        expect(animation.stepCount).toBe(1)
        expect(animation.steps).toEqual([{ hiddenShapes: [], hiddenParagraphs: [] }])
    })
})

describe("XML round trip", () => {
    it("keeps text, entities, namespaces and attributes", () => {
        const xml = slide(shape("2", "Title", ["Fish &amp; &lt;chips&gt;  "]), "", ' show="0"')
        const output = buildXml(parseXml(xml))
        expect(output).toBe(xml.replace(/\/>/g, "/>"))
    })
})

describe("buildExpandedPptx", () => {
    it("creates one slide per click step and finds the media start step", async () => {
        const source = await createPptx("animated.pptx")
        const info = await readPptxInfo(source, tempRoot)

        expect(info.slides).toHaveLength(2)
        expect(info.slides[0].hidden).toBe(true)
        expect(info.slides[0].animation?.stepCount).toBe(4)
        expect(info.slides[0].media[0]).toMatchObject({ shapeId: "9", step: 2 })
        expect(info.slides[1].animation?.stepCount).toBe(1)

        const output = path.join(tempRoot, "expanded.pptx")
        const virtual = await buildExpandedPptx(source, output, info.slides)
        expect(virtual).toEqual([
            { slideIndex: 0, step: 0 },
            { slideIndex: 0, step: 1 },
            { slideIndex: 0, step: 2 },
            { slideIndex: 0, step: 3 },
            { slideIndex: 1, step: 0 }
        ])

        const parts = await readParts(output)

        // slide order: the steps follow their slide
        const presentation = parseXml(parts.get("ppt/presentation.xml")!)
        const sldIds = kids(findPath(kids(findPath(presentation, "p:presentation")), "p:sldIdLst")).map((node) => node[":@"])
        expect(sldIds.map((node) => node["r:id"])).toEqual(["rId1", "rIdFsStep1", "rIdFsStep2", "rIdFsStep3", "rId2"])
        expect(new Set(sldIds.map((node) => node.id)).size).toBe(5)

        // new slides are registered in the package, without the notes relationship
        const types = parts.get("[Content_Types].xml")!
        for (const n of [3, 4, 5]) expect(types).toContain(`PartName="/ppt/slides/slide${n}.xml"`)
        expect(parts.get("ppt/_rels/presentation.xml.rels")).toContain('Target="slides/slide3.xml"')
        expect(parts.get("ppt/slides/_rels/slide3.xml.rels")).toContain("slideLayout1.xml")
        expect(parts.get("ppt/slides/_rels/slide3.xml.rels")).toContain("clip.mp4")
        expect(parts.get("ppt/slides/_rels/slide3.xml.rels")).not.toContain("notesSlide")
        expect(parts.get("ppt/slides/_rels/slide1.xml.rels")).toContain("notesSlide")
        // other parts are copied as they are
        expect(parts.get("ppt/media/clip.mp4")).toBe("not a video")

        const [step0, step1, step2, step3] = ["ppt/slides/slide1.xml", "ppt/slides/slide3.xml", "ppt/slides/slide4.xml", "ppt/slides/slide5.xml"].map((name) => parts.get(name)!)
        for (const xml of [step0, step1, step2, step3]) {
            expect(xml).not.toContain("<p:timing")
            expect(xml).toContain('show="0"') // hidden state is inherited
        }

        // step 0: the 2nd and 3rd paragraph and the later shape are not there yet (the paragraphs keep their space)
        expect(step0).toContain("<a:t>one</a:t>")
        expect(step0).not.toContain("<a:t>two</a:t>")
        expect(step0).not.toContain("<a:t>three</a:t>")
        expect(step0).not.toContain("<a:t>later</a:t>")
        expect(step0.match(/<a:endParaRPr sz="2800"\/>/g)).toHaveLength(2)
        expect(step0).toContain("Title &amp; more")
        // step 1: after the first click
        expect(step1).toContain("<a:t>two</a:t>")
        expect(step1).not.toContain("<a:t>three</a:t>")
        expect(step1).not.toContain("<a:t>later</a:t>")
        // step 2: the later shape appears (the video has no appear effect: always there)
        expect(step2).toContain("<a:t>later</a:t>")
        expect(step2).not.toContain("<a:t>three</a:t>")
        expect(step2).toContain("Title &amp; more")
        expect(step2).toContain('name="Video"')
        // step 3: the title is gone, everything else is shown
        expect(step3).not.toContain("Title &amp; more")
        expect(step3).toContain("<a:t>three</a:t>")
        expect(step3).toContain("<a:t>later</a:t>")
    })

    it("does not create a file when there are no click steps", async () => {
        const source = await createPptx("plain.pptx")
        const info = await readPptxInfo(source)
        info.slides.forEach((slide) => delete slide.animation)

        const output = path.join(tempRoot, "not-created.pptx")
        expect(await buildExpandedPptx(source, output, info.slides)).toBeNull()
        expect(fs.existsSync(output)).toBe(false)
    })
})
