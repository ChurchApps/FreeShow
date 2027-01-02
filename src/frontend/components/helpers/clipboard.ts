import { get } from "svelte/store"
import { uid } from "uid"
import { OUTPUT } from "../../../types/Channels"
import { Main } from "../../../types/IPC/Main"
import type { Clipboard } from "../../../types/Main"
import type { Folder, Project } from "../../../types/Projects"
import type { Item } from "../../../types/Show"
import { removeOutputAudioChannel } from "../../audio/routing/audioRoutingInit"
import { getProjectsInFolder } from "../../converters/project"
import { sendMain } from "../../IPC/main"
import {
    actions,
    activeDays,
    activeDrawerTab,
    activePage,
    activePopup,
    activeProject,
    activeRename,
    activeShow,
    activeStage,
    audioFolders,
    audioPlaylists,
    audioRouting,
    audioStreams,
    categories,
    clipboard,
    currentOutputSettings,
    deletedDefaults,
    drawerTabsData,
    editingProjectTemplate,
    effects,
    events,
    focusedArea,
    folders,
    interactions,
    media,
    mediaFolders,
    openedInteractionId,
    outputs,
    overlayCategories,
    overlays,
    popupData,
    profiles,
    projects,
    projectTemplates,
    refreshEditSlide,
    scenes,
    scriptures,
    scriptureSettings,
    selectAllAudio,
    selectAllMedia,
    selected,
    shows,
    showsCache,
    stageShows,
    styles,
    templateCategories,
    templates,
    themes,
    timers,
    variables,
    videoMarkers
} from "../../stores"
import { newToast, setStatus, triggerFunction } from "../../utils/common"
import { translateText } from "../../utils/language"
import { confirmCustom } from "../../utils/popup"
import { copyFromTextField, cutFromTextField, execTextCommand, isFormField } from "../../utils/shortcutsHelper"
import { send } from "../../utils/request"
import { removeSlide } from "../context/menuClick"
import { deleteTimer } from "../drawer/timers/timers"
import { updateSortedStageItems } from "../edit/scripts/itemHelpers"
import { setCaret } from "../edit/scripts/textStyle"
import { activeEdit } from "./../../stores"
import { clone, keysToID, removeDeleted } from "./array"
import { pasteText } from "./caretHelper"
import { history } from "./history"
import { deleteStore } from "./historyStores"
import { getFileName, removeExtension } from "./media"
import { updateActiveSceneOutputs } from "./output"
import { select } from "./select"
import { loadShows } from "./setShow"
import { checkName, getLayoutRef, removeTemplatesFromShow, updateShowsList } from "./show"
import { _show } from "./shows"

export function copy(clip: Clipboard | null = null, getData = true, shouldDuplicate = false) {
    let copyData: Clipboard | null = clip

    const activeField = document.activeElement
    if (!clip && isFormField(activeField)) {
        copyFromTextField(activeField)
        return
    }

    if (!shouldDuplicate && window.getSelection()?.toString()) {
        if (execTextCommand(activeField, "copy")) return

        navigator.clipboard.writeText(window.getSelection()!.toString())
        return
    }

    if (get(selected).id) copyData = clone(get(selected))
    else if (get(activeEdit).items?.length) copyData = { id: "item", data: get(activeEdit) }
    else if (get(activePage) === "stage" && get(activeStage).items?.length) {
        copyData = { id: "stage_item", data: get(activeStage) }
    }

    if (!copyData?.id || !copyActions[copyData.id]) {
        if (copyData?.id) console.info("No copy action:", copyData)
        return
    }

    const copyObj = clone(copyData)
    if (getData && copyActions[copyData.id]) copyData.data = copyActions[copyData.id](copyData.data)

    if (shouldDuplicate) {
        return { id: null, data: copyData, index: copyObj.data?.[0]?.index }
    }

    if (copyData.data) {
        clipboard.set(copyData)
        clearCopiedImage()
        setStatus("copied", 5)
    }

    console.info("COPIED:", copyObj)
    console.info("CLIPBOARD:", get(clipboard))

    return copyObj
}

// remove any image copied outside FreeShow, so it isn't pasted instead of what was just copied (any copied text is kept)
async function clearCopiedImage() {
    try {
        const text = await navigator.clipboard.readText()
        // copied image files are not listed in the clipboard items, but they have no text
        const hasImage = !text || (await navigator.clipboard.read()).some((item) => item.types.some((type) => type.startsWith("image/")))
        if (hasImage) await navigator.clipboard.writeText(text)
    } catch (err) {
        console.warn("Could not clear copied image:", err)
    }
}

// pasting text in editbox is it's own function
export function paste(clip: Clipboard | null = null, extraData: any = {}, customElem: HTMLElement | null = null, isDuplicating = false) {
    const hasCustomClip = !!clip
    if (!clip) clip = get(clipboard)
    let activeElem = document.activeElement

    // activeElem.tagName !== "BODY"
    // if (clip.id === null || activeElem?.classList?.contains("edit")) {

    // edit item has its own paste function
    if (!isDuplicating && activeElem?.matches(".edit[data-textbox]")) {
        triggerFunction("paste_text")
        return
    }

    if (!isDuplicating && customElem?.closest(".edit")) activeElem = customElem
    if (!isDuplicating && activeElem?.closest(".edit")) {
        pasteText(activeElem)
        return
    }

    if (!hasCustomClip && isFormField(activeElem)) return

    if (clip.id === null) return

    // certain clipboard items are only valid on specific "pages"
    const currentPage = get(activePage)
    if (clip.id === "stage_item" && currentPage !== "stage") return
    if (clip.id === "item" && currentPage !== "edit") return
    if ((clip.id === "slide" || clip.id === "group") && currentPage !== "edit" && currentPage !== "show") return

    // custom media paste: only paste on selected ones
    if (clip.id === "media") {
        mediaPaste(clip.data[0])
        setStatus("pasted", 2)
        return
    }

    if (!pasteActions[clip.id]) {
        if (clip.id) console.info("No paste action:", clip.id)
        return
    }

    pasteActions[clip.id](clip.data, extraData, isDuplicating)

    if (isDuplicating) setStatus("duplicated", 2)
    else setStatus("pasted", 2)

    console.info("PASTED:", clip)
}

