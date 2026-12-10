/* eslint no-shadow: 0 */

import { get, type Writable } from "svelte/store"
import { uid } from "uid"
import type { History } from "../../../types/History"
import { Main } from "../../../types/IPC/Main"
import type { DropData, Selected } from "../../../types/Main"
import type { Item, Slide, SlideAction } from "../../../types/Show"
import { sendMain } from "../../IPC/main"
import { changeLayout, changeSlideGroups } from "../../show/slides"
import { actions, actionTags, activeDrawerTab, activeEdit, activePage, activePopup, activeProject, activeShow, alertMessage, audioFolders, audioPlaylists, audioStreams, drawerTabsData, editingProjectTemplate, effectsLibrary, media, mediaFolders, overlays, playerVideos, projects, projectTemplates, refreshEditSlide, scenes, scriptureSettings, shows, showsCache, slidesOptions, templates, timers, timerTags, variables, variableTags } from "../../stores"
import { newToast } from "../../utils/common"
import { getAccess } from "../../utils/profile"
import { audioExtensions, imageExtensions, mediaExtensions, presentationExtensions, videoExtensions } from "../../values/extensions"
import { actionData } from "../actions/actionData"
import { addSlideAction, getActionTriggerId, isMatchingSlideAction } from "../actions/actions"
import { getActiveScripturesContent, getReferenceText, getScriptureShow, getScriptureSlidesNew } from "../drawer/bible/scripture"
import { getVimeoData, getYouTubeData, trimPlayerId } from "../drawer/player/playerHelper"
import { addItem, DEFAULT_ITEM_STYLE } from "../edit/scripts/itemHelpers"
import { addStageItem } from "../stage/stage"
import { clone, removeDuplicates } from "./array"
import { projectDropFolders } from "./drop"
import { history, historyAwait } from "./history"
import { downloadOnlineMedia, getExtension, getFileName, getMediaLayerType, getMediaStyle, getMediaType, removeExtension } from "./media"
import { addToPos, getIndexes, mover } from "./mover"
import { updateActiveSceneOutputs } from "./output"
import { getLayoutRef } from "./show"
import { getVariableNameId } from "./showActions"
import { _show } from "./shows"

function getId(drag: Selected): string {
    const id = ""
    if (drag.id === "slide" || drag.id === "group") return "slide"
    const extension: string = getExtension(drag.data[0]?.name)
    if (drag.id === "files" && getMediaType(extension) === "audio") return "audio"
    if (drag.id === "show" && drag.data[0]?.type === "audio") return "audio"
    if (drag.id === "effect") return "overlay"
    if ((drag.id === "show" && ["media", "image", "video"].includes(drag.data[0]?.type)) || drag.id === "media" || drag.id === "files" || drag.id === "camera" || drag.id === "screen" || drag.id === "ndi" || drag.id === "omt" || drag.id === "blackmagic" || drag.id === "vdo" || drag.id === "player" || (drag.id === "urls" && (drag.data?.[0]?.includes?.("youtube.com") || drag.data?.[0]?.includes?.("youtu.be") || drag.data?.[0]?.includes?.("vimeo.com")))) return "media"
    // if (drag.id === "audio") return "audio"
    // if (drag.id === "global_group") return "global_group"
    return drag.id || id
}

type Data = { drag: Selected; drop: DropData }
type Keys = { shiftKey: boolean; ctrlKey: boolean; altKey: boolean }

