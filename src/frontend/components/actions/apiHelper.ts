import { getDocument, GlobalWorkerOptions } from "pdfjs-dist"
import { get } from "svelte/store"
import { STAGE } from "../../../types/Channels"
import type { History } from "../../../types/History"
import type { DropData, Selected, Variable } from "../../../types/Main"
import { isChannelRecording, startChannelRecording, stopAllChannelRecordings, stopChannelRecording, toggleChannelRecording } from "../../audio/audioChannelRecorder"
import { clearAudio } from "../../audio/audioFading"
import { AudioPlayer } from "../../audio/audioPlayer"
import { AudioPlaylist } from "../../audio/audioPlaylist"
import { dbToGain } from "../../audio/dBUtils"
import { activeDrawerTab, activeEdit, activePage, activeProject, activeShow, activeTimers, audioChannelsData, audioPlaylists, audioRouting, draw, drawSettings, drawTool, folders, groupNumbers, groups, media, openScripture, outLocked, outputs, overlays, pdfImports, playingAudio, playingMetronome, projects, refreshEditSlide, selected, shows, showsCache, sortedShowsList, special, sttTempDisabled, styles, timers, variables } from "../../stores"
import { newToast } from "../../utils/common"
import { send } from "../../utils/request"
import { parseEngScriptureRefToNumbers, resolveScriptureReference } from "../drawer/bible/scripture"
import { isOutputRecording, startOutputRecording, stopMediaRecorder, stopOutputRecording } from "../drawer/live/recorder"
import { getDynamicValue } from "../edit/scripts/itemHelpers"
import { keysToID, removeDeleted, sortByName } from "../helpers/array"
import { ondrop } from "../helpers/drop"
import { dropActions } from "../helpers/dropActions"
import { history } from "../helpers/history"
import { setDrawerTabData } from "../helpers/historyHelpers"
import { encodeFilePath, getExtension, getFileName, getMediaLayerType, getMediaStyle, getMediaType, removeExtension } from "../helpers/media"
import { getActiveOutputs, getAllEnabledOutputs, getCurrentStyle, getFirstActiveOutput, getFirstOutput, isOutCleared, setOutput } from "../helpers/output"
import { setRandomValue } from "../helpers/randomValue"
import { loadShows, setShow } from "../helpers/setShow"
import { getLabelId, getLayoutRef } from "../helpers/show"
import { playNextGroup, selectProjectShow, updateOut } from "../helpers/showActions"
import { _show } from "../helpers/shows"
import { VideoPlayer } from "../media/video/videoPlayer"
import { clearBackground, clearSlide } from "../output/clear"
import { getPlainEditorText } from "../show/getTextEditor"
import { getSlideGroups } from "../show/tools/groups"
import type { API_add_to_project, API_create_project, API_create_show, API_disable_slide, API_draw_zoom, API_edit_timer, API_group, API_id_index, API_id_value, API_layout, API_media, API_output_lock, API_rearrange, API_scripture, API_seek, API_slide_index, API_toggle_id, API_toggle_specific, API_variable, API_volume } from "./api"
import { convertText } from "../../converters/txt"

export function selectShowById(id: string) {
    if (typeof id !== "string" || !id) return
    if (!get(shows)[id]) return

    setActiveShowById(id)
    if (get(activeEdit).id) activeEdit.set({ type: "show", slide: 0, items: [] })
    if (get(activePage) === "edit") refreshEditSlide.set(true)
}

// WIP combine with click() in ShowButton.svelte
export function selectShowByName(name: string) {
    if (typeof name !== "string") return

    const shows = get(sortedShowsList)
    if (name.includes("{")) name = getDynamicValue(name)
    const sortedShows = sortByClosestMatch(shows, name)
    const showId = sortedShows[0]?.id
    if (!showId) return

    setActiveShowById(showId)
    if (get(activeEdit).id) activeEdit.set({ type: "show", slide: 0, items: [] })
    if (get(activePage) === "edit") refreshEditSlide.set(true)
}

function setActiveShowById(showId: string) {
    const activeProjectId = get(activeProject)
    const projectShows = activeProjectId ? get(projects)[activeProjectId]?.shows || [] : []
    const projectIndex = projectShows.findIndex((item) => item.id === showId)

    activeShow.set(projectIndex >= 0 ? { ...projectShows[projectIndex], index: projectIndex } : { id: showId, type: "show" })
}

// WIP duplicate of Preview.svelte checkGroupShortcuts()
export function gotoGroup(dataGroupId: string) {
    if (get(outLocked)) return

    const currentOutput = getFirstActiveOutput()
    const outSlide = currentOutput?.out?.slide
    const currentShowId = outSlide?.id || (get(activeShow) !== null ? (get(activeShow)!.type === undefined || get(activeShow)!.type === "show" ? get(activeShow)!.id : null) : null)
    if (!currentShowId) return

    const showRef = getLayoutRef(currentShowId)
    const groupIds = showRef.map((a) => a.id)
    const showGroups = groupIds.length ? _show(currentShowId).slides(groupIds).get() : []
    if (!showGroups.length) return

    const globalGroupIds: string[] = []
    Object.keys(get(groups)).forEach((groupId: string) => {
        if (groupId !== dataGroupId) return

        showGroups.forEach((slide) => {
            if (slide.globalGroup === groupId) globalGroupIds.push(slide.id)
        })
    })

    playNextGroup(globalGroupIds, { showRef, outSlide, currentShowId })
}

export function selectProjectById(id: string) {
    if (!get(projects)[id]) return

    activeProject.set(id)
}