export function cut(clip: Clipboard | null = null) {
    const activeField = document.activeElement
    if (!clip && isFormField(activeField)) {
        cutFromTextField(activeField)
        return
    }

    // Handle text directly
    if (window.getSelection()?.toString()) {
        if (execTextCommand(activeField, "cut")) return

        const selection = window.getSelection()!
        navigator.clipboard.writeText(selection.toString())
        selection.deleteFromDocument()
        console.info("CUTTED TEXT", selection.toString())
        return
    }

    // Handle other types
    const copyData = copy(clip)
    if (!copyData) return
    deleteAction(copyData)

    console.info("CUTTED:", copyData)
}

export function deleteAction(clip: Clipboard | { id: null; data: Clipboard; index: any }, type = "delete") {
    // selected timeline actions
    if (document.querySelector(".timeline-track .action-marker.selected")) return

    console.info("DELETE", clip.id, clip.data)
    if (!clip?.id) return false
    if (!deleteActions[clip.id]) return false

    const deleted = deleteActions[clip.id](clip.data, type)

    console.info("DELETED:", clip)
    if (deleted !== false) selected.set({ id: null, data: [] })
    return true
}

export function duplicate(clip: Clipboard | null = null) {
    // "select" stage items
    if (!clip?.id && get(activePage) === "stage" && get(activeStage)?.items) {
        clip = { id: "stage_item", data: get(activeStage) }
    }

    if (clip?.id && duplicateActions[clip.id]) {
        duplicateActions[clip.id](clip.data)

        console.info("DUPLICATED:", clip)
        return true
    }

    const copyData = copy(clip, true, true)
    if (!copyData?.data) return false
    paste(copyData.data, { index: (copyData as any).index }, null, true)

    console.info("DUPLICATED:", copyData)
    return true
}

export function selectAll(data: any = {}) {
    const activeElem = document.activeElement
    if (activeElem?.nodeName === "INPUT" || activeElem?.nodeName === "TEXTAREA") {
        ;(activeElem as HTMLInputElement).select()
        return
    }

    if (activeElem?.classList?.contains("edit")) {
        setCaret(document.activeElement, { line: 0, pos: 0 }, true)
        return
    }

    let selectId = data.id || get(selected)?.id || get(focusedArea)
    if (get(activePage) === "stage" && get(activeStage)?.id) {
        selectId = "stage_items"
    } else if (!selectId) {
        if (get(activeEdit) && get(activePage) === "edit") selectId = "edit_items"
        else if (get(activeStage) && get(activePage) === "stage") selectId = "stage_items"
        else if (get(activeDrawerTab) === "calendar" && get(drawerTabsData).calendar?.activeSubTab !== "timers") selectId = "events"
        else if ((get(activeShow)?.type === "show" || get(activeShow)?.type === undefined) && get(activePage) === "show") selectId = "slide"
        else return
    }

    data = get(selected)?.data || []

    if (selectId === "group" && !data?.length) selectId = "slide"
    if (selectId === "folder" && !data?.length) selectId = "project"

    if (selectActions[selectId]) selectActions[selectId](data)
    else console.info("MISSING SELECT:", selectId)

    // NOT IN USE
    // category_calendar
    // media, player, cameram, microphone, audio
}

// WIP duplicate of functions in Calendar.svelte
const getMonthIndex = (month: number) => (month + 1 < 12 ? month + 1 : 0)
const getDaysInMonth = (year: number, month: number) => new Date(year, getMonthIndex(month), 0).getDate()

/// //

const selectActions = {
    show_drawer: () => {
        let data: string[] = []

        const activeTab = get(drawerTabsData).shows?.activeSubTab
        if (!activeTab) return

        const showsList: string[] = Object.keys(get(shows)).filter((id) => !get(shows)[id].private)
        if (!showsList.length) return

        if (activeTab === "all") {
            data = showsList
        } else {
            data = showsList.filter((id) => {
                const show = get(shows)[id]
                if (!show) return false
                if (activeTab === show.category) return true
                if (activeTab !== "unlabeled") return false
                if (show.category === null || !get(categories)[show.category]) return true
                return false
            })
        }

        selected.set({ id: "show_drawer", data: data.map((id) => ({ id })) })
    },
    group: (data: any) => {
        const newSelection: any[] = []
        const ref = getLayoutRef()

        data.forEach(({ id }) => {
            ref.forEach((b, i) => {
                if (b.type === "child" ? id === b.parent?.id : id === b.id) newSelection.push({ index: i, showId: get(activeShow)?.id })
            })
        })

        selected.set({ id: "slide", data: newSelection })
        return
    },
    edit_items: () => {
        let itemCount = 0

        if ((get(activeEdit).type || "show") === "show") {
            const ref = getLayoutRef()
            const editSlide = ref[get(activeEdit).slide!]
            const showItems = _show().slides([editSlide?.id]).get()[0]?.items
            itemCount = showItems?.length || 0
        } else if (get(activeEdit).id) {
            if (get(activeEdit).type === "overlay") {
                itemCount = get(overlays)[get(activeEdit).id!]?.items?.length || 0
            } else if (get(activeEdit).type === "template") {
                itemCount = get(templates)[get(activeEdit).id!]?.items?.length || 0
            }
        }

        if (!itemCount) return
        const items: number[] = [...Array(itemCount)].map((_, i) => i)

        activeEdit.set({ ...get(activeEdit), items })
        return
    },
    stage_items: () => {
        const items: string[] = Object.keys(get(stageShows)[get(activeStage).id!]?.items || {})

        activeStage.set({ ...get(activeStage), items })
        return
    },
    events: () => {
        const currentDay = get(activeDays)[0]
        if (!currentDay) return

        const dayDate = new Date(currentDay)
        const year = dayDate.getFullYear()
        const month = dayDate.getMonth()

        const daysList: number[] = []
        for (let i = 1; i <= getDaysInMonth(year, month); i++) daysList.push(new Date(year, month, i).getTime())
        activeDays.set(daysList)
    },
    slide: () => {
        let newSelection: any[] = []
        const ref = getLayoutRef()
        if (!ref?.length) return

        newSelection = ref.map((_, index) => ({ index, showId: get(activeShow)?.id }))

        selected.set({ id: "slide", data: newSelection })
    },
    category_shows: () => {
        const newSelection: any[] = Object.keys(get(categories))
        selected.set({ id: "category_shows", data: newSelection })
    },
    category_media: () => {
        const newSelection: any[] = Object.keys(get(mediaFolders))
        selected.set({ id: "category_media", data: newSelection })
    },
    category_audio: () => {
        const newSelection: any[] = Object.keys(get(audioFolders))
        selected.set({ id: "category_audio", data: newSelection })
    },
    category_overlays: () => {
        const newSelection: any[] = Object.keys(get(overlayCategories))
        selected.set({ id: "category_overlays", data: newSelection })
    },
    category_templates: () => {
        const newSelection: any[] = Object.keys(get(templateCategories))
        selected.set({ id: "category_templates", data: newSelection })
    },
    category_scripture: () => {
        const newSelection: any[] = Object.values(get(scriptures)).map(({ id }) => id)
        selected.set({ id: "category_scripture", data: newSelection })
    },
    scripture: () => triggerFunction("scripture_selectAll"),
    stage: () => {
        let newSelection: any[] = Object.keys(get(stageShows))
        newSelection = newSelection.map((id) => ({ id }))
        selected.set({ id: "stage", data: newSelection })
    },
    folder: () => {
        const newSelection: any[] = Object.keys(get(folders)).map((id) => ({ type: "folder", id }))
        selected.set({ id: "folder", data: newSelection })
    },
    project: () => {
        const newSelection: any[] = removeDeleted(keysToID(get(projects))).map(({ id }) => ({ type: "project", id }))
        selected.set({ id: "project", data: newSelection })
    },
    show: () => {
        const isTemplate = !!get(editingProjectTemplate)
        const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
        const currentProject = isTemplate ? get(projectTemplates)[projectId || ""] : get(projects)[projectId || ""]
        if (!currentProject) return

        const newSelection: any[] = currentProject?.shows.map((a, index) => ({ ...a, name: a.name || removeExtension(getFileName(a.id)), index }))
        selected.set({ id: "show", data: newSelection })
    },
    overlay: () => {
        const selectedCategory = get(drawerTabsData).overlays?.activeSubTab || ""

        let newSelection: any[] = Object.entries(get(overlays)).map(([id, a]) => ({ ...a, id }))
        if (selectedCategory !== "all") newSelection = newSelection.filter((a) => (selectedCategory === "unlabeled" ? !a.category : a.category === selectedCategory))
        newSelection = newSelection.map(({ id }) => id)

        selected.set({ id: "overlay", data: newSelection })
    },
    template: () => {
        const selectedCategory = get(drawerTabsData).templates?.activeSubTab || ""

        let newSelection: any[] = Object.entries(get(templates)).map(([id, a]) => ({ ...a, id }))
        if (selectedCategory !== "all") newSelection = newSelection.filter((a) => (selectedCategory === "unlabeled" ? !a.category : a.category === selectedCategory))
        newSelection = newSelection.map(({ id }) => id)

        selected.set({ id: "template", data: newSelection })
    },
    scene: () => {
        let newSelection: any[] = Object.entries(get(scenes)).map(([id, a]) => ({ ...a, id }))
        newSelection = newSelection.map(({ id }) => id)
        selected.set({ id: "scene", data: newSelection })
    },
    media: () => selectAllMedia.set(true),
    audio: () => selectAllAudio.set(true),
    timeline: () => triggerFunction("timeline_selectAll")
}