export const dropActions = {
    slides: ({ drag, drop }: Data, history: History, keys?: Keys) => dropActions.slide({ drag, drop }, history, keys),
    slide: async ({ drag, drop }: Data, history: History, keys?: Keys) => {
        const customId: string = drag.showId || drag.data[0]?.showId
        const showId = customId || get(activeShow)?.id || ""
        if (!showId || get(shows)[showId]?.locked) return

        history.location = { page: get(activePage), show: customId ? { id: customId } : get(activeShow) || undefined, layout: get(showsCache)[showId]?.settings?.activeLayout }

        const id: string = getId(drag)
        if (slideDrop[id]) {
            const show = _show().get()
            if (show?.locked) {
                alertMessage.set("show.locked")
                activePopup.set("alert")
                return
            }

            const profile = getAccess("shows")
            const readOnly = profile.global === "read" || profile[show?.category || ""] === "read"
            if (readOnly) {
                alertMessage.set("profile.locked")
                activePopup.set("alert")
                return
            }

            history = await slideDrop[id]({ drag, drop }, history, keys)
            return history
        }

        console.error("Missing slide drop action:", drag.id)
        return history
    },
    projects: ({ drag, drop }: Data, h: History) => {
        if (drag.id !== "folder" && drag.id !== "project") return
        if (drop.data.type && drop.data.type !== "folder" && drop.data.type !== "project") return

        h.location!.page = "show"

        const parents = drop.data.path?.split("/") || [""]
        const ids: string[] = []
        drag.data.forEach(checkData)

        function checkData(data: any) {
            if (data.type === drop.data.type) {
                // itself
                if (data.id === drop.data.id) return
                // child of itself
                if (parents[0] && data.path !== drop.data.path && parents.includes(data.id)) return
            }

            ids.push(data.id)
            h.oldData = { id: data.id }

            if (data.type === "folder") {
                h.id = "UPDATE"
                h.location!.id = "project_folder_key"
                return
            }

            h.id = "UPDATE"
            h.location!.id = "project_key"
        }

        const newParent = drop.data.type === "project" ? get(projects)[drop.data.id]?.parent : drop.data.id
        h.newData = { key: "parent", data: newParent || "/" }

        // move multiple
        ids.forEach((id) => {
            h.oldData = { id }
            history(h)
        })
    },
    project: async ({ drag, drop }: Data, h: History) => {
        h.id = "UPDATE"
        const isTemplate = get(editingProjectTemplate)
        const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
        if (!projectId) return

        h.location = { page: "show", id: isTemplate ? "project_template" : "project_ref" }
        h.oldData = { id: projectId }

        const currentProject = isTemplate ? get(projectTemplates)[projectId] : get(projects)[projectId]
        const projectShows = currentProject?.shows || []

        if (drag.id === "action") {
            let index = drop.index
            if (index === undefined) index = projectShows.length
            if (drop.trigger?.includes("end")) index--
            if (projectShows[index]?.type !== "section") return

            const actionId: string = drag.data?.[0]?.id || ""
            projectShows[index].data = { settings: { triggerAction: actionId } }
            h.newData = { key: "shows", data: projectShows }
            return h
        }

        if (drop.index === undefined) drop.index = projectShows.length
        if ((drag.id === "files" || drag.id === "urls") && drop.trigger?.includes("end")) drop.index++

        let data = drag.data
        if (drag.id === "media" || drag.id === "files") {
            const extraFiles: string[] = []
            const pptFiles: string[] = []
            const projectFiles: string[] = []

            data = data
                .map((a) => {
                    let path: string
                    try {
                        path = a.path || window.api.showFilePath(a)
                    } catch (error) {
                        console.error("Error getting file path:", error)
                        return null
                    }
                    const extension: string = getExtension(path || a.name)

                    if (extension === "project") {
                        projectFiles.push(path)
                        return
                    }

                    if (drag.id === "files" && !files[drop.id].includes(extension)) {
                        extraFiles.push(path)
                        return null
                    }

                    // pre-download online media
                    if (typeof path === "string" && path.startsWith("http")) {
                        downloadOnlineMedia(path)
                    }

                    const type: string = getMediaType(extension)

                    if (type === "ppt") {
                        pptFiles.push(path)
                        return null
                    }

                    const name: string = a.name || getFileName(path)
                    return { name: removeExtension(name), id: path, type }
                })
                .filter(Boolean)

            // add folders
            if (extraFiles.length) projectDropFolders(extraFiles, drop.index)
            // auto convert PPT to slides
            if (pptFiles.length) sendMain(Main.IMPORT_FILES, { id: "powerpoint", paths: pptFiles })
            // iport projects
            if (projectFiles.length) sendMain(Main.IMPORT_FILES, { id: "freeshow_project", paths: projectFiles })
        } else if (drag.id === "urls") {
            data = await Promise.all(
                data.map(async (url) => {
                    if (url.includes("youtube.com") || url.includes("youtu.be")) {
                        const id = trimPlayerId(url, "youtube")
                        const name = (await getYouTubeData(id)).name
                        return { id: uid(5), type: "player", data: { type: "youtube", id, name } }
                    }
                    if (url.includes("vimeo.com")) {
                        const id = trimPlayerId(url, "vimeo")
                        const name = (await getVimeoData(id)).name
                        return { id: uid(5), type: "player", data: { type: "vimeo", id, name } }
                    }

                    return { id: url, type: "url" }
                })
            )
            // WIP no URLs for now!
            data = data.filter((a) => a.type !== "url")
        } else if (drag.id === "audio" || drag.id === "audio_effect") {
            data = data.map((a) => ({ id: a.path, name: removeExtension(a.name), type: "audio" }))
        } else if (drag.id === "overlay") {
            data = data.map((a) => ({ id: a, type: "overlay" }))
        } else if (drag.id === "effect") {
            data = data.map((a) => ({ id: a, type: "effect" }))
        } else if (drag.id === "player") {
            data = data.map((a) => {
                // store actual player data in project
                const playerData = get(playerVideos)[a] || {}
                return { id: a, type: "player", data: { type: playerData.type, id: playerData.id, name: playerData.name } }
            })
        } else if (drag.id === "camera" || drag.id === "screen" || drag.id === "ndi" || drag.id === "omt" || drag.id === "blackmagic" || drag.id === "vdo") {
            data = data.map((a) => ({ id: a.id, name: a.name, type: a.type || drag.id, data: { groupId: a.cameraGroup } }))
        } else if (drag.id === "scripture") {
            const biblesContent = await getActiveScripturesContent()
            const show = await getScriptureShow(biblesContent)
            if (!show) return

            const activeShowObj = get(activeShow)
            const isReplacingPlaceholderArea = !drop.data?.id && activeShowObj?.type === "show_placeholder"
            const isReplacing = (drop.data?.type === "show_placeholder" && drop.center) || isReplacingPlaceholderArea
            const replaceIndex = isReplacing ? (drop.data?.index !== undefined ? drop.data.index : activeShowObj?.index) : undefined
            let index = isReplacing ? replaceIndex : drop.index
            if (!isReplacing && drop.trigger?.includes("end")) index++

            history({ id: "UPDATE", newData: { data: show, remember: { project: projectId, index, replacePlaceholder: isReplacing } }, location: { page: "show", id: "show" } })
            return
        }

        h.newData = { key: "shows", data: [] }
        const activeShowObj = get(activeShow)
        const isReplacingPlaceholderArea = !drop.data?.id && activeShowObj?.type === "show_placeholder"
        const isReplacing = (drop.data?.type === "show_placeholder" && drop.center) || isReplacingPlaceholderArea
        if (isReplacing) {
            const replaceIndex = drop.data?.index !== undefined ? drop.data.index : activeShowObj?.index
            const indexes = drag.id === "show" ? getIndexes(data) : []
            const itemsToInsert = drag.id === "show" ? indexes.map((i) => projectShows[i]).filter(Boolean) : data
            h.newData.data = projectShows
                .map((show, i) => (i === replaceIndex ? itemsToInsert : indexes.includes(i) ? null : show))
                .flat()
                .filter(Boolean)

            const newShowId = itemsToInsert[0]?.id
            const newShowType = itemsToInsert[0]?.type || "show"
            if (newShowId && replaceIndex !== undefined) {
                setTimeout(() => {
                    activeShow.set({ id: newShowId, type: newShowType, index: replaceIndex })
                    activeEdit.set({ type: "show", slide: 0, items: [], showId: newShowId })
                })
            }
        } else {
            if (drag.id === "show") h.newData.data = mover(projectShows, getIndexes(data), drop.index)
            else h.newData.data = addToPos(projectShows, data, drop.index)
        }

        return h
    },
    all_slides: ({ drag, drop }: Data, h: History) => {
        h.location = { page: "show" }
        const templateId = drag.data[0]

        if (drag.id === "template") {
            h.id = "TEMPLATE"

            const indexes: number[] = []
            // dropping on the center of a slide will add the template to just that slide
            if (drop.center) {
                const show = _show().get()
                if (show?.locked) {
                    alertMessage.set("show.locked")
                    activePopup.set("alert")
                    return
                }

                const profile = getAccess("shows")
                const readOnly = profile.global === "read" || profile[show?.category || ""] === "read"
                if (readOnly) {
                    alertMessage.set("profile.locked")
                    activePopup.set("alert")
                    return
                }

                const showTemplateId: string = _show().get("settings.template") || ""
                if (showTemplateId === templateId) {
                    newToast("toast.template_applied_globally")
                    return
                }

                // indexes.push(drop.index)
                // history({ id: "UPDATE", newData: { data: templateId, key: "settings", keys: ["template"] }, oldData: { id: get(activeShow)?.id }, location: { page: "show", id: "show_key" } })
                // history({ id: "SLIDES", newData: { index: drop.index, replace: { settings: isParent } } })

                const ref = getLayoutRef()
                const slideId = ref[drop.index!].id

                const slide = _show()
                    .slides([ref[drop.index!]?.parent?.id || ref[drop.index!]?.id])
                    .get()[0]
                if (slide?.locked) {
                    newToast("output.state_locked")
                    return
                }

                const slideSettings = _show().slides([slideId]).get("settings")
                const oldData = { style: clone(slideSettings) }
                const newData = { style: { ...clone(slideSettings), template: templateId } }

                history({
                    id: "slideStyle",
                    oldData,
                    newData,
                    location: { page: "edit", show: get(activeShow)!, slide: slideId }
                })

                // update
                history({ id: "TEMPLATE", save: false, newData: { id: showTemplateId }, location: { page: "show" } })
                return
            }

            // create slide from template if dropping on a slide
            if (drop.trigger) {
                const show = _show().get()
                if (show?.locked) {
                    alertMessage.set("show.locked")
                    activePopup.set("alert")
                    return
                }

                const profile = getAccess("shows")
                const readOnly = profile.global === "read" || profile[show?.category || ""] === "read"
                if (readOnly) {
                    alertMessage.set("profile.locked")
                    activePopup.set("alert")
                    return
                }

                const showId = drag.showId || drag.data[0]?.showId || get(activeShow)?.id || ""
                const slides: { [key: string]: Slide } = _show(showId).get()?.slides || {}
                let layout = _show(showId).layouts("active").get()[0]?.slides || []
                const oldData = clone({ slides, layout })
                const ref = getLayoutRef(showId)

                let dropIndex = ref[drop.index ?? -1]?.parent?.index ?? ref[drop.index ?? -1]?.index ?? -2
                if (drop.trigger?.includes("end")) dropIndex++
                if (dropIndex < 0) dropIndex = layout.length

                // const slides: Slide[] = []
                drag.data.forEach((id) => {
                    const template = clone(get(templates)[id])
                    const slideId = uid()
                    const slide = { group: template.name, color: template.color, items: template.items, settings: { template: id }, notes: "" }

                    // slides.push(slide)
                    slides[slideId] = slide
                    layout = addToPos(layout, [{ id: slideId }], dropIndex)
                })

                history({
                    id: "slide",
                    newData: { slides, layout },
                    oldData,
                    location: { page: "show", show: get(activeShow)!, layout: _show(showId).get("settings.activeLayout") }
                })
                // history({ id: "SLIDES", newData: { data: slides }, location: { page: "show", show: get(activeShow)! } })
                return
            }

            h.newData = { id: templateId, data: { createItems: true }, indexes }
        }

        return h
    },
    navigation: ({ drag, drop }: Data, h: History) => {
        if (drag.id === "files") {
            dropFileInDrawerNavigation(drag)
            return
        }

        if (drop.data !== "all" && get(activeDrawerTab) && (drag.id === "show" || drag.id === "show_drawer")) {
            h.id = "SHOWS"
            const data = drop.data === "unlabeled" ? null : drop.data
            const allShowIds: string[] = drag.data.map(({ id }) => id).filter((id) => get(shows)[id])
            const showsList = allShowIds.map((id) => ({ show: { category: data }, id }))
            h.newData = { replace: true, data: showsList }
            h.location = { page: "drawer" }
            historyAwait(allShowIds, h)
            return
        }

        // outdated:
        if (drop.data === "favourites" && drag.id === "media") {
            drag.data.forEach((card) => {
                const path: string = card.path || card.id
                media.update((a) => {
                    if (!a[path]) a[path] = { filter: "" }
                    a[path].favourite = true
                    return a
                })
            })

            // return history
        }

        // audio playlist
        if (get(audioPlaylists)[drop.data] && (drag.id === "audio" || drag.id === "audio_effect")) {
            h.id = "UPDATE"
            h.location = { page: "drawer", id: "audio_playlist_key" }

            const playlistId = drop.data
            h.oldData = { id: playlistId }

            const songs = clone(get(audioPlaylists)[playlistId]?.songs || [])
            const newSongs = drag.data.map((a) => a.path)
            songs.push(...newSongs)
            h.newData = { key: "songs", data: songs }

            return h
        }

        if (drop.data === "effects_library" && (drag.id === "audio" || drag.id === "audio_effect" || drag.id === "media")) {
            const rawFiles: any[] = drag.data
            effectsLibrary.update((effects) => {
                rawFiles.forEach((file) => {
                    const path = file.path || file.id
                    if (!path) return
                    const ext = getExtension(file.name || path)
                    if (getMediaType(ext) !== "audio" && !audioExtensions.includes(ext.toLowerCase())) return
                    if (effects.some((e) => e.path === path)) return

                    effects.push({
                        path,
                        name: file.name ? removeExtension(getFileName(file.name)) : removeExtension(getFileName(path))
                    })
                })
                return effects
            })
            return
        }

        if (drop.data !== "all" && (drag.id === "overlay" || drag.id === "template")) {
            drag.data.forEach((id) => {
                history({
                    id: "UPDATE",
                    oldData: { id },
                    newData: { key: "category", data: drop.data === "unlabeled" ? null : drop.data },
                    location: { page: "drawer", id: drag.id + "_category" }
                })
            })

            // return history
        }

        // function tags (actions, timers, variables)
        const tagStores: Record<string, { store: Writable<Record<string, { tags?: string[] }>>; tags: Writable<Record<string, unknown>> }> = {
            action: { store: actions, tags: actionTags },
            global_timer: { store: timers, tags: timerTags },
            variable: { store: variables, tags: variableTags }
        }
        const tagTarget = drag.id ? tagStores[drag.id] : null
        if (tagTarget && get(tagTarget.tags)[drop.data]) {
            tagTarget.store.update((a) => {
                drag.data.forEach(({ id }) => {
                    if (!a[id]) return
                    const tags = a[id].tags || []
                    if (!tags.includes(drop.data)) a[id].tags = [...tags, drop.data]
                })
                return a
            })
            return
        }

        return
    },
    templates: ({ drag, drop }: Data) => {
        if (drag.id === "files") {
            const mediaPath: string = window.api.showFilePath(drag.data?.[0])
            const templateId: string = drop.data
            if (!mediaPath || !templateId) return

            if (!files[drop.id]?.includes(getExtension(mediaPath))) return

            const templateSettings = get(templates)[templateId]?.settings || {}
            const newData = { key: "settings", data: { ...templateSettings, backgroundPath: mediaPath } }

            history({ id: "UPDATE", newData, oldData: { id: templateId }, location: { page: "edit", id: "template_settings", override: templateId } })

            return
        }

        if (drag.id !== "slide") return

        drag.data.forEach(({ index }) => {
            const ref = getLayoutRef()[index] || {}
            const slides: { [key: string]: Slide } = _show().get()?.slides || {}
            const slide = ref.type === "child" ? slides[ref.parent!.id] : slides[ref.id]
            const activeTab: string | null = get(drawerTabsData)[get(activeDrawerTab)]?.activeSubTab

            const items = clone(slides[ref.id].items || []).map((item: Item) => {
                delete item.autoFontSize
                return item
            })

            const data = {
                name: slide.group || "",
                color: slide.color || "",
                category: activeTab === "all" || activeTab === "unlabeled" ? null : activeTab,
                items
            }
            history({ id: "UPDATE", newData: { data }, location: { page: "drawer", id: drop.id.slice(0, -1) } })
        })
    },
    overlays: ({ drag, drop }: Data) => dropActions.templates({ drag, drop }),
    edit: ({ drag }: Data) => {
        const isStage = get(activePage) === "stage"

        if (drag.id === "media" || drag.id === "files") {
            drag.data.forEach((file) => {
                const src = file.path || window.api.showFilePath(file) || (typeof file === "string" ? file : "")
                if (isStage) addStageItem("media", { src })
                else addItem("media", null, { src })
            })
        } else if (drag.id === "camera" || drag.id === "screen" || drag.id === "ndi" || drag.id === "omt" || drag.id === "blackmagic" || drag.id === "vdo") {
            drag.data.forEach((device) => {
                const deviceData = {
                    id: device.id,
                    name: device.name || "",
                    type: device.type || drag.id,
                    group: device.cameraGroup || device.group || ""
                }
                // if (isStage) addStageItem("media", { mediaType: "input", device: deviceData })
                addItem("media", null, { mediaType: "input", device: deviceData })
            })
        } else if (drag.id === "global_timer") {
            drag.data.forEach((a) => {
                // if (isStage) addStageItem("timer", { timer: { id: a.id } })
                addItem("timer", null, { timer: { id: a.id } })
            })
        } else if (drag.id === "variable") {
            drag.data.forEach((a) => {
                const name = getVariableNameId(a.name || "")
                if (!name) return
                // if (isStage) addStageItem("text", {}, `{$${name}}`)
                addItem("text", null, {}, `{$${name}}`)
            })
        } else if (drag.id === "player") {
            drag.data.forEach((id) => {
                const player = get(playerVideos)[id]
                if (player?.type !== "website" || !player.id) return
                addItem("web", null, { src: player.id })
            })
        }
    },
    audio_playlist: ({ drag, drop }: Data, h: History) => {
        h.id = "UPDATE"
        h.location = { page: "drawer", id: "audio_playlist_key" }

        const playlistId = get(drawerTabsData).audio?.activeSubTab
        if (!playlistId) return

        h.oldData = { id: playlistId }

        let songs = clone(get(audioPlaylists)[playlistId]?.songs || [])
        let dropIndex = drop.index
        if (dropIndex === undefined) dropIndex = songs.length

        if (drag.id === "files") {
            const audioFiles = drag.data.map((a) => window.api.showFilePath(a))
            songs = addToPos(songs, audioFiles, dropIndex)
        } else {
            songs = mover(songs, getIndexes(drag.data), dropIndex)
        }

        h.newData = { key: "songs", data: songs }
        return h
    },
    effects_library: ({ drag }: Data) => {
        const rawFiles: any[] = drag.id === "files" ? drag.data.map((a: any) => ({ path: window.api.showFilePath(a), name: a.name })) : drag.data
        if (!rawFiles?.length) return

        effectsLibrary.update((effects) => {
            rawFiles.forEach((file) => {
                const path = file.path || file.id
                if (!path) return
                const ext = getExtension(file.name || path)
                if (getMediaType(ext) !== "audio" && !audioExtensions.includes(ext.toLowerCase())) return
                if (effects.some((e) => e.path === path)) return

                effects.push({
                    path,
                    name: file.name ? removeExtension(getFileName(file.name)) : removeExtension(getFileName(path))
                })
            })
            return effects
        })
    },
    scenes: ({ drag, drop }: Data, history: History) => {
        const sceneId = drop.data?.id || (typeof drop.data === "string" ? drop.data : "") || (get(activePage) === "edit" && get(activeEdit).type === "scene" ? get(activeEdit).id || "" : "")
        const scene = get(scenes)[sceneId]
        if (!scene) return

        let key: "overlays" | "media" | null = null
        let value: any = null

        if (drag.id === "overlay") {
            const newOverlays = (Array.isArray(drag.data) ? drag.data : [drag.data]).filter((id) => typeof id === "string" && get(overlays)[id])
            if (!newOverlays.length) return
            key = "overlays"
            value = removeDuplicates([...(scene.content?.overlays || []), ...newOverlays])
        } else if (["camera", "screen", "ndi", "omt", "blackmagic", "vdo"].includes(drag.id || "") && drag.data?.[0]) {
            const item = drag.data[0]
            key = "media"
            value = { id: item.id || "", name: item.name || "", type: item.type || drag.id, group: item.group || item.cameraGroup || "" }
        }

        if (!key || value === null) return

        history.id = "UPDATE"
        history.newData = { key: "content", data: { ...clone(scene.content || {}), [key]: value } }
        history.oldData = { id: sceneId }
        history.location = { page: "drawer", id: "scene_key", override: `content_${key}_${sceneId}` }

        updateActiveSceneOutputs(sceneId)
        refreshEditSlide.set(true)

        return history
    }
}

