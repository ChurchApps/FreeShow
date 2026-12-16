import { uid } from "uid"
import type { Show, Slide, SlideData } from "../../types/Show"

// Media that can be displayed as a slide background.
const imageExtensions = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"]

function isImagePath(filePath?: string): boolean {
    const extension = String(filePath || "")
        .split(".")
        .pop()
        ?.toLowerCase()
    return !!extension && imageExtensions.includes(extension)
}

/**
 * Older ChurchTools imports could lose every slide of image/PDF shows when the
 * show was loaded (the generic show cleanup removed ungrouped slides). The media
 * entries survived, so the slides can be rebuilt from them.
 *
 * Only shows that belong to ChurchTools and have no slides at all are touched,
 * and only when every relevant media entry is an image. Dangling layout slides
 * (the state left behind by the old cleanup) are rebuilt as well. Returns true
 * if the show was repaired.
 */
export function repairEmptyMediaShow(show: Show | null | undefined): boolean {
    if (!show || show.origin !== "churchtools") return false
    if (Object.keys(show.slides || {}).length) return false

    const layouts = show.layouts || {}
    const layoutId = (show.settings?.activeLayout && layouts[show.settings.activeLayout] ? show.settings.activeLayout : Object.keys(layouts)[0]) || ""
    if (!layoutId || !layouts[layoutId]) return false

    const mediaEntries = Object.entries(show.media || {}).filter(([, media]) => isImagePath(media?.path))
    if (!mediaEntries.length) return false

    // Mirror the structure of FreeShow's image import: the first slide is the
    // group parent and all following slides are its children.
    const slideIds = mediaEntries.map(() => uid())
    const children = slideIds.slice(1)
    const slides: { [key: string]: Slide } = {}
    slideIds.forEach((slideId, index) => {
        slides[slideId] = {
            group: index === 0 ? "." : null,
            color: index === 0 ? "" : null,
            settings: {},
            notes: "",
            items: [],
            ...(index === 0 && children.length ? { children: [...children] } : {})
        }
    })

    const layoutSlides: SlideData[] = mediaEntries.map(([mediaId], index) => ({
        id: slideIds[index],
        background: mediaId,
        mediaTransition: { type: "none", duration: 0, easing: "linear" }
    }))
    const [parentSlide, ...childSlides] = layoutSlides
    layouts[layoutId].slides = [
        {
            ...parentSlide,
            ...(childSlides.length ? { children: Object.fromEntries(childSlides.map((slide) => [slide.id, slide])) } : {})
        }
    ]

    show.slides = slides
    show.layouts = layouts
    return true
}