const copyActions = {
    item: (data: any) => {
        // data = data.sort((a, b) => a.index - b.index)
        let items: Item[] = []

        if (data.id) {
            if (data.type === "overlay") {
                items = get(overlays)[data.id!]?.items || []
            }

            if (data.type === "template") {
                items = get(templates)[data.id!]?.items || []
            }
        } else {
            const ref = _show(data.id || "active")
                .layouts("active")
                .ref()?.[0]?.[data.slide!]
            if (!ref) return null

            items =
                _show(data.id || "active")
                    .slides([ref.id])
                    .items()
                    .get(null, false)[0] || []
        }

        items = items.filter((_a, i) => data.items?.includes(i))
        return [...items]
    },
    slide: (data: any, fullGroup = false) => {
        const ref = getLayoutRef()
        let layouts: any[] = []
        const mediaData: any = {}

        // dont know why this is like this when ctrl + c
        if (data.slides) data = data.slides

        if (!Array.isArray(data)) return { slides: [], layouts: [], media: {} }

        const sortedData = data.sort((a, b) => (a.index < b.index ? -1 : 1))

        let ids = sortedData
            .map((a) => {
                if (!ref[a.index]) return ""

                // get layout
                if (a.index !== undefined) layouts.push(clone(ref[a.index].data || {}))

                return a.id || (a.index !== undefined ? ref[a.index].id : "")
            })
            .filter(Boolean)

        if (fullGroup) {
            // select all children of group
            const allSlides = _show().get("slides")
            const groupLayouts = new Map<string, any>()
            ids.forEach((id: string, index: number) => {
                const layout = layouts[index]
                if (!groupLayouts.has(id)) groupLayouts.set(id, layout)
                for (const childId of allSlides[id]?.children || []) {
                    if (!groupLayouts.has(childId)) groupLayouts.set(childId, layout?.children?.[childId] || {})
                }
            })
            ids = [...groupLayouts.keys()]
            layouts = [...groupLayouts.values()]
        }

        let slides = clone(_show().slides(ids).get())
        slides = slides.map((slide) => {
            if (slide.group !== null) return slide

            // make children parent
            // this should never be here
            delete slide.children

            const parent = ref.find((a) => a.id === slide.id)?.parent
            // check that parent is not copied
            if (ids.includes(parent?.id)) return slide

            // slide.group = ""
            slide.oldChild = slide.id

            return slide
        })

        const layoutMedia = layouts.filter((a) => a.background || a.audio?.length)
        const showMedia = _show().get()?.media || {}
        layoutMedia.forEach((layoutData) => {
            const mediaIds: string[] = []
            if (layoutData.background) mediaIds.push(layoutData.background)
            if (layoutData.audio?.length) mediaIds.push(...layoutData.audio)

            mediaIds.forEach((mediaId) => {
                const m = showMedia[mediaId]
                if (m) mediaData[mediaId] = m
            })
        })

        return { slides, layouts, media: mediaData }
    },
    group: (data: any) => copyActions.slide(data, true),
    overlay: (data: any) => {
        if (!Array.isArray(data)) return []
        return data.map((id: string) => clone(get(overlays)[id]))
    },
    template: (data: any) => {
        if (!Array.isArray(data)) return []
        return data.map((id: string) => clone(get(templates)[id]))
    },
    scene: (data: any) => {
        if (!Array.isArray(data)) return []
        return data.map((id: string) => clone(get(scenes)[id]))
    },
    effect: (data: any) => {
        if (!Array.isArray(data)) return []
        return data.map((id: string) => clone(get(effects)[id]))
    },
    media: (data: any) => {
        // copy style/filters of first selected media
        const path = data[0]?.path
        const mediaData = {}
        Object.entries(clone(get(media)[path] || {})).forEach(([key, value]) => {
            if (!mediaCopyKeys.includes(key)) return
            mediaData[key] = value
        })
        return [{ origin: path, data: mediaData, type: data[0]?.type }]
    },
    // project items
    show: (data: any) => {
        const projectItems: any[] = []
        clone(data).forEach((item) => {
            delete item.index
            projectItems.push(item)
        })
        return projectItems
    },
    stage_item: (data: any) => {
        const stageId: string = data.id || ""
        const selectedItemIds: string[] = data.items || []
        const stage = get(stageShows)[stageId]

        if (!stage || !stage.items || !selectedItemIds.length) return []

        const copiedItems = selectedItemIds.map((itemId) => {
            const item = clone(stage.items[itemId])
            return item
        })

        return copiedItems
    }
}

