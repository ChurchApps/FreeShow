import { get } from "svelte/store"
import type { History } from "../../../types/History"
import { Main } from "../../../types/IPC/Main"
import type { DropData, SelectIds } from "../../../types/Main"
import type { ProjectShowRef } from "../../../types/Projects"
import { requestMain } from "../../IPC/main"
import { activePage, activeProject, playerVideos, projects, selected } from "../../stores"
import { dropActions } from "./dropActions"
import { history } from "./history"
import { addToPos } from "./mover"
import { deselect } from "./select"
import { getFileName } from "./media"

export type DropAreas = "all_slides" | "slides" | "slide" | "edit" | "shows" | "project" | "projects" | "overlays" | "templates" | "scenes" | "navigation" | "audio_playlist" | "effects_library"

const areas = {
    all_slides: ["template"],
    slides: ["media", "player", "urls", "audio", "audio_effect", "overlay", "sound", "effect", "screen", "ndi", "camera", "microphone", "scripture", "category_audio", "audio_stream", "metronome", "show", "global_timer", "variable", "midi", "action", "omt", "blackmagic", "vdo", "scene"], // group
    // slide: ["overlay", "sound", "camera"], // "media",
    // projects: ["folder"],
    project: ["show_drawer", "media", "audio", "audio_effect", "overlay", "player", "scripture", "effect", "screen", "ndi", "camera", "omt", "blackmagic", "vdo"],
    overlays: ["slide"],
    templates: ["slide"],
    scenes: ["overlay", "camera", "screen", "ndi", "omt", "blackmagic", "vdo"],
    edit: ["media", "player", "global_timer", "variable", "camera", "screen", "ndi", "omt", "blackmagic", "vdo"],
    effects_library: ["audio", "audio_effect", "media"]
    // media_drawer: ["file"],
}
const areaChildren = {
    projects: ["folder", "project"],
    project: ["show", "media", "audio", "audio_effect", "show_drawer", "player", "action"],
    slides: ["slide", "group", "global_group", "effect", "screen", "ndi", "camera", "microphone", "media", "player", "urls", "audio", "audio_effect", "show", "omt", "blackmagic", "vdo"],
    all_slides: [],
    navigation: ["show", "show_drawer", "media", "audio", "audio_effect", "overlay", "template", "action", "global_timer", "variable"],
    audio_playlist: ["audio"],
    effects_library: ["audio", "audio_effect", "media"]
}

export function validateDrop(id: string, selectedId: SelectIds | null, children = false): boolean {
    if (selectedId === "player") {
        const isWebsite = get(playerVideos)[get(selected).data?.[0]]?.type === "website"
        // global websites can only be dropped into project or edit (converted to a web item)
        if (isWebsite && id !== "project" && id !== "edit") return false
        // non-website player items (youtube, vimeo) cannot be dropped into edit
        if (!isWebsite && id === "edit") return false
    }

    return areas[id]?.includes(selectedId) || (children && areaChildren[id]?.includes(selectedId))
}

export async function ondrop(e: any, id: string) {
    // let data: string = e.dataTransfer.getData("text")
    const h = { id: null, location: { page: get(activePage) } }
    const sel = get(selected)

    let elem: HTMLElement | null = null
    if (e !== null) {
        // if (id === "project" || sel.id === "slide" || sel.id === "group" || sel.id === "global_group" || sel.id === "media") elem = e.target.closest(".selectElem")
        if (id === "project" || id === "projects" || id === "slides" || id === "all_slides" || id === "navigation" || id === "templates" || id === "audio_playlist" || id === "effects_library") elem = e.target.closest(".selectElem")
        else if (id === "slide") elem = e.target.querySelector(".selectElem")
    }

    const trigger: undefined | string = e?.target.closest(".TriggerBlock")?.id
    const data: any = JSON.parse(elem?.getAttribute("data-item") || "{}")
    let index: undefined | number = data.index
    let center = false
    if (trigger?.includes("center")) center = true
    if (index !== undefined && trigger?.includes("end") && areaChildren[id]?.includes(sel.id || "")) index++

    const dropdata: DropData = { id, data, trigger, center, index }

    console.info("DRAG: ", sel)
    console.info("DROP: ", dropdata)

    const keys = { shiftKey: e?.shiftKey, ctrlKey: e?.ctrlKey || e?.metaKey, altKey: e?.altKey }

    if (dropActions[id]) {
        const dropData = { drag: sel, drop: dropdata }

        const hist = (await dropActions[id](dropData, h, keys)) as History | undefined
        if (hist && hist.id) history(hist)
        deselect()
        return
    }

    console.info("NOT ASSIGNED!", sel.id + " => " + id)
}

export async function projectDropFolders(filePaths: string[], index = -1) {
    const stats = await Promise.all(filePaths.map(async (path) => await requestMain(Main.FILE_INFO, path)))
    const folders = stats.filter((a) => a?.folder)
    if (!folders.length) return

    const projectId = get(activeProject)
    if (!projectId) return

    const currentProjectItems = get(projects)[projectId]?.shows || []
    const newProjectItems: ProjectShowRef[] = folders.map((a) => ({ type: "folder", id: a!.path, name: getFileName(a!.path) }))

    const data = addToPos(currentProjectItems, newProjectItems, index < 0 ? currentProjectItems.length : index)
    history({ id: "UPDATE", newData: { key: "shows", data }, oldData: { id: projectId }, location: { page: "show", id: "project_ref" } })
}
