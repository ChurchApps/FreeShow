import { get } from "svelte/store"
import { uid } from "uid"
import { EXPORT, OUTPUT } from "../../../types/Channels"
import type { HistoryPages } from "../../../types/History"
import { Main } from "../../../types/IPC/Main"
import type { MediaStyle, Selected, SelectIds } from "../../../types/Main"
import type { Item, LayoutRef, SlideData } from "../../../types/Show"
import { AudioPlayer } from "../../audio/audioPlayer"
import { duplicateEffectInStack, removeEffectFromStack } from "../../audio/effects/audioEffectsHelpers"
import { ShowObj } from "../../classes/Show"
import { markItemsAsPlayed } from "../../converters/project"
import { sendMain } from "../../IPC/main"
import { cameraManager } from "../../media/cameraManager"
import { changeSlideGroups, mergeSlides, mergeTextboxes, splitItemInTwo, VIRTUAL_BREAK_CHAR } from "../../show/slides"
import {
    $,
    actions,
    activeActionTagFilter,
    activeAudioEffects,
    activeDrawerTab,
    activeEdit,
    activeFocus,
    activeMediaTagFilter,
    activePage,
    activePlayerTagFilter,
    activePopup,
    activeRecording,
    activeRename,
    activeShow,
    activeStage,
    activeStyle,
    activeTagFilter,
    activeTimers,
    activeTimerTagFilter,
    activeVariableTagFilter,
    audioChannelsData,
    audioFolders,
    categories,
    colorbars,
    currentOutputSettings,
    drawer,
    drawerTabsData,
    editingProjectTemplate,
    editMode,
    effects,
    effectsLibrary,
    eventEdit,
    events,
    focusMode,
    forceClock,
    guideActive,
    interactions,
    livePrepare,
    media,
    mediaFolders,
    mediaOptions,
    openedInteractionId,
    openScripture,
    outLocked,
    outputs,
    overlayCategories,
    overlays,
    playerVideos,
    popupData,
    previousShow,
    profiles,
    projects,
    projectTemplates,
    projectView,
    quickSearchActive,
    refreshEditSlide,
    scenes,
    scriptures,
    selected,
    settingsTab,
    showRecentlyUsedProjects,
    shows,
    showsCache,
    slidesOptions,
    sorted,
    special,
    stageShows,
    styles,
    templateCategories,
    templates,
    themes,
    timers,
    toggleOutputEnabled,
    variables
} from "../../stores"
import { escapeRegExp, hideDisplay, isOutputWindow, newToast, triggerFunction, wait } from "../../utils/common"
import { setExampleEffects, setExampleOverlays, setExampleTemplates } from "../../utils/createData"
import { translateText } from "../../utils/language"
import { confirmCustom } from "../../utils/popup"
import { openLinkProviderDialog, unlinkProjectItems } from "../../utils/providerItemLinks"
import { send } from "../../utils/request"
import { initializeClosing, save } from "../../utils/save"
import { updateThemeValues } from "../../utils/updateSettings"
import { getActionTriggerId } from "../actions/actions"
import { moveStageConnection } from "../actions/apiHelper"
import { midiInListen } from "../actions/midi"
import { hidInListen } from "../actions/hid"
import { createScriptureShow, openActiveInRouteBible } from "../drawer/bible/scripture"
import { deleteCalendarEvents } from "../drawer/calendar/calendars"
import { startOutputRecording, stopMediaRecorder } from "../drawer/live/recorder"
import { playPauseGlobal } from "../drawer/timers/timers"
import { addChords } from "../edit/scripts/chords"
import { copyItemToSlides, deleteLinkedItemFromSlides, rearrangeItems, rearrangeStageItems } from "../edit/scripts/itemHelpers"
import { getItemText, getSelectionRange } from "../edit/scripts/textStyle"
import { clone, removeDuplicates, sortObjectNumbers } from "../helpers/array"
import { copy, cut, deleteAction, duplicate, paste, selectAll } from "../helpers/clipboard"
import { history, redo, undo } from "../helpers/history"
import { getExtension, getFileName, getMediaLayerType, getMediaStyle, getMediaType, removeExtension, splitPath } from "../helpers/media"
import { defaultOutput, getCurrentStyle, getFirstActiveOutput, isOutputBound, resolveOutputId, setOutput, toggleOutput, toggleOutputs, updateActiveSceneOutputs } from "../helpers/output"
import { select } from "../helpers/select"
import { bindSlidesToOutput, checkName, formatToFileName, getLayoutRef, openShow, removeTemplatesFromShow, updateShowsList } from "../helpers/show"
import { changeSingleOutputStyle, sendMidi } from "../helpers/showActions"
import { _show } from "../helpers/shows"
import { getMenuTagId, openTagManager, toggleSelectionTags, toggleTagFilter } from "../helpers/tags"
import { clearSlide } from "../output/clear"
import { TimelineActions, type TimelineType } from "../timeline/TimelineActions"
import { defaultThemes } from "../settings/tabs/defaultThemes"
import { activeProject } from "./../../stores"
import type { ContextMenuItem } from "./contextMenus"

interface ObjData {
    sel: Selected | null
    actionItem: HTMLElement | null
    enabled: boolean
    contextElem: HTMLElement | null
    menu: ContextMenuItem
}

export function menuClick(id: string, enabled = true, menu: ContextMenuItem | null = null, contextElem: HTMLElement | null = null, actionItem: HTMLElement | null = null, sel: Selected | null = null) {
    if (!clickActions[id]) return console.error("MISSING CONTEXT: ", id)

    if (sel?.id) sel.id = sel.id.split("___")[0] as SelectIds // different selection ID, same action (currently used to seperate scripture navigation buttons)

    const obj = { sel, actionItem, enabled, contextElem, menu }
    console.info("MENU CLICK: " + id, obj)

    clickActions[id](obj)
}

function getTimelineActions(obj: ObjData) {
    const type = (obj.contextElem?.dataset.timelineType || "show") as TimelineType
    return TimelineActions.getInstance(type)
}