export function selectProjectByIndex(index: number) {
    if (index < 0) return

    // select project
    const selectedProject = sortByName(removeDeleted(keysToID(get(projects))))[index]
    if (!selectedProject) {
        newToast("toast.midi_no_project " + index)
        return
    }

    activeProject.set(selectedProject.id)
    if (get(activeShow)) activeShow.set({ ...get(activeShow)!, index: -1 })
}

export function selectProjectByName(name: string) {
    const projectsList = sortByName(removeDeleted(keysToID(get(projects))))
    if (name.includes("{")) name = getDynamicValue(name)
    const sortedProjects = sortByClosestMatch(projectsList, name)
    const projectId = sortedProjects[0]?.id
    if (!projectId) return

    activeProject.set(projectId)
}

export async function startProjectItemByName(name: string) {
    const activeProjectItems = get(projects)[get(activeProject) || ""]?.shows || []
    if (!activeProjectItems.length || !name) return

    const normalizedName = name.toLowerCase().trim()

    const checkName = (item: any) => {
        let itemName = item.name
        if (!itemName && (item.type || "show") === "show") itemName = get(shows)[item.id]?.name
        if (!itemName) return false
        return itemName.toString().toLowerCase().trim() === normalizedName
    }

    // check for any match after the active first
    const activeIndex = get(activeShow)?.index ?? -1
    let match = activeProjectItems.findIndex((item, i) => i > activeIndex && checkName(item))
    if (match === -1) match = activeProjectItems.findIndex((item) => checkName(item))

    // get next available after the section
    while (match !== -1 && activeProjectItems[match]?.type === "section") match++

    const item = activeProjectItems[match]
    if (!item?.id) return

    // load any shows
    if ((item.type || "show") === "show") await loadShows([item.id])

    // open
    selectProjectShow(match)

    // play
    let outputId: string = getActiveOutputs(get(outputs), false, true, true)[0]
    let currentOutput = get(outputs)[outputId] || {}

    // WIP duplicate of ShowButton.svelte doubleClick() & missing other types
    if ((item.type || "show") === "show" && get(showsCache)[item.id]?.settings && get(showsCache)[item.id].layouts[get(showsCache)[item.id].settings.activeLayout]?.slides?.length) {
        let layoutRef = getLayoutRef()
        let firstEnabledIndex = layoutRef.findIndex((a) => !a.data.disabled)
        updateOut("active", firstEnabledIndex, layoutRef)

        let slide = currentOutput.out?.slide || null
        if (slide?.id === item.id && slide?.index === firstEnabledIndex && slide?.layout === get(showsCache)[item.id].settings.activeLayout) return

        setOutput("slide", { id: item.id, layout: get(showsCache)[item.id].settings.activeLayout, index: firstEnabledIndex })
    } else if (item.type === "image" || item.type === "video") {
        let outputStyle = get(styles)[currentOutput.style || ""]
        const mediaData = get(media)[item.id] || {}
        const mediaStyle = getMediaStyle(mediaData, outputStyle)

        const videoType = getMediaLayerType(item.id, mediaStyle)
        const shouldLoop = videoType === "background" ? item.loop || true : false
        const shouldBeMuted = videoType === "background" ? item.muted || true : false

        const isStandalone = videoType === "foreground" || (videoType !== "background" && (item.type === "image" || !shouldLoop))
        if (isStandalone) clearSlide(true)

        let out = { path: item.id, muted: shouldBeMuted, loop: shouldLoop, startAt: 0, type: item.type, ...mediaStyle, isStandalone }

        setOutput("background", out)
    } else if (item.type === "pdf") {
        // get PDF data
        GlobalWorkerOptions.workerSrc = "./assets/pdf.worker.min.mjs"
        const loadingTask = getDocument({ url: encodeFilePath(item.id) })
        const pdfDoc = await loadingTask.promise
        const pages = pdfDoc.numPages

        let name = item.name || removeExtension(getFileName(item.id))
        setOutput("slide", { type: "pdf", id: item.id, page: 0, pages, name })
        clearBackground()
    } else if (item.type === "audio") AudioPlayer.start(item.id, { name: item.name || "" })
    else if (item.type === "overlay") setOutput("overlays", item.id, false, "", true)
    else if (item.type === "player") setOutput("background", { id: item.id, type: "player" })
}

export async function selectSlideByIndex(data: API_slide_index) {
    if (data.showId) await loadShows([data.showId])

    const showRef = _show(data.showId || "active")
        .layouts(data.layoutId ? [data.layoutId] : "active")
        .ref()[0]
    if (!showRef) return newToast("toast.midi_no_show")

    const slideRef = showRef[data.index]
    if (!slideRef) return newToast("toast.midi_no_slide " + data.index)

    outputSlide(showRef, data)
}
export function selectSlideByName(name: string) {
    if (typeof name !== "string") return

    let slides = _show().slides().get()
    // group numbers
    const groupNums: { [key: string]: number } = {}
    slides = slides
        .filter((a) => a.group)
        .map((a) => {
            if (!groupNums[a.group]) groupNums[a.group] = 0
            groupNums[a.group]++

            let group = getLabelId(a.group, false)
            if (get(groupNumbers) && groupNums[a.group] > 1) group += `_${groupNums[a.group]}`

            return { ...a, group }
        })

    if (name.includes("{")) name = getDynamicValue(name)
    const sortedSlides = sortByClosestMatch(slides, getLabelId(name, false), "group")
    if (!sortedSlides[0]) return

    const showRef = getLayoutRef()
    if (!showRef) return newToast("toast.midi_no_show")

    const index = showRef.findIndex((a) => a.id === sortedSlides[0].id)
    const slideRef = showRef[index]
    if (!slideRef) return

    outputSlide(showRef, { index })
}
// WIP duplicate of Slides.svelte:57 (slideClick)
function outputSlide(showRef, data: API_slide_index) {
    if (get(outLocked)) return

    // don't output if already outputted
    const outSlide = getFirstActiveOutput()?.out?.slide
    if (outSlide?.id === data.showId && outSlide?.layout === data.layoutId && outSlide?.index === data.index) return

    const showId = data.showId || get(activeShow)?.id || ""
    updateOut(showId, data.index, showRef)
    const activeLayout = _show(showId).get("settings.activeLayout")
    setOutput("slide", { id: showId, layout: data.layoutId || activeLayout, index: data.index, line: 0 })
}