const pasteActions = {
    item: (data: any) => {
        if (!data || get(activePage) !== "edit") return

        if (get(activeEdit).id) {
            const type = get(activeEdit).type
            if (type === "overlay" || type === "template") {
                const store = type === "overlay" ? overlays : templates
                if (!get(store)[get(activeEdit).id!]) return
                const currentItems = clone(get(store)[get(activeEdit).id!].items || [])
                data.forEach((item) => currentItems.push(clone(item)))
                history({ id: "UPDATE", newData: { key: "items", data: currentItems }, oldData: { id: get(activeEdit).id }, location: { page: "edit", id: type + "_items" } })
                return
            }
            return
        }

        const ref = getLayoutRef()[get(activeEdit).slide!]
        if (!ref) return

        const items = data.map((item) => clone(item))
        history({ id: "UPDATE", newData: { data: items, key: "slides", keys: [ref.id], subkey: "items", index: -1 }, oldData: { id: get(activeShow)!.id }, location: { page: "edit", id: "show_key" } })
    },
    slide: (data: any, { index }: any = {}, isDuplicating: boolean = false) => {
        if (!data?.slides) return

        data = clone(data)
        const copiedIds: string[] = data.slides.map((a) => a.id)
        const newSlides: any[] = []
        const layouts: any[] = []
        // add children correctly if both parent and children is selected
        const addedChildren: string[] = data.slides.flatMap((slide) => slide.children || []).filter((childId) => copiedIds.includes(childId))

        data.slides.forEach((slide, i) => {
            if (slide.group === null && addedChildren.includes(slide.id)) return
            if (!isDuplicating && slide.group === null) slide.group = ""

            slide.id = uid()
            const slideIndex = newSlides.length
            newSlides.push(slide)

            if (slide.children) {
                const { clonedChildren, childrenLayouts } = cloneChildren(slide, data, i, addedChildren, newSlides, layouts)
                slide.children = clonedChildren
                const layout = data.layouts?.[i]
                if (layout) {
                    if (Object.keys(childrenLayouts).length) layout.children = childrenLayouts
                    else delete layout.children
                    layouts[slideIndex] = layout
                }
            } else {
                const layout = data.layouts?.[i]
                if (!layout) return
                delete layout.children
                layouts[slideIndex] = layout
            }
        })

        const showId = get(activeShow)?.id || ""
        if (!Object.keys(get(showsCache)[showId]?.slides || {}).length) {
            removeTemplatesFromShow(showId)
        }

        history({ id: "SLIDES", newData: { data: newSlides, layouts, media: data.media, index: index !== undefined ? index + 1 : undefined } })
    },
    group: (data: any, extraData: any = {}, isDuplicating: boolean = false) => pasteActions.slide(data, extraData, isDuplicating),
    overlay: (data: any) => pasteDrawerItem(data, "overlay"),
    effect: (data: any) => pasteDrawerItem(data, "effect"),
    template: (data: any) => pasteDrawerItem(data, "template"),
    scene: (data: any) => pasteDrawerItem(data, "scene"),
    // project items
    show: (data: any) => {
        const isTemplate = !!get(editingProjectTemplate)
        const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
        if (!projectId || !data?.length) return

        const currentProject = isTemplate ? get(projectTemplates)[projectId] : get(projects)[projectId]
        if (!currentProject?.shows) return

        const projectItems = [...clone(currentProject.shows), ...clone(data)]
        history({ id: "UPDATE", newData: { key: "shows", data: projectItems }, oldData: { id: projectId }, location: { page: "show", id: isTemplate ? "project_template" : "project_ref" } })
    },
    stage_item: (data: any) => {
        const stageId = get(activeStage).id
        if (!stageId || !data?.length) return

        const stage = clone(get(stageShows)[stageId])
        const newItemIds: string[] = []
        if (!stage?.items) return

        data.forEach((item) => {
            const newItemId = uid(5)
            stage.items[newItemId] = clone(item)
            newItemIds.push(newItemId)
        })

        history({
            id: "UPDATE",
            newData: { data: stage.items, key: "items" },
            oldData: { id: stageId },
            location: { page: "stage", id: "stage_item_content" }
        })
        updateSortedStageItems()

        // Select the newly pasted items
        activeStage.update((a) => {
            a.items = newItemIds
            return a
        })
    }
}