const clickActions = {
    // file
    save: () => save(),
    import_more: () => activePopup.set("import"),
    export_more: () => activePopup.set("export"),
    settings: () => {
        if (get(activePage) === "stage") settingsTab.set("connection")
        else if (get(activePage) === "settings") settingsTab.set("general")
        activePage.set("settings")
    },
    quit: () => initializeClosing(),
    // view
    focus_mode: () => {
        const project = get(projects)[get(activeProject) || ""]
        if (!project?.shows?.length) {
            newToast("empty.project_select")
            return
        }

        previousShow.set(null)
        activeShow.set(null)
        showRecentlyUsedProjects.set(false)

        // close drawer
        const minDrawerHeight = 40
        const drawerIsOpened = get(drawer).height > minDrawerHeight
        if (drawerIsOpened) drawer.set({ height: minDrawerHeight, stored: get(drawer).height })

        const firstItem = project.shows[0]
        if (firstItem) activeFocus.set({ id: firstItem.id, index: 0, type: firstItem.type })

        activePage.set("show")
        focusMode.set(!get(focusMode))
    },
    fullscreen: () => sendMain(Main.FULLSCREEN),
    // edit
    undo: () => undo(),
    redo: () => redo(),
    history: () => activePopup.set("history"),
    cut: () => cut(),
    copy: () => copy(),
    copy_id: (obj: ObjData) => {
        let itemId: string | undefined = undefined
        const sel = obj.sel
        if (sel?.data?.[0]) {
            if (typeof sel.data[0] === "string") itemId = sel.data[0]
            else if (typeof sel.data[0] === "object" && sel.data[0] !== null) itemId = sel.data[0].id
        }
        if (!itemId && obj.contextElem?.id) itemId = obj.contextElem.id

        if (itemId) {
            navigator.clipboard.writeText(itemId)
            newToast("actions.copied")
        }
    },
    text_copy: (obj: ObjData) => {
        const editElem = obj.contextElem?.closest?.(".edit") as HTMLElement | null
        if (!editElem) return

        focusAndRestoreSelection(editElem)
        document.execCommand("copy")
    },
    text_cut: (obj: ObjData) => {
        const editElem = obj.contextElem?.closest?.(".edit") as HTMLElement | null
        if (!editElem) return

        focusAndRestoreSelection(editElem)
        document.execCommand("cut")
        if (editElem instanceof HTMLTextAreaElement) {
            editElem.dispatchEvent(new Event("input", { bubbles: true }))
            editElem.dispatchEvent(new Event("change", { bubbles: true }))
        }
    },
    text_paste: (obj: ObjData) => {
        const editElem = obj.contextElem?.closest?.(".edit") as HTMLElement | null
        if (!editElem) return

        navigator.clipboard
            .readText()
            .then((text) => {
                if (!text) return
                focusAndRestoreSelection(editElem)
                document.execCommand("insertText", false, text)
                if (editElem instanceof HTMLTextAreaElement) {
                    editElem.dispatchEvent(new Event("input", { bubbles: true }))
                    editElem.dispatchEvent(new Event("change", { bubbles: true }))
                }
            })
            .catch(() => {})
    },
    insert_virtual_break: (obj: ObjData) => {
        const editElem = obj.contextElem?.closest?.(".edit") as HTMLElement | null
        if (!editElem) return

        focusAndRestoreSelection(editElem)
        document.execCommand("insertText", false, VIRTUAL_BREAK_CHAR)
        if (editElem instanceof HTMLTextAreaElement) {
            editElem.dispatchEvent(new Event("input", { bubbles: true }))
            editElem.dispatchEvent(new Event("change", { bubbles: true }))
        }
    },
    paste: (obj: ObjData) => paste(null, {}, obj.contextElem),
    // view
    // help
    docs: () => sendMain(Main.URL, "https://freeshow.app/docs"),
    shortcuts: () => activePopup.set("shortcuts"),
    about: () => activePopup.set("about"),
    quick_search: () => quickSearchActive.set(true),
    quick_start_guide: () => guideActive.set(true),

    // main
    custom_text: () => activePopup.set("custom_text"),
    rename: (obj: ObjData) => {
        const id = obj.sel?.id || obj.contextElem?.id
        if (!id) return
        const data = obj.sel?.data?.[0] || {}

        const renameById = ["show_drawer", "project", "folder", "stage", "theme", "style", "output", "tag", "profile", "interaction"]
        const renameByIdDirect = ["overlay", "template", "player", "effect", "scene"]

        if (renameById.includes(id)) activeRename.set(id + "_" + data.id)
        else if (renameByIdDirect.includes(id)) activeRename.set(id + "_" + data)
        else if (obj.contextElem?.classList?.contains("#layout")) {
            selected.set({ id: "layout", data: [{ id: obj.contextElem?.id.slice(1) }] })
            activePopup.set("rename")
        } else if (obj.contextElem?.classList?.contains("#audio_channel") || obj.contextElem?.classList?.contains("#audio_channel_main")) {
            selected.set({ id: "audio_channel", data: [{ id: obj.contextElem?.id }] })
            activePopup.set("rename")
        } else if (obj.contextElem?.classList?.contains("#bible_book_local")) {
            selected.set({ id: "bible_book", data: [{ index: Number(obj.contextElem?.id) }] })
            activePopup.set("rename")
        } else if (obj.contextElem?.classList?.contains("#calendar_item")) {
            selected.set({ id: "calendar", data: [{ id: obj.contextElem?.id }] })
            activePopup.set("rename")
        } else if (id === "slide" || id === "group" || id === "audio_effect") activePopup.set("rename")
        else if (id === "show") activeRename.set("show_" + data.id + "#" + data.index)
        else if (obj.contextElem?.classList?.contains("#project_template")) activeRename.set("project_" + id)
        else if (obj.contextElem?.classList?.contains("#video_subtitle")) activeRename.set("subtitle_" + id)
        else if (obj.contextElem?.classList?.contains("#video_marker")) activeRename.set("marker_" + id)
        else if (id?.includes("category")) activeRename.set("category_" + get(activeDrawerTab) + "_" + data)
        else console.error("Missing rename", obj)
    },
    sort_shows: (obj: ObjData) => sort(obj, "shows"),
    sort_projects: (obj: ObjData) => sort(obj, "projects"),
    sort_media: (obj: ObjData) => sort(obj, "media"),
    media_view: (obj: ObjData) => {
        mediaOptions.update((a) => ({ ...a, view: obj.menu.id as any }))
    },
    remove: (obj: ObjData) => {
        if (obj.sel && deleteAction(obj.sel)) return

        if (obj.contextElem?.classList.value.includes("#layout")) {
            const id = obj.contextElem.id?.slice(1) || ""
            deleteAction({ id: "layout", data: [id] })
            return
        }

        if (obj.contextElem?.classList.contains("#slide_recorder_item")) {
            const index = obj.contextElem.id.slice(1)
            const activeLayout = _show().get("settings.activeLayout")
            const layout = clone(_show().get("layouts")[activeLayout] || {})
            layout.recording?.[0].sequence.splice(index, 1)

            history({ id: "UPDATE", newData: { key: "layouts", subkey: activeLayout, data: layout }, oldData: { id: get(activeShow)?.id }, location: { page: "show", id: "show_layout" } })
            return
        }

        const id = obj.sel?.id
        if (id === "audio_effect") {
            effectsLibrary.update((a) => {
                obj.sel?.data.forEach((audio) => {
                    const path = audio.path || audio.id
                    const index = a.findIndex((effect) => effect.path === path)
                    if (index < 0) return

                    a.splice(index, 1)
                })
                return a
            })
            return
        }

        console.error("COULD NOT REMOVE", obj)
    },
    recolor: (obj: ObjData) => {
        if (obj.contextElem?.classList?.contains("#audio_channel") || obj.contextElem?.classList?.contains("#audio_channel_main")) {
            selected.set({ id: "audio_channel", data: [{ id: obj.contextElem?.id }] })
        } else if (obj.contextElem?.classList?.contains("#calendar_item")) {
            const calendarName = obj.contextElem.id
            const calColor = Object.values(get(events)).find((e) => e.origin === calendarName)?.color || "#FF5733"
            selected.set({ id: "calendar", data: [{ id: calendarName, color: calColor }] })
        }

        // "slide" || "group" || "overlay" || "template" || "output" || "effect"
        activePopup.set("color")
    },
    remove_group: (obj: ObjData) => {
        removeSlide(obj.sel?.data || [], "remove")
        if (get(activePage) === "edit") refreshEditSlide.set(true)
    },
    delete_slide: (obj: ObjData) => clickActions.delete(obj),
    delete_group: (obj: ObjData) => clickActions.delete(obj),
    delete: (obj: ObjData) => {
        // delete shows from project
        if (obj.sel?.id === "show") {
            // wait to delete until after they are removed from project
            setTimeout(() => {
                const sel: Selected = { ...obj.sel!, id: "show_drawer" }
                selected.set(sel)
                clickActions.delete({ ...obj, sel })
            })
        }

        if (obj.contextElem?.classList.value.includes("#audio_channel")) {
            deleteAction({ id: "audio_channel", data: [{ id: obj.contextElem.id }] })
            return
        }

        if (obj.contextElem?.classList.value.includes("#audio_effect_item")) {
            const effectId = obj.contextElem.id
            const channelId = obj.contextElem.dataset.channel || get(activeAudioEffects) || "main"
            const idxStr = obj.contextElem.dataset.index
            const index = idxStr !== undefined ? Number(idxStr) : -1
            removeEffectFromStack(index >= 0 ? index : effectId, channelId)
            return
        }

        if (updateEffectItem(obj, (items, index) => items.splice(index, 1))) return

        if (obj.contextElem?.classList.value.includes("#timeline_node")) {
            triggerFunction("delete_selected_nodes")
            return
        }

        if (obj.contextElem?.classList.value.includes("#project_template")) {
            deleteAction({ id: "project_template", data: [{ id: obj.contextElem.id }] })
            return
        }
        if (obj.contextElem?.classList.value.includes("#video_subtitle")) {
            deleteAction({ id: "video_subtitle", data: { index: obj.contextElem.id } })
            return
        }
        if (obj.contextElem?.classList.value.includes("#video_marker")) {
            deleteAction({ id: "video_marker", data: { index: obj.contextElem.id } })
            return
        }
        if (obj.contextElem?.classList.value.includes("#event")) {
            deleteAction({ id: "event", data: { id: obj.contextElem.id } })
            return
        }
        if (obj.contextElem?.classList.value.includes("#calendar_item")) {
            deleteCalendarEvents(obj.contextElem.id)
            return
        }
        if (obj.contextElem?.classList.value.includes("#interaction_input")) {
            deleteAction({ id: "interaction_input", data: { index: Number(obj.contextElem.id?.slice(1)) } })
            return
        }

        if (obj.sel && deleteAction(obj.sel)) return

        // THIS MUST BE LAST (otherwise deleteing e.g. an event while the editbox is selected will delete that instead)
        // delete slide item using context menu, or menubar action
        if (obj.contextElem?.classList.value.includes("#edit_box") || (!obj.sel?.id && get(activeEdit).slide !== undefined && get(activeEdit).items.length)) {
            deleteAction({ id: "item", data: { slide: get(activeEdit).slide } })
            return
        }
        if (obj.contextElem?.classList.value.includes("stage_item")) {
            deleteAction({ id: "stage_item", data: { id: get(activeStage).id } })
            return
        }

        console.error("COULD NOT DELETE", obj)
    },
    timeline_copy: (obj: ObjData) => getTimelineActions(obj)?.copySelectedActions(),
    timeline_paste: (obj: ObjData) => {
        const timeline = getTimelineActions(obj)
        if (!timeline) return
        const actionId = obj.contextElem?.dataset.actionId || ""
        timeline.pasteActions(timeline.getAction(actionId)?.time || 0)
    },
    timeline_select_same: (obj: ObjData) => getTimelineActions(obj)?.selectSameActions(obj.contextElem?.dataset.actionId),
    timeline_outputs: (obj: ObjData) => {
        const actionId = obj.contextElem?.dataset.actionId || ""
        if (actionId) getTimelineActions(obj)?.setVideoOutput(actionId, obj.menu?.id || "")
    },
    delete_remove: (obj: ObjData) => clickActions.delete(obj),
    delete_all: (obj: ObjData) => {
        if (obj.contextElem?.classList.value.includes("#event")) {
            const group = get(events)[obj.contextElem.id].group
            if (!group) return

            const eventIds: string[] = []
            Object.entries(get(events)).forEach(([id, event]) => {
                if (event.group === group) eventIds.push(id)
            })

            history({ id: "UPDATE", newData: { id: "keys" }, oldData: { keys: eventIds }, location: { page: "drawer", id: "event" } })
        }
    },
    delete_row: () => window.dispatchEvent(new CustomEvent("delete-row")),
    delete_col: () => window.dispatchEvent(new CustomEvent("delete-col")),
    copy_item_to_all: (obj: ObjData) => copyItemToSlides(Number(obj.contextElem?.id?.slice(1)), "all"),
    copy_item_to_following: (obj: ObjData) => copyItemToSlides(Number(obj.contextElem?.id?.slice(1)), "following"),
    delete_item_from_other: (obj: ObjData) => deleteLinkedItemFromSlides(Number(obj.contextElem?.id?.slice(1)), "other"),
    delete_item_from_following: (obj: ObjData) => deleteLinkedItemFromSlides(Number(obj.contextElem?.id?.slice(1)), "following"),
    duplicate: (obj: ObjData) => {
        if (duplicate(obj.sel)) return

        if (obj.contextElem?.classList.value.includes("#layout")) {
            const id = obj.contextElem.id?.slice(1) || ""
            duplicate({ id: "layout", data: [{ id }] })
            return
        }

        if (obj.contextElem?.classList.value.includes("#audio_effect_item")) {
            const effectId = obj.contextElem.id
            const channelId = obj.contextElem.dataset.channel || get(activeAudioEffects) || "main"
            const idxStr = obj.contextElem.dataset.index
            const index = idxStr !== undefined ? Number(idxStr) : -1
            duplicateEffectInStack(index >= 0 ? index : effectId, channelId)
            return
        }

        if (updateEffectItem(obj, (items, index) => items.splice(index + 1, 0, clone(items[index])))) return

        if (obj.contextElem?.classList.value.includes("#event")) {
            duplicate({ id: "event", data: { id: obj.contextElem.id } })
            return
        }

        if (obj.contextElem?.classList.value.includes("#interaction_input")) {
            const index = parseInt(obj.contextElem.id.slice(1))
            const interactionId = get(openedInteractionId)
            if (!interactionId) return

            interactions.update((a) => {
                if (!a[interactionId]) return a
                const input = clone(a[interactionId].inputs[index])
                a[interactionId].inputs.splice(index + 1, 0, { ...input, question: input.question + " 2" })
                return a
            })
            return
        }

        if (obj.contextElem?.classList.value.includes("stage_item")) {
            duplicate({ id: "stage_item", data: get(activeStage) })
            return
        }
    },
    make_unique: (obj: ObjData) => {
        const ref = getLayoutRef()
        const slideIndex = obj.sel?.data?.[0]?.index ?? -1 // only one group should be selected
        const groupId = ref[slideIndex]?.parent?.id || ref[slideIndex]?.id
        const groupIndex = ref[slideIndex]?.parent?.index || ref[slideIndex]?.index

        const showId = get(activeShow)?.id
        if (!groupId || !showId) return

        // WIP history
        showsCache.update((a) => {
            if (!a[showId]?.slides) return a

            const newId = uid()
            const newSlide = clone(a[showId].slides[groupId])
            if (!newSlide) return a
            // delete newSlide.id // should not be there

            // group children
            let newChildren: string[] = []
            let newChildIds = new Map()
            const children = Array.isArray(newSlide.children) ? newSlide.children : []
            children.forEach((childId) => {
                const newChildId = uid()
                if (a[showId].slides[childId]) {
                    a[showId].slides[newChildId] = clone(a[showId].slides[childId])
                    newChildren.push(newChildId)
                    newChildIds.set(childId, newChildId)
                }
            })

            if (newChildren.length) newSlide.children = newChildren
            a[showId].slides[newId] = newSlide

            // layout
            const activeLayout = a[showId].settings?.activeLayout
            const layoutSlide = a[showId].layouts?.[activeLayout || ""]?.slides?.[groupIndex]
            if (layoutSlide) {
                layoutSlide.id = newId
                // children data
                if (layoutSlide.children) {
                    Object.keys(layoutSlide.children).forEach((childId) => {
                        const newChildId = newChildIds.get(childId)
                        if (newChildId) {
                            layoutSlide.children![newChildId] = clone(layoutSlide.children![childId])
                            delete layoutSlide.children![childId]
                        }
                    })
                }
            }

            return a
        })
    },

    // drawer
    enabled_drawer_tabs: (obj: ObjData) => {
        const m = { hide: false, enabled: !obj.enabled }
        drawerTabsData.update((a) => {
            if (!a[obj.menu.id!]) a[obj.menu.id!] = { enabled: false, activeSubTab: null }
            a[obj.menu.id!].enabled = !obj.enabled
            return a
        })
        return m
    },
    reset_defaults: () => {
        const activeTab = get(activeDrawerTab)
        if (activeTab === "templates") setExampleTemplates()
        else if (activeTab === "overlays") {
            const subTab = get(drawerTabsData).overlays?.activeSubTab
            if (subTab === "effects") setExampleEffects()
            else setExampleOverlays()
        }
    },

    // TAGS
    manage_show_tags: () => {
        openTagManager("show")
    },
    tag_set: (obj: ObjData) => {
        const tagId = getMenuTagId(obj.menu)
        if (tagId === "create") {
            clickActions.manage_show_tags()
            return
        }

        const disable = get(shows)[obj.sel?.data[0]?.id]?.quickAccess?.tags?.includes(tagId)

        toggleSelectionTags({
            data: obj.sel?.data,
            tagId,
            disable: !!disable,
            getTags: ({ id }) => get(shows)[id]?.quickAccess?.tags,
            applyTags: ({ id }, tags) => {
                const quickAccess = get(shows)[id]?.quickAccess || {}
                quickAccess.tags = tags

                shows.update((a) => {
                    a[id].quickAccess = quickAccess
                    return a
                })
                if (get(showsCache)[id]) {
                    showsCache.update((a) => {
                        a[id].quickAccess = quickAccess
                        return a
                    })
                }
            }
        })
    },
    tag_filter: (obj: ObjData) => {
        toggleTagFilter(activeTagFilter, getMenuTagId(obj.menu))
    },
    manage_media_tags: () => {
        openTagManager("media")
    },
    media_tag_set: (obj: ObjData) => {
        const tagId = getMenuTagId(obj.menu)
        if (tagId === "create") {
            clickActions.manage_media_tags()
            return
        }

        const disable = get(media)[get(selected).data[0]?.path]?.tags?.includes(tagId)

        toggleSelectionTags({
            data: obj.sel?.data,
            tagId,
            disable: !!disable,
            getTags: ({ path }) => get(media)[path]?.tags,
            applyTags: ({ path }, tags) => {
                media.update((a) => {
                    if (!a[path]) a[path] = {}
                    a[path].tags = tags
                    return a
                })
            }
        })
    },
    media_tag_filter: (obj: ObjData) => {
        toggleTagFilter(activeMediaTagFilter, getMenuTagId(obj.menu))
    },
    manage_player_tags: () => {
        openTagManager("player")
    },
    player_tag_set: (obj: ObjData) => {
        const tagId = getMenuTagId(obj.menu)
        if (tagId === "create") {
            clickActions.manage_player_tags()
            return
        }

        const disable = get(playerVideos)[get(selected).data[0]]?.tags?.includes(tagId)

        toggleSelectionTags({
            data: obj.sel?.data,
            tagId,
            disable: !!disable,
            getTags: (id) => get(playerVideos)[id]?.tags,
            applyTags: (id, tags) => {
                playerVideos.update((a) => {
                    if (a[id]) a[id].tags = tags
                    return a
                })
            }
        })
    },
    player_tag_filter: (obj: ObjData) => {
        toggleTagFilter(activePlayerTagFilter, getMenuTagId(obj.menu))
    },
    manage_action_tags: () => {
        openTagManager("action")
    },
    action_tag_set: (obj: ObjData) => {
        const tagId = getMenuTagId(obj.menu)
        if (tagId === "create") {
            clickActions.manage_action_tags()
            return
        }

        const disable = get(actions)[get(selected).data[0]?.id]?.tags?.includes(tagId)

        toggleSelectionTags({
            data: obj.sel?.data,
            tagId,
            disable: !!disable,
            getTags: ({ id }) => get(actions)[id]?.tags,
            applyTags: ({ id }, tags) => {
                actions.update((a) => {
                    if (a[id]) a[id].tags = tags
                    return a
                })
            }
        })
    },
    manage_variable_tags: () => {
        openTagManager("variable")
    },
    action_tag_filter: (obj: ObjData) => {
        toggleTagFilter(activeActionTagFilter, getMenuTagId(obj.menu))
    },
    variable_tag_set: (obj: ObjData) => {
        const tagId = getMenuTagId(obj.menu)
        if (tagId === "create") {
            clickActions.manage_variable_tags()
            return
        }

        const disable = get(variables)[get(selected).data[0]?.id]?.tags?.includes(tagId)

        toggleSelectionTags({
            data: obj.sel?.data,
            tagId,
            disable: !!disable,
            getTags: ({ id }) => get(variables)[id]?.tags,
            applyTags: ({ id }, tags) => {
                variables.update((a) => {
                    if (a[id]) a[id].tags = tags
                    return a
                })
            }
        })
    },
    variable_tag_filter: (obj: ObjData) => {
        toggleTagFilter(activeVariableTagFilter, getMenuTagId(obj.menu))
    },
    manage_timer_tags: () => {
        openTagManager("timer")
    },
    timer_tag_set: (obj: ObjData) => {
        const tagId = getMenuTagId(obj.menu)
        if (tagId === "create") {
            clickActions.manage_timer_tags()
            return
        }

        const disable = get(timers)[get(selected).data[0]?.id]?.tags?.includes(tagId)

        toggleSelectionTags({
            data: obj.sel?.data,
            tagId,
            disable: !!disable,
            getTags: ({ id }) => get(timers)[id]?.tags,
            applyTags: ({ id }, tags) => {
                timers.update((a) => {
                    if (a[id]) a[id].tags = tags
                    return a
                })
            }
        })
    },
    timer_tag_filter: (obj: ObjData) => {
        toggleTagFilter(activeTimerTagFilter, getMenuTagId(obj.menu))
    },
    action_history: () => {
        activePopup.set("action_history")
    },

    display_tags: () => {
        special.update((a) => {
            a.displayTags = !a.displayTags
            return a
        })
    },

    addToShow: (obj: ObjData) => {
        // WIP replaced by convertToShow
        let data = obj.sel?.data || []

        const slides = data.map((a) => ({ id: a.id || uid(), group: removeExtension(a.name || a.path || ""), color: null, settings: {}, notes: "", items: [] }))

        let videoData: any = {}
        // videos are probably not meant to be background if they are added in bulk
        if (data.length > 1) videoData = { muted: false, loop: false }

        data = data.map((a) => ({ ...a, path: a.path || a.id, ...(a.type === "video" ? videoData : {}) }))
        const activeLayout = get(showsCache)[get(activeShow)?.id || ""]?.settings?.activeLayout
        const layoutLength = _show().layouts([activeLayout]).get()[0]?.length
        const newData = { index: layoutLength, data: slides, layout: { backgrounds: data } }

        history({ id: "SLIDES", newData, location: { page: get(activePage) as HistoryPages, show: get(activeShow)!, layout: activeLayout } })
    },
    createSlideshow: (obj: ObjData) => {
        const data = obj.sel?.data || []
        const slides = data.map((a) => ({ group: removeExtension(a.name || a.path || ""), color: null, settings: {}, notes: "", items: [] }))

        const layoutId = uid()
        const show = new ShowObj(false, "presentation", layoutId, Date.now(), false)
        const folderName = splitPath(data[0]?.path).at(-2) || ""
        show.name = checkName(translateText("create_show.slideshow") + (folderName ? `" "${folderName}` : ""))

        const videoData = { muted: false, loop: false }
        const duration = 6

        const layoutSlides: SlideData[] = []
        slides.forEach((slide, i) => {
            const slideId = uid()
            show.slides[slideId] = slide

            const mediaId = uid(5)
            const mediaData = data[i]
            if (!mediaData) return

            show.media[mediaId] = { ...mediaData, path: mediaData.path || mediaData.id, ...(mediaData.type === "video" ? videoData : {}) }

            const layoutData: SlideData = { id: slideId, background: mediaId }
            if (mediaData.type === "video") {
                layoutData.actions = { nextAfterMedia: true }
            } else if (mediaData.type === "image") {
                layoutData.nextTimer = duration
                layoutData.actions = { animate: { actions: [{ type: "change", duration: duration + 2, id: "background", key: "zoom" }] } }
            }
            if (i === slides.length - 1) layoutData.end = true

            layoutSlides.push(layoutData)
        })

        show.layouts[layoutId].slides = layoutSlides

        history({ id: "UPDATE", newData: { data: show, remember: { project: get(activeProject) } }, location: { page: "show", id: "show" } })
    },
    lock_group: (obj: ObjData) => {
        if (obj.sel?.id !== "group") return

        // parent group slides
        const slideIds = (obj.sel?.data || []).map((a) => a.id)
        if (!slideIds.length) return

        const showId = get(activeShow)?.id || ""
        const currentShow = get(showsCache)[showId]
        const shouldBeLocked = !currentShow?.slides?.[slideIds[0]]?.locked

        showsCache.update((a) => {
            if (!a[showId]) return a

            slideIds.forEach((slideId) => {
                if (!a[showId].slides?.[slideId]) return
                if (shouldBeLocked) a[showId].slides[slideId].locked = true
                else delete a[showId].slides[slideId].locked
            })

            return a
        })
    },
    category_action: (obj: ObjData) => {
        const id = obj.sel?.data[0]
        if (!id) return

        popupData.set({ id })
        activePopup.set("category_action")
    },
    category_template: (obj: ObjData) => {
        const id = obj.sel?.data[0]
        if (!id) return

        const selectedTemplate = get(categories)[id]?.template

        popupData.set({ active: selectedTemplate, allowEmpty: true, trigger: (value) => setCategoryTemplate(value) })
        activePopup.set("select_template")

        function setCategoryTemplate(templateId: string) {
            categories.update((a) => {
                a[id].template = templateId
                return a
            })
        }
    },
    metadata_display: (obj: ObjData) => {
        if (obj.sel?.id === "category_shows") {
            const ids = obj.sel.data || []
            popupData.set({ type: "show_category", ids })
            activePopup.set("metadata_display")
        }
    },
    use_as_archive: (obj: ObjData) => {
        const categoryStores = {
            category_shows: () => categories.update(toggleArchive),
            category_overlays: () => overlayCategories.update(toggleArchive),
            category_templates: () => templateCategories.update(toggleArchive)
        }

        if (!categoryStores[obj.sel?.id || ""]) return
        categoryStores[obj.sel!.id!]()

        function toggleArchive(a) {
            obj.sel!.data.forEach((id) => {
                a[id].isArchive = !a[id].isArchive
            })
            return a
        }
    },
    archive: (obj: ObjData) => {
        obj.sel?.data?.forEach(({ id }) => {
            const project = get(projects)[id]
            if (!project) return

            history({ id: "UPDATE", newData: { key: "archived", data: !project.archived }, oldData: { id }, location: { page: "show", id: "project_key" } })
        })
    },
    toggle_clock: () => {
        forceClock.set(!get(forceClock))
    },

    // output
    force_output: () => toggleOutputs(null, { force: true }),
    align_with_screen: () => send(OUTPUT, ["ALIGN_WITH_SCREEN"]),
    choose_screen: () => {
        popupData.set({ activateOutput: true })
        activePopup.set("choose_screen")
    },
    toggle_output: (obj: ObjData) => {
        const id = obj.contextElem?.id || ""
        toggleOutput(id)
    },
    move_to_front: (obj: ObjData) => {
        send(OUTPUT, ["TO_FRONT"], obj.contextElem?.id)
    },
    hide_from_preview: (obj: ObjData) => {
        const outputId = obj.contextElem?.id || ""
        toggleOutputEnabled.set(true) // disable preview output transitions (to prevent visual svelte bug)
        setTimeout(() => {
            outputs.update((output) => {
                if (!output[outputId]) return output

                const allEnabledList = Object.values(output).filter((a) => a.enabled)
                const newValue = !output[outputId].hideFromPreview

                if (newValue && allEnabledList.length <= 1) newToast("toast.one_output")
                else output[outputId].hideFromPreview = !output[outputId].hideFromPreview

                return output
            })
        }, 100)
    },
    test_pattern: (obj: ObjData) => {
        const id = obj.contextElem?.id || ""
        const testPattern = get(colorbars)
        if (testPattern[id]) delete testPattern[id]
        else testPattern[id] = "colorbars.png"
        colorbars.set(testPattern)
    },
    live_prepare: (obj: ObjData) => {
        const id = obj.contextElem?.id || ""
        const prepare = get(livePrepare)
        if (prepare[id]) delete prepare[id]
        else prepare[id] = true
        livePrepare.set(prepare)
    },

    // new
    newShowPopup: () => activePopup.set("show"),

    newShow: () => history({ id: "UPDATE", newData: { remember: { project: get(activeProject) } }, location: { page: "show", id: "show" } }),
    newPrivateShow: () => history({ id: "UPDATE", newData: { replace: { private: true }, remember: { project: get(activeProject) } }, location: { page: "show", id: "show" } }),
    newProject: (obj: ObjData) => {
        let parent: string = obj.sel?.data[0]?.id || obj.contextElem?.id || "/"
        if (parent === "projectsArea") parent = "/"
        history({ id: "UPDATE", newData: { replace: { parent } }, location: { page: "show", id: "project" } })
    },
    newFolder: (obj: ObjData) => {
        if (obj.contextElem?.classList.contains("#category_media") || obj.sel?.id === "category_media") {
            sendMain(Main.OPEN_FOLDER, { channel: "MEDIA", title: translateText("new.folder") })
            return
        }

        if (obj.contextElem?.classList.contains("#category_audio") || obj.sel?.id === "category_audio") {
            sendMain(Main.OPEN_FOLDER, { channel: "AUDIO", title: translateText("new.folder") })
            return
        }

        // ?.closest(".projectItem") // might be at root
        if (obj.contextElem) {
            let parent = obj.sel?.data[0]?.id || obj.contextElem.id || "/"
            if (parent === "projectsArea" || parent === "projects") parent = "/"
            history({ id: "UPDATE", newData: { replace: { parent } }, location: { page: "show", id: "project_folder" } })
            return
        }
    },
    newSlide: () => {
        history({ id: "SLIDES" })
    },
    convert_to_regular: () => {
        history({ id: "SLIDES", newData: { index: 0, replace: { parent: true, items: [], globalGroup: "intro" } }, location: { page: "show" } })
    },
    newCategory: (obj: ObjData) => {
        const classList = obj.contextElem?.classList?.value || ""
        const index = classList.indexOf("#category")
        let id = classList.slice(index + 1, classList.indexOf(" ", index))
        id = id.split("__")[1] || id
        history({ id: "UPDATE", location: { page: "drawer", id } })
    },
    newScripture: () => activePopup.set("import_scripture"),

    open_reference: (obj: ObjData) => {
        if (obj.contextElem?.classList.contains("#scripture_search_result")) {
            const book = Number(obj.contextElem.dataset.book)
            const chapter = Number(obj.contextElem.dataset.chapter)
            const verse = Number(obj.contextElem.dataset.verse)

            if (book && chapter && verse) openScripture.set({ book, chapter, verses: [[verse]], play: false })
        }
    },
    route_bible: () => openActiveInRouteBible(),
    createCollection: () => {
        activePopup.set("create_collection")
    },
    create_show: (obj: ObjData) => {
        if (obj.contextElem?.classList.contains("#media_preview")) {
            const path = obj.contextElem.id
            const currentShow = get(activeShow)
            const mediaData = get(media)[path]
            const isTemplate = !!get(editingProjectTemplate)
            const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
            const currentProject = isTemplate ? get(projectTemplates)[projectId || ""] : get(projects)[projectId || ""]
            const projectShowRef = currentShow?.index !== undefined ? currentProject?.shows?.[currentShow.index] : null
            const name = currentShow?.name || projectShowRef?.name || mediaData?.name || mediaData?.contentFile?.name || removeExtension(getFileName(path))
            const mediaType = currentShow?.type || projectShowRef?.type || mediaData?.contentFile?.type || getMediaType(getExtension(path))

            const layoutId = uid()
            const show = new ShowObj(false, "presentation", layoutId, Date.now(), false)
            show.name = checkName(name)

            const slideId = uid()
            show.slides[slideId] = { group: name, color: null, settings: {}, notes: "", items: [] }

            const mediaId = uid(5)
            show.media[mediaId] = { path, name, ...(mediaType === "video" ? { muted: false, loop: false } : {}) }

            const layoutSlides: SlideData[] = [{ id: slideId, background: mediaId }]
            show.layouts[layoutId].slides = layoutSlides

            history({ id: "UPDATE", newData: { data: show, remember: { project: get(activeProject) } }, location: { page: "show", id: "show" } })
        } else if (obj.contextElem?.classList.contains("chapters")) {
            triggerFunction("scripture_selectAll")
            setTimeout(createScriptureShow)
        } else if (obj.sel?.id === "scripture") {
            createScriptureShow()
        }
    },

    // project
    export: (obj: ObjData) => {
        if (obj.sel?.id === "template") {
            const id = obj.sel.data[0]
            const template = get(templates)[id]
            if (!template) return

            const files: string[] = []
            template.items.forEach((item) => {
                if (item.type === "media") getFile(item.src)
            })
            getFile(template.settings?.backgroundPath)

            send(EXPORT, ["TEMPLATE"], { name: formatToFileName(template.name), file: { template: { id, ...template }, files } })

            function getFile(path: string | undefined) {
                if (!path) return
                files.push(path)
            }

            return
        }

        if (obj.sel?.id === "overlay") {
            const id = obj.sel.data[0]
            const overlay = get(overlays)[id]
            if (!overlay) return

            const files: string[] = []
            overlay.items.forEach((item) => {
                if (item.type === "media") getFile(item.src)
            })

            send(EXPORT, ["OVERLAY"], { name: formatToFileName(overlay.name), file: { overlay: { id, ...overlay }, files } })

            function getFile(path: string | undefined) {
                if (!path) return
                files.push(path)
            }

            return
        }

        if (obj.sel?.id === "theme") {
            obj.sel.data.forEach(({ id }) => {
                const theme = clone(get(themes)[id])
                if (!theme) return

                send(EXPORT, ["THEME"], { content: theme })
            })
            return
        }

        if (obj.sel?.id === "action") {
            obj.sel.data.forEach(({ id }) => {
                const action = clone(get(actions)[id])
                if (!action) return

                send(EXPORT, ["ACTION"], { content: { ...action, id } })
            })
            return
        }

        if (obj.sel?.id === "stage") {
            obj.sel.data.forEach(({ id }) => {
                const stage = clone(get(stageShows)[id])
                if (!stage) return

                send(EXPORT, ["STAGE_LAYOUT"], { content: { ...stage, id }, name: formatToFileName(stage.name || id) })
            })
            return
        }
    },
    close: (obj: ObjData) => {
        if (isOutputWindow()) {
            hideDisplay()
            return
        }

        if (obj.contextElem?.classList.contains("media") || obj.contextElem?.classList.contains("overlayPreview")) {
            if (get(previousShow)) {
                activeShow.set(JSON.parse(get(previousShow)))
                previousShow.set(null)
            } else {
                activeShow.set(null)
            }
            return
        }

        // project
        if (obj.contextElem?.classList.contains("#projectTab")) {
            activeProject.set(null)
            projectView.set(true)
            return
        }

        // shows
        if (!obj.contextElem?.closest(".center")) return
        activeShow.set(null)
        activeEdit.set({ items: [] })
    },
    private: (obj: ObjData) => {
        if (!obj.sel) return

        showsCache.update((a) => {
            obj.sel!.data.forEach((b) => {
                if (!a[b.id]) return
                a[b.id].private = !a[b.id].private
            })
            return a
        })
        shows.update((a) => {
            obj.sel!.data.forEach((b) => {
                if (!a[b.id]) return
                if (a[b.id].private) delete a[b.id].private
                else a[b.id].private = true
            })
            return a
        })
    },
    link_provider: (obj: ObjData) => {
        if (obj.sel?.data?.[0]) openLinkProviderDialog(obj.sel.data[0])
    },
    unlink_provider: (obj: ObjData) => {
        if (obj.sel) unlinkProjectItems(obj.sel.data)
    },
    section: (obj: ObjData) => {
        if (get(projects)[get(activeProject)!]?.sectionsLocked) {
            newToast("output.state_locked")
            return
        }

        const isTemplate = !!get(editingProjectTemplate)
        const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
        const currentProject = isTemplate ? get(projectTemplates)[projectId || ""] : get(projects)[projectId || ""]
        const index: number = obj.sel?.data[0] ? obj.sel.data[0].index + 1 : currentProject?.shows?.length || 0
        history({ id: "UPDATE", newData: { key: "shows", index }, oldData: { id: projectId }, location: { page: "show", id: "section" } })
    },
    mark_played: (obj: ObjData) => {
        const indexes = (obj.sel?.data || []).map((item) => Number(item.index))
        markItemsAsPlayed(indexes)
    },
    copy_to_template: (obj: ObjData) => {
        let project = clone(get(projects)[obj.sel?.data[0]?.id])
        if (!project) return

        project = { name: project.name, parent: "/", shows: project.shows, created: 0 }

        let id = uid()

        // find existing with the same name
        const existingId = Object.entries(get(projectTemplates)).find(([_id, a]) => a.name === project.name)?.[0] || ""
        if (existingId) id = existingId
        else activeRename.set("project_" + id)

        history({ id: "UPDATE", newData: { data: project }, oldData: { id }, location: { page: "show", id: "project_template" } })
    },
    remove_template: () => {
        removeTemplatesFromShow(get(activeShow)?.id || "", "", true)
    },

    // slide views
    view_grid: () => {
        slidesOptions.set({ ...get(slidesOptions), mode: "grid" })
    },
    view_simple: () => {
        slidesOptions.set({ ...get(slidesOptions), mode: "simple" })
    },
    view_groups: () => {
        slidesOptions.set({ ...get(slidesOptions), mode: "groups" })
    },
    view_grouped: () => {
        slidesOptions.set({ ...get(slidesOptions), mode: "grouped" })
    },
    view_list: () => {
        slidesOptions.set({ ...get(slidesOptions), mode: "list" })
    },
    view_lyrics: () => {
        slidesOptions.set({ ...get(slidesOptions), mode: "lyrics" })
    },

    // show
    slide_transition: (obj: ObjData) => {
        if (obj.sel?.id !== "slide") return

        popupData.set({})
        activePopup.set("transition")
    },
    hide: (obj: ObjData) => {
        const isEffectItemUpdated = updateEffectItem(obj, (items, index) => {
            if (items[index]) items[index].hidden = !items[index].hidden
        })
        if (isEffectItemUpdated) return

        if (toggleSceneOverlayHidden(obj)) return
    },
    disable: (obj: ObjData) => {
        if (obj.sel?.id === "slide") {
            const showId = get(activeShow)?.id
            if (!showId) return

            const shouldBeDisabled = !obj.enabled
            const disableGroups = get(slidesOptions).mode === "groups"

            showsCache.update((a) => {
                obj.sel!.data.forEach((b) => {
                    if (!b) return
                    const ref = getLayoutRef()?.[b.index] || {}
                    const slides = a[showId].layouts?.[a[showId]?.settings?.activeLayout]?.slides
                    if (!slides) return

                    if (ref.type === "child") {
                        toggleDisabledChild(ref.parent!.index, ref.id)
                    } else if (slides[ref.index]) {
                        slides[ref.index].disabled = shouldBeDisabled

                        if (disableGroups) {
                            const childIds = _show().get("slides")[slides[ref.index].id]?.children || []
                            childIds.forEach((childId) => toggleDisabledChild(ref.index, childId))
                        }
                    }

                    function toggleDisabledChild(parentIndex: number, childId: string) {
                        if (!slides[parentIndex]) return
                        if (!slides[parentIndex].children) slides[parentIndex].children = {}
                        slides[parentIndex].children[childId] = { ...(slides[parentIndex].children[childId] || {}), disabled: shouldBeDisabled }
                    }
                })

                return a
            })
            return
        }

        if (obj.sel?.id === "stage") {
            // history({ id: "changeStage", newData: {key: "disabled", value: }, location: { page: "stage", slide: obj.sel.data.map(({id}) => (id)) } })
            stageShows.update((a) => {
                const value = !a[obj.sel!.data[0]?.id].disabled
                obj.sel!.data.forEach((b) => {
                    a[b.id].disabled = value
                    a[b.id].modified = Date.now()
                })
                return a
            })
            return
        }

        if (obj.sel?.id === "action") {
            const enabledState = get(actions)[obj.sel.data[0]?.id].enabled
            const value = enabledState === undefined ? false : !enabledState
            actions.update((a) => {
                obj.sel!.data.forEach((b) => {
                    const action = a[b.id]
                    if (action && (action.keypressActivate || action.customActivation)) {
                        a[b.id].enabled = value
                    }
                })
                return a
            })
            midiInListen()
            hidInListen()
            return
        }
    },
    editSlideText: (obj) => {
        if (obj.sel.id === "slide") {
            const slide = obj.sel.data[0]
            if (!slide) return
            activeEdit.set({ slide: slide.index, items: [], showId: slide.showId })
            activePage.set("edit")
            setTimeout(() => selected.set({ id: null, data: [] }))
        }
    },

    edit: (obj: ObjData) => {
        if (!obj.sel) return

        if (obj.sel.id === "slide") {
            const slide = obj.sel.data[0]
            if (!slide) return
            activeEdit.set({ slide: slide.index, items: [], showId: slide.showId || get(activeShow)?.id })
            editMode.set("default")
            activePage.set("edit")
            setTimeout(() => selected.set({ id: null, data: [] }))
        } else if (obj.sel.id === "media") {
            const path = obj.sel.data[0]?.path
            if (!path) return
            activeEdit.set({ type: "media", id: path, items: [] })
            activePage.set("edit")
            if (!get(activeShow) || (get(activeShow)!.type || "show") !== "show") activeShow.set({ id: path, type: getMediaType(getExtension(path)) })
        } else if (obj.sel.id === "camera") {
            const data = obj.sel.data[0]
            activeEdit.set({ type: "camera", id: data?.id, data, items: [] })
            activePage.set("edit")
        } else if (obj.sel.id === "player") {
            const id = obj.sel.data[0]
            const onlineTab = get(drawerTabsData).media?.openedSubSubTab?.online || "website"
            popupData.set({ active: onlineTab, id })
            activePopup.set("create_online")
        } else if (obj.sel.id === "audio") {
            const path = obj.sel.data[0]?.path
            if (!path) return
            activeEdit.set({ type: "audio", id: path, items: [] })
            activePage.set("edit")
            if (!get(activeShow) || (get(activeShow)!.type || "show") !== "show") activeShow.set({ id: path, type: "audio" })
        } else if (obj.sel.id === "show_drawer") {
            const showId = obj.sel.data[0]?.id
            activeShow.set({ type: "show", id: showId })
            activeEdit.set({ type: "show", slide: 0, items: [], showId })
            if (get(activePage) === "edit") refreshEditSlide.set(true)
            activePage.set("edit")
        } else if (["overlay", "template", "effect", "scene"].includes(obj.sel.id || "")) {
            if (get(activePage) === "edit") refreshEditSlide.set(true)
            activePage.set("edit")

            // properly set content when edit set to same type as preview, but different id
            // e.g. overlay opened in preview, then edited, then trying to edit another overlay will reset to preview without timeout
            setTimeout(() => activeEdit.set({ type: obj.sel!.id as any, id: obj.sel!.data[0], items: [] }))
        } else if (obj.sel.id === "scene_overlay") {
            const overlayId = obj.sel.data[0]?.id
            if (typeof overlayId !== "string" || !overlayId) return

            refreshEditSlide.set(true)
            activePage.set("edit") // should already be "edit"
            setTimeout(() => activeEdit.set({ type: "overlay", id: overlayId, items: [] }))
        } else if (obj.sel.id === "action") {
            const firstActionId = obj.sel.data[0]?.id
            const action = get(actions)[firstActionId]
            if (!action) return

            popupData.set({ id: firstActionId })

            // slide midi
            if (action.shows?.length) {
                activePopup.set("slide_midi")
                return
            }

            activePopup.set("action")
        } else if (obj.sel.id === "timer") {
            activePopup.set("timer")
        } else if (obj.sel.id === "global_timer") {
            select("timer", { id: obj.sel.data[0]?.id })
            activePopup.set("timer")
        } else if (obj.sel.id === "variable") {
            activePopup.set("variable")
        } else if (obj.sel.id === "interaction") {
            openedInteractionId.set(obj.sel.data[0]?.id)
        } else if (obj.contextElem?.classList?.contains("#interaction_input")) {
            const id = (obj.contextElem.id || "").slice(1)
            popupData.set({ id: get(openedInteractionId), inputIndex: Number(id) })
            activePopup.set("interaction_input")
        } else if (obj.sel.id === "audio_stream") {
            activePopup.set("audio_stream")
        } else if (obj.contextElem?.classList?.contains("#project_template")) {
            activeProject.set(null)
            editingProjectTemplate.set(obj.contextElem.id)
            projectView.set(false)
        } else if (obj.contextElem?.classList.value.includes("#event")) {
            eventEdit.set(obj.contextElem.id)
            activePopup.set("edit_event")
        } else if (obj.contextElem?.classList.value.includes("output_button")) {
            currentOutputSettings.set(obj.contextElem.id)
            settingsTab.set("display_settings")
            activePage.set("settings")
        } else if (obj.contextElem?.classList.value.includes("#edit_custom_action")) {
            activePopup.set("custom_action")
        }
    },
    change_style: (obj: ObjData) => {
        const outputId = obj.contextElem?.id || ""
        const output = get(outputs)[outputId]
        if (!output) return

        if (output.stageOutput) {
            popupData.set({
                active: output.stageOutput,
                trigger: (stageId: string) => {
                    outputs.update((a) => {
                        a[outputId].stageOutput = stageId
                        return a
                    })
                }
            })

            // activeStage.set({ id: output.stageOutput, items: [] })
            activePopup.set("select_stage_layout")
            return
        }

        // output style

        popupData.set({
            active: output.style,
            trigger: (styleId: string) => changeSingleOutputStyle(outputId, styleId)
        })

        // activeStyle.set(output.style)
        // settingsTab.set("styles")
        activePopup.set("select_style")
    },
    edit_style: (obj: ObjData) => {
        const outputId = obj.contextElem?.id || ""
        const output = get(outputs)[outputId]
        if (!output) return

        if (output.stageOutput) {
            activeStage.set({ id: output.stageOutput, items: [] })
            activePage.set("stage")
            return
        }

        if (!output.style) return

        activeStyle.set(output.style)
        settingsTab.set("styles")
        activePage.set("settings")
    },
    manage_groups: () => {
        // settingsTab.set("general")
        // activePage.set("settings")
        activePopup.set("manage_groups")
    },
    manage_metadata: () => {
        activePopup.set("manage_metadata")
    },

    // chords
    chord_list: (obj: ObjData) => clickActions.keys(obj),
    keys: (obj: ObjData) => {
        if (get(selected).id !== "chord") return
        const data = get(selected).data[0]

        const item: Item = _show().slides([data.slideId]).items([data.itemIndex]).get()[0][0]
        if (!item) return

        const newLines = clone(item.lines)
        if (!newLines?.[data.index].chords) return

        if (data.chord) {
            const currentChordIndex = newLines[data.index].chords!.findIndex((a) => a.id === data.chord.id)
            if (currentChordIndex > -1) newLines[data.index].chords![currentChordIndex].key = obj.menu.id || ""
        } else {
            if (!newLines[0].chords) newLines[0].chords = []
            newLines[0].chords.push({ id: uid(5), pos: 0, key: obj.menu.id || "" })
        }

        _show()
            .slides([data.slideId])
            .items([data.itemIndex])
            .set({ key: "lines", values: [newLines] })
    },
    custom_key: (obj: ObjData) => {
        if (!obj.sel) return

        const data = obj.sel.data[0]
        selected.set(obj.sel)

        if (!data.chord) {
            // create chord
            const item = _show().slides([data.slideId]).items([data.itemIndex]).get()[0][0]
            addChords(item, { showId: get(activeShow)?.id, id: data.slideId }, data.itemIndex)
        }

        activePopup.set("rename")
    },

    // change slide group
    slide_groups: (obj: ObjData) => changeSlideGroups({ sel: { data: obj.sel?.data || [] }, menu: { id: obj.menu.id! } }),

    actions: (obj: ObjData) => changeSlideAction(obj, obj.menu.id || ""),
    transition: () => {
        // item transition
        popupData.set({ action: "transition" })
        activePopup.set("transition")
    },
    item_actions: (obj: ObjData) => {
        let action = obj.menu.id || ""

        if (action === "display_duration") action = "displayDuration"

        // if (action === "transition") {
        //     popupData.set({ action })
        //     activePopup.set("transition")
        if (action.includes("Timer") || action === "displayDuration") {
            popupData.set({ action })
            activePopup.set("set_time")
        } else {
            const id = obj.menu?.id || ""
            const items = get(activeEdit).items

            if (get(activeEdit).id) {
                const slideItems = get($[(get(activeEdit).type || "") + "s"])?.[get(activeEdit).id!]?.items
                const toggleState = !slideItems[items[0]]?.[id]

                history({
                    id: "UPDATE",
                    oldData: { id: get(activeEdit).id },
                    newData: { key: "items", subkey: id, data: toggleState, indexes: items },
                    location: { page: "edit", id: get(activeEdit).type + "_items", override: true }
                })

                return
            }

            const slideIndex = get(activeEdit).slide || 0
            const ref = getLayoutRef()
            const slideRef = ref[slideIndex]
            if (!slideRef) return

            const currentItems = _show().slides([slideRef.id]).items().get()[0]
            if (!currentItems?.[items[0]]) return

            const newState = !currentItems[items[0]][id]

            // not made for booleans:
            // history({
            //     id: "setItems",
            //     newData: { style: { key: id, values: [newState] } },
            //     location: { page: "edit", show: get(activeShow)!, slide: slideRef.id, items, override: "itemaction_" + slideRef.id + "_items_" + items.join(",") }
            // })
            showsCache.update((a) => {
                if (!a[get(activeShow)?.id || ""]?.slides?.[slideRef.id]?.items) return a

                items.forEach((itemIndex) => {
                    a[get(activeShow)!.id].slides[slideRef.id].items[itemIndex][id] = newState
                })
                return a
            })

            removeTemplatesFromShow(get(activeShow)?.id || "", slideRef.id)
        }
    },
    overlay_actions: (obj: ObjData) => {
        const overlayId = obj.sel?.data[0]
        const overlay = get(overlays)[overlayId]
        if (!overlay) return

        const existingActions = Array.isArray(overlay.actions) ? overlay.actions : []

        popupData.set({ mode: "overlay", overlayId, existing: existingActions.map((a) => a.triggers?.[0]) })
        activePopup.set("action")
    },
    template_actions: (obj: ObjData) => {
        const templateId = obj.sel?.data[0]
        const template = get(templates)[templateId]
        if (!template) return

        const existingActions = template.settings?.actions || []

        popupData.set({ mode: "template", templateId, existing: existingActions.map((a) => a.triggers?.[0]) })
        activePopup.set("action")
    },
    scene_actions: (obj: ObjData) => {
        const sceneId = obj.sel?.data[0]
        const scene = get(scenes)[sceneId]
        if (!scene) return

        popupData.set({ mode: "scene", sceneId })
        activePopup.set("custom_action")
    },
    remove_layers: (obj: ObjData) => {
        if (!obj.sel || !obj.menu.id) return

        const type: null | "image" | "overlays" | "effects" | "music" | "microphone" | "action" = obj.menu.type || (obj.menu.icon as any) || null
        const slide: number = obj.sel.data[0]?.index
        const indexes: number[] = obj.sel.data.map(({ index }) => index)
        let newData: any = null

        const ref = getLayoutRef()
        const layoutSlide = ref[slide]?.data || {}

        if (type === "image") {
            newData = { key: "background", data: null, indexes: [slide] }
        } else if (type === "overlays") {
            const ol = layoutSlide.overlays || []
            // remove clicked
            ol.splice(ol.indexOf(obj.menu.id), 1)
            newData = { key: "overlays", data: ol, dataIsArray: true, indexes: [slide] }
        } else if (type === "effects") {
            const fx = layoutSlide.effects || []
            // remove clicked
            fx.splice(fx.indexOf(obj.menu.id), 1)
            newData = { key: "effects", data: fx, dataIsArray: true, indexes: [slide] }
        } else if (type === "music") {
            const audio = layoutSlide.audio || []
            // remove clicked
            audio.splice(audio.indexOf(obj.menu.id), 1)
            newData = { key: "audio", data: audio, dataIsArray: true, indexes: [slide] }
        } else if (type === "microphone") {
            const mics = layoutSlide.mics || []
            // remove clicked
            mics.splice(
                mics.findIndex((a) => a.id === obj.menu.id),
                1
            )
            newData = { key: "mics", data: mics, dataIsArray: true, indexes: [slide] }
        } else if (type === "action") {
            const newActions: any[] = []
            indexes.forEach((i) => {
                const layoutActions = ref[i]?.data?.actions || {}
                const slideActions = layoutActions.slideActions || []

                const actionId = obj.menu.id
                const actionIndex = slideActions.findIndex((a) => a.id === actionId || getActionTriggerId(a.triggers?.[0]) === actionId)
                if (actionIndex > -1) slideActions.splice(actionIndex, 1)

                layoutActions.slideActions = slideActions
                newActions.push(layoutActions)
            })
            newData = { key: "actions", data: newActions, indexes }
        }

        if (newData) history({ id: "SHOW_LAYOUT", newData })
    },

    // media / overlay / show
    preview: (obj: ObjData) => {
        if (!obj.sel) return

        if (obj.sel.id === "show_drawer") {
            activePage.set("show")
            const showId = obj.sel.data[0]?.id
            openShow(showId)
            return
        }

        const path: string = obj.sel.data[0]?.path || obj.sel.data[0]?.id || obj.sel.data[0]
        if (!path) return

        const type = obj.sel.id || "media"
        if (type === "media" || type === "audio") activeEdit.set({ id: path, type, items: [] })

        const name = removeExtension(getFileName(path))
        const mediaType = type === "media" ? getMediaType(getExtension(path)) : type

        const showRef: any = { id: path, type: mediaType }
        if (name) showRef.name = name
        activeShow.set(showRef)

        activePage.set("show")
        if (get(focusMode)) focusMode.set(false)
    },
    play: (obj: ObjData) => {
        if (!obj.sel?.id) return

        if (obj.sel.id === "midi") {
            sendMidi(obj.sel.data[0])
            return
        }

        if (obj.sel.id.includes("timer")) {
            const firstTimer = get(activeTimers).find((a) => a.id === obj.sel!.data[0]?.id)
            const shouldPlay = firstTimer?.paused === undefined ? true : firstTimer.paused
            obj.sel.data.forEach((data) => {
                playPauseGlobal(data.id, data, false, !shouldPlay)
            })
            return
        }

        if (get(outLocked)) return

        // video (play in project)
        const path = obj.sel.data[0]?.path || obj.sel.data[0]?.id
        if (!path) return

        const currentOutput = getFirstActiveOutput()
        const outputStyle = get(styles)[currentOutput?.style || ""]
        const mediaStyle: MediaStyle = getMediaStyle(get(media)[path], outputStyle)

        const videoType = getMediaLayerType(path, mediaStyle)

        const isStandalone = videoType === "foreground"
        if (isStandalone) clearSlide(true)

        const type = getMediaType(getExtension(path))
        setOutput("background", { path, ...mediaStyle, type, loop: false, muted: false, isStandalone })
    },
    play_no_audio: (obj: ObjData) => {
        if (get(outLocked)) return

        const path = obj.sel?.data[0]?.path || obj.sel?.data[0]?.id
        if (!path) return

        const currentOutput = getFirstActiveOutput()
        const currentStyle = getCurrentStyle(get(styles), currentOutput?.style)

        const mediaStyle: MediaStyle = getMediaStyle(get(media)[path], currentStyle)

        const type = getMediaType(getExtension(path))
        setOutput("background", { path, ...mediaStyle, type, loop: true, muted: true })
    },
    play_no_filters: (obj: ObjData) => {
        if (get(outLocked)) return

        const path = obj.sel?.data[0]?.path || obj.sel?.data[0]?.id
        if (!path) return

        const videoType = getMediaLayerType(path, get(media)[path])
        const loop = videoType === "foreground" ? false : true
        const muted = videoType === "foreground" ? false : true

        // const isStandalone = videoType === "foreground"
        // if (isStandalone) clearSlide()

        const type = getMediaType(getExtension(path))
        setOutput("background", { path, type, loop, muted })
    },
    favourite: (obj: ObjData) => {
        if (!obj.sel) return

        if (obj.sel.id === "category_scripture") {
            const isFavourite = get(scriptures)[obj.sel.data[0]]?.favorite !== true
            scriptures.update((a) => {
                obj.sel!.data.forEach((id) => {
                    a[id].favorite = isFavourite
                })
                return a
            })
            return
        }

        const favourite: boolean = get(media)[obj.sel.data[0]?.path || obj.sel.data[0]?.id]?.favourite !== true
        media.update((a) => {
            obj.sel!.data.forEach((card) => {
                const path = card.path || card.id
                if (!a[path]) a[path] = { filter: "" }
                if (obj.sel!.id === "audio") a[path].audio = true
                a[path].favourite = favourite
            })
            return a
        })
    },
    effects_library_add: (obj: ObjData) => {
        if (!obj.sel) return

        const path = obj.sel.data[0]?.path || obj.sel.data[0]?.id
        const existing = !!get(effectsLibrary).find((a) => a.path === path)

        effectsLibrary.update((a) => {
            obj.sel!.data.forEach((audio) => {
                const currentPath = audio.path || audio.id

                const index = a.findIndex((effect) => effect.path === currentPath)
                if (existing) {
                    if (index < 0) return
                    a.splice(index, 1)
                    return
                }

                if (index < 0) a.push({ path: currentPath, name: removeExtension(getFileName(currentPath)) })
                return
            })
            return a
        })
    },
    system_open: (obj: ObjData) => {
        if (obj.contextElem?.classList.contains("#media_preview") || obj.contextElem?.classList.contains("#audio_preview")) {
            const path = obj.contextElem.id
            if (path) sendMain(Main.SYSTEM_OPEN, path)
            return
        }

        if (!obj.sel) return

        let data = obj.sel.data[0]
        if (obj.sel.id === "category_media") data = get(mediaFolders)[data]
        else if (obj.sel.id === "category_audio") data = get(audioFolders)[data]

        const path = data?.path ?? obj.contextElem?.id
        if (!path) return

        sendMain(Main.SYSTEM_OPEN, path)
    },

    // media type
    type_default: (obj: ObjData) => {
        if (!obj.sel) return

        obj.sel.data.forEach((folderId) => {
            mediaFolders.update((a) => {
                if (!a[folderId]) return a
                delete a[folderId].mediaType
                return a
            })
        })
    },
    type_background: (obj: ObjData) => {
        if (!obj.sel) return

        obj.sel.data.forEach((folderId) => {
            mediaFolders.update((a) => {
                if (!a[folderId]) return a
                a[folderId].mediaType = "background"
                return a
            })
        })
    },
    type_foreground: (obj: ObjData) => {
        if (!obj.sel) return

        obj.sel.data.forEach((folderId) => {
            mediaFolders.update((a) => {
                if (!a[folderId]) return a
                a[folderId].mediaType = "foreground"
                return a
            })
        })
    },

    // live
    startup_activate: (obj: ObjData) => {
        if (obj.sel?.id !== "camera") return

        let cameraIds: string[] = obj.sel.data.filter((a) => a.type === "camera").map((a) => a.id)
        const currentlySelected = cameraManager.getStartupCameras()
        const shouldActivate = !currentlySelected.includes(cameraIds[0])

        if (shouldActivate) cameraIds = [...new Set([...currentlySelected, ...cameraIds])]
        else cameraIds = currentlySelected.filter((id) => !cameraIds.includes(id))

        cameraManager.setStartupCameras(cameraIds)
    },
    recording: (obj: ObjData) => {
        const previewElem = obj.contextElem?.closest?.(".outputPreview") as HTMLElement | null
        const outputId = (previewElem && get(outputs)[previewElem.id] ? previewElem.id : "") || (obj.contextElem?.id && get(outputs)[obj.contextElem.id] ? obj.contextElem.id : "")

        if (outputId || obj.contextElem?.classList.contains("#output_preview")) {
            if (outputId) startOutputRecording(outputId)
        } else if (get(activeRecording)) {
            stopMediaRecorder()
        } else {
            const mediaData = JSON.parse(obj.contextElem?.getAttribute("data-media") || "{}")
            if (!mediaData.video) {
                newToast("toast.error_media")
                return
            }

            activeRecording.set(mediaData)
        }
    },

    // overlays
    lock_to_output: (obj: ObjData) => {
        if (obj.sel?.id !== "overlay") return
        const setLocked = !get(overlays)[obj.sel.data[0]]?.locked

        overlays.update((a) => {
            obj.sel!.data.forEach((id: string) => {
                a[id].locked = setLocked
                a[id].modified = Date.now()
            })
            return a
        })
    },
    place_under_slide: (obj: ObjData) => {
        if (obj.sel?.id === "effect") {
            const placeUnder = !get(effects)[obj.sel.data[0]]?.placeUnderSlide
            effects.update((a) => {
                obj.sel!.data.forEach((id: string) => {
                    a[id].placeUnderSlide = placeUnder
                })
                return a
            })
            return
        }

        if (obj.sel?.id !== "overlay") return
        const setUnder = !get(overlays)[obj.sel.data[0]]?.placeUnderSlide

        overlays.update((a) => {
            obj.sel!.data.forEach((id: string) => {
                a[id].placeUnderSlide = setUnder
                a[id].modified = Date.now()
            })
            return a
        })
    },
    display_duration: () => {
        activePopup.set("display_duration")
    },

    // stage
    move_connections: (obj: ObjData) => {
        const stageId = obj.sel?.data[0]?.id
        moveStageConnection(stageId)
    },

    // drawer navigation
    changeIcon: () => activePopup.set("icon"),

    selectAll: (obj: ObjData) => selectAll(obj.sel),
    text_select_all: (obj: ObjData) => {
        const editElem = obj.contextElem?.closest?.(".edit") as HTMLElement | null
        if (!editElem) return

        editElem.focus()
        if (editElem instanceof HTMLTextAreaElement) {
            editElem.select()
            return
        }

        const range = document.createRange()
        range.selectNodeContents(editElem)
        const selection = window.getSelection()
        if (selection) {
            selection.removeAllRanges()
            selection.addRange(range)
        }
    },

    bind_slide: (obj: ObjData) => {
        const outputId = obj.menu.id || ""
        const indexes: number[] = obj.sel?.data.map(({ index }) => index) || []
        bindSlidesToOutput(indexes, outputId)
    },
    // bind item
    bind_item: (obj: ObjData) => {
        const id = obj.menu?.id
        const items = get(activeEdit).items

        if (get(activeEdit).id) {
            const currentItems = get($[(get(activeEdit).type || "") + "s"])?.[get(activeEdit).id!]?.items
            const itemValues1 = items.map((index) => currentItems[index].bindings || [])
            const newValues1: string[][] = []
            const isBound1 = id && itemValues1[0]?.length ? isOutputBound(itemValues1[0], id) : false
            itemValues1.forEach((value) => {
                if (!id) value = []
                else if (isBound1) value = value.filter((bId) => resolveOutputId(bId) !== id && bId !== id)
                else value.push(id)

                newValues1.push(value)
            })

            history({
                id: "UPDATE",
                oldData: { id: get(activeEdit).id },
                newData: { key: "items", subkey: "bindings", data: newValues1, indexes: items },
                location: { page: "edit", id: get(activeEdit).type + "_items", override: true }
            })

            return
        }

        const slideIndex: number = get(activeEdit).slide || 0
        const ref = getLayoutRef()
        const slideRef = ref[slideIndex]
        if (!slideRef) return

        let itemValues = _show().slides([slideRef.id]).items(items).get("bindings")[0]
        itemValues = itemValues.map((a) => a || [])
        const newValues: string[][] = []
        const isBound = id && itemValues[0]?.length ? isOutputBound(itemValues[0], id) : false
        itemValues.forEach((value) => {
            if (!id) value = []
            else if (isBound) value = value.filter((bId) => resolveOutputId(bId) !== id && bId !== id)
            else value.push(id)

            newValues.push(value)
        })

        history({
            id: "setItems",
            newData: { style: { key: "bindings", values: newValues } },
            location: { page: "edit", show: get(activeShow)!, slide: slideRef.id, items, override: "itembind_" + slideRef.id + "_items_" + items.join(",") }
        })
        // _show().slides([slideID!]).set({ key: "items", value: items })

        removeTemplatesFromShow(get(activeShow)?.id || "", slideRef.id)
    },
    bind_effect: (obj: ObjData) => {
        const id = obj.menu?.id
        const effectIds: string[] = obj.sel?.data || []

        effects.update((a) => {
            effectIds.forEach((effectId) => {
                if (!a[effectId]) return

                let bindings = clone(a[effectId].bindings || [])
                if (!id) bindings = []
                else if (bindings.length && isOutputBound(bindings, id)) {
                    bindings = bindings.filter((bId) => resolveOutputId(bId) !== id && bId !== id)
                } else {
                    bindings.push(id)
                }

                if (bindings.length) a[effectId].bindings = bindings
                else delete a[effectId].bindings
            })
            return a
        })
    },
    bind_scene: (obj: ObjData) => {
        const id = obj.menu?.id
        const sceneIds: string[] = obj.sel?.data || []

        sceneIds.forEach((sceneId) => {
            const currentScene = get(scenes)[sceneId]
            if (!currentScene) return

            let bindings = clone(currentScene.bindings || [])
            if (!id) bindings = []
            else if (bindings.length && isOutputBound(bindings, id)) {
                bindings = bindings.filter((bId) => resolveOutputId(bId) !== id && bId !== id)
            } else {
                bindings.push(id)
            }

            history({
                id: "UPDATE",
                oldData: { id: sceneId },
                newData: { key: "bindings", data: bindings },
                location: { page: "drawer", id: "scene_key", override: "bindings_" + sceneId }
            })
        })
    },
    dynamic_values: (obj: ObjData) => {
        const sel = getSelectionRange()
        let lineIndex = sel.findIndex((a) => a?.start !== undefined)
        if (lineIndex < 0) lineIndex = 0
        const caret = { line: lineIndex || 0, pos: sel[lineIndex]?.start || 0 }

        popupData.set({ obj, caret })
        activePopup.set("dynamic_values")
    },
    conditions: (obj: ObjData) => {
        popupData.set({ obj })
        activePopup.set("conditions")
    },
    to_front: () => rearrangeItems("to_front"),
    forward: () => rearrangeItems("forward"),
    backward: () => rearrangeItems("backward"),
    to_back: () => rearrangeItems("to_back"),
    to_front_stage: () => rearrangeStageItems("to_front"),
    forward_stage: () => rearrangeStageItems("forward"),
    backward_stage: () => rearrangeStageItems("backward"),
    to_back_stage: () => rearrangeStageItems("to_back"),

    // formats
    find_replace: (obj: ObjData) => {
        popupData.set(obj)
        activePopup.set("find_replace")
        // format("find_replace", obj)
    },
    cut_in_half: (obj: ObjData) => {
        if (obj.sel?.id === "slide") {
            if (!Array.isArray(obj.sel?.data) || !obj.sel.data.length) return

            const oldLayoutRef = clone(getLayoutRef())
            const previousSpiltIds: string[] = []

            // go backwards to prevent wrong index when splitted
            const selectedSlides = obj.sel.data.sort((a, b) => b.index - a.index)

            selectedSlides.forEach(({ index }) => {
                const slideRef = oldLayoutRef[index]
                if (!slideRef || previousSpiltIds.includes(slideRef.id)) return
                previousSpiltIds.push(slideRef.id)

                const slideItems: Item[] = _show().slides([slideRef.id]).get("items")[0]

                // find all text item indexes on this slide
                const textItemIndexes: number[] = []
                slideItems.forEach((a, i) => {
                    const isText = getItemText(a).length && ((a.lines?.length || 0) > 1 || (a.lines?.[0]?.text?.length || 0) > 1)
                    const isFallbackText = getItemText(a).length > 18
                    if (isText || isFallbackText) {
                        textItemIndexes.push(i)
                    }
                })

                if (!textItemIndexes.length) return

                splitItemInTwo(slideRef, textItemIndexes)
            })
        } else if (!obj.sel?.id) {
            // textbox
            const editSlideIndex: number = get(activeEdit).slide ?? -1
            if (editSlideIndex < 0) return

            const textItemIndexes: number[] = get(activeEdit).items || []
            if (!textItemIndexes.length) return

            const slideRef = getLayoutRef()[editSlideIndex]
            if (!slideRef) return
            splitItemInTwo(slideRef, textItemIndexes)
        }
    },
    merge: (obj: ObjData) => {
        if (obj.sel?.id === "slide") {
            const selectedSlides = obj.sel.data // .sort((a, b) => a.index - b.index) [merge based on selected order]
            if (selectedSlides.length > 1) mergeSlides(selectedSlides)
            else if (selectedSlides[0]?.index) mergeTextboxes(selectedSlides[0].index)
        } else if (!obj.sel?.id) {
            // textbox
            mergeTextboxes()
        }
    },
    uppercase: (obj: ObjData) => format("uppercase", obj),
    lowercase: (obj: ObjData) => format("lowercase", obj),
    capitalize: (obj: ObjData) => format("capitalize", obj),
    trim: (obj: ObjData) => format("trim", obj),

    // settings
    reset_theme: (obj: ObjData) => {
        obj.sel?.data.forEach(({ id }) => {
            const oldTheme = get(themes)[id]
            const defaultTheme = defaultThemes[id] || defaultThemes.default
            const data = { ...defaultTheme, default: oldTheme.default || false, name: oldTheme.name }

            history({ id: "UPDATE", newData: { data }, oldData: { id }, location: { page: "settings", id: "settings_theme" } })
            updateThemeValues(get(themes)[id])
        })
    },
    reset: (obj: ObjData) => {
        if (obj.sel?.id === "style") {
            const defaultStyle = { name: translateText("example.default") }

            obj.sel.data.forEach(({ id }) => {
                const styleId = id || (get(styles).default ? uid() : "default")
                let style = get(styles)[styleId] || clone(defaultStyle)

                const name = style?.name || ""
                style = { name }

                styles.update((a) => {
                    a[styleId] = style

                    return a
                })
            })

            return
        }

        if (obj.sel?.id === "output") {
            obj.sel.data.forEach(({ id }) => {
                const currentOutput = clone(get(outputs)[id] || defaultOutput)

                const newOutput = clone(defaultOutput)

                // don't reset these values
                newOutput.name = currentOutput.name
                newOutput.out = currentOutput.out
                if (!currentOutput.enabled) newOutput.active = true
                if (currentOutput.stageOutput) newOutput.stageOutput = currentOutput.stageOutput

                history({ id: "UPDATE", newData: { data: newOutput }, oldData: { id }, location: { page: "settings", id: "settings_output" } })
            })

            return
        }

        if (obj.sel?.id === "profile") {
            obj.sel.data.forEach(({ id }) => {
                if (!get(profiles)[id]) return

                const currentProfile = clone(get(profiles)[id])
                currentProfile.access = {}

                history({ id: "UPDATE", newData: { data: currentProfile }, oldData: { id }, location: { page: "settings", id: "settings_profile" } })
            })

            return
        }

        if (obj.contextElem?.classList?.contains("#audio_channel_mixer")) {
            const channelId = obj.contextElem.id
            if (channelId) {
                audioChannelsData.update((a) => {
                    if (!a[channelId]) a[channelId] = {}
                    a[channelId].volume = 1
                    a[channelId].isMuted = false
                    return a
                })
                AudioPlayer.updateVolume()
            }
            return
        }
    }
}