export async function disableSlide(data: API_disable_slide) {
    if (data.index === undefined || data.index < 0) return

    const useActiveShow = !data.showId || data.showId === "active"
    const showId = useActiveShow ? get(activeShow)?.id : data.showId
    if (!showId) return

    if (!useActiveShow && data.showId) await loadShows([data.showId])

    const layoutId = data.layoutId || _show(showId).get("settings.activeLayout")
    const showRef = _show(showId)
        .layouts(layoutId ? [layoutId] : "active")
        .ref()[0]
    if (!showRef) return newToast("toast.midi_no_show")

    const slideRef = showRef[data.index]
    if (!slideRef) return newToast("toast.midi_no_slide " + data.index)

    const currentlyDisabled = !!slideRef.data?.disabled

    if ((data.value as any) === "true") data.value = true
    else if ((data.value as any) === "false") data.value = false
    let newValue = data.value === undefined ? !currentlyDisabled : data.value

    showsCache.update((a) => {
        if (!a[showId]) return a
        const activeLayout = layoutId || a[showId]?.settings?.activeLayout
        const slides = a[showId].layouts?.[activeLayout]?.slides
        if (!slides) return a

        if (slideRef.type === "child") {
            const parentIndex = slideRef.parent!.index
            if (!slides[parentIndex]) return a
            if (!slides[parentIndex].children) slides[parentIndex].children = {}
            slides[parentIndex].children[slideRef.id] = {
                ...(slides[parentIndex].children[slideRef.id] || {}),
                disabled: newValue
            }
        } else if (slides[slideRef.index]) {
            slides[slideRef.index].disabled = newValue
        }

        if (a[showId]?.timestamps) a[showId].timestamps.modified = Date.now()
        return a
    })
}

export function selectEffectById(id: string) {
    if (get(outLocked)) return

    setOutput("effects", id, false, "", true)
}

function getSortedOverlays() {
    return sortByName(keysToID(get(overlays)))
}
export function selectOverlayByIndex(index: number) {
    if (get(outLocked)) return

    const sortedOverlays = getSortedOverlays()
    const overlayId = sortedOverlays[index]?.id
    if (!overlayId) return // newToast("toast.action_no_id": action_id)

    setOutput("overlays", overlayId, false, "", true)
}
export function selectOverlayByName(name: string) {
    if (get(outLocked)) return

    if (name.includes("{")) name = getDynamicValue(name)
    const sortedOverlays = sortByClosestMatch(getSortedOverlays(), name)
    const overlayId = sortedOverlays[0]?.id
    if (!overlayId) return

    setOutput("overlays", overlayId, false, "", true)
}
export function selectOverlayById(id: string) {
    if (get(outLocked)) return

    setOutput("overlays", id, false, "", true)
}

export function toggleLock(data: API_output_lock) {
    if (!data.outputId) {
        // global lock
        outLocked.set(data.value ?? !get(outLocked))
        return
    }

    const outputIds = data.outputId === "all" ? getAllEnabledOutputs().map((a) => a.id) : [data.outputId]

    const isLocked = get(outputs)[outputIds[0]]?.active === false
    outputIds.forEach((outputId) => {
        toggleOutputLock(outputId, typeof data.value === "boolean" ? !data.value : isLocked)
    })
}
// similar to OutputPreviewLabel.svelte
function toggleOutputLock(outputId: string, value: boolean) {
    outputs.update((a) => {
        if (!a[outputId]?.enabled) return a

        a[outputId].active = value

        const activeList = Object.values(a).filter((o) => !o.stageOutput && o.enabled && o.active === true)
        if (!activeList.length) {
            a[outputId].active = true
            newToast("toast.one_output")
        }

        return a
    })
}

export function moveStageConnection(id: string) {
    if (!id) return
    send(STAGE, ["SWITCH"], { id })
}

export function toggleOutputRecording(data: API_toggle_id = {}) {
    if ((data.value as any) === "false") data.value = false
    if ((data.value as any) === "true") data.value = true

    if (data.value === false && !data.id) {
        if (isOutputRecording()) stopMediaRecorder()
        return
    }

    const outputId = data.id || getFirstActiveOutput()?.id || getFirstOutput()?.id || "default"
    const isRecording = isOutputRecording(outputId)

    if (data.value === true) {
        if (!isRecording) startOutputRecording(outputId)
    } else if (data.value === false) {
        if (isRecording) stopOutputRecording(outputId)
    } else {
        if (isRecording) stopOutputRecording(outputId)
        else startOutputRecording(outputId)
    }
}

// AUDIO

export function startPlaylistByName(name: string) {
    if (get(outLocked)) return

    if (name.includes("{")) name = getDynamicValue(name)
    const sortedPlaylists = sortByClosestMatch(keysToID(get(audioPlaylists)), name)
    const playlistId = sortedPlaylists[0]?.id
    if (!playlistId) return

    AudioPlaylist.start(playlistId)
}

/// EDIT

