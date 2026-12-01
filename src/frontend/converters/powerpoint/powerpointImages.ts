import { get } from "svelte/store"
import { uid } from "uid"
import type { PptImagesResult } from "../../../electron/output/ppt/pptToImagesCore"
import type { Item, Show, Slide, SlideData } from "../../../types/Show"
import { ShowObj } from "../../classes/Show"
import { getFileName, removeExtension } from "../../components/helpers/media"
import { checkName } from "../../components/helpers/show"
import { drawerTabsData } from "../../stores"
import { translateText } from "../../utils/language"
import { createCategory, setTempShows } from "../importHelpers"

// PowerPoint (getrouw) import: one slide per PowerPoint slide, showing the rendered slide image,
// with speaker notes (stage display) and embedded videos positioned on top of the image.
// Click steps (appearing/disappearing elements) are child slides with their own image, videos start in the step of their click.
export function convertPowerpointImages(files: { name?: string; content: PptImagesResult }[]) {
    // use selected category (or Presentation if no specific is selected)
    let categoryId = get(drawerTabsData).shows?.activeSubTab
    if (!categoryId || categoryId === "all" || categoryId === "unlabeled") categoryId = createCategory("presentation", "presentation", { isDefault: true })

    const tempShows: { id: string; show: Show }[] = []
    files.forEach(({ name, content }) => {
        if (!content?.slides?.length) return
        tempShows.push(createShow(name || content.name, content, categoryId!))
    })

    if (tempShows.length) setTempShows(tempShows)
}

function createShow(name: string, data: PptImagesResult, categoryId: string) {
    const showId = uid()
    const layoutId = uid()
    const show: Show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.name = checkName(name, showId)
    show.origin = "powerpoint"

    const frame = data.frame
    const slides: { [key: string]: Slide } = {}
    const layoutSlides: SlideData[] = []

    data.slides.forEach((slide) => {
        // hidden slides that LibreOffice did not export (older versions) are skipped,
        // exported hidden slides are added as disabled slides
        const steps = slide.steps?.length ? slide.steps : slide.image ? [{ image: slide.image }] : []
        if (!steps.length) return

        // the first click step is the slide itself, the other steps (appearing/disappearing elements) are child slides
        const parentId = uid()
        const children: string[] = []
        const childrenLayout: { [key: string]: SlideData } = {}
        let parentLayout: SlideData = { id: parentId }

        steps.forEach((step, stepIndex) => {
            const slideId = stepIndex === 0 ? parentId : uid()
            const items: Item[] = [{ type: "media", src: step.image, fit: "fill", style: getStyle(frame) }]
            const layoutSlide: SlideData = { id: slideId }

            // video/audio only in the step they start playing (a click for videos that start on click)
            slide.media.forEach((media) => {
                if (!media.path || (media.step || 0) !== stepIndex) return

                if (media.type === "audio") {
                    const audioId = uid()
                    show.media[audioId] = { name: removeExtension(getFileName(media.path)), path: media.path, type: "audio" }
                    layoutSlide.audio = [...(layoutSlide.audio || []), audioId]
                    return
                }

                // EMU position relative to the slide -> pixels inside the slide image frame
                const position = {
                    left: frame.left + media.position.left * frame.width,
                    top: frame.top + media.position.top * frame.height,
                    width: media.position.width * frame.width,
                    height: media.position.height * frame.height
                }
                items.push({ type: "media", src: media.path, fit: "contain", loop: false, muted: false, style: getStyle(position) })
            })

            slides[slideId] = {
                group: stepIndex === 0 ? slide.title || `${translateText("preview.slide")} ${slide.slideNumber}` : null,
                color: null,
                settings: {},
                notes: slide.notes || "",
                items
            }

            if (slide.hidden) layoutSlide.disabled = true

            if (stepIndex === 0) {
                parentLayout = layoutSlide
            } else {
                children.push(slideId)
                const { id: _id, ...layoutData } = layoutSlide
                childrenLayout[slideId] = layoutData
            }
        })

        if (children.length) {
            slides[parentId].children = children
            parentLayout.children = childrenLayout
        }
        layoutSlides.push(parentLayout)
    })

    show.slides = slides
    show.layouts = { [layoutId]: { name: translateText("example.default"), notes: "", slides: layoutSlides } }

    return { id: showId, show }
}

function getStyle(position: { left: number; top: number; width: number; height: number }) {
    const round = (value: number) => Math.round(value * 100) / 100
    return `left:${round(position.left)}px;top:${round(position.top)}px;width:${round(position.width)}px;height:${round(position.height)}px;`
}