function updateEffectItem(obj: ObjData, callback: (items: any[], index: number) => void) {
    if (!obj.contextElem?.classList.value.includes("#effect_item")) return false
    const effectId = get(activeEdit).id || ""
    if (!effectId) return true
    const idxStr = obj.contextElem.dataset.index ?? obj.contextElem.id?.replace(/^#/, "")
    const index = idxStr !== undefined ? Number(idxStr) : -1
    if (index < 0) return true

    effects.update((a) => {
        if (!a[effectId]?.items) return a
        callback(a[effectId].items, index)
        return a
    })
    return true
}

function toggleSceneOverlayHidden(obj: ObjData) {
    if (!obj.contextElem?.classList.value.includes("#scene_overlay") && obj.sel?.id !== "scene_overlay") return false
    const sceneId = get(activeEdit).id || ""
    const overlayId = obj.contextElem?.dataset.overlayId || obj.sel?.data?.[0]?.id || ""
    const scene = get(scenes)[sceneId]
    if (!sceneId || !overlayId || !scene) return true

    const hidden = clone(scene.content?.hiddenOverlays || [])
    const hiddenOverlays = hidden.includes(overlayId) ? hidden.filter((id) => id !== overlayId) : [...hidden, overlayId]

    history({
        id: "UPDATE",
        newData: { key: "content", data: { ...clone(scene.content || {}), hiddenOverlays } },
        oldData: { id: sceneId },
        location: { page: "drawer", id: "scene_key", override: `content_hiddenOverlays_${sceneId}` }
    })

    updateActiveSceneOutputs(sceneId)
    return true
}

let savedTextRange: Range | null = null
export function saveTextSelectionRange() {
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0) {
        savedTextRange = sel.getRangeAt(0).cloneRange()
    } else {
        savedTextRange = null
    }
}