export function editTimer(data: API_edit_timer) {
    if (!data?.id || !data.key || data.value === undefined) return

    timers.update((a) => {
        if (!a[data.id]) return a

        if (data.key === "start" || data.key === "end") data.value = Number(data.value)
        a[data.id][data.key] = data.value

        return a
    })
}

/// FUNCTIONS

export function changeVariable(data: API_variable) {
    let variable: Variable | undefined
    if (data.id) variable = get(variables)[data.id]
    else if (data.name) variable = sortByClosestMatch(getVariables(), data.name)[0]
    else if (data.index !== undefined) variable = sortByName(getVariables())[data.index - 1]
    if (!variable) return

    const id = data.id || variable.id || ""

    let key = data.key
    if (variable.type === "random_number" && !key) key = "randomize"
    if (variable.type === "text_set" && !key) key = "next"
    else if (!key) key = "enabled"

    if (key === "randomize") {
        setRandomValue(id)
        return
    } else if (key === "reset") {
        resetVariable(id)
        return
    } else if (key === "next" || key === "previous") {
        const activeSet = variable.activeTextSet ?? 0
        const newValue = key === "next" ? Math.min(activeSet + 1, (variable.textSets?.length ?? 1) - 1) : Math.max(activeSet - 1, 0)
        updateVariable(newValue, id, "activeTextSet")
        updateVariable(newValue, id, "activeTextSet")
        return
    }

    let value
    if (key === "expression") {
        const stringValue = (data.value || "").toString()
        const replacedValues = stringValue.includes("{") ? getDynamicValue(stringValue) : stringValue
        let calculated: unknown
        try {
            // eslint-disable-next-line
            calculated = new Function(`return ${replacedValues}`)()
        } catch (error) {
            console.error("Invalid variable expression:", replacedValues, error)
            newToast("Invalid variable expression: " + replacedValues)
            return
        }
        value = Number(calculated)
        key = "number"
    } else if (data.variableAction || variable.type === "number") {
        value = Number(variable.number ?? variable.default ?? 0)
        if (data.variableAction === "increment" || key === "increment") value += Number(data.value ?? variable.step ?? 1)
        else if (data.variableAction === "decrement" || key === "decrement") value -= Number(data.value ?? variable.step ?? 1)
        else if (!data.variableAction) value = Number(data.value ?? variable.default ?? 0)
        key = "number"
    } else if (variable.type === "text_set") {
        if (key === "text_set") {
            let index = (data.text_set_number ?? 1) - 1
            if (index === -1) index = variable.activeTextSet || 0
            const setId = data.text_set
            if (!setId) return

            const allSets = variable.textSets || []
            const currentSet = allSets[index] || {}
            const newValue = (data.value || "") as string
            allSets[index] = { ...currentSet, [setId]: newValue }

            key = "textSets" as any
            value = allSets
        } else {
            // key = "value"
            key = "activeTextSet" as any
            value = Number(data.value ?? 1) - 1
        }
    } else if (data.value !== undefined) {
        value = data.value
        if (key === "value" && typeof value !== "boolean") key = variable.type
        if (key === "text" && value.includes("{")) value = getDynamicValue(value)
    } else if (key === "enabled") {
        value = !variable.enabled
    }
    if (value === undefined) return

    if (key === "number" && !isNaN(value)) {
        const min = Number(variable.minValue ?? 0)
        const max = Number(variable.maxValue ?? 1000)
        value = Math.min(Math.max(value, min), max)
    }

    updateVariable(value, id, key!)
}
function getVariables() {
    return keysToID(get(variables))
}
function updateVariable(value: any, id: string, key: string) {
    variables.update((a) => {
        if (a[id]) a[id][key] = value
        return a
    })
}
export function resetVariable(id: string) {
    updateVariable(0, id, "number")
    updateVariable("", id, "setName")
    updateVariable([], id, "setLog")
}

// TIMERS

export function getTimersDetailed() {
    const allTimers = get(timers)
    const activeTimersList = get(activeTimers)

    return keysToID(allTimers).map((timer) => ({
        ...timer,
        name: timer.name || "",
        isActive: activeTimersList.some((activeTimer) => activeTimer.id === timer.id),
        currentTime: activeTimersList.find((activeTimer) => activeTimer.id === timer.id)?.currentTime,
        paused: activeTimersList.find((activeTimer) => activeTimer.id === timer.id)?.paused
    }))
}

export function pauseTimerById(id: string) {
    if (get(outLocked)) return

    const timer = get(timers)[id]
    if (!timer) return

    // Set the specific timer to paused (similar to pauseAllTimers but for one timer)
    activeTimers.update((active) => {
        const timerIndex = active.findIndex((a) => a.id === id)
        if (timerIndex >= 0) {
            active[timerIndex].paused = true
        }
        return active
    })
}

export function pauseTimerByName(name: string) {
    if (get(outLocked)) return

    if (name.includes("{")) name = getDynamicValue(name)
    const timersList = sortByClosestMatch(keysToID(get(timers)), name)
    const timerId = timersList[0]?.id
    if (!timerId) return

    pauseTimerById(timerId)
}

export function stopTimerById(id: string) {
    if (get(outLocked)) return

    const timer = get(timers)[id]
    if (!timer) return

    // Remove from active timers completely (this stops and resets the timer)
    // This is the same as the existing resetTimer function
    activeTimers.update((a) => {
        return a.filter((activeTimer) => activeTimer.id !== id)
    })
}

export function stopTimerByName(name: string) {
    if (get(outLocked)) return

    if (name.includes("{")) name = getDynamicValue(name)
    const timersList = sortByClosestMatch(keysToID(get(timers)), name)
    const timerId = timersList[0]?.id
    if (!timerId) return

    stopTimerById(timerId)
}