const deleteActions = {
    item: (data) => {
        if (document.activeElement?.classList.contains("edit")) return

        const editId: string = get(activeEdit).id || ""
        if (editId) {
            // overlay / template
            let currentItems: Item[] = []
            if (get(activeEdit).type === "overlay") currentItems = clone(get(overlays)[editId]?.items || [])
            if (get(activeEdit).type === "template") currentItems = clone(get(templates)[editId]?.items || [])

            const itemsToDelete = get(activeEdit).items || []
            itemsToDelete
                .sort((a, b) => b - a)
                .forEach((i: number) => {
                    if (currentItems[i]) currentItems.splice(i, 1)
                })

            const override = editId + "_delete#" + itemsToDelete.join(",")
            history({
                id: "UPDATE",
                oldData: { id: editId },
                newData: { key: "items", data: currentItems },
                location: { page: "edit", id: get(activeEdit).type + "_items", override }
            })

            return finish()
        }

        const layout = data.layout || _show().get("settings.activeLayout")
        const ref = getLayoutRef()
        const slideId = data.slideId || ref[data.slide]?.id
        if (!slideId) return

        const slideRef = ref.find((a) => a.id === slideId)
        const groupId = slideRef?.parent?.id || slideRef?.id
        const showId = get(activeShow)?.id || ""
        const items = get(activeEdit).items || []
        const currentShow = get(showsCache)[showId]
        if (currentShow?.locked || currentShow?.slides?.[groupId || ""]?.locked) {
            newToast("output.state_locked")
            return
        }

        history({
            id: "deleteItem",
            location: {
                page: "edit",
                show: get(activeShow)!,
                items,
                layout,
                slide: slideId
            }
        })

        finish()
        function finish() {
            refreshEditSlide.set(true)
            activeEdit.set({ ...get(activeEdit), items: [] })
        }
    },
    slide: (data, type: "delete" | "remove" = "delete") => {
        removeSlide(data, type)
        if (get(activePage) === "edit") refreshEditSlide.set(true)
    },
    group: (data: any) => {
        if (!Array.isArray(data)) return
        history({ id: "SLIDES", oldData: { type: "delete_group", data: data.map(({ id }: any) => ({ id })) } })
    },
    action: (data: any) => {
        historyDelete("UPDATE", data, { updater: "action" })
        data.forEach((selData) => sendMain(Main.CLOSE_MIDI, { id: selData.id }))
    },
    timer: (data: any) => {
        data.forEach((a) => {
            const id = a.id || a.timer?.id
            deleteTimer(id)
        })
    },
    global_timer: (data: any) => deleteActions.timer(data),
    variable: (data: any) => {
        data.forEach(({ id }) => deleteStore("variables", id))
    },
    interaction: (data: any) => {
        historyDelete("UPDATE", data, { updater: "interaction" })
    },
    interaction_input: (data: any) => {
        const id = get(openedInteractionId)
        interactions.update((a) => {
            if (!a[id]?.inputs) return a

            a[id].inputs.splice(data.index, 1)

            return a
        })
    },
    scene_overlay: (data: any) => {
        const sceneId = get(activeEdit).id || ""
        const scene = get(scenes)[sceneId]
        if (!scene) return

        const currentOverlays = clone(scene.content?.overlays || [])
        const index = typeof data === "number" ? data : (data?.index ?? data?.[0]?.index)
        if (index === undefined || index < 0 || index >= currentOverlays.length) return

        currentOverlays.splice(index, 1)
        const newContent = { ...clone(scene.content || {}), overlays: currentOverlays }
        history({
            id: "UPDATE",
            newData: { key: "content", data: newContent },
            oldData: { id: sceneId },
            location: { page: "drawer", id: "scene_key" }
        })

        updateActiveSceneOutputs(sceneId)
    },
    audio_stream: (data: any) => {
        audioStreams.update((a) => {
            data.forEach(({ id }) => {
                delete a[id]
            })

            return a
        })
    },
    audio: (data: any) => {
        // remove audio from playlist
        const activePlaylist = get(drawerTabsData).audio?.activeSubTab || ""
        if (!activePlaylist) return

        audioPlaylists.update((a) => {
            if (!a[activePlaylist]) return a

            const songs = clone(a[activePlaylist].songs || [])
            data.forEach((song) => {
                const currentSongIndex = songs.findIndex((path) => path === song.path)
                if (currentSongIndex >= 0) songs.splice(currentSongIndex, 1)
            })

            a[activePlaylist].songs = songs

            return a
        })
    },
    folder: async (data: any) => {
        let projectIds: string[] = []
        let folderIds: string[] = []

        data.map((a) => {
            const { projectIds: pIds, folderIds: fIds } = getProjectsInFolder(a.id)
            projectIds = projectIds.concat(pIds)
            folderIds = folderIds.concat(fIds)
        })

        // remove duplicates
        const folderIdsData = [...new Set([...folderIds, ...data.map((a) => a.id)])].map((id) => ({ id }))

        if (!projectIds.length) {
            historyDelete("UPDATE", folderIdsData, { updater: "project_folder" })
            return
        }

        if (!(await confirmCustom(translateText("actions.delete_project_folder_tip<br>popup.delete_show_confirmation?")))) return

        const projectIdsData = [...new Set(projectIds)].map((id) => ({ id }))

        historyDelete("UPDATE", projectIdsData, { updater: "project" })
        historyDelete("UPDATE", folderIdsData, { updater: "project_folder" })
    },
    project: (data: any) => historyDelete("UPDATE", data, { updater: "project" }),
    project_template: (data: any) => historyDelete("UPDATE", data, { updater: "project_template" }),
    stage: (data: any) => historyDelete("UPDATE", data, { updater: "stage" }),
    category_shows: (data: any) => historyDelete("UPDATE", data, { updater: "category_shows" }),
    category_media: (data: any) => historyDelete("UPDATE", data, { updater: "category_media" }),
    category_audio: (data: any) => {
        if (get(audioPlaylists)[data[0]]) historyDelete("UPDATE", data, { updater: "audio_playlists" })
        else historyDelete("UPDATE", data, { updater: "category_audio" })
    },
    category_overlays: (data: any) => historyDelete("UPDATE", data, { updater: "category_overlays" }),
    category_templates: (data: any) => historyDelete("UPDATE", data, { updater: "category_templates" }),
    player: (data: any) => historyDelete("UPDATE", data, { updater: "player_video" }),
    overlay: (data: any) => historyDelete("UPDATE", data, { updater: "overlay" }),
    scene: (data: any) => historyDelete("UPDATE", data, { updater: "scene" }),
    effect: (data: any) => historyDelete("UPDATE", data, { updater: "effect" }),
    template: async (data: any) => {
        const ids = data.map((id) => id)

        // check if template is used anywhere
        // STYLES
        let styleTemplates: string[] = []
        Object.values(get(styles)).forEach((a) => {
            if (a.template) styleTemplates.push(a.template)
            if (a.templateScripture) styleTemplates.push(a.templateScripture)
        })
        if (ids.some((id) => styleTemplates.includes(id))) {
            if (!(await confirmCustom(translateText("This template is in use by Styles.<br>popup.delete_show_confirmation?")))) return
        }
        // SCRIPTURE
        if (ids.includes(get(scriptureSettings).template)) {
            if (!(await confirmCustom(translateText("This template is in use by Scripture.<br>popup.delete_show_confirmation?")))) return
        }
        // TEMPLATE (First slide template)
        let firstSlideTemplateIds: string[] = []
        Object.values(get(templates)).forEach((a) => {
            if (a.settings?.firstSlideTemplate) firstSlideTemplateIds.push(a.settings.firstSlideTemplate)
        })
        if (ids.some((id) => firstSlideTemplateIds.includes(id))) {
            if (!(await confirmCustom(translateText('This template is in use by Templates as "First slide template".<br>popup.delete_show_confirmation?"')))) return
        }
        // SHOWS (skip)
        // Style overwrites (not relevant as it's not in the global list)

        historyDelete("UPDATE", data, { updater: "template" })
    },
    category_scripture: (data: any) => {
        scriptures.update((a) => {
            data.forEach((id: string) => {
                let key: string | null = null
                Object.entries(a).forEach(([sId, value]) => {
                    if (value.id === id || sId === id) key = sId
                })

                if (key) delete a[key]
            })
            return a
        })
    },
    event: (data: any) => {
        history({ id: "UPDATE", newData: { id: data.id }, location: { page: "drawer", id: "event" } })
    },
    midi: (data: any) => {
        data = data[0]
        const id: string = data.id

        const key = data.type === "in" ? "receiveMidi" : "sendMidi"

        // remove from all layouts
        const ref = getLayoutRef()
        ref.forEach((slideRef, i) => {
            const slideActions = clone(slideRef.data.actions) || {}
            if (slideActions[key] !== id) return
            delete slideActions[key]

            history({ id: "SHOW_LAYOUT", newData: { key: "actions", data: slideActions, indexes: [i] } })
        })

        if (data.type === "in") {
            actions.update((a) => {
                delete a[id]
                return a
            })
            return
        }

        // remove this
        const showMidi = _show().get("midi") || {}
        delete showMidi[id]
        _show().set({ key: "midi", value: showMidi })
    },
    show_drawer: () => {
        activePopup.set("delete_show")
        return false
    },
    // "remove"
    show: (data: any) => {
        const isTemplate = !!get(editingProjectTemplate)
        const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
        const currentProject = isTemplate ? get(projectTemplates)[projectId || ""] : get(projects)[projectId || ""]
        if (!currentProject) return

        const projectItems = currentProject.shows || []
        const indexes: number[] = []

        // don't remove private shows
        data.forEach(({ index }) => {
            const projectRef = projectItems[index]
            if (!projectRef) return

            if (projectRef.type === "show" || projectRef.type === undefined) {
                const isPrivate = _show(projectRef.id).get("private")
                if (isPrivate) return
            }
            indexes.push(index)
        })

        if (get(activeShow)?.index !== undefined && indexes.includes(get(activeShow)!.index!)) {
            activeShow.update((a) => {
                delete a!.index
                return a
            })

            if (get(activeShow)!.type === "section") {
                activeShow.set(null)
            }

            // if "collapsed mode" is enabled in the project, then select the section the removed show was in so it does not collapse
            if (get(projects)[projectId || ""].sectionsCollapsed) {
                const removedShowIndex = indexes[0]
                for (let i = removedShowIndex - 1; i >= 0; i--) {
                    const show = projectItems[i]
                    if (show?.type === "section") {
                        activeShow.set({ ...show, index: i })
                        break
                    }
                }
            }
        }

        history({ id: "UPDATE", newData: { key: "shows", data: projectItems.filter((_a, i) => !indexes.includes(i)) }, oldData: { id: projectId }, location: { page: "show", id: isTemplate ? "project_template" : "project_key" } })
    },
    layout: (data: any) => {
        if (!data.length) return

        // keep at least one layout
        if (data.length === _show().layouts().get().length) {
            data = data.slice(0, -1)
        }

        data.forEach((id: string) => {
            history({ id: "UPDATE", newData: { id: get(activeShow)?.id }, oldData: { key: "layouts", subkey: id }, location: { page: "show", id: "show_layout" } })
        })

        // remove from active project if any
        projects.update((a) => {
            if (!a[get(activeProject) || ""]?.shows) return a

            data.forEach((layoutId: string) => {
                a[get(activeProject) || ""].shows.forEach((show) => {
                    if (show.layout !== layoutId) return

                    delete show.layout
                    delete show.layoutInfo
                })
            })

            return a
        })
    },
    video_subtitle: (data: any) => {
        const index = data.index
        const id = get(activeShow)?.id || ""
        if (!id) return

        media.update((a) => {
            if (a[id]?.tracks?.[index]) {
                a[id].tracks!.splice(index, 1)
                // reset tracks if all deleted, so any embedded tracks can be readded
                if (!a[id].tracks!.length) delete a[id].tracks
            }
            return a
        })
    },
    video_marker: (data: any) => {
        const index = data.index
        const id = get(activeShow)?.id || ""
        if (!id) return

        videoMarkers.update((a) => {
            a[id].splice(index, 1)

            return a
        })
    },
    theme: (data: any) => {
        data.forEach(({ id }) => {
            if (id === "default") return
            history({ id: "UPDATE", newData: { id }, location: { page: "settings", id: "settings_theme" } })
        })
    },
    style: (data: any) => {
        data.forEach(({ id }) => {
            history({ id: "UPDATE", newData: { id }, location: { page: "settings", id: "settings_style" } })
        })
    },
    output: (data: any) => {
        data.forEach(({ id }) => {
            // close it in the main process too, else e.g. a Blackmagic output keeps running and holds its device
            send(OUTPUT, ["REMOVE"], { id })
            history({ id: "UPDATE", newData: { id }, location: { page: "settings", id: "settings_output" } })
            removeOutputAudioChannel(id)
        })

        currentOutputSettings.set(Object.keys(get(outputs))[0])
    },
    profile: (data: any) => {
        data.forEach(({ id }) => {
            history({ id: "UPDATE", newData: { id }, location: { page: "settings", id: "settings_profile" } })
        })

        // clear admin user also if all other users are deleted
        const profileList = Object.keys(get(profiles)).filter((id) => id !== "admin")
        if (!profileList.length) profiles.set({})
    },
    audio_channel: (data: any) => {
        const channelId = data?.[0]?.id || data?.[0]
        if (!channelId) return
        audioRouting.update((c) => {
            if (!c?.channels?.length) return c

            const list = c.channels
            const index = list.findIndex((m) => m.id === channelId)
            if (index <= 0) return c // First channel ("main") cannot be deleted

            list.splice(index, 1)
            const connections = c.connections.filter((conn) => conn.from !== channelId && conn.to !== channelId)
            return { ...c, channels: list, connections }
        })
    },
    tag: (data: any) => {
        const tagId = data[0]?.id || ""
        history({ id: "UPDATE", newData: { id: tagId }, location: { page: "show", id: "tag" } })
    },
    chord: (data: any) => {
        data = data[0]

        const item: Item = _show().slides([data.slideId]).items([data.itemIndex]).get()[0][0]

        const newLines = clone(item.lines || [])
        const currentChordIndex = newLines[data.index].chords?.findIndex((a) => a.id === data.chord.id) ?? -1
        if (currentChordIndex < 0) return

        newLines[data.index].chords!.splice(currentChordIndex, 1)

        _show()
            .slides([data.slideId])
            .items([data.itemIndex])
            .set({ key: "lines", values: [newLines] })
    },
    stage_item: (data: any) => {
        const activeItems = get(activeStage).items || []
        if (!data.id || !activeItems.length) return

        stageShows.update((a) => {
            if (!a[data.id]) return a

            activeItems.forEach((itemId) => {
                delete a[data.id].items[itemId]
            })
            a[data.id].modified = Date.now()
            return a
        })
        activeStage.set({ ...get(activeStage), items: [] })
        updateSortedStageItems()
    }
}