function focusAndRestoreSelection(editElem: HTMLElement) {
    editElem.focus()
    if (!(editElem instanceof HTMLTextAreaElement) && savedTextRange) {
        const sel = window.getSelection()
        if (sel) {
            sel.removeAllRanges()
            sel.addRange(savedTextRange)
        }
    }
}

function changeSlideAction(obj: ObjData, id: string) {
    const layoutSlide: number = obj.sel?.data[0]?.index || 0
    const ref = getLayoutRef()
    if (!ref[layoutSlide]) return

    // ONLY ONE

    if (id === "slide_shortcut") {
        const data = { index: layoutSlide, mode: "slide_shortcut" }

        popupData.set(data)
        activePopup.set("assign_shortcut")
        return
    }

    const layoutActions = clone(ref[layoutSlide].data?.actions) || {}

    if (id === "receiveMidi") {
        let midiId: string = uid()

        if (layoutActions[id]) midiId = layoutActions[id]!
        else layoutActions[id] = midiId

        history({ id: "SHOW_LAYOUT", newData: { key: "actions", data: layoutActions, indexes: [layoutSlide] } })

        const data = { id: midiId, index: layoutSlide }

        popupData.set(data)
        activePopup.set("slide_midi")

        return
    }

    // MULTIPLE

    const indexes: number[] = obj.sel?.data.map(({ index }) => index) || []

    if (id === "action") {
        const actionId = uid()
        const existing: any[] = []
        const filteredLayoutActions = clone(
            indexes
                .map((i) => {
                    const a = ref[i]?.data?.actions || {}
                    if (!a.slideActions) a.slideActions = []
                    a.slideActions.push({ id: actionId, triggers: [] })

                    existing.push(...a.slideActions.map((slideAction) => slideAction.triggers?.[0]))
                    return a
                })
                .filter(Boolean) || []
        )

        history({ id: "SHOW_LAYOUT", newData: { key: "actions", data: filteredLayoutActions, indexes } })

        popupData.set({ id: actionId, mode: "slide", indexes, existing })
        activePopup.set("action")

        return
    }

    if (id === "nextTimer") {
        const nextTimer = clone(ref[layoutSlide]?.data?.nextTimer) || 0

        history({ id: "SHOW_LAYOUT", newData: { key: "nextTimer", data: nextTimer, indexes }, location: { page: "show", override: "change_style_slide" } })

        const data = { value: nextTimer, indexes }

        popupData.set(data)
        activePopup.set("next_timer")

        return
    }

    // this is old and has to be stored as this
    if (id === "loop") {
        const loop = ref[layoutSlide]?.data?.end || false
        history({ id: "SHOW_LAYOUT", newData: { key: "end", data: !loop, indexes } })

        return
    }

    const actionsList: any[] = []
    indexes.forEach((index: number) => {
        const currentLayoutActions = ref[index]?.data?.actions || {}
        currentLayoutActions[id] = !currentLayoutActions[id]
        actionsList.push(currentLayoutActions)
    })

    history({ id: "SHOW_LAYOUT", newData: { key: "actions", data: actionsList, indexes } })
}