// SHOW

export async function changeShowLayout(data: API_layout) {
    await loadShows([data.showId])
    showsCache.update((a) => {
        if (!a[data.showId]?.layouts[data.layoutId]) return a

        a[data.showId].settings.activeLayout = data.layoutId
        return a
    })
}

export async function setShowAPI(id: string, value: string) {
    await loadShows([id])
    try {
        setShow(id, JSON.parse(value))
    } catch (err) {
        console.error(err)
    }
}

export async function getPlainText(showId: string) {
    await loadShows([showId])
    return { id: showId, value: getPlainEditorText(showId) } as API_id_value
}

export async function getShowGroups(id: string) {
    await loadShows([id])
    return { id, value: getSlideGroups(id) }
}

export async function rearrangeGroups(data: API_rearrange) {
    await loadShows([data.showId])

    const trigger = data.to > data.from ? "end" : ""
    const pos = trigger === "end" ? 1 : 0

    const ref = getLayoutRef(data.showId)
    const dragIndex = ref.find((a) => a.type === "parent" && a.index === data.from)?.layoutIndex
    let dropIndex = (ref.find((a) => a.type === "parent" && a.index === data.to + pos)?.layoutIndex || 0) - pos
    if (isNaN(dropIndex) || dropIndex < 0) dropIndex = ref.length

    const drag: Selected = { id: "slide", data: [{ index: dragIndex, showId: data.showId }] }
    const drop: DropData = { id: "slides", data: { index: dropIndex }, index: dropIndex + pos, center: false } // , trigger, center: false

    const h = await dropActions.slide({ drag, drop }, { location: { page: get(activePage) } } as History)
    if (h && h.id) history(h)
}

export async function addGroup(data: API_group) {
    await loadShows([data.showId])

    selected.set({ id: "group", data: [{ id: data.groupId, showId: data.showId }] })
    ondrop(null, "slide")
    selected.set({ id: null, data: [] })
}

export function setNextSlideTimer(time: number) {
    const value = time || 0

    const layoutRef = getLayoutRef()
    const indexes = layoutRef.map((_, i) => i)

    history({ id: "SHOW_LAYOUT", newData: { key: "nextTimer", data: value, indexes }, location: { page: "show", override: "change_slide_action_timer" } })

    const allActiveSlides = layoutRef.filter((a) => !a.data.disabled)

    // GO TO START

    // remove existing go to start if just one applied to any slide
    let goToStartRefs = allActiveSlides.reduce((value, ref) => (ref.data?.end ? [...value, ref] : value), [] as any[])
    if (goToStartRefs.length === 1) {
        const showId = get(activeShow)?.id || ""
        const layoutId = _show().get("settings.activeLayout")

        showsCache.update((a) => {
            const ref = goToStartRefs[0]
            const show = a[showId]
            if (!ref || !show) return a

            const layout = show.layouts?.[layoutId]
            if (!layout) return a

            if (ref.type === "parent") {
                const slide = layout.slides?.[ref.index]
                if (slide) delete slide.end
            } else {
                const parentIndex = ref.parent?.index ?? -1
                const parentSlide = layout.slides?.[parentIndex]
                const child = parentSlide?.children?.[ref.id]
                if (child) delete child.end
            }
            return a
        })
    }

    history({ id: "SHOW_LAYOUT", newData: { key: "end", data: !!value, indexes: [indexes[indexes.length - 1]] }, location: { page: "show", override: "change_slide_action_loop" } })
}

export function setTemplate(templateId: string) {
    const showId = get(activeShow)?.id
    if (!showId) {
        // newToast("empty.show")
        return
    }
    if (_show(showId).get("locked")) {
        newToast("show.locked")
        return
    }

    history({ id: "TEMPLATE", newData: { id: templateId, data: { createItems: true } }, location: { page: "none", override: "show#" + showId } })
}

// PRESENTATION

export function getClearedState() {
    const o = get(outputs)

    const audio = !Object.keys(get(playingAudio)).length && !get(playingMetronome)
    const background = isOutCleared("background", o)
    const slide = isOutCleared("slide", o)
    const overlaysCleared = isOutCleared("overlays", o, true)
    const slideTimers = isOutCleared("transition", o)

    const all = isOutCleared(null, o) && audio

    return { all, background, slide, overlays: overlaysCleared, audio, slideTimers }
}

// "1.1.1,2,3" = "Gen 1:1-3"
// or "John 3:16" / "1 John 1:4-6"
export async function startScripture(data: API_scripture) {
    const split = data.reference.split(".")
    const book = Number(split[0])
    const chapter = Number(split[1])

    let ref: { book: number; chapter: number; verses: (string | number)[][] }

    if (split.length > 1 && !isNaN(book) && !isNaN(chapter)) {
        const rawVerses = (split[2] ?? "").trim()
        // Support multiple verses encoded as comma-separated values, e.g. "43.3.16,17,18".
        const verseItems = rawVerses
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean)
        ref = { book, chapter, verses: [verseItems.length ? verseItems : [rawVerses]] }
    } else {
        // convert text reference to actual reference
        let resolved = await resolveScriptureReference(data.reference, data.id)
        if (!resolved) {
            resolved = parseEngScriptureRefToNumbers(data.reference)
            if (!resolved) return
        }

        ref = { book: resolved.book, chapter: resolved.chapter, verses: [resolved.verses] }
    }

    if (get(activePage) !== "edit") activePage.set("show")
    if (data.id) setDrawerTabData("scripture", data.id) // use active if no ID
    activeDrawerTab.set("scripture")

    openScripture.set({ ...ref, play: data.play !== false })
}