const duplicateActions = {
    event: (data: any) => {
        const event = clone(get(events)[data.id])
        if (!event) return

        event.name += " 2"
        event.repeat = false
        delete event.group
        delete event.repeatData

        history({ id: "UPDATE", newData: { data: event }, location: { page: "drawer", id: "event" } })
    },
    show: (data: any) => {
        const isTemplate = !!get(editingProjectTemplate)
        const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
        if (!projectId) return

        data = data.map((a) => {
            const newShowRef = clone(a)
            delete newShowRef.index
            if (!newShowRef.type) newShowRef.type = "show"
            if (newShowRef.type === "show") delete newShowRef.name
            else if (newShowRef.type === "section") newShowRef.id = uid()
            return newShowRef
        })

        if (isTemplate) {
            projectTemplates.update((a) => {
                if (!a[projectId]?.shows) return a
                a[projectId].shows.push(...data)
                a[projectId].modified = Date.now()
                return a
            })
            return
        }

        projects.update((a) => {
            if (!a[projectId]?.shows) return a
            a[projectId].shows.push(...data)
            a[projectId].modified = Date.now()
            return a
        })
    },
    show_drawer: (data: any) => duplicateShows(data),
    stage: (data: any) => {
        const stageId = data[0].id
        const stage = get(stageShows)[stageId]
        history({ id: "UPDATE", newData: { data: clone(stage) }, location: { page: "stage", id: "stage" } })
    },
    stage_item: (data: any) => {
        const stageId: string = data.id || ""
        const selectedItemIds: string[] = data.items || []
        const stage = clone(get(stageShows)[stageId])
        if (!stage?.items) return

        selectedItemIds.forEach((itemId) => {
            const item = clone(stage.items[itemId])
            stage.items[uid(5)] = item
        })

        history({ id: "UPDATE", newData: { data: stage.items, key: "items" }, oldData: { id: stageId }, location: { page: "stage", id: "stage_item_content" } })
        updateSortedStageItems()
    },
    layout: (data?: { name?: string; id?: string; newId?: string }[]) => {
        const showId = get(activeShow)?.id
        if (!showId) return

        const layoutId = data?.[0]?.id || get(showsCache)[showId]?.settings?.activeLayout
        if (!layoutId) return

        const newLayout = clone(get(showsCache)[showId]?.layouts?.[layoutId])
        if (!newLayout) return

        const customName = data?.[0]?.name
        if (customName) newLayout.name = customName
        else newLayout.name += " 2"

        const newId = data?.[0]?.newId || uid()
        history({ id: "UPDATE", newData: { key: "layouts", subkey: newId, data: newLayout }, oldData: { id: get(activeShow)?.id }, location: { page: "show", id: "show_layout" } })
    },
    folder: (data: any) => {
        // duplicate projects folder and all of the projects inside
        // intentionally no undo: the recursive tree duplication has no batch history entry,
        // and per-item entries could partially undo into orphaned children (deleting the copy has undo)
        const newProjects: Project[] = []

        folders.update((a) => {
            data.forEach((folder) => {
                const id = folder.id
                folder = a[id]
                const parent = Object.values(a).find((a1) => a1.parent === a1.id) || folder.parent
                const newId = uid()
                a[newId] = { ...clone(folder), name: folder.name + " 2", parent }
                duplicateFolder(id, newId)
            })

            function duplicateFolder(oldParent: string, newParent: string) {
                let folderList: Folder[] = Object.entries(a).map(([id, folder]) => ({ id, ...folder }))
                folderList = folderList.filter((a1) => a1.parent === oldParent)

                folderList.forEach((folder) => {
                    const newId = uid()
                    a[newId] = { ...clone(folder), parent: newParent }
                    delete a[newId].id
                    duplicateFolder(folder.id!, newId)
                })

                const projectList = removeDeleted(keysToID(get(projects))).filter((project) => project.parent === oldParent)
                projectList.forEach((project) => {
                    const cloned = clone(project)
                    delete cloned.origin
                    newProjects.push({ ...cloned, parent: newParent })
                })
            }

            return a
        })

        projects.update((a) => {
            newProjects.forEach((project) => {
                a[uid()] = project
            })

            return a
        })
    },
    project: (data: any) => {
        data.forEach((selData) => {
            const project = clone(get(projects)[selData.id])
            if (!project) return

            delete project.origin
            const id = uid()
            history({ id: "UPDATE", newData: { data: project, replace: { name: project.name + " 2" } }, oldData: { id }, location: { page: "show", id: "project" } })
        })
    },
    theme: (data: any) => {
        data.forEach(({ id }) => {
            const theme = clone(get(themes)[id])
            let name = theme.name
            if (theme.default) name = translateText("themes." + name)

            history({ id: "UPDATE", newData: { data: theme, replace: { default: false, name: name + " 2" } }, location: { page: "settings", id: "settings_theme" } })
        })
    },
    style: (data: any) => {
        data.forEach(({ id }) => {
            const style = clone(get(styles)[id])
            id = uid()
            history({ id: "UPDATE", newData: { data: style, replace: { name: style.name + " 2" } }, oldData: { id }, location: { page: "settings", id: "settings_style" } })
        })
    },
    output: (data: any) => {
        data.forEach(({ id }) => {
            const output = clone(get(outputs)[id])
            id = uid()
            history({ id: "UPDATE", newData: { data: output, replace: { name: output.name + " 2" } }, oldData: { id }, location: { page: "settings", id: "settings_output" } })
        })
    },
    profile: (data: any) => {
        data.forEach(({ id }) => {
            if (!id) return

            const profile = clone(get(profiles)[id])
            id = uid()
            history({ id: "UPDATE", newData: { data: profile, replace: { name: profile.name + " 2" } }, oldData: { id }, location: { page: "settings", id: "settings_profile" } })
        })
    },
    action: (data: any) => {
        actions.update((a) => {
            data.forEach(({ id }) => {
                if (!a[id] || a[id].shows?.length) return

                const newAction = clone(a[id])
                // newAction.name = data.length === 1 ? "" : newAction.name + " 2"
                newAction.name = newAction.name + " 2"

                const newId = uid()
                a[newId] = newAction

                if (data.length === 1) {
                    popupData.set({ id: newId })
                    activePopup.set("action")
                }
            })

            return a
        })

        selected.set({ id: null, data: [] })
    },
    global_timer: (data: any) => {
        timers.update((a) => {
            data.forEach(({ id }) => {
                const newTimer = clone(a[id])
                // newTimer.name = data.length === 1 ? "" : newTimer.name + " 2"
                newTimer.name = newTimer.name + " 2"

                const newId = uid()
                a[newId] = newTimer

                if (data.length === 1) {
                    select("timer", { id: newId })
                    activePopup.set("timer")
                }
            })

            return a
        })
    },
    variable: (data: any) => {
        variables.update((a) => {
            data.forEach(({ id }) => {
                const newVariable = clone(a[id])
                // add name (can't rename currently)
                // newVariable.name = newVariable.name + " 2"
                newVariable.name = data.length === 1 ? "" : newVariable.name + " 2"

                const newId = uid()
                a[newId] = newVariable

                if (data.length === 1) {
                    selected.set({ id: "variable", data: [{ id: newId }] })
                    activePopup.set("variable")
                }
            })

            return a
        })
    }
}