export async function removeSlide(initialData: any[], type: "delete" | "remove" = "delete") {
    if (!Array.isArray(initialData)) return

    const ref = getLayoutRef()
    const parents: any[] = []
    const childs: any[] = []

    // remove locked slide groups
    const showSlides = get(showsCache)[get(activeShow)?.id || ""]?.slides || {}
    let data: any[] = []
    initialData.forEach((a: any) => {
        const slideId = ref[a.index]?.parent?.id ?? ref[a.index]?.id
        if (showSlides[slideId]?.locked) {
            newToast("output.state_locked")
            return
        }
        if (type === "remove" && showSlides[slideId]?.group === ".") {
            newToast("inputs.group: main.none")
            return
        }

        data.push(a)
    })

    if (type === "delete") {
        const selectedInDifferentLayout = checkIfAddedToDifferentLayout(ref, data)
        const prompt = translateText("confirm.statement_slide_exists_arrangement confirm.question_delete")
        if (selectedInDifferentLayout && !(await confirmCustom(prompt))) return
    }

    if (!Array.isArray(data) || !data.length) return

    // sort so the correct slide indexes are removed
    data = sortObjectNumbers(data, "index")

    // remove parents and delete childs
    data.forEach(({ index }: any) => {
        if (!ref[index]) return

        if (type === "remove") {
            if (ref[index].type === "child" && parents.find((a) => a.index === ref[index].parent?.index)) return

            index = ref[index].parent?.layoutIndex ?? index
            parents.push({ index: ref[index].index, id: ref[index].id })
            return
        }

        if (ref[index].type === "parent") parents.push({ index: ref[index].index, id: ref[index].id })
        else childs.push({ id: ref[index].id })
    })

    let slides = parents
    // don't do anything with the children if it's removing parents
    if (type === "remove") slides = removeDuplicates(slides)
    else slides.push(...childs)

    if (!slides.length) return

    history({ id: "SLIDES", oldData: { type, data: slides } })
}

