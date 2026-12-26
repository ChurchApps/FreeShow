import { get } from "svelte/store"
import { uid } from "uid"
import { activePopup, activeProject, activeShow, editingProjectTemplate, focusMode, projects, projectTemplates, selected, showsCache } from "../../stores"
import { clone } from "../helpers/array"
import { duplicate } from "../helpers/clipboard"

/** Change the active arrangement of a show, and remember it in the opened project */
export function setActiveLayout(showId: string, layoutId: string, projectIndex: number | undefined = undefined) {
    const layouts = get(showsCache)[showId]?.layouts
    if (!layouts) return

    const layoutInfo: any = clone(layouts[layoutId])
    if (layoutInfo?.id) delete layoutInfo.id

    showsCache.update((a) => {
        if (!a[showId].settings) a[showId].settings = { activeLayout: "", template: null }
        a[showId].settings.activeLayout = layoutId
        return a
    })

    // set active layout in project
    if (Object.keys(layouts).length < 2) return

    const isTemplate = !!get(editingProjectTemplate)
    const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
    const store = isTemplate ? projectTemplates : projects
    const showIndex = projectIndex !== undefined ? projectIndex : get(activeShow)?.index
    const isShow = get(activeShow)?.type === undefined || get(activeShow)?.type === "show"
    if ((!get(focusMode) && !isShow) || showIndex === undefined || !projectId || !get(store)[projectId]?.shows?.[showIndex]) return

    store.update((a) => {
        a[projectId].shows[showIndex].layout = layoutId
        a[projectId].shows[showIndex].layoutInfo = layoutInfo
        return a
    })
}

/** Create a new arrangement from the active one. Opens the rename popup if no name is set */
export function addLayout(name = "") {
    const layoutId = uid()

    if (!name) {
        setTimeout(() => {
            selected.set({ id: "layout", data: [{ id: layoutId }] })
            activePopup.set("rename")
        })
    }

    duplicate({ id: "layout", data: [{ name, newId: layoutId }] })
}