function pasteDrawerItem(data: any, type: "overlay" | "effect" | "template" | "scene") {
    data?.forEach((item) => {
        const newItem = clone(item)
        delete newItem.isDefault
        newItem.name += " (2)"
        const newId = uid()
        history({ id: "UPDATE", newData: { data: newItem }, oldData: { id: newId }, location: { page: "drawer", id: type } })
        if (data.length === 1) activeRename.set(type + "_" + newId)
    })
}

function cloneChildren(slide, data, i, addedChildren, newSlides, layouts) {
    const clonedChildren: string[] = []
    const childrenLayouts: any = {}

    slide.children.forEach((childId: string) => {
        const sourceIndex = data.slides.findIndex((slide) => slide.id === childId)
        if (sourceIndex < 0) return
        const childSlide: any = clone(data.slides[sourceIndex])

        addedChildren.push(childId)
        const oldId = childSlide.id
        childSlide.id = uid()
        delete childSlide.oldChild
        clonedChildren.push(childSlide.id)

        const childIndex = newSlides.length
        newSlides.push(childSlide)

        const layout = data.layouts?.[sourceIndex] || data.layouts?.[i]?.children?.[oldId] || {}
        childrenLayouts[childSlide.id] = layout
        layouts[childIndex] = layout
    })

    return { clonedChildren, childrenLayouts }
}