export async function format(id: string, obj: ObjData, data: any = null) {
    let slideIds: string[] = []

    const editing = get(activeEdit)
    const items = editing.items || []

    if (editing.id) {
        let currentItems: Item[] = []
        if (editing.type === "overlay") currentItems = get(overlays)[editing.id]?.items || []
        if (editing.type === "template") currentItems = get(templates)[editing.id]?.items || []

        const newItems: Item[] = []
        currentItems.forEach((item) => {
            item.lines?.forEach((line, j: number) => {
                line.text?.forEach((text, k: number) => {
                    if (typeof text !== "object" || text === null) return
                    if (item.lines?.[j]?.text?.[k]) item.lines[j].text[k].value = formatting[id](text.value, data)
                })
            })
            newItems.push(item)
        })

        const override = editing.id + "_format#" + items.join(",")
        history({
            id: "UPDATE",
            oldData: { id: editing.id },
            newData: { key: "items", data: newItems, indexes: items },
            location: { page: "edit", id: editing.type + "_items", override }
        })

        refreshEditSlide.set(true)
        return
    }

    const ref = getLayoutRef()
    if (get(editMode) === "text_edit") {
        // select all slides
        slideIds = _show()
            .slides()
            .get()
            .map((a) => a.id)
    } else if (obj.sel?.id?.includes("slide")) {
        if (!Array.isArray(obj.sel.data)) return
        slideIds = obj.sel.data.map((a) => ref[a.index]?.id).filter(Boolean)
    } else {
        slideIds = [
            _show()
                .slides([ref[get(activeEdit).slide!]?.id])
                .get()[0]?.id
        ]
    }

    // async update
    for (const slide of slideIds) {
        const slideItems: Item[] = _show().slides([slide]).items(get(activeEdit).items).get()[0] || []
        const newData: any = { style: { values: [] } }

        const newItems: Item[] = []
        slideItems.forEach((item) => {
            item.lines?.forEach((line, j: number) => {
                line.text?.forEach((text, k: number) => {
                    if (typeof text !== "object" || text === null) return
                    if (item.lines?.[j]?.text?.[k]) item.lines[j].text[k].value = formatting[id](text.value, data)
                })
            })
            newItems.push(item)
        })
        newData.style.values = newItems

        history({ id: "setItems", newData, location: { page: get(activePage) as any, show: get(activeShow)!, items, slide } })

        await wait(10)
    }

    refreshEditSlide.set(true)
}