// MEDIA

export function playMedia(data: API_media) {
    if (get(outLocked)) return

    const mediaType = data.data?.type
    const extension = getMediaType(getExtension(data.path))

    if (extension === "pdf") {
        const name = removeExtension(getFileName(data.path))
        setOutput("slide", { type: "pdf", id: data.path, page: data.index || 0, pages: data.data?.pageCount ?? 1, name })
        clearBackground()
        return
    }

    const currentOutput = getFirstActiveOutput()
    const currentStyle = getCurrentStyle(get(styles), currentOutput?.style)

    const mediaStyle = getMediaStyle(get(media)[data.path], currentStyle)

    // Get loop and muted settings from data, default to true
    const loop = data.data?.loop !== undefined ? data.data.loop : true
    const muted = data.data?.muted !== undefined ? data.data.muted : true

    // Handle player (online media like YouTube/Vimeo)
    if (mediaType === "player") {
        setOutput("background", { type: "player", id: data.path, loop, muted, ...mediaStyle })
    } else {
        const type = mediaType || extension || "video"
        setOutput("background", { type, path: data.path, loop, muted, ...mediaStyle })
    }
}

export function videoSeekTo(data: API_seek) {
    if (get(outLocked)) return

    const outputId = data.id || getFirstActiveOutput()?.id || ""
    const bg = get(outputs)[outputId]?.out?.background
    const path = bg?.path || bg?.id
    if (!path) return

    VideoPlayer.seekTo(path, outputId, data.seconds)
}

export function toggleMediaLoop() {
    if (get(outLocked)) return

    const activeOutput = getFirstActiveOutput()
    if (!activeOutput) return

    const currentBg = get(outputs)[activeOutput.id]?.out?.background
    if (!currentBg) return

    const isLooping = currentBg.loop !== false
    setOutput("background", { ...currentBg, loop: !isLooping })
}

export function getMediaLoopState(): boolean {
    const activeOutput = getFirstActiveOutput()
    if (!activeOutput) return true

    const currentBg = get(outputs)[activeOutput.id]?.out?.background
    return currentBg?.loop !== false
}

export function toggleMediaMute() {
    if (get(outLocked)) return

    const activeOutput = getFirstActiveOutput()
    if (!activeOutput) return

    const currentBg = get(outputs)[activeOutput.id]?.out?.background
    if (!currentBg) return

    const isMuted = currentBg.muted !== false
    setOutput("background", { ...currentBg, muted: !isMuted })
}

// AUDIO

export function playAudio(data: API_media) {
    if (get(outLocked)) return
    AudioPlayer.start(data.path, { name: removeExtension(getFileName(data.path)) })
}
export function pauseAudio(data: API_media) {
    if (get(outLocked)) return
    AudioPlayer.pause(data.path)
}
export function stopAudio(data: API_media) {
    if (get(outLocked)) return
    clearAudio(data.path, { clearPlaylist: true, commonClear: true })
}
export function audioSeekTo(data: API_seek) {
    if (get(outLocked)) return
    const audioPath = AudioPlayer.getAllPlaying()[0]
    AudioPlayer.setTime(audioPath, data.seconds)
}

let unmutedValues: { [channelId: string]: number } = {}
export function updateVolumeValues(data: API_volume) {
    let { volume: value, channelId, useDB } = data
    const chId = channelId || "main"

    // api mute(unmute) if no value - DEPRECATED
    if (value === undefined) {
        const currentVolume = get(audioChannelsData)[chId]?.volume ?? 1
        value = currentVolume ? 0 : (unmutedValues[chId] ?? 1)
        if (!value) unmutedValues[chId] = currentVolume
    }

    if (useDB && typeof value === "number") {
        value = dbToGain(value)
    } else if (typeof value === "number" && value > 5) {
        // supposed to be in 0-1 range instead of 0-100
        value = value / 100
    }

    const newVolume = Number(Number(value).toFixed(3))
    audioChannelsData.update((data) => {
        if (!data[chId]) data[chId] = { volume: 1 }
        data[chId].volume = newVolume
        return data
    })

    AudioPlayer.updateVolume()
}

export function muteChannel(data: API_toggle_id) {
    const channelId = data.id || "main"

    let state = typeof data.value === "boolean" ? data.value : null
    if ((data.value as any) === "false") state = false
    else if ((data.value as any) === "true") state = true
    else if (state === null) state = !(get(audioChannelsData)[channelId]?.isMuted ?? false)

    audioChannelsData.update((data) => {
        if (!data[channelId]) data[channelId] = { volume: 1 }
        data[channelId].isMuted = state
        return data
    })
}

// TIMERS

export function timerSeekTo(data: API_seek) {
    if (get(outLocked)) return

    const timerId = data.id || get(activeTimers)[0]?.id
    const currentTimer = get(timers)[timerId]
    const time = data.seconds
    if (!currentTimer) return

    activeTimers.update((a) => {
        const index = a.findIndex((timer) => timer.id === timerId)
        if (index < 0) a.push({ ...currentTimer, id: timerId, currentTime: time, paused: true })
        else {
            a[index].currentTime = time
            delete a[index].startTime
        }

        return a
    })
}

export function timerSeekAdd(data: API_seek) {
    if (get(outLocked)) return

    const timerId = data.id || get(activeTimers)[0]?.id
    const currentTimer = get(timers)[timerId]
    const time = data.seconds
    if (!currentTimer) return

    activeTimers.update((a) => {
        const index = a.findIndex((timer) => timer.id === timerId)
        if (index < 0) a.push({ ...currentTimer, id: timerId, currentTime: time, paused: true })
        else {
            a[index].currentTime = (a[index].currentTime || 0) + time
            delete a[index].startTime
        }
        return a
    })
}