const videoKeys = ["speed", "volume"]
const mediaCopyKeys = ["filter", "fit", "flipped", "flippedY", "blend", "speed", "volume", "videoType"]
function mediaPaste(data: any) {
    if (!data || get(selected).id !== "media") return

    const selectedMedia = get(selected).data || []
    const multipleTypes = new Set(selectedMedia.map((a) => a.type)).size > 1

    media.update((a) => {
        selectedMedia.forEach(({ path, type }) => {
            // only paste on media with same type (if mixed selection) & don't paste back on itself
            if ((multipleTypes && type !== data.type) || path === data.path) return

            if (!a[path]) a[path] = {}
            mediaCopyKeys.forEach((key) => {
                if (videoKeys.includes(key) && type !== "video") return

                if (data.data[key] === undefined) delete a[path][key]
                else a[path][key] = data.data[key]
            })
        })
        return a
    })
}

// HELPER FUNCTIONS

const exludedCategories = ["all", "unlabeled", "favourites", "effects_library", "pixabay"]
function historyDelete(id, data, { updater } = { updater: "" }) {
    data = data.filter((a) => !exludedCategories.includes(a.id || a))

    // set as deleted (for defaults)
    if (["template", "overlay", "effect"].includes(updater)) {
        deletedDefaults.update((a) => {
            if (updater === "template") a.templates = getDeletedArray("templates")
            if (updater === "overlay") a.overlays = getDeletedArray("overlays")
            if (updater === "effect") a.effects = getDeletedArray("effects")
            return a

            function getDeletedArray(key: string) {
                let deletedIds = data.map((a) => a.id || a)

                // only defaults
                deletedIds = deletedIds.filter((id) => {
                    if (updater === "template") return get(templates)[id]?.isDefault
                    if (updater === "overlay") return get(overlays)[id]?.isDefault
                    if (updater === "effect") return get(effects)[id]?.isDefault
                    return false
                })

                // remove any duplicates
                deletedIds = [...(a[key] || []), ...new Set(deletedIds)]

                return deletedIds
            }
        })
    }

    data.forEach((a: any) => history({ id, newData: { id: a.id || a }, location: { page: get(activePage) as any, id: updater || undefined } }))
}

async function duplicateShows(selectedData: any) {
    await loadShows(selectedData.map(({ id }) => id))
    let newIds: string[] = []
    selectedData.forEach(async ({ id }) => {
        const projectId = id === "show" ? get(activeProject) : null
        const newId = await duplicateShow(id, projectId, true)
        if (newId !== id) newIds.push(newId)
    })

    setTimeout(() => {
        // update list instantly
        updateShowsList(get(shows))

        // activate rename
        if (newIds.length === 1) activeRename.set("show_drawer_" + newIds[0])
    })
}

export async function duplicateShow(id: string, projectId?: string | null, alreadyLoaded: boolean = false): Promise<string> {
    if (!alreadyLoaded) await loadShows([id])
    const show = clone(get(showsCache)[id])
    if (!show) return id

    show.name = checkName(show.name)
    if (!show.timestamps) show.timestamps = { created: Date.now(), modified: Date.now(), used: null }
    else show.timestamps.modified = Date.now()

    const newId = uid()
    history({ id: "UPDATE", newData: { data: show, remember: { project: projectId || null } }, oldData: { id: newId }, location: { page: "show", id: "show" } })
    return newId
}