function checkIfAddedToDifferentLayout(ref: LayoutRef[], data: any[]) {
    let showLayouts = _show().layouts().get(null, true)
    if (showLayouts.length < 2) return false

    // don't check current
    const currentLayoutId = _show().get("settings.activeLayout")
    showLayouts = showLayouts.filter((a) => a.layoutId !== currentLayoutId)

    // check if slide is added to any other layout
    return data.find(({ index }) => {
        const parentSlideId = ref[index]?.parent?.id ?? ref[index]?.id
        return showLayouts.find((a) => a.slides.find((slide) => slide.id === parentSlideId))
    })
}

const formatting = {
    find_replace: (t: string, data) => {
        if (!t) return ""
        if (!data.findValue) return t

        let flags = "g"
        if (data.caseSentitive === false) flags += "i"
        try {
            const regExp = new RegExp(escapeRegExp(data.findValue), flags)
            return t.replace(regExp, () => data.replaceValue || "")
        } catch {
            return t
        }
    },
    uppercase: (t: string) => t.toUpperCase(),
    lowercase: (t: string) =>
        t
            .split(VIRTUAL_BREAK_CHAR)
            .map((part) => part.toLowerCase())
            .join(VIRTUAL_BREAK_CHAR),
    // capitalize first letter in line, and any letter right after [_VB]
    capitalize: (t: string) =>
        t
            .split(VIRTUAL_BREAK_CHAR)
            .map((part) => part.replace(/^(\s*)(\S)/, (_, ws, ch) => ws + ch.toUpperCase()))
            .join(VIRTUAL_BREAK_CHAR),
    trim: (t: string) =>
        t
            .trim()
            .replace(/\s+/g, " ")
            .replace(/[.,!]*$/g, "")
            .trim()
}

// SORT

function sort(obj: ObjData, id: string) {
    const type = obj.menu.id

    sorted.update((a) => {
        if (!a[id]) a[id] = {}
        a[id].type = type
        return a
    })

    if (id === "shows") updateShowsList(get(shows))
}