function dropFileInDrawerNavigation(drag) {
    const drawerTab = get(activeDrawerTab)

    // drop folders
    if (drawerTab === "media" || drawerTab === "audio") {
        drag.data.forEach((file) => {
            if (file.type) {
                newToast("Drag media files into a project or a show!")
                return
            }

            addDrawerFolder(file, drawerTab)
        })
    }

    // WIP drop .show/.json into show categories???
    // WIP drop .template
    // WIP drop bibles??
}

export function addDrawerFolder(file: any, type: "media" | "audio") {
    // check if folder already exists
    const path: string = file.path || window.api.showFilePath(file)
    const exists = Object.values(type === "media" ? get(mediaFolders) : get(audioFolders)).find((a) => a.path === path)
    if (exists) {
        newToast("error.folder_exists")
        return
    }

    history({
        id: "UPDATE",
        newData: { data: { name: getFileName(path), icon: "folder", path } },
        location: { page: "drawer", id: "category_" + type }
    })
}

// "show", "project"
const projectExtra = ["pdf", ...presentationExtensions]
const fileDropExtensions = [...imageExtensions, ...videoExtensions, ...audioExtensions]

const files = {
    project: [...fileDropExtensions, ...projectExtra],
    slides: fileDropExtensions,
    slide: fileDropExtensions,
    templates: mediaExtensions
}