// AUDIO

export function toggleAudioRecording(data: API_toggle_id = {}) {
    if ((data.value as any) === "false") data.value = false
    if ((data.value as any) === "true") data.value = true

    const channelId = data.id || "main"
    const channelName = get(audioRouting)?.channels?.find((c) => c.id === channelId)?.name
    const isRecording = isChannelRecording(channelId)

    if (data.value === true) {
        if (!isRecording) startChannelRecording(channelId, channelName)
    } else if (data.value === false) {
        if (isRecording) stopChannelRecording(channelId)
        else stopAllChannelRecordings()
    } else {
        toggleChannelRecording(channelId, channelName)
    }
}

export function toggleIcecast(data: API_toggle_specific = {}) {
    if ((data.value as any) === "false") data.value = false
    if ((data.value as any) === "true") data.value = true

    const current = get(special).icecast?.enabled ?? true
    const newValue = data.value !== undefined ? !!data.value : !current
    special.update((a) => {
        if (!a.icecast) a.icecast = {}
        a.icecast.enabled = newValue
        return a
    })
}

// OTHER

export function toggleSttListening(data: API_toggle_specific = {}) {
    let state = typeof data.value === "boolean" ? data.value : null
    if ((data.value as any) === "false") state = false
    else if ((data.value as any) === "true") state = true

    if (state === true) sttTempDisabled.set(false)
    else if (state === false) sttTempDisabled.set(true)
    else sttTempDisabled.set(!get(sttTempDisabled))
}

export function toggleLogSongUsage(data: API_toggle_specific) {
    if ((data.value as any) === "false") data.value = false // from Companion

    const newValue = data.value !== undefined ? !!data.value : !get(special).logSongUsage
    special.update((a) => {
        a.logSongUsage = newValue
        return a
    })
}

// SPECIAL

function normalize(str: string) {
    return str
        .replace(/[ \-'’".!?]/g, "") // remove all spaces, and special characters
        .toLowerCase()
        .normalize("NFD") // Decompose accents
        .replace(/[\u0300-\u036f]/g, "") // Remove accent marks
}

export function sortByClosestMatch(array: any[], value: string, key = "name") {
    if (!value) return array

    const normalizedValue = normalize(value)

    // Filter: keep if name or any alias includes the value
    array = array.filter((a) => {
        const keyMatch = a[key] && normalize(a[key]).includes(normalizedValue)
        const aliasMatch = Array.isArray(a.aliases) && a.aliases.some((alias) => normalize(alias).includes(normalizedValue))
        return keyMatch || aliasMatch
    })

    function getSimilarityScoreAndSource(item: any) {
        const sources: { source: string; isAlias: boolean }[] = []

        if (item[key]) {
            sources.push({ source: item[key], isAlias: false })
        }

        if (Array.isArray(item.aliases)) {
            for (const alias of item.aliases) {
                sources.push({ source: alias, isAlias: true })
            }
        }

        let bestScore = -Infinity
        let bestSource: string | undefined
        let isAlias = false

        for (const { source, isAlias: aliasFlag } of sources) {
            const score = normalizedSimilarity(normalize(source), normalizedValue)
            if (score > bestScore) {
                bestScore = score
                bestSource = source
                isAlias = aliasFlag
            }
        }

        return { score: bestScore, alias: isAlias ? bestSource : undefined }
    }

    array = array.map((item) => {
        const { score, alias } = getSimilarityScoreAndSource(item)
        return {
            ...item,
            _similarityScore: score,
            ...(alias ? { aliasMatch: alias } : {})
        }
    })

    // eslint-disable-next-line
    return array.sort((a, b) => b._similarityScore - a._similarityScore).map(({ _similarityScore, ...rest }) => rest)
}

// export function sortByClosestMatch(array: any[], value: string, key = "name") {
//     if (!value) return array

//     const normalizedValue = normalize(value)

//     // Filter: check key or any alias includes the normalized value
//     array = array.filter((a) => {
//         const keyMatch = a[key] && normalize(a[key]).includes(normalizedValue)
//         const aliasMatch = Array.isArray(a.aliases) && a.aliases.some((alias) => normalize(alias.toLowerCase().replaceAll(" ", "")).includes(normalizedValue))
//         return keyMatch || aliasMatch
//     })

//     function similarityScore(item) {
//         const targets = [...(item[key] ? [normalize(item[key])] : []), ...(Array.isArray(item.aliases) ? item.aliases.map(a => normalize(a).toLowerCase().replaceAll(" ", "")) : [])]

//         const match = Math.max(...targets.map((t) => 1 / (1 + levenshteinDistance(t, normalizedValue))))
//         // if (match !== normalize(item[key]))
//         return match
//     }

//     return array.sort((a, b) => similarityScore(b) - similarityScore(a))
// }

function normalizedSimilarity(a: string, b: string): number {
    const dist = levenshteinDistance(a, b)
    const maxLength = Math.max(a.length, b.length)
    return maxLength === 0 ? 1 : 1 - dist / maxLength
}

// WIP duplicate of files.ts
function levenshteinDistance(a, b) {
    if (a.length === 0) return b.length
    if (b.length === 0) return a.length

    const matrix: number[][] = []

    // increment along the first column of each row
    for (let i = 0; i <= b.length; i++) matrix[i] = [i]
    // increment each column in the first row
    for (let i = 0; i <= a.length; i++) matrix[0][i] = i
    // fill in the rest of the matrix
    for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
            if (b.charAt(i - 1) === a.charAt(j - 1)) {
                matrix[i][j] = matrix[i - 1][j - 1]
            } else {
                matrix[i][j] = Math.min(matrix[i - 1][j - 1] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j] + 1)
            }
        }
    }

    return matrix[b.length][a.length]
}

