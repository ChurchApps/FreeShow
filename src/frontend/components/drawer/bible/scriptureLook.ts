// The look of shows created from scripture: a title slide, a background & the text color

import { get } from "svelte/store"
import { uid } from "uid"
import { Main } from "../../../../types/IPC/Main"
import type { Item, Show, Slide } from "../../../../types/Show"
import { getAverageColor, getFilterBrightness, parseColor, resolveTextColor, setStyleBoxColor, setStyleColor, type RGB } from "../../../converters/textColor"
import { getTitleTemplateItems } from "../../../converters/titleSlide"
import { requestMain } from "../../../IPC/main"
import { media, scriptureSettings } from "../../../stores"
import { getExtension, getFileName, getMediaType, loadThumbnail, removeExtension } from "../../helpers/media"

/** remembered in the scripture settings */
export type ScriptureShowLook = {
    titleSlide?: boolean
    // a media path, "" to use the background of the template
    background?: string
    // "auto" or a color
    textColor?: string
}

export const getScriptureShowLook = (): ScriptureShowLook => get(scriptureSettings).showLook || {}

export function setScriptureShowLook(key: keyof ScriptureShowLook, value: any) {
    scriptureSettings.update((a) => {
        a.showLook = { ...(a.showLook || {}), [key]: value }
        return a
    })
}

// BACKGROUND COLOR

const colorCache = new Map<string, RGB | null>()

/** the average color of a picture or video, how it looks on the output (with the media filter) */
export async function getBackgroundColor(path: string, fallback = ""): Promise<RGB | null> {
    if (!path) return parseColor(fallback)

    let color = colorCache.get(path)
    if (color === undefined) {
        color = await loadColor(path)
        colorCache.set(path, color)
    }
    if (!color) return parseColor(fallback)

    return getAverageColor([color.r, color.g, color.b, 255], getFilterBrightness(get(media)[path]?.filter || ""))
}

async function loadColor(path: string): Promise<RGB | null> {
    const extension = getExtension(path).toLowerCase()
    // pictures in the page can't be read from local files, but SVG text can be loaded as a data URL
    if (extension === "svg") {
        const content = (await requestMain(Main.READ_FILE, { path }))?.content
        return content ? getSvgColor(content) : null
    }

    const picture = getMediaType(extension) === "video" ? await loadThumbnail(path) : path
    if (!picture) return null
    return (await requestMain(Main.IMAGE_COLOR, { path: picture })) || null
}

function getSvgColor(content: string): Promise<RGB | null> {
    return new Promise((resolve) => {
        const image = new Image()
        image.onload = () => {
            try {
                const canvas = document.createElement("canvas")
                canvas.width = 64
                canvas.height = 36
                const ctx = canvas.getContext("2d")
                ctx?.drawImage(image, 0, 0, canvas.width, canvas.height)
                const pixels = ctx?.getImageData(0, 0, canvas.width, canvas.height).data
                resolve(pixels ? getAverageColor(pixels) : null)
            } catch (err) {
                console.error("Could not read the background color:", err)
                resolve(null)
            }
        }
        image.onerror = () => resolve(null)
        image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(content)
    })
}

// APPLY TO SHOW

type LookOptions = {
    look: ScriptureShowLook
    title: string
    subtitle: string
    // the background color of the template
    templateColor?: string
}

export async function applyScriptureShowLook(show: Show, { look, title, subtitle, templateColor = "" }: LookOptions) {
    const layoutId = Object.keys(show.layouts)[0]
    const layout = show.layouts[layoutId]
    if (!layout) return show

    // template background is used if no other is chosen
    const templateBackground = Object.values(show.media).find((a) => a.path)?.path || ""
    const backgroundPath = look.background || templateBackground

    if (look.titleSlide) {
        const id = uid()
        show.slides[id] = createScriptureTitleSlide(title, subtitle)
        if (templateColor) show.slides[id].settings.color = templateColor
        layout.slides.unshift({ id })
    }

    if (look.background) setBackground(show, layoutId, look.background)
    else if (look.titleSlide && templateBackground) {
        // keep the template background on the first slide
        setBackground(show, layoutId, templateBackground)
    }

    const choice = look.textColor || "auto"
    // keep the colors from the template, unless the background changed
    if (choice === "auto" && !look.background) return show

    const backgroundColor = await getBackgroundColor(backgroundPath, templateColor || "#000000")
    const textColor = resolveTextColor(choice, backgroundColor)
    Object.values(show.slides).forEach((slide) => (slide.items = setItemsColor(slide.items, textColor)))

    return show
}

export function createScriptureTitleSlide(title: string, subtitle: string): Slide {
    const items = getTitleTemplateItems(title, subtitle)
    items.forEach((item) => (item.align = item.align ? item.align + "text-align: center;" : "text-align: center;"))
    items.forEach((item) => item.lines?.forEach((line) => (line.align = "text-align: center;")))
    if (!subtitle) items.pop()

    return { group: title, color: null, settings: {}, notes: "", items }
}

function setBackground(show: Show, layoutId: string, path: string) {
    const slides = show.layouts[layoutId].slides
    if (!slides.length) return

    // remove old backgrounds
    slides.forEach((slide) => delete slide.background)
    Object.keys(show.media).forEach((mediaId) => {
        if (show.media[mediaId].path !== path) delete show.media[mediaId]
    })

    const id = Object.keys(show.media).find((mediaId) => show.media[mediaId].path === path) || uid(5)
    show.media[id] = { path, name: removeExtension(getFileName(path)), loop: true, muted: true }
    // a background stays active on the following slides
    slides[0].background = id
}

export function setItemsColor(items: Item[], textColor: string) {
    return items.map((item) => {
        if ((item.type || "text") !== "text") return item

        item.style = setStyleBoxColor(item.style || "", textColor)
        item.lines?.forEach((line) => {
            line.text?.forEach((text) => {
                // Jesus words are kept red
                if (text.customType === "disableTemplate_jw") return
                // verse numbers are less visible
                const isNumber = text.customType === "disableTemplate"
                text.style = setStyleColor(text.style || "", textColor, isNumber ? 0.4 : 0)
            })
        })
        return item
    })
}