const slideDrop = {
    media: async ({ drag, drop }: Data, h: History, keys: Keys) => {
        let data = clone(drag.data)
        if (!data.length) return

        // check files
        if (drag.id === "files") {
            data = []
            drag.data.forEach((a) => {
                const extension: string = getExtension(a.name)
                if (files[drop.id].includes(extension)) {
                    data.push({
                        path: window.api.showFilePath(a),
                        name: removeExtension(a.name),
                        type: getMediaType(extension)
                    })
                }
            })
        } else if (drag.id === "camera") data[0].type = "camera"
        else if (drag.id === "screen") data[0].type = "screen"
        else if (drag.id === "ndi") data[0].type = "ndi"
        else if (drag.id === "omt") data[0].type = "omt"
        else if (drag.id === "blackmagic") data[0].type = "blackmagic"
        else if (drag.id === "vdo") data[0].type = "vdo"
        else if (drag.id === "player") {
            data = data.map((id: string) => {
                const playerData = get(playerVideos)[id] || {}
                return { path: id, name: playerData.name || playerData.id || id, type: "player", data: { type: playerData.type, id: playerData.id, name: playerData.name } }
            })
        } else if (drag.id === "urls") {
            data = (
                await Promise.all(
                    data.map(async (url: string) => {
                        let videoType: "youtube" | "vimeo" | null = null
                        if (url.includes("youtube.com") || url.includes("youtu.be")) videoType = "youtube"
                        else if (url.includes("vimeo.com")) videoType = "vimeo"

                        if (!videoType) return null

                        const videoId = trimPlayerId(url, videoType)
                        let rid = Object.keys(get(playerVideos)).find((key) => {
                            const p = get(playerVideos)[key]
                            return p?.type === videoType && p?.id === videoId
                        })

                        let name = ""
                        if (rid) {
                            name = get(playerVideos)[rid]?.name || ""
                        } else {
                            name = videoType === "youtube" ? (await getYouTubeData(videoId)).name : (await getVimeoData(videoId)).name
                            rid = uid()
                            playerVideos.update((a) => {
                                a[rid!] = { id: videoId, name, type: videoType! }
                                return a
                            })
                        }

                        return { path: rid, name, type: "player", data: { type: videoType, id: videoId, name } }
                    })
                )
            ).filter(Boolean)
        } else if (!data[0]?.name) data[0].name = data[0].path

        let center = drop.center
        if (drag.id === "files" && drop.index !== undefined) center = true

        // videos are probably not meant to be background if they are added in bulk
        const shouldBeStandalone = data.length > 1 && !center

        data = data.map((a) => {
            const path = a.path || a.id

            // project item
            a.path = path
            delete a.id

            // "background" by default
            let backgroundData: any = { muted: true, loop: true }
            if (a.type === "player") {
                backgroundData = { muted: false, loop: false }
            } else {
                const mediaStyle = getMediaStyle(get(media)[path], undefined)
                let type = getMediaLayerType(path, mediaStyle) || (shouldBeStandalone ? "foreground" : "background")
                if (a.contentProvider) type = "foreground"
                if (type === "foreground") {
                    if (a.type === "video") backgroundData = { muted: false, loop: false, videoType: "foreground" }
                    else backgroundData = { videoType: "foreground" }
                }
            }

            return { ...a, path, ...(a.type === "video" || a.type === "player" ? backgroundData : backgroundData.videoType === "foreground" ? { videoType: "foreground" } : {}) }
        })

        if (center) {
            if (!data[0]) return
            h.id = "showMedia"

            if (drop.trigger?.includes("end")) drop.index!--
            h.location!.layoutSlide = drop.index
            let newData = data[0]
            delete newData.index
            delete newData.id
            delete newData.contentProvider
            h.newData = newData

            // change slide group name if same name as previous media
            const showId = get(activeShow)?.id || ""
            const layoutRef = getLayoutRef()
            const slideId = layoutRef[drop.index!]?.id
            const slide = _show(showId).slides([slideId]).get()?.[0] || {}
            const currentBgId = layoutRef[drop.index!]?.data.background || ""
            const mediaName = removeExtension(_show(showId).media([currentBgId]).get()?.[0]?.name || "")

            if (slide.locked || get(showsCache)[showId]?.slides?.[layoutRef[drop.index!]?.parent?.id || ""]?.locked) {
                newToast("output.state_locked")
                return
            }

            // add as slide bg instead of layout bg
            if (keys.ctrlKey) {
                const slideSettings = _show().slides([slideId]).get("settings")
                const oldData = { style: clone(slideSettings) }
                newData = { style: { ...clone(slideSettings), backgroundImage: newData.path } }

                history({ id: "slideStyle", oldData, newData, location: { page: "edit", show: get(activeShow)!, slide: slideId } })
                return
            }

            if (newData.name && slide.group === mediaName) {
                showsCache.update((shows) => {
                    if (!shows[showId]?.slides?.[slideId]) return shows
                    shows[showId].slides[slideId].group = removeExtension(newData.name)
                    return shows
                })
            }

            return h
        }

        h.id = "SLIDES"
        const slides = drag.data.map((a) => ({ id: (a.id?.length > 11 ? "" : a.id) || uid(), group: removeExtension(a.name || ""), color: null, settings: {}, notes: "", items: [] }))

        h.newData = { index: drop.index, data: slides, layout: { backgrounds: data } }

        return h
    },
    audio: ({ drag, drop }: Data, h: History) => {
        h.id = "showAudio"

        let data = drag.data

        if (drag.id === "files") {
            data = []
            drag.data.forEach((a) => {
                const extension: string = getExtension(a.name)
                if (files[drop.id].includes(extension)) {
                    data.push({
                        path: window.api.showFilePath(a),
                        name: removeExtension(a.name),
                        type: getMediaType(extension)
                    })
                }
            })
        }

        if (drop.trigger?.includes("end")) drop.index!--
        h.location!.layoutSlide = drop.index

        data.forEach((audio) => {
            h.newData = { name: audio.name || audio.path || audio.id, path: audio.path || audio.id, type: "audio" }
            history(h)
        })
    },
    category_audio: ({ drag, drop }: Data) => {
        // drop playlist to create action
        const playlistId = drag.data[0]
        if (!playlistId || !get(audioPlaylists)[playlistId]) return

        addSlideAction(drop.index ?? -1, "start_playlist", { id: playlistId })
    },
    scene: ({ drag, drop }: Data) => {
        drag.data.forEach((scene) => {
            const sceneId = scene?.id || scene
            if (!sceneId || !get(scenes)[sceneId]) return

            addSlideAction(drop.index ?? -1, "start_scene", { id: sceneId })
        })
    },
    audio_effect: ({ drag, drop }: Data, h: History) => slideDrop.audio({ drag, drop }, h),
    microphone: ({ drag, drop }: Data, h: History) => {
        if (drop.index === undefined) return
        h.id = "SHOW_LAYOUT"

        if (drop.trigger?.includes("end")) drop.index--
        const layoutSlide = drop.index

        const oldMics = getLayoutRef()[layoutSlide]?.data?.mics || []
        const mics = drag.data
        // remove duplicates
        oldMics.forEach((oldMic) => {
            if (!mics.find((a) => a.id === oldMic.id)) mics.push(oldMic)
        })

        h.newData = { key: "mics", data: mics, dataIsArray: true, indexes: [layoutSlide] }
        history(h)
    },
    slide: ({ drag, drop }: Data, history: History) => {
        const showId = drag.showId || drag.data[0]?.showId || get(activeShow)?.id || ""
        history.id = "slide"
        let ref = getLayoutRef(showId)
        const slides: { [key: string]: Slide } = _show(showId).get()?.slides || {}

        // remove locked slide groups
        let data: any[] = []
        drag.data.forEach((a: any) => {
            const slideId = ref[a.index]?.parent?.id ?? ref[a.index]?.id
            if (!slides?.[slideId]?.locked) data.push(a)
        })
        if (data.length < drag.data.length) newToast("output.state_locked")

        const oldLayout = _show(showId).layouts("active").get()[0]?.slides || []
        history.oldData = clone({ layout: oldLayout, slides })

        // in "Groups view", never place groups as children in between. Always place right before or after a parent group.
        if (get(slidesOptions)?.mode === "groups" && drop.data?.index !== undefined) {
            const targetRef = ref[drop.data.index]
            if (drop.trigger?.includes("end")) {
                if (targetRef?.type === "parent") {
                    drop.index = drop.data.index + 1 + (targetRef.children?.length || 0)
                } else if (targetRef?.type === "child" && targetRef.parent) {
                    const parentRef = ref[targetRef.parent.layoutIndex] || ref.find((a) => a.id === targetRef.parent?.id && a.type === "parent")
                    if (parentRef) drop.index = parentRef.layoutIndex + 1 + (parentRef.children?.length || 0)
                }
            } else {
                if (targetRef?.type === "child" && targetRef.parent) {
                    const parentRef = ref[targetRef.parent.layoutIndex] || ref.find((a) => a.id === targetRef.parent?.id && a.type === "parent")
                    if (parentRef) drop.index = parentRef.layoutIndex
                } else if (targetRef?.type === "parent") {
                    drop.index = drop.data.index
                }
            }
        }

        // end of layout
        if (drop.index === undefined) drop.index = ref.length

        let newIndex: number = drop.index
        let moved: any[] = []
        let sortedLayout: any[] = []

        if (drag.id === "slide") {
            let selected: number[] = getIndexes(data)

            // move all children when parent is moved
            selected.forEach(selectChildren)
            function selectChildren(index: number) {
                if (ref[index]?.type !== "parent") return
                const children: string[] = ref[index].children || []
                if (!children) return

                const parentMovedToOwnChildren = newIndex > index && newIndex - 1 <= index + children.length

                // select children
                if (parentMovedToOwnChildren) return

                children.map((_id, childIndex) => selected.push(index + childIndex + 1))
                selected = removeDuplicates(selected)
            }

            sortedLayout = mover(ref, selected, drop.index)

            ref = ref.filter((a, i) => {
                if (!selected.includes(i)) return true
                if (i < drop.index!) newIndex--
                moved.push(a)
                return false
            })
        } else if (drag.id === "group") {
            if (drop.center) {
                if (drop.trigger?.includes("end")) newIndex--
            }

            moved = data.map(({ index, id }) => ref[index] || { type: "parent", id })
            sortedLayout = addToPos(ref, moved, newIndex)
        }

        // sort layout ref
        const newLayoutRef = addToPos(ref, moved, newIndex)

        // check if first slide child
        if (newLayoutRef[0]?.type === "child") newLayoutRef[0].newType = "parent"

        history.newData = changeLayout(sortedLayout, slides, clone(newLayoutRef), moved, newIndex)
        return history
    },
    global_group: ({ drag, drop }: Data, history: History) => {
        const ref = getLayoutRef()
        if (!drag.data[0]?.slide) return

        if (drop.center) {
            if (drop.trigger?.includes("end")) drop.index!--
            changeSlideGroups({ sel: { data: [{ index: drop.index! }] }, menu: { id: drag.data[0].slide.globalGroup } })
            return
        }

        history.id = "slide"

        const layoutId: string = _show().get("settings.activeLayout")

        const slides: { [key: string]: Slide } = clone(get(showsCache)[get(activeShow)?.id || ""]?.slides)
        if (!slides) return

        const mediaData: any = clone(get(showsCache)[get(activeShow)?.id || ""]?.media || {})
        let layout: any[] = _show().layouts([layoutId]).slides().get()[0]

        if (drop.index === undefined) drop.index = ref.length
        const newIndex: number = drop.index

        let newMedia: any = mediaData
        drag.data.forEach(({ slide, layoutData, media }) => {
            const id = uid()
            delete slide.id
            slides[id] = clone(slide)

            let parent: any = ref[newIndex - 1] || { index: -1 }
            if (parent.type === "child") parent = parent.parent

            // add layout data (if dragging a slide to another show)
            let newLayout = { id }
            if (layoutData) newLayout = { ...layoutData, id }
            if (media) newMedia = { ...newMedia, ...media }

            layout = addToPos(layout, [newLayout], parent.index + 1)
        })

        history.newData = { slides, layout, media: newMedia }
        history.location!.layout = layoutId
        return history
    },
    overlay: ({ drag, drop }: Data, history: History) => {
        history.id = "SHOW_LAYOUT"

        const ref = getLayoutRef()[drop.index!]

        if (drag.id === "effect") {
            if (!ref) return
            const data: any[] = removeDuplicates([...(ref.data?.effects || []), ...drag.data])
            history.newData = { key: "effects", data, dataIsArray: true, indexes: [drop.index! - (drop.trigger?.includes("end") ? 1 : 0)] }
            return history
        }

        if (!ref) {
            // create slide from overlay if dropping not on a slide
            const slides: Slide[] = []
            drag.data.forEach((id) => {
                const overlay = clone(get(overlays)[id])
                slides.push({ group: overlay.name, color: overlay.color, items: overlay.items, settings: {}, notes: "" })
            })

            history.id = "SLIDES"
            history.newData = { data: slides }
            return history
        }

        const data: any[] = removeDuplicates([...(ref.data?.overlays || []), ...drag.data])

        history.newData = { key: "overlays", data, dataIsArray: true, indexes: [drop.index] }
        return history
    },
    scripture: async ({ drop }: Data, history: History) => {
        const biblesContent = await getActiveScripturesContent()
        if (!biblesContent?.length) return

        const selectedChapters = biblesContent[0].chapters
        const selectedVerses = biblesContent[0].activeVerses

        const { slides: scriptureSlides, groupNames, slideDynamicValues } = await getScriptureSlidesNew({ biblesContent, selectedChapters, selectedVerses })
        const slideTemplate: string = get(scriptureSettings).verseNumbers ? "" : get(scriptureSettings).template || ""
        let newSlides = scriptureSlides.map((items, i) => {
            const referenceText = getReferenceText(biblesContent)
            return { group: groupNames[i] || referenceText, color: null, settings: { template: slideTemplate }, notes: "", items, customDynamicValues: slideDynamicValues?.[i] }
        })

        // set to correct order
        newSlides = newSlides.reverse()

        // WIP duplicate of global_group
        const ref = getLayoutRef()

        history.id = "slide"

        const layoutId: string = _show().get("settings.activeLayout")

        const slides: { [key: string]: Slide } = clone(get(showsCache)[get(activeShow)?.id || ""]?.slides)
        if (!slides) return

        let layout: any[] = _show().layouts([layoutId]).slides().get()[0] || []

        if (drop.index === undefined) drop.index = ref.length
        let newIndex: number = drop.index
        if (drop.trigger?.includes("end")) newIndex++

        newSlides.forEach((slide) => {
            const id = uid()
            delete (slide as any).id
            slides[id] = slide

            let parent: any = ref[newIndex - 1] || { index: -1 }
            if (parent.type === "child") parent = parent.parent

            layout = addToPos(layout, [{ id }], parent.index + 1)
        })

        history.newData = { slides, layout }
        history.location!.layout = layoutId
        return history
    },
    audio_stream: ({ drag, drop }: Data, history: History) => {
        if (drop.index === undefined) return
        history.id = "SHOW_LAYOUT"

        const streamId = drag.data[0].id
        const stream = get(audioStreams)[streamId]
        if (!stream) return

        const data = { id: streamId, ...stream }
        const actions = createSlideAction("start_audio_stream", drop.index, data)
        if (!actions) return

        history.newData = { key: "actions", data: actions, indexes: [drop.index] }
        return history
    },
    metronome: ({ drag, drop }: Data, history: History) => {
        if (drop.index === undefined) return
        history.id = "SHOW_LAYOUT"

        const data = drag.data[0]
        const actions = createSlideAction("start_metronome", drop.index, data, true)
        if (!actions) return

        history.newData = { key: "actions", data: actions, indexes: [drop.index] }
        return history
    },
    global_timer: ({ drag, drop }: Data, history: History) => {
        // let data = drag.data
        // let center = drop.center

        // center drop to add to existing slide?

        history.id = "SLIDES"
        const slides = drag.data.map((a) => ({ id: uid(), group: a.name || "", color: null, settings: {}, notes: "", items: getTimerItem(a) }))
        function getTimerItem(timer): Item[] {
            return [{ type: "timer", style: DEFAULT_ITEM_STYLE, timer: { id: timer.id } }]
        }

        // start timer layout
        const layout = { actions: { slideActions: [{ triggers: ["start_slide_timers"] }] } }
        const layouts = slides.map(({ id }, i) => {
            if (get(timers)[drag.data[i]?.id]?.type === "counter") return { id, ...layout }
            return { id }
        })

        let index = drop.index
        if (index !== undefined && drop.trigger?.includes("end")) index++

        history.newData = { index, data: slides, layouts }

        return history
    },
    variable: ({ drag, drop }: Data, history: History) => {
        history.id = "SLIDES"

        const variables = drag.data.filter((a) => a?.name)
        if (!variables.length) return

        const slides = variables.map((a) => ({ id: uid(), group: a.name || "", color: null, settings: {}, notes: "", items: getItem(a) }))
        function getItem(a): Item[] {
            const variableId = `{$${getVariableNameId(a.name || "")}}`
            const lines = [{ align: "", text: [{ value: variableId, style: "font-size: 150px;" }] }]
            return [{ type: "text", style: DEFAULT_ITEM_STYLE, lines }]
        }

        const layouts = slides.map(({ id }) => ({ id }))

        let index = drop.index
        if (index !== undefined && drop.trigger?.includes("end")) index++

        history.newData = { index, data: slides, layouts }

        return history
    },
    action: ({ drag, drop }: Data, history: History, keys?: Keys) => {
        history.id = "SHOW_LAYOUT"

        const ref = getLayoutRef()[drop.index!]
        const actionsData: any = ref?.data?.actions || {}

        const slideActions = actionsData.slideActions || []
        const newActions: SlideAction[] = []

        drag.data.forEach((action) => {
            if (!action?.triggers) return

            const isSelfTrigger = action.triggers.some((trigger) => {
                const triggerId = getActionTriggerId(trigger)
                if (triggerId !== "index_select_slide") return false
                const targetIndex = action.actionValues?.[trigger]?.index ?? action.actionValues?.index_select_slide?.index
                return targetIndex !== undefined && Number(targetIndex) === Number(drop.index)
            })
            if (isSelfTrigger) {
                alertMessage.set("The action can't be added to this slide because it is set to trigger the same slide which will cause an infinite loop!")
                activePopup.set("alert")
                return
            }

            if (action.triggers.length > 1) {
                const existingRunActionIndex = slideActions.findIndex((a) => a.actionValues?.run_action?.id === action.id)
                if (existingRunActionIndex > -1) return

                const id = uid()
                const newAction: SlideAction = { id, triggers: ["run_action"], name: action.name || "", actionValues: { run_action: { id: action.id } } }
                if (keys?.shiftKey) newAction.customData = { run_action: { overrideCategoryAction: true } }
                newActions.push(newAction)
                return
            }

            const triggerId = getActionTriggerId(action.triggers[0])
            const data = actionData[triggerId]
            if (!data) return

            // replace if existing & and only one or value is the same
            // For actions that can have multiple instances, only replace if values are identical
            const existingIndex = slideActions.findIndex((a) => isMatchingSlideAction(a, triggerId, action.actionValues, data.canAddMultiple))

            if (existingIndex > -1) {
                slideActions[existingIndex] = { ...action, id: slideActions[existingIndex].id }
                return
            }

            if (keys?.shiftKey) action.customData = { [action.triggers[0]]: { overrideCategoryAction: true } }

            newActions.push({ id: uid(), ...action })
        })

        actionsData.slideActions = [...slideActions, ...newActions]
        history.newData = { key: "actions", data: actionsData, indexes: [drop.index] }
        return history
    }
}

// HELPERS

function createSlideAction(triggerId: string, slideIndex: number, data: any, removeExisting = false) {
    const ref = getLayoutRef()[slideIndex]
    if (!ref) return
    const actions: any = ref.data?.actions || {}
    const slideActions: any[] = actions.slideActions || []

    // Check if this action type can have multiple instances
    const actionDataConfig = actionData[triggerId]
    const canAddMultiple = actionDataConfig?.canAddMultiple

    if (removeExisting || !canAddMultiple) {
        const existingIndex = slideActions.findIndex((a) => a.triggers?.[0] === triggerId)
        if (existingIndex > -1) slideActions.splice(existingIndex, 1)
    }

    const actionValues = { [triggerId]: data }
    slideActions.push({ id: uid(), triggers: [triggerId], actionValues })

    actions.slideActions = slideActions
    return actions
}
