// ----- FreeShow -----
// Function for exporting project/shows as a project (.project)

import { get } from "svelte/store"
import { EXPORT } from "../../../types/Channels"
import type { Effects } from "../../../types/Effects"
import type { Project, ProjectShowRef } from "../../../types/Projects"
import type { Action, Overlays, Shows, SlideData } from "../../../types/Show"
import { actions as actionsStores, actionTags, categories, effects as effectsStores, folders, globalTags, media, mediaTags, overlays as overlayStores, showsCache, special, variables, variableTags } from "../../stores"
import { send } from "../../utils/request"
import { getSlidesText, getSlideText } from "../edit/scripts/textStyle"
import { clone } from "../helpers/array"
import { getMedia, isLocalFile } from "../helpers/media"
import { loadShows } from "../helpers/setShow"
import { formatToFileName } from "../helpers/show"
import { getVariableNameId } from "../helpers/showActions"
import { _show } from "../helpers/shows"

export async function exportProject(project: Project, projectId: string, savePath?: string) {
    if (!project) return

    const shows: Shows = {}
    let files: string[] = []
    const overlays: Overlays = {}
    const effects: Effects = {}
    const actions: { [key: string]: Action } = {}

    // get project
    project = clone(project)
    const parentFolder = get(folders)[project.parent]?.name || ""
    if (projectId) project.id = projectId
    project.parent = "/" // place on root
    delete project.sourcePath

    // project items
    const getProjectItems = {
        show: (showRef: ProjectShowRef) => {
            shows[showRef.id] = clone(get(showsCache)[showRef.id])

            const refs = _show(showRef.id).layouts().ref()
            const mediaIds: string[] = []

            refs.forEach((ref) => {
                ref.forEach(({ data }: { data: SlideData }) => {
                    // background
                    const background = data.background
                    if (background) mediaIds.push(background)

                    // audio
                    const audio = data.audio || []
                    mediaIds.push(...audio)

                    // overlays
                    const overlayIds = data.overlays || []
                    overlayIds.forEach(getOverlay)

                    // actions
                    const actionIds = data.actions?.slideActions || []
                    actionIds.forEach((a) => {
                        const actualId = a.actionValues?.run_action?.id || a.id
                        getAction(actualId)
                    })
                })
            })

            // get media file paths
            const mediaData = _show(showRef.id).get("media") || {}
            mediaIds.forEach((id) => {
                const path = mediaData[id]?.path || mediaData[id]?.id
                if (!path || path.startsWith("http")) return
                getFile(path)
            })

            // get media from "Media" items
            const slides = shows[showRef.id]?.slides || {}
            Object.values(slides).forEach(({ items }) => {
                items.forEach((item) => {
                    if (item.type === "media") {
                        getFile(item.src)
                    }
                })
            })

            // TODO: timers etc.
        },
        video: (showRef: ProjectShowRef) => getFile(showRef.id),
        image: (showRef: ProjectShowRef) => getFile(showRef.id),
        audio: (showRef: ProjectShowRef) => getFile(showRef.id),
        ppt: (showRef: ProjectShowRef) => getFile(showRef.id),
        pdf: (showRef: ProjectShowRef) => getFile(showRef.id),
        overlay: (showRef: ProjectShowRef) => getOverlay(showRef.id),
        effects: (showRef: ProjectShowRef) => getEffect(showRef.id),
        player: () => {
            // do nothing
        },
        section: () => {
            // do nothing
        }
    }

    const projectItems = clone(project.shows || [])
    projectItems.forEach((showRef) => delete showRef.played)

    // load shows
    const showIds = projectItems.filter((a) => (a.type || "show") === "show").map((a) => a.id)
    await loadShows(showIds)

    projectItems.forEach(getItem)

    // remove duplicates
    files = [...new Set(files)]

    // set data
    const projectData: any = { project, parentFolder, shows }
    if (Object.keys(overlays).length) projectData.overlays = overlays
    if (Object.keys(effects).length) projectData.effects = effects
    if (Object.keys(actions).length) projectData.actions = actions

    const rawText =
        Object.values(shows)
            .map((show) => getSlidesText(show.slides || {}))
            .join("") +
        Object.values(overlays)
            .map((a) => getSlideText({ items: a.items } as any))
            .join("")

    // variables (if used in any dynamic value text)
    const allVariables = Object.entries(get(variables)).map(([id, value]) => ({ id, dynamicValue: `{$${getVariableNameId(value.name)}}` }))
    const usedVariables: string[] = allVariables.filter(({ dynamicValue }) => rawText.includes(dynamicValue)).map(({ id }) => id)
    // WIP check uses in Conditions also?
    if (usedVariables.length) {
        projectData.variables = {}
        usedVariables.forEach((id) => {
            projectData.variables[id] = get(variables)[id]
        })
    }

    // used show categories
    const usedCategories: { [id: string]: { name: string; icon?: string | null } } = {}
    const allCategories = get(categories)
    Object.values(shows).forEach((show) => {
        if (!show?.category) return

        const cat = allCategories[show.category]
        if (!cat?.name) return

        usedCategories[show.category] = { name: cat.name, icon: cat.icon ?? null }
    })
    if (Object.keys(usedCategories).length) projectData.categories = usedCategories

    // media files
    const includeMediaFiles = get(special).projectIncludeMedia ?? true
    if (includeMediaFiles) {
        const resolvedFiles: string[] = []
        const mediaData: any = {}

        for (const path of files) {
            const mediaObj = await getMedia(path)
            const resolvedPath = mediaObj?.path || path
            resolvedFiles.push(resolvedPath)

            const data = mediaObj?.data || clone(get(media)[path])
            if (data) {
                // delete data.info
                delete data.creationTime // no need to transport this
                mediaData[resolvedPath] = data
            }
        }

        projectData.files = [...new Set(resolvedFiles)]
        if (Object.keys(mediaData).length) projectData.media = mediaData
    }

    // used tags
    const tagSources: [string, string[], { [id: string]: { name: string; color?: string } }][] = [
        ["show", Object.values(shows).flatMap((show) => show?.quickAccess?.tags || []), get(globalTags)],
        ["action", Object.values(actions).flatMap((action: any) => action?.tags || []), get(actionTags)],
        ["variable", Object.values(projectData.variables || {}).flatMap((v: any) => v?.tags || []), get(variableTags)],
        ["media", Object.values(projectData.media || {}).flatMap((m: any) => m?.tags || []), get(mediaTags)]
    ]
    const usedTags: Record<string, any> = {}
    tagSources.forEach(([key, ids, allTags]) => {
        const used: { [id: string]: { name: string; color: string } } = {}
        ids.forEach((id) => {
            const tag = allTags[id]
            if (tag?.name) used[id] = { name: tag.name, color: tag.color || "" }
        })
        if (Object.keys(used).length) usedTags[key] = used
    })
    if (Object.keys(usedTags).length) projectData.tags = usedTags

    // export to file
    send(EXPORT, ["GENERATE"], { type: "project", name: formatToFileName(project.name), file: projectData, path: savePath })

    function getItem(showRef: ProjectShowRef) {
        const type = showRef.type || "show"

        if (!getProjectItems[type]) {
            console.error("Missing project type:", type)
            return
        }

        getProjectItems[type](showRef)
    }

    function getFile(path: string | undefined) {
        if (!path || !isLocalFile(path)) return
        files.push(path)
    }

    function getOverlay(id: string) {
        if (!get(overlayStores)[id] || overlays[id]) return

        overlays[id] = clone(get(overlayStores)[id])

        // get media data from overlay "Media" items
        get(overlayStores)[id].items?.forEach((item) => {
            if (item.type === "media" && item.src) {
                getFile(item.src)
            }
        })
    }

    function getEffect(id: string) {
        if (!get(effectsStores)[id] || effects[id]) return

        effects[id] = clone(get(effectsStores)[id])
    }

    function getAction(id: string) {
        if (!get(actionsStores)[id] || actions[id]) return

        actions[id] = clone(get(actionsStores)[id])
    }

    // store as base64 ?
    // let base64 = await toDataURL(showRef.id)
    // media[showRef.id] = base64
}
