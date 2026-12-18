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
import { getMediaRect, getRectStyle, getSlideImageRect } from "./slideLayout"

// PowerPoint (presentation) import: one slide per PowerPoint slide, showing the rendered slide image,
// with speaker notes (stage display) and embedded videos positioned on top of the image.
// Click steps (appearing/disappearing elements) are child slides with their own image, videos start in the step of their click.
// The images follow the outputs: every output target (outputs with the same canvas aspect ratio) gets its own image item (and video items),
// positioned on the slide image inside the canvas of that target. With more than one target the items are bound to the outputs of the target.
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

    const targets = data.targets?.length ? data.targets : [{ outputIds: [], canvas: { width: 16, height: 9 }, imageSize: { width: 1920, height: 1080 } }]
    // bind items to the outputs of their target, only needed when the outputs differ (one target shows on all outputs, also new ones)
    const getBindings = (outputIds: string[]) => (targets.length > 1 && outputIds.length ? { bindings: outputIds } : {})
    const slides: { [key: string]: Slide } = {}
    const layoutSlides: SlideData[] = []

    data.slides.forEach((slide) => {
        // hidden slides that LibreOffice did not export (older versions) are skipped,
        // exported hidden slides are added as disabled slides
        const steps = slide.steps?.length ? slide.steps : slide.image ? [{ image: slide.image, images: targets.map(() => slide.image as string) }] : []
        if (!steps.length) return

        // the first click step is the slide itself, the other steps (appearing/disappearing elements) are child slides
        const parentId = uid()
        const children: string[] = []
        const childrenLayout: { [key: string]: SlideData } = {}
        let parentLayout: SlideData = { id: parentId }

        steps.forEach((step, stepIndex) => {
            const slideId = stepIndex === 0 ? parentId : uid()
            const items: Item[] = targets.map((target, t) => ({ type: "media", src: step.images?.[t] || step.image, fit: "fill", style: getRectStyle(getSlideImageRect(target.canvas, data.slideSize)), ...getBindings(target.outputIds) }))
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

                // position relative to the slide -> position on the slide image of each target
                targets.forEach((target) => {
                    const style = getRectStyle(getMediaRect(target.canvas, data.slideSize, media.position))
                    items.push({ type: "media", src: media.path, fit: "contain", loop: false, muted: false, style, ...getBindings(target.outputIds) })
                })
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