// PDF

export async function getPDFThumbnails({ path, data }: API_media) {
    if (!path) return []
    const name =
        path
            .split(/[/\\]/)
            .pop()
            ?.replace(/\.pdf$/i, "") || "PDF"
    const renderPhasePercent = 80
    const totalPercent = 100

    GlobalWorkerOptions.workerSrc = "./assets/pdf.worker.min.mjs"
    const loadingTask = getDocument({ url: encodeFilePath(path) })
    const pdfDoc = await loadingTask.promise
    const pageCount = pdfDoc.numPages

    pdfImports.update((imports) => {
        const updated = new Map(imports)
        updated.set(path, { name, progress: 0, total: totalPercent, status: "importing" })
        return updated
    })

    const canvas = document.createElement("canvas")
    const context = canvas.getContext("2d")
    if (!context) return []

    const pages: string[] = []
    try {
        for (let i = 0; i < pageCount; i++) {
            const page = await pdfDoc.getPage(i + 1)
            const viewportAtScale1 = page.getViewport({ scale: 1 })

            // Use provided width/height or target a high-quality default (e.g. 2160px for 4K-ready quality)
            let scale
            const maxDim = Math.max(viewportAtScale1.width, viewportAtScale1.height)
            if (data?.width) {
                scale = data.width / viewportAtScale1.width
            } else if (data?.height) {
                scale = data.height / viewportAtScale1.height
            } else {
                const targetRes = 2160
                scale = targetRes / maxDim
                // Clamp scale to reasonable bounds (1.0 = 72dpi, 4.5 = ~325dpi)
                if (scale < 1.0) scale = 1.0
                if (scale > 4.5) scale = 4.5
            }

            const viewport = page.getViewport({ scale })

            canvas.height = viewport.height
            canvas.width = viewport.width

            await page.render({ canvas, canvasContext: context, viewport }).promise
            // PNG is used by the PowerPoint (presentation) import for lossless slide images
            const base64 = canvas.toDataURL(data?.format === "png" ? "image/png" : "image/jpeg")
            pages.push(base64)

            const renderProgress = Math.round(((i + 1) / Math.max(1, pageCount)) * renderPhasePercent)
            pdfImports.update((imports) => {
                const updated = new Map(imports)
                updated.set(path, { name, progress: renderProgress, total: totalPercent, status: "importing" })
                return updated
            })
        }

        return { path, pages }
    } catch (error: any) {
        pdfImports.update((imports) => {
            const updated = new Map(imports)
            updated.set(path, {
                name,
                progress: Math.round((pages.length / Math.max(1, pageCount)) * renderPhasePercent),
                total: totalPercent,
                status: "error",
                message: `PDF processing failed: ${error?.message || "Unknown error"}`
            })
            return updated
        })
        throw error
    } finally {
        loadingTask.destroy()
    }
}

// DRAW

export function changeDrawZoom(data: API_draw_zoom) {
    const size = data.size || 100
    drawSettings.update((a) => {
        if (!a.zoom) a.zoom = {}
        a.zoom.size = size
        return a
    })

    if (size === 100) {
        draw.set(null)
        drawTool.set("focus")
        return
    }

    // 0-100 %
    draw.set({ x: 1920 * ((data.x ?? 50) / 100), y: 1080 * ((data.y ?? 50) / 100) })
    drawTool.set("zoom")
}

// ADD

export function addToProject(data: API_add_to_project) {
    // open altered project in the app
    activeProject.set(data.projectId)

    projects.update((a) => {
        if (!a[data.projectId]?.shows) return a
        a[data.projectId].shows.push({ ...(data.data || {}), id: data.id })
        a[data.projectId].modified = Date.now()
        return a
    })

    return get(projects)
}

// CREATE

export function createShow(data: API_create_show) {
    const overwrite = data.overwrite || false
    delete data.overwrite

    // get id of show with the exact same name, if it exists
    let id = ""
    if (overwrite && data.name) {
        id = Object.entries(get(shows)).find(([, show]) => show.name === data.name)?.[0] || ""
    }

    convertText({ noFormatting: true, open: false, id, ...data })
}

export function createProject(data: API_create_project) {
    const parentFolder = get(folders)[get(projects)[get(activeProject) || ""]?.parent] ? get(projects)[get(activeProject) || ""]?.parent || "/" : "/"
    history({ id: "UPDATE", save: false, newData: { replace: { parent: parentFolder, name: data.name } }, oldData: { id: data.id }, location: { page: "show", id: "project" } })
}

// DELETE

export function deleteShow(id: string) {
    history({ id: "SHOWS", save: false, oldData: { data: [{ id }] }, location: { page: "drawer" } })
}

export function deleteProject(id: string) {
    history({ id: "UPDATE", save: false, newData: { id }, location: { page: "show", id: "project" } })
}

export function removeProjectItem(data: API_id_index) {
    // open altered project in the app
    activeProject.set(data.id)

    const projectItems = get(projects)[data.id]?.shows
    if (!projectItems.length) return

    projectItems.splice(data.index, 1)

    history({ id: "UPDATE", newData: { key: "shows", data: projectItems }, oldData: { id: data.id }, location: { page: "show", id: "project_key" } })
}

// EDIT

export function renameProject(data: any) {
    history({ id: "UPDATE", save: false, newData: { key: "name", data: data.name }, oldData: { id: data.id }, location: { page: "show", id: "project_key" } })
}
