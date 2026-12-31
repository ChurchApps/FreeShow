import { carouselWindow, inspectSlots, type Carousel, type Lyric } from "../output/layers/lyricsCarousel"
import { get } from "svelte/store"
import { uid } from "uid"
import { OUTPUT } from "../../../types/Channels"
import { Main } from "../../../types/IPC/Main"
import type { Output, Outputs, RtmpDestination } from "../../../types/Output"
import type { Resolution, Styles } from "../../../types/Settings"
import type { Item, Layout, LayoutRef, Media, OutSlide, Show, Slide, SlideData, Template, TemplateSettings, Transition } from "../../../types/Show"
import { AudioAnalyser } from "../../audio/audioAnalyser"
import { requestMain, sendMain } from "../../IPC/main"
import {
    actions,
    activeFocus,
    activeProject,
    activeRename,
    activeScenes,
    activeShow,
    activeTimers,
    allOutputs,
    capturedOutputs,
    categories,
    connections,
    currentOutputSettings,
    customMessageCredits,
    disabledServers,
    effects,
    focusMode,
    lockedOverlays,
    media,
    outLocked,
    outputDisplay,
    outputs,
    outputSlideCache,
    outputState,
    overlays,
    overlayTimers,
    playerVideos,
    playingVideos,
    projects,
    scenes,
    scriptures,
    scriptureSettings,
    serverData,
    showsCache,
    special,
    stageShows,
    styles,
    syncedOutputs,
    templates,
    theme,
    themes,
    transitionData,
    usageLog
} from "../../stores"
import { trackScriptureUsage } from "../../utils/analytics"
import { isMainWindow, isOutputWindow, newToast } from "../../utils/common"
import { translateText } from "../../utils/language"
import { confirmCustom } from "../../utils/popup"
import { send } from "../../utils/request"
import { hasStageStreamViewers, sendBackgroundToStage } from "../../utils/stageTalk"
import { checkOptimizedMode } from "../../utils/startup"
import { TemplateHelper } from "../../utils/templates"
import { customActionActivation, runAction } from "../actions/actions"
import type { API_camera, API_screen, API_stage_output_layout } from "../actions/api"
import { getItemText, getSlideText } from "../edit/scripts/textStyle"
import type { EditInput } from "../edit/values/boxes"
import { VideoPlayer } from "../media/video/videoPlayer"
import { clearBackground, clearSlide, clearTimers } from "../output/clear"
import { areObjectsEqual, clone, keysToID, removeDuplicates, sortByName, sortObject } from "./array"
import { getExtension, getFileName, getMediaLayerType, getMediaType, removeExtension } from "./media"
import { createDestination, hasStreamableDestination } from "./rtmpDestinations"
import { getLayoutRef } from "./show"
import { getFewestOutputLines, getItemWithMostLines } from "./showActions"
import { _show } from "./shows"
import { getStyles } from "./style"

// Resolve output ID or name to matching local output ID
export function resolveOutputId(targetId: string, currentOutputs: Outputs = get(outputs)): string | null {
    if (!targetId || currentOutputs[targetId]) return targetId || null

    const registry = get(syncedOutputs) || {}
    const targetName = registry[targetId] || targetId
    const normalized = targetName.trim().toLowerCase()

    const match = Object.entries(currentOutputs).find(([_, out]) => out?.name?.trim().toLowerCase() === normalized)
    return match ? match[0] : null
}

export function resolveOutputIds(outputIds: string[], currentOutputs: Outputs = get(outputs)): string[] {
    if (!outputIds || !outputIds.length) return []
    return removeDuplicates(outputIds.map((id) => resolveOutputId(id, currentOutputs)).filter(Boolean) as string[])
}

// Check if output ID is included in bindings (supports ID and name resolution)
export function isOutputBound(bindings: string[] | undefined, currentOutputId: string, currentOutputs: Outputs = get(outputs)): boolean {
    if (!bindings || !bindings.length) return true
    if (!currentOutputId) return false
    return bindings.includes(currentOutputId) || bindings.some((bId) => resolveOutputId(bId, currentOutputs) === currentOutputId)
}

export function updateSyncedOutputs() {
    const outs = get(outputs)
    if (!outs) return
    syncedOutputs.update((synced = {}) => {
        let changed = false
        const updated = { ...synced }
        for (const [id, out] of Object.entries(outs)) {
            if (out?.name && updated[id] !== out.name) {
                updated[id] = out.name
                changed = true
            }
        }
        return changed ? updated : synced
    })
}

///

export function toggleOutputs(outputIds: string[] | null = null, options: { force?: boolean; autoStartup?: boolean; state?: boolean } = {}) {
    if (outputIds === null) outputIds = getActiveOutputs(get(outputs), false)
    else outputIds = resolveOutputIds(outputIds)
    // if (outputIds === null) outputIds = Object.keys(get(outputs))

    const outputsList = outputIds.map((id) => ({ ...get(outputs)[id], id })).filter((a) => a.enabled)
    if (!outputsList.length) return

    // sort so display order can be changed! (needs app restart)
    const sortedOutputList = sortObject(sortByName(outputsList), "stageOutput")

    const visibleOutputs = sortedOutputList.filter((a) => !a.invisible)
    const primaryVisibleId = visibleOutputs[0]?.id || outputIds[0]
    const currentOutputState = !!get(outputState).find((a) => a.id === primaryVisibleId)?.active
    const state = typeof options.state === "boolean" ? options.state : options.force || !(visibleOutputs.length === 1 ? currentOutputState : get(outputDisplay))

    const autoPosition = options.force ? false : sortedOutputList.length === 1 && !sortedOutputList[0].forcedResolution?.width

    send(OUTPUT, ["TOGGLE_OUTPUTS"], { outputs: sortedOutputList, state, autoStartup: options.autoStartup, autoPosition })
}

export function toggleOutput(id: string) {
    toggleOutputs([id])
}

// background: null,
// slide: null,
// overlays: [],
// transition: null,
let resetActionTrigger = false
export function setOutput(type: string, data: any, toggle = false, outputId = "", add = false) {
    const ref = data?.layout ? _show(data.id).layouts([data.layout]).ref()[0] || [] : []

    // stop any active break slide recording when the slide changes
    if (type === "slide") _stopBreakRecording()

    const bindings = data?.bindings || (data?.layout ? ref[data.index]?.data?.bindings || [] : [])
    const resolvedBindings = bindings.length ? resolveOutputIds(bindings) : []
    const allOutputIds = resolvedBindings.length ? resolvedBindings : getActiveOutputs(get(outputs), true, false, true)
    const resolvedOutputId = outputId ? resolveOutputId(outputId) || outputId : ""
    const outs = resolvedOutputId ? [resolvedOutputId] : allOutputIds

    // clear any active next-slide timer when switching to a non-show slide (scripture, PDF, PowerPoint, etc.)
    if (type === "slide" && data && !data.layout) clearTimers(resolvedOutputId, false)

    // track usage (& set attributionString)
    if (type === "slide" && data?.id) {
        const showReference = _show(data.id).get("reference")
        const slide = _show(data.id).get("slides")?.[ref[data.index]?.id] || {}
        if (showReference?.type === "scripture") {
            const translation = showReference.data

            const scripture = get(scriptures)[translation.collection] || {}
            const versions = scripture.collection?.versions || [scripture.id || ""]
            versions.forEach((id) => {
                const name = get(scriptures)[id]?.name || translation.version || ""
                const scriptureId = get(scriptures)[id]?.id || id
                const apiId = translation.api ? scriptureId : null
                if (name || apiId) trackScriptureUsage(name, apiId, slide.group)
            })

            // set attributionString
            if (translation.attributionString) data.attributionString = translation.attributionString
        }

        if (data.type === "pdf") {
            const out = get(outputs)[outs[0]]?.out?.slide
            // timeout to activate after output has updated
            if (out?.type !== "pdf") setTimeout(() => customActionActivation("pdf_start"))
        } else {
            const groupId = slide.globalGroup
            // timeout to activate after output has updated
            if (groupId) setTimeout(() => customActionActivation("group_start", groupId))

            // start recording time on break slides (no items, globalGroup === "break")
            const layoutSlideIndex = ref[data.index]?.type === "parent" ? (ref[data.index]?.index ?? -1) : -1
            if (slide.globalGroup === "break" && !slide.items?.length && layoutSlideIndex > -1) {
                const previousDuration = _pausedBreakRecording?.slideIndex === layoutSlideIndex ? _pausedBreakRecording.accumulatedDuration : 0
                _breakRecording = { startTime: Date.now(), showId: data.id, layoutId: data.layout, slideIndex: layoutSlideIndex, previousDuration }
            } else if (_pausedBreakRecording && layoutSlideIndex > _pausedBreakRecording.slideIndex + 1) {
                _pausedBreakRecording = null
            }
        }

        // store project index so we can use it for dynamic values (in case there are multiple of the same project item)
        const active = get(focusMode) ? get(activeFocus) : get(activeShow)
        if (active?.id === data.id && active?.index !== undefined) {
            data.projectIndex = active.index
        }
    }

    const inputData = clone(data)

    checkAudio(type, data, allOutputIds, outs)

    outputs.update((a) => {
        if (type === "slide" && data?.id) {
            // reset slide cache (after update)
            setTimeout(() => outputSlideCache.set({}), 50)

            const currentOutSlideId = get(outputs)[outs?.[0]]?.out?.slide?.id || ""

            // log usage if show is not currently outputted
            if (currentOutSlideId !== data?.id) appendShowUsage(data.id)

            const overrideCategoryAction = ref[data?.index]?.data?.actions?.slideActions?.find((action) => Object.values(action.customData || {}).find((a1) => Object.entries(a1).find(([key, value]) => key === "overrideCategoryAction" && value === true)))

            // run category action if show slide is not currently outputted, and it does not have a custom override action
            if (currentOutSlideId !== data?.id || resetActionTrigger) {
                const category = get(showsCache)[data.id]?.category || ""
                const categoryActionId = get(categories)[category]?.action
                if (!overrideCategoryAction && categoryActionId) runAction(get(actions)[categoryActionId], { source: "slide" }, true)
            }

            if (overrideCategoryAction) resetActionTrigger = true
            else resetActionTrigger = false

            // if current playing background is "standalone", clear it
            outs.forEach((outId) => {
                const currentBackground = get(outputs)[outId]?.out?.background || {}
                const shouldClearLayer = currentBackground.isStandalone === true
                // if a player video is played from a slide, it's treated as "backdrop" instead of "standalone"
                const isPlayerStandalone = currentBackground.type === "player" && currentBackground.isStandalone !== false
                if (shouldClearLayer || isPlayerStandalone) clearBackground(outId)
                else {
                    // likely not needed, as isStandalone should be set when "standalone"
                    const mediaData = get(media)[currentBackground.path || ""] || {}
                    const mediaType = getMediaLayerType(currentBackground.path || "", mediaData)
                    if (mediaType === "foreground") clearBackground(outId)
                }
            })
        }

        let toggleState = false
        let toggleStateSet = false
        outs.forEach((id: string) => {
            const output = a[id]
            if (!output) return

            if (!output.out) a[id].out = {}
            if (!output.out?.[type]) a[id].out![type] = type === "overlays" || type === "effects" ? [] : null
            data = clone(inputData)

            // effects bound to specific outputs
            if (type === "effects" && data) {
                const wasArray = Array.isArray(data)
                const effectIds: string[] = wasArray ? data : [data]
                const allowedIds = effectIds.filter((effectId) => {
                    const effectBindings = get(effects)[effectId]?.bindings || []
                    return !effectBindings.length || isOutputBound(effectBindings, id)
                })
                if (effectIds.length && !allowedIds.length) return
                data = wasArray ? allowedIds : allowedIds[0]
            }

            if (type === "slide" && data === null && output.out?.slide?.type === "ppt") {
                sendMain(Main.PRESENTATION_CONTROL, { action: "stop" })
            }

            if (type === "background") {
                // clear if PDF/PPT is active
                const slideContent = getOutputContent(id)
                if (data && (slideContent.type === "pdf" || slideContent.type === "ppt")) clearSlide()

                if (data) data = changeOutputBackground(data, { id })
            }

            let outData = a[id].out?.[type] || null
            if ((type === "overlays" || type === "effects") && data?.length) {
                if (!Array.isArray(data)) data = [data]
                if (toggle && !toggleStateSet) {
                    toggleState = outData?.includes(data[0])
                    toggleStateSet = true
                }
                if (toggle && toggleState) outData.splice(outData.indexOf(data[0]), 1)
                else if (toggle || add) outData = removeDuplicates([...(a[id].out?.[type] || []), ...data])
                else outData = data

                if (type === "effects" && (!toggle || !toggleState)) {
                    outData = clearDuplicateFullscreenEffects(outData, data, id)
                }

                data.forEach((overlayId) => {
                    // timeout so output can update first
                    if (outData.includes(overlayId)) startOverlayTimer(id, overlayId, outData, type)
                    else if (get(overlayTimers)[id + overlayId]) clearOverlayTimer(id, overlayId)
                })
            } else {
                if (data) delete data.bindings // currently used for bg muting
                outData = data

                if (type === "overlays" || type === "effects") {
                    clearOverlayTimers(id)
                }
            }

            if (type === "slide") {
                const previousSlide = a[id].out?.slide || null
                const isTempSlide = outData?.id === "temp" || outData?.id === "tempText"
                const sameSlideOutput = !!previousSlide && !!outData && !isTempSlide && previousSlide.id === outData.id && previousSlide.layout === outData.layout && previousSlide.index === outData.index && previousSlide.page === outData.page && previousSlide.type === outData.type

                if (sameSlideOutput && previousSlide.line === outData.line) {
                    a[id].out!.refresh = Number(a[id].out!.refresh || 0) + 1
                }
            }

            a[id].out![type] = clone(outData)

            // save locked overlays / outputted scenes for relaunch
            if (type === "overlays") saveLockedOverlays(a)
            if (type === "scene") saveActiveScenes(a)
        })

        return a
    })

    customActionActivation("output_changed")
}

function saveLockedOverlays(a: any) {
    const overlaysMap: { [overlayId: string]: string[] } = {}
    Object.keys(a).forEach((outputId) => {
        a[outputId].out?.overlays?.forEach((overlayId) => {
            if (!get(overlays)[overlayId]?.locked) return

            if (!overlaysMap[overlayId]) overlaysMap[overlayId] = []
            overlaysMap[overlayId].push(outputId)
        })
    })
    lockedOverlays.set(overlaysMap)
}
function saveActiveScenes(a: any) {
    const scenesMap: { [sceneId: string]: string[] } = {}
    Object.keys(a).forEach((outputId) => {
        const sceneId = a[outputId].out?.scene?.id
        if (!sceneId) return

        if (!scenesMap[sceneId]) scenesMap[sceneId] = []
        scenesMap[sceneId].push(outputId)
    })
    activeScenes.set(scenesMap)
}

// setup video manager (and audio analyser)
function checkAudio(type: string, data: any, allOutputIds: string[], outs: string[]) {
    if (type === "background") {
        if (data) {
            const newPath = data.path || data.id || ""
            const playingBgs = get(playingVideos).filter((v) => v.type === "background")
            const hasActiveBg = playingBgs.length > 0 || allOutputIds.some((outputId) => !!get(outputs)[outputId]?.out?.background)

            // stop any playing backgrounds (if different than new path)
            playingBgs.forEach((v) => {
                if (v.path !== newPath) VideoPlayer.stop(v.path)
            })

            VideoPlayer.start(newPath, { loop: data.loop, muted: data.muted, startAt: data.startAt || 0, isOnline: data.type === "player" && get(playerVideos)[newPath]?.type !== "website", hasActiveBg }, allOutputIds)
        } else {
            VideoPlayer.stopByOutputIds(allOutputIds)
        }
    } else if (type === "slide") {
        const oldSlideOut = get(outputs)[outs?.[0]]?.out?.slide
        const oldItems = getSlideVideoItems(oldSlideOut)
        const newItems = getSlideVideoItems(data)

        const newPaths = newItems.map((item: any) => item.src)

        // stop old video items not present on new slide
        oldItems.forEach((item: any) => {
            if (!newPaths.includes(item.src)) {
                // don't stop if the same video is used as background
                const outBg = get(outputs)[allOutputIds?.[0]]?.out?.background
                if (outBg?.path === item.src) return

                allOutputIds.forEach((outId) => VideoPlayer.stop(item.src, outId))
            }
        })

        // start new video items
        newItems.forEach((item: any) => {
            VideoPlayer.start(item.src, { loop: item.loop !== false, muted: item.muted, startAt: item.startAt || item.fromTime || 0, fromTime: item.fromTime, toTime: item.toTime, volume: item.volume, speed: item.speed, type: "item" }, allOutputIds)
        })
    }
}
function getSlideVideoItems(slideData: any) {
    if (!slideData || !slideData.id) return []
    const layoutRef = slideData.layout ? _show(slideData.id).layouts([slideData.layout]).ref()[0] || [] : []
    const slide = _show(slideData.id).get("slides")?.[layoutRef[slideData.index]?.id] || {}
    return (slide.items || []).filter((item: any) => item.type === "media" && item.src && getMediaType(getExtension(item.src)) === "video")
}

export function startFolderTimer(folderPath: string, file: { type: string; path: string }) {
    // WIP timer loop does not work if project is changed (should be global for the folder instead of per project item)
    const projectItems = get(projects)[get(activeProject) || ""]?.shows || []
    // this does not work with multiple of the same folder
    const projectItemIndex = projectItems.findIndex((a) => (a.type === "folder" || a.type === "pdf") && a.id === folderPath)
    const timer = Number(projectItems?.[projectItemIndex]?.data?.timer ?? 10)
    if (!timer || (file.type !== "image" && file.type !== "pdf")) return

    // newSlideTimer played from Preview.svelte
    setOutput("transition", { duration: timer, folderPath })
}

// WIP smarter logging (based on time or based on percentage played)
let justLogged = ""
const MAX_USAGE_LOG_ENTRIES = 1500
function appendShowUsage(showId: string) {
    if (!get(special).logSongUsage) return

    const show = get(showsCache)[showId]
    if (!show) return

    // only log once in a row
    if (show.name === justLogged) return
    justLogged = show.name || ""

    usageLog.update((a) => {
        const metadata = show.meta || {}
        // remove empty values
        Object.keys(metadata).forEach((key) => {
            if (!metadata[key]) delete metadata[key]
        })

        if (!a.all) a.all = []
        a.all.push({
            name: show.name,
            time: Date.now(),
            metadata
        })

        if (a.all.length > MAX_USAGE_LOG_ENTRIES) {
            a.all = a.all.slice(-MAX_USAGE_LOG_ENTRIES)
        }

        return a
    })
}

// break slide time recording
let _breakRecording: { startTime: number; showId: string; layoutId: string; slideIndex: number; previousDuration: number } | null = null
let _pausedBreakRecording: { slideIndex: number; accumulatedDuration: number } | null = null
function _stopBreakRecording() {
    if (!_breakRecording) return

    const { startTime, showId, layoutId, slideIndex, previousDuration } = _breakRecording
    _breakRecording = null

    const sessionElapsed = Math.round((Date.now() - startTime) / 1000)
    const totalElapsed = previousDuration + sessionElapsed

    // store accumulated time so returning to this slide resumes from here
    _pausedBreakRecording = { slideIndex, accumulatedDuration: totalElapsed }

    if (totalElapsed <= 3) return // only save if over 3 seconds

    showsCache.update((a) => {
        const slideData = a[showId]?.layouts?.[layoutId]?.slides?.[slideIndex]
        if (!slideData) return a

        slideData.breakDuration = totalElapsed
        return a
    })
}

function changeOutputBackground(data, { id }) {
    if (isMainWindow()) {
        setTimeout(() => {
            // update stage background if any
            sendBackgroundToStage(id)
            // send thumbnail to controller
            // sendBackgroundToController(id)
        }, 100)
    }

    return data
}

// function videoEnding() {
//     setTimeout(() => {
//         customActionActivation("video_end")
//     })
// }
// function videoStarting(type: "foreground" | "background" | null) {
//     customActionActivation("video_start")

//     if (type === "foreground") customActionActivation("video_start_foreground")
//     else if (type === "background") customActionActivation("video_start_background")
// }

export function startCamera(cam: API_camera) {
    setOutput("background", { name: cam.name || "", id: cam.id, cameraGroup: cam.groupId, type: "camera" })
}

export function startScreen(screen: API_screen) {
    setOutput("background", { name: screen.name || "", id: screen.id, type: "screen" })
}

export function startScene(id: string, specificOutputIds: string[] | null = null) {
    if (get(outLocked)) return

    const scene = get(scenes)[id]
    if (!scene) return

    const bindings = specificOutputIds?.length ? specificOutputIds : scene.bindings || []
    const activeOutputIds = getAllActiveOutputIds()
    const targetOutputIds = bindings.length ? activeOutputIds.filter((outputId) => isOutputBound(bindings, outputId)) : activeOutputIds
    if (!targetOutputIds.length) return

    const currentOutputs = get(outputs)
    const isAlreadyOutputted = targetOutputIds.every((outputId) => currentOutputs[outputId]?.out?.scene?.id === id)
    if (isAlreadyOutputted) return

    outputScene(id, targetOutputIds)

    // run action
    const actionId = scene.action
    if (actionId && get(actions)[actionId]) {
        runAction({ ...get(actions)[actionId], id: actionId }, { source: "scene" })
    }
}

export function updateActiveSceneOutputs(sceneId: string) {
    const currentOutputs = get(outputs)
    const matchingOutputIds = Object.keys(currentOutputs).filter((outputId) => currentOutputs[outputId]?.out?.scene?.id === sceneId)
    if (!matchingOutputIds.length) return

    outputScene(sceneId, matchingOutputIds)
}

function outputScene(sceneId: string, targetOutputIds: string[] = []) {
    const scene = get(scenes)[sceneId]
    if (!scene) return

    const content = scene.content || {}

    // output scene to target outputs
    targetOutputIds.forEach((outputId) => {
        setOutput("scene", { ...content, id: sceneId, name: scene.name }, false, outputId)
    })
}

/// EFFECTS

const FULLSCREEN_EFFECT_TYPES = ["mesh_gradient", "rays"]

function getEffectFullscreenTypes(effectId: string): string[] {
    const effect = get(effects)[effectId]
    return effect?.items?.filter((item) => !item.hidden && FULLSCREEN_EFFECT_TYPES.includes(item.type)).map((item) => item.type) || []
}

// some effects take up the whole screen and would block each other, so clear out any other effects of same type to only keep one "fullscreen effect" active at once
function clearDuplicateFullscreenEffects(activeEffectIds: string[], newEffectIds: string[], outputId: string): string[] {
    const newTypes = newEffectIds.flatMap(getEffectFullscreenTypes)
    if (!newTypes.length) return activeEffectIds

    return activeEffectIds.filter((id) => {
        if (newEffectIds.includes(id)) return true
        const types = getEffectFullscreenTypes(id)
        const hasConflict = types.some((t) => newTypes.includes(t))
        if (hasConflict) clearOverlayTimer(outputId, id)
        return !hasConflict
    })
}

/// OVERLAY TIMERS

function startOverlayTimer(outputId: string, overlayId: string, outData: string[] = [], type: "overlays" | "effects" = "overlays") {
    if (!outData.length) outData = get(outputs)[outputId]?.out?.[type] || []
    if (!outData.includes(overlayId)) return

    const overlay = type === "overlays" ? get(overlays)[overlayId] : get(effects)[overlayId]
    if (!overlay?.displayDuration) return

    overlayTimers.update((a) => {
        const id = outputId + overlayId
        if (a[id]) clearTimeout(a[id].timer)

        a[id] = {
            outputId,
            overlayId,
            timer: setTimeout(() => {
                clearOverlayTimer(outputId, overlayId)
                if (!get(outputs)[outputId]?.out?.[type]?.includes(overlayId)) return

                setOutput(type, overlayId, true, outputId)
            }, overlay.displayDuration! * 1000)
        }

        return a
    })
}

export function clearOverlayTimers(outputId: string) {
    Object.values(get(overlayTimers)).forEach((a) => clearOverlayTimer(outputId, a.overlayId))
}

export function clearOverlayTimer(outputId: string, overlayId: string) {
    overlayTimers.update((a) => {
        const id = outputId + overlayId
        if (!a[id]) return a

        clearTimeout(a[id].timer)
        delete a[id]
        return a
    })
}

///

export function getAllOutputs() {
    if (!Object.keys(get(outputs)).length) return [{ ...clone(defaultOutput), id: "default" }]
    // sort by normal first A-Z, then stage A-Z
    return sortObject(sortByName(keysToID(get(outputs))), "stageOutput")
    // return sortByName(keysToID(get(outputs)))
}
export function getAllEnabledOutputs() {
    const outputsList = getAllOutputs()
    const enabled = outputsList.filter((a) => a.enabled)

    // enable first if no outputs are currently enabled
    if (!enabled.length && isMainWindow() && outputsList.length > 0) {
        outputs.update((a) => {
            const firstId = outputsList[0].id
            if (a[firstId]) a[firstId].enabled = true
            return a
        })
        return [outputsList[0]]
    }

    return enabled
}

export function getAllNormalOutputs() {
    return getAllEnabledOutputs().filter((a) => !a.stageOutput)
}
export function getAllStageOutputs() {
    return getAllEnabledOutputs().filter((a) => a.stageOutput)
}

export function getFirstOutput() {
    return getAllNormalOutputs()[0]
}

// get window output id
export function getWindowOutputId() {
    if (!isOutputWindow()) return getFirstOutput()?.id || ""
    return getActiveOutputs(get(outputs), false, true, true)[0]
    // return getActiveOutputs(get(allOutputs), false, true, true)[0]
}

export function getAllActiveOutputs() {
    const outputsList = getAllNormalOutputs()
    const active = outputsList.filter((a) => a.active)

    // set first to active if no outputs are currently active
    if (!active.length && isMainWindow() && outputsList.length > 0) {
        outputs.update((a) => {
            const firstNormalId = outputsList[0].id
            if (a[firstNormalId]) a[firstNormalId].active = true
            return a
        })
        return [outputsList[0]]
    }

    return active
}
export function getAllActiveOutputIds() {
    return getAllActiveOutputs().map(({ id }) => id)
}
export function getFirstActiveOutput(_updater: any = null) {
    const firstActive = getAllActiveOutputs()[0]
    if (firstActive) return firstActive

    // create one if none exist
    if (!getAllOutputs().filter((a) => !a.stageOutput).length && isMainWindow()) addOutput(true)

    // get first regardless of active state
    return keysToID(get(outputs)).find((a) => !a.stageOutput)
}

// DEPRECATED
let sortedOutputs: (Output & { id: string })[] = []

export function getActiveOutputs(updater: Outputs = get(outputs), hasToBeActive = true, removeKeyOutput = false, shouldRemoveStageOutput = false) {
    sortedOutputs = sortByName(keysToID(updater || {}))

    let enabled = sortedOutputs.filter((a) => a.enabled === true && (removeKeyOutput ? !(a as any).isKeyOutput : true) && (shouldRemoveStageOutput ? !a.stageOutput : true))

    if (hasToBeActive && enabled.filter((a) => a.active === true).length) enabled = enabled.filter((a) => a.active === true)

    let enabledIds = enabled.map((a) => a.id)

    if (!enabledIds.length) {
        if (!sortedOutputs.length && isMainWindow()) addOutput(true)
        if (sortedOutputs[0]) enabledIds = [sortedOutputs[0].id]
    }

    return enabledIds
}

export function findMatchingOut(id: string, updater: Outputs = get(outputs)): string | null {
    let match: string | null = null

    getActiveOutputs(updater, false, true, true).forEach((outputId: string) => {
        const output = updater[outputId]
        if (match === null && output.enabled) {
            if (output.out?.slide?.id === id) match = output.color
            else if ((output.out?.background?.path || output.out?.background?.id) === id) match = output.color
            else if (output.out?.overlays?.includes(id)) match = output.color
            else if (output.out?.effects?.includes(id)) match = output.color
            else if (output.out?.scene?.id === id) match = output.color
        }
    })

    return match
}

export function getFirstOutputIdWithBackground(outputIds: string[] = [], _updater: any = null) {
    if (!outputIds.length) outputIds = getAllNormalOutputs().map((a) => a.id)

    return (
        outputIds.find((id) => {
            const output = get(outputs)[id]
            if (!output || output.stageOutput) return false

            const style = get(styles)[output.style || ""]
            let layers = style?.layers
            if (!Array.isArray(layers)) layers = ["background"]

            return layers.includes("background")
        }) || null
    )
}

// used for checking if style template should be used as slide preview - only if all outputs have it
export function allOutputsHasStyleTemplate(isScripture: boolean = false, _updater: any = null) {
    const outputs = getAllNormalOutputs()
    if (!outputs.length) return false
    return outputs.every((output) => {
        const style = output.style ? get(styles)[output.style] || null : null
        const template = style?.[isScripture ? "templateScripture" : "template"]
        return !!template
    })
}

export function refreshOut(outputIds: string[] = []) {
    const targetIds = outputIds.length ? outputIds : getAllActiveOutputs().map((a) => a.id)
    outputs.update((a) => {
        targetIds.forEach((id) => {
            if (!a[id]) return
            a[id].out = { ...a[id].out, refresh: Number(a[id].out?.refresh || 0) + 1 }
        })
        return a
    })
}

// outputs is just for updates
export function isOutCleared(key: string | null = null, updater: Outputs = get(outputs), checkLocked = false) {
    let cleared = true
    const outputIds = getActiveOutputs(updater, true, true, true)

    outputIds.forEach((outputId: string) => {
        if (!cleared) return

        const output = updater[outputId]
        const keys: string[] = key ? [key] : Object.keys(output.out || {})
        cleared = !keys.some((type: string) => {
            if (!output.out?.[type]) return
            if (key === null && (type === "scene" || type === "refresh")) return false

            if (type === "overlays") {
                if (!Array.isArray(output.out.overlays)) return false
                if (checkLocked && output.out.overlays?.length) return true
                if (!checkLocked && output.out.overlays?.filter((id: string) => !get(overlays)[id]?.locked).length) return true
                return false
            }
            if (type === "effects") {
                return output.out.effects?.length
            }

            return output.out[type] !== null
        })
    })

    if (cleared && key === "transition") {
        // check overlay timers
        cleared = !outputIds.find((outputId) => Object.values(get(overlayTimers)).find((a) => a.outputId === outputId))
        // check actual timers
        if (cleared) cleared = !Object.keys(get(activeTimers)).length
    }

    return cleared
}

export function getOutputContent(outputId = "", updater = get(outputs), key = "slide") {
    if (!outputId) outputId = getActiveOutputs(updater, false, true, true)[0]
    return updater[outputId]?.out?.[key] || {}
}

export function outputSlideHasContent(output) {
    if (!output) return false

    const outSlide: OutSlide = output.out?.slide
    if (!outSlide) return false

    const showRef = _show(outSlide.id).layouts([outSlide.layout]).ref()[0] || []
    if (!showRef.length) return false

    const currentSlide = _show(outSlide.id).slides([showRef[outSlide.index!]?.id]).get()?.[0]
    if (!currentSlide) return false

    return !!getSlideText(currentSlide)?.length
}

// this actually gets aspect ratio
export function getResolution(initial: Resolution | undefined | null = null, _updater: any = null, _getSlideRes = false, outputId = "", styleIdOverride = ""): Resolution {
    if (initial?.width) return initial

    if (!outputId) outputId = getFirstActiveOutput()?.id || ""
    const currentOutput = get(outputs)[outputId]

    if (currentOutput?.stageOutput) return currentOutput.bounds ?? DEFAULT_BOUNDS

    const styleId = styleIdOverride || currentOutput?.style || ""
    const style = styleId ? get(styles)[styleId] || null : null
    const styleRatio: any = style?.aspectRatio || style?.resolution

    // cropping affects aspect ratio if "outputResolutionAsRatio"
    if (styleRatio?.outputResolutionAsRatio) {
        const bounds = currentOutput?.bounds ?? DEFAULT_BOUNDS
        const cropping = currentOutput?.cropping || style?.cropping
        const cropWidth = (Number(cropping?.left) || 0) + (Number(cropping?.right) || 0)
        const cropHeight = (Number(cropping?.top) || 0) + (Number(cropping?.bottom) || 0)
        return {
            width: Math.max(1, bounds.width - cropWidth),
            height: Math.max(1, bounds.height - cropHeight)
        }
    }

    return styleRatio || { width: 16, height: 9 }
}

// this will get the first available stage output
export function getStageOutputId(_updater = get(outputs)) {
    return keysToID(_updater).find((a) => a.stageOutput && a.enabled)?.id || ""
}

export function getStageResolution(outputId = "", _updater = get(outputs)): Resolution {
    if (!outputId) outputId = getStageOutputId(_updater)
    return getOutputResolution(outputId, _updater)
}

// calculate actual output resolution based on style aspect ratio
export const DEFAULT_BOUNDS = { width: 1920, height: 1080 }
const outputResolutionCache = new Map<string, Resolution>()

export function getOutputResolution(outputId: string, _updater = get(outputs), scaled = false, styleIdOverride = "", _stylesUpdater = get(styles)) {
    const currentOutput = _updater[outputId]
    const effectiveStyleId = styleIdOverride || currentOutput?.style || ""
    const currentStyle = effectiveStyleId ? _stylesUpdater[effectiveStyleId] : null
    const styleRatioVal: any = currentStyle?.aspectRatio || currentStyle?.resolution
    const cropping = currentOutput?.cropping || currentStyle?.cropping
    const cropKey = cropping ? `${cropping.top || 0}_${cropping.right || 0}_${cropping.bottom || 0}_${cropping.left || 0}` : ""
    const styleRatioKey = styleRatioVal ? `${styleRatioVal.width}x${styleRatioVal.height}_${styleRatioVal.outputResolutionAsRatio ? 1 : 0}_${cropKey}` : ""
    const cacheKey = `${outputId}_${scaled}_${effectiveStyleId}_${styleRatioKey}_${currentOutput?.bounds?.width || 0}_${currentOutput?.bounds?.height || 0}`
    const cached = outputResolutionCache.get(cacheKey)
    if (cached) return { ...cached }

    const outputRes = clone(currentOutput?.bounds?.width ? currentOutput.bounds : DEFAULT_BOUNDS)

    const styleRatio = getResolution(null, null, false, outputId, styleIdOverride)
    const styleAspectRatio = styleRatio.width / styleRatio.height

    const defaultRatio = DEFAULT_BOUNDS.width / DEFAULT_BOUNDS.height

    // set the width OR height based on the relative size
    const outputAspectRatio = outputRes.width / outputRes.height
    if (outputAspectRatio < 1 && styleAspectRatio > 1 && styleAspectRatio === defaultRatio) {
        outputRes.height = DEFAULT_BOUNDS.height
        outputRes.width = Math.round(DEFAULT_BOUNDS.height * outputAspectRatio)
    } else {
        outputRes.width = DEFAULT_BOUNDS.width
        outputRes.height = Math.round(DEFAULT_BOUNDS.width / outputAspectRatio)
    }

    if (scaled) {
        // output window size is narrow
        if (styleAspectRatio < 1) {
            outputRes.width = Math.round(outputRes.height * styleAspectRatio)
        } else {
            outputRes.height = Math.round(outputRes.width / styleAspectRatio)
        }
    }

    if (outputResolutionCache.size > 200) outputResolutionCache.clear()
    outputResolutionCache.set(cacheKey, outputRes)
    return { ...outputRes }
}

export function stylePosToPercentage(stylesData: { [key: string]: any }) {
    const res = { ...stylesData }
    if (res.left) res.left = (Number(res.left) / DEFAULT_BOUNDS.width) * 100
    if (res.top) res.top = (Number(res.top) / DEFAULT_BOUNDS.height) * 100
    if (res.width) res.width = (Number(res.width) / DEFAULT_BOUNDS.width) * 100
    if (res.height) res.height = (Number(res.height) / DEFAULT_BOUNDS.height) * 100

    return res
}

const stylePosCache = new Map<string, string>()

export function percentageStylePos(style: string, resolution: Resolution) {
    if (!style || !resolution?.width || !resolution?.height) return style || ""

    // Fast-path: if resolution has the standard 16:9 ratio, percentage pos conversion is identity
    if (Math.abs(resolution.width / resolution.height - DEFAULT_BOUNDS.width / DEFAULT_BOUNDS.height) < 0.001) {
        return style
    }

    const cacheKey = `${style}_${resolution.width}_${resolution.height}`
    const cached = stylePosCache.get(cacheKey)
    if (cached !== undefined) return cached

    let stylesData = getStyles(style, true)
    stylesData = stylePosToPercentage(stylesData)

    const aspectRatio = resolution.width / resolution.height
    const width = DEFAULT_BOUNDS.width
    const height = DEFAULT_BOUNDS.width / aspectRatio

    let result = style + ";"
    if (stylesData.left) result += "left: " + width * (Number(stylesData.left) / 100) + "px;"
    if (stylesData.top) result += "top: " + height * (Number(stylesData.top) / 100) + "px;"
    if (stylesData.width) result += "width: " + width * (Number(stylesData.width) / 100) + "px;"
    if (stylesData.height) result += "height: " + height * (Number(stylesData.height) / 100) + "px;"

    if (stylePosCache.size > 500) stylePosCache.clear()
    stylePosCache.set(cacheKey, result)
    return result
}

export function percentageToAspectRatio(input: EditInput) {
    if (input.id !== "style") return input

    if (input.key === "left" || input.key === "width") input.value = DEFAULT_BOUNDS.width * (trimPixelValue(input.value) / 100) + "px"
    else if (input.key === "top" || input.key === "height") input.value = DEFAULT_BOUNDS.height * (trimPixelValue(input.value) / 100) + "px"

    return input
}

function trimPixelValue(value: any) {
    return Number(value?.toString().replace("px", ""))
}

export function checkWindowCapture(startup = false) {
    getAllEnabledOutputs().forEach(({ id }) => shouldBeCaptured(id, startup))

    AudioAnalyser.recorderActivate()
}

// NDI | OutputShow | Stage CurrentOutput | WebRTC
export function shouldBeCaptured(outputId: string, startup = false) {
    const output = get(outputs)[outputId]
    const stageConnectionIds = Object.keys(get(connections).STAGE || {})
    const captures = {
        ndi: !!output.ndi,
        server: !!(get(disabledServers).output_stream === false && (get(serverData)?.output_stream?.outputId || getFirstOutput()?.id) === outputId),
        // only capture while a connected stage client is actually viewing a "current output" mirror (text-only stage displays need no capture)
        stage: !get(disabledServers).stage && stageConnectionIds.length > 0 && stageHasOutput(outputId) && hasStageStreamViewers(stageConnectionIds, outputId),
        webrtc: !!output.webrtc,
        rtmp: !!output.rtmp
    }

    // alert user that screen recording starts
    if (!startup && Object.values(captures).filter(Boolean).length) newToast("toast.output_capture_enabled")

    const active = Object.values(captures).some(Boolean)
    capturedOutputs.update((a) => {
        if (!!a[outputId] === active) return a
        if (active) a[outputId] = true
        else delete a[outputId]
        return a
    })

    send(OUTPUT, ["CAPTURE"], { id: outputId, captures })
}
function stageHasOutput(outputId: string) {
    return !!Object.keys(get(stageShows)).find((stageId) => {
        const stageLayout = get(stageShows)[stageId]
        let outputItem = stageLayout.items ? stageLayout.items["output#current_output"] : undefined

        if (!outputItem?.enabled) {
            outputItem = Object.values(stageLayout.items).find((a) => a.type === "current_output")
            if (!outputItem) return false
        }

        const targetOutput = outputItem?.currentOutput?.source || stageLayout.settings?.output
        const resolvedTarget = targetOutput ? resolveOutputId(targetOutput) : outputId
        return (resolvedTarget || outputId) === outputId

        // WIP check that this stage layout is not disabled & used in a output or (web enabled (disabledServers) + has connection)!
    })
}

// Streaming

export function startStreaming(outputId: string = "") {
    const resolvedId = outputId ? resolveOutputId(outputId) || outputId : ""
    const outputIds = resolvedId ? [resolvedId] : getAllActiveOutputIds()

    outputIds.forEach((id) => updateOutputWebrtcData(id, "streaming", true))
}

export async function stopStreaming(outputId: string = "", confirmStop: boolean = false) {
    if (confirmStop) {
        const confirmed = await confirmCustom(translateText("output.confirm_stop"))
        if (!confirmed) return
    }

    const resolvedId = outputId ? resolveOutputId(outputId) || outputId : ""
    const outputIds = resolvedId ? [resolvedId] : getAllActiveOutputIds()

    outputIds.forEach((id) => updateOutputWebrtcData(id, "streaming", false))
}

export function updateOutputWebrtcData(outputId: string, key: string, value: any) {
    const resolvedId = resolveOutputId(outputId) || outputId
    const output = get(outputs)[resolvedId]
    if (!output) return null

    const newData = { ...(output.webrtcData || {}), [key]: value }
    if (key === "streaming") newData.startedAt = value ? Date.now() : undefined

    if (key === "streaming" && (!output.webrtc || !output.webrtcData?.url)) return null

    outputs.update((a: any) => {
        if (!a[resolvedId]) return a
        a[resolvedId].webrtcData = newData
        return a
    })

    if (key === "streaming") {
        if (value) AudioAnalyser.recorderActivate()
        else AudioAnalyser.recorderDeactivate()
        checkOptimizedMode()
    }

    send(OUTPUT, ["SET_VALUE"], { id: resolvedId, key: "webrtcData", value: newData })
    return newData
}

export async function startRtmpStreaming(outputId: string = "") {
    if (!(await checkFFmpeg())) return
    const resolvedId = outputId ? resolveOutputId(outputId) || outputId : ""
    const outputIds = resolvedId ? [resolvedId] : getAllActiveOutputIds()
    outputIds.forEach((id) => updateOutputRtmpData(id, "streaming", true))
}

export async function stopRtmpStreaming(outputId: string = "", confirmStop: boolean = false) {
    if (confirmStop) {
        const confirmed = await confirmCustom(translateText("output.confirm_stop"))
        if (!confirmed) return
    }

    const resolvedId = outputId ? resolveOutputId(outputId) || outputId : ""
    const outputIds = resolvedId ? [resolvedId] : getAllActiveOutputIds()
    outputIds.forEach((id) => updateOutputRtmpData(id, "streaming", false))
}

export function updateOutputRtmpData(outputId: string, key: string, value: any) {
    const output = get(outputs)[outputId]
    if (!output) return null

    const newData = { ...(output.rtmpData || {}), [key]: value }
    if (key === "streaming") {
        newData.startedAt = value ? Date.now() : undefined
    }

    if (key === "streaming" && (!output.rtmp || !hasStreamableDestination(newData))) return null

    outputs.update((a: any) => {
        if (!a[outputId]) return a
        a[outputId].rtmpData = newData
        return a
    })

    if (key === "streaming") {
        if (value) AudioAnalyser.recorderActivate()
        else AudioAnalyser.recorderDeactivate()
        checkOptimizedMode()
    }

    if (key === "encoder") {
        sendMain(Main.SET_RTMP_ENCODER, { outputId, encoder: value })
    }

    send(OUTPUT, ["SET_VALUE"], { id: outputId, key: "rtmpData", value: newData })
    return newData
}

export function addRtmpDestination(outputId: string) {
    const existing = get(outputs)[outputId]?.rtmpData?.destinations || []
    updateOutputRtmpData(outputId, "destinations", [...existing, createDestination()])
}

export function updateRtmpDestination(outputId: string, destinationId: string, key: keyof RtmpDestination, value: any) {
    const existing = get(outputs)[outputId]?.rtmpData?.destinations || []
    updateOutputRtmpData(
        outputId,
        "destinations",
        existing.map((d) => (d.id === destinationId ? { ...d, [key]: value } : d))
    )
}

export function removeRtmpDestination(outputId: string, destinationId: string) {
    const existing = get(outputs)[outputId]?.rtmpData?.destinations || []
    updateOutputRtmpData(
        outputId,
        "destinations",
        existing.filter((d) => d.id !== destinationId)
    )
}

// settings

export const defaultOutput: Output = {
    enabled: true,
    active: true,
    name: "Output",
    color: "#F0008C",
    bounds: { x: 0, y: 0, width: 1920, height: 1080 }, // x: 1920 ?
    screen: null
}

// WIP history
export function addOutput(onlyFirst = false, styleId = "", enabled = true, name = "") {
    if (onlyFirst && Object.keys(get(outputs)).length) return ""

    let outputId = ""
    outputs.update((output) => {
        const id = uid()
        outputId = id
        if (get(themes)[get(theme)]?.colors?.secondary) defaultOutput.color = get(themes)[get(theme)].colors.secondary!
        output[id] = clone(defaultOutput)
        if (styleId) output[id].style = styleId
        if (name) output[id].name = name

        // set name
        let n = 0
        while (Object.values(output).find((a) => a.name === output[id].name + (n ? " " + n : ""))) n++
        if (n) output[id].name = output[id].name + " " + n
        if (onlyFirst) output[id].name = translateText("theme.primary")

        // show
        if (enabled && !onlyFirst) send(OUTPUT, ["CREATE"], { id, ...output[id] })
        if (enabled && !onlyFirst && get(outputDisplay)) toggleOutput(id)

        // set as active
        if (get(currentOutputSettings) !== id) currentOutputSettings.set(id)
        // start rename
        activeRename.set("output_" + id)

        return output
    })

    return outputId
}

export async function checkFFmpeg(): Promise<boolean> {
    const res = await requestMain(Main.FFMPEG_CHECK)
    if (res?.installed) return true

    if (await confirmCustom("To record or stream outputs, FreeShow needs to download and install FFmpeg. Do you want to proceed?")) {
        const downloadRes = await requestMain(Main.FFMPEG_DOWNLOAD)
        if (downloadRes?.success) {
            newToast("FFmpeg installed successfully!")

            // probing encoders costs a few seconds of test encodes; warm it now so the first "Start streaming" is not stuck waiting for it
            sendMain(Main.ENCODER_DETECT)
            return true
        } else {
            newToast(translateText("Failed to download FFmpeg: ") + (downloadRes?.error || "Unknown error"))
        }
    }

    return false
}

// WIP history
export function enableStageOutput(options: any = {}) {
    const bounds = getFirstActiveOutput()?.bounds || { x: 0, y: 0, width: 100, height: 100 }
    const id = uid()

    outputs.update((a) => {
        a[id] = {
            enabled: true,
            active: true,
            stageOutput: "",
            name: "",
            color: "#555555",
            bounds,
            screen: null,
            ...options
        }

        send(OUTPUT, ["CREATE"], { ...a[id], id })

        // set as active
        if (get(currentOutputSettings) !== id) currentOutputSettings.set(id)
        // start rename
        activeRename.set("output_" + id)

        return a
    })

    return id
}

export function changeStageOutputLayout(data: API_stage_output_layout) {
    if (!data.stageLayoutId) return

    const targetId = data.outputId ? resolveOutputId(data.outputId) || data.outputId : null
    const outputIds = targetId ? [targetId] : Object.keys(get(outputs))

    outputs.update((a) => {
        outputIds.forEach((id) => {
            if (!a[id]?.stageOutput) return
            a[id].stageOutput = data.stageLayoutId
        })

        return a
    })
}

// export async function clearPlayingVideo(clearOutput = "") {
//     const mediaTransition: Transition = getCurrentMediaTransition()

//     let duration = (mediaTransition?.duration || 0) + 200
//     if (!clearOutput) duration /= 2.4 // a little less than half the time

//     return new Promise((resolve) => {
//         setTimeout(() => {
//             // remove from playing
//             // playingVideos.update((playingVideo) => {
//             //     let existing = -1
//             //     do {
//             //         existing = playingVideo.findIndex((a) => (clearOutput ? a.id === clearOutput : a.location === "output") || a.location === "preview")
//             //         if (existing > -1) playingVideo.splice(existing, 1)
//             //     } while (existing > -1)

//             //     return playingVideo
//             // })
//             // playingVideos.set([])

//             //   let video = null
//             const videoData = {
//                 time: 0,
//                 duration: 0,
//                 paused: !!clearOutput,
//                 muted: false,
//                 loop: false
//             }

//             // if (!AudioAnalyser.shouldAnalyse()) {
//             //     // wait for video to clear in output
//             //     setTimeout(() => AudioPlayer.stopCheckLoop(), 5000)
//             // }

//             // send(OUTPUT, ["UPDATE_VIDEO"], { id: clearOutput, data: videoData, time: 0 })

//             resolve(videoData)
//         }, duration)
//     })
// }

export function getCurrentMediaTransition() {
    const transition: Transition = get(transitionData).media

    const currentOutput = getFirstActiveOutput()
    const out = currentOutput?.out || {}
    const slide = out.slide || null
    const slideData = get(showsCache) && slide && slide.id !== "temp" ? getLayoutRef(slide.id)[slide.index!]?.data : null
    const slideMediaTransition = slideData ? slideData.mediaTransition : null

    return slideMediaTransition || transition
}

// TEMPLATE

type TextFormatSets = {
    colors: Set<string>
    bold: Set<boolean>
    italic: Set<boolean>
    underline: Set<boolean>
    lineThrough: Set<boolean>
}

function isTextBold(fontWeight = "") {
    const lowerWeight = fontWeight.toLowerCase()
    if (lowerWeight === "bold") return true

    const numericWeight = Number(lowerWeight)
    return !isNaN(numericWeight) && numericWeight >= 600
}

function hasTextDecoration(textDecoration = "", value = "") {
    return textDecoration
        .split(" ")
        .map((a) => a.trim().toLowerCase())
        .includes(value)
}

function mergeTextDecoration(templateTextStyle = "", originalTextStyle = "", preserveUnderline = false, preserveLineThrough = false) {
    const templateStyles = getStyles(templateTextStyle)
    const originalStyles = getStyles(originalTextStyle)

    const toDecorationSet = (value = "") =>
        new Set(
            value
                .split(" ")
                .map((a) => a.trim().toLowerCase())
                .filter(Boolean)
        )

    const templateDecorations = toDecorationSet(templateStyles["text-decoration"])
    const originalDecorations = toDecorationSet(originalStyles["text-decoration"])

    ;(
        [
            [preserveUnderline, "underline"],
            [preserveLineThrough, "line-through"]
        ] as const
    ).forEach(([preserve, decoration]) => {
        if (!preserve) return
        if (originalDecorations.has(decoration)) templateDecorations.add(decoration)
        else templateDecorations.delete(decoration)
    })

    if (!templateDecorations.size) return "none"

    return Array.from(templateDecorations).join(" ")
}

function applyMixedTextFormatting(style: string, textStyle: string | undefined, templateStyle: string | undefined, textFormatSets: TextFormatSets, templateClicked: boolean) {
    if (templateClicked) return style

    const textStyles = getStyles(textStyle)

    // add original text color, if template is not clicked & slide text has multiple colors
    // - use template color if item text has just one color
    if (textFormatSets.colors.size > 1) {
        const textColor = textStyles.color || "#FFFFFF"
        style += `color: ${textColor};`
    }

    if (textFormatSets.bold.size > 1) {
        const isBold = isTextBold(textStyles["font-weight"] || "")
        style += `font-weight: ${isBold ? textStyles["font-weight"] || "bold" : "normal"};`
    }

    if (textFormatSets.italic.size > 1) {
        const isItalic = (textStyles["font-style"] || "").toLowerCase() === "italic"
        style += `font-style: ${isItalic ? "italic" : "normal"};`
    }

    if (textFormatSets.underline.size > 1 || textFormatSets.lineThrough.size > 1) {
        const textDecoration = mergeTextDecoration(templateStyle || "", textStyle || "", textFormatSets.underline.size > 1, textFormatSets.lineThrough.size > 1)
        style += `text-decoration: ${textDecoration};`
    }

    return style
}

function getTextFormatSets(item: Item): TextFormatSets {
    return (
        item.lines?.reduce(
            (acc, line) => {
                line.text
                    ?.filter((a) => !a.customType)
                    .forEach((text) => {
                        const styleData = getStyles(text.style)
                        const textDecoration = styleData["text-decoration"] || ""

                        acc.colors.add(styleData.color || "#FFFFFF")
                        acc.bold.add(isTextBold(styleData["font-weight"] || ""))
                        acc.italic.add((styleData["font-style"] || "").toLowerCase() === "italic")
                        acc.underline.add(hasTextDecoration(textDecoration, "underline"))
                        acc.lineThrough.add(hasTextDecoration(textDecoration, "line-through"))
                    })

                return acc
            },
            { colors: new Set<string>(), bold: new Set<boolean>(), italic: new Set<boolean>(), underline: new Set<boolean>(), lineThrough: new Set<boolean>() }
        ) || { colors: new Set<string>(), bold: new Set<boolean>(), italic: new Set<boolean>(), underline: new Set<boolean>(), lineThrough: new Set<boolean>() }
    )
}

export function mergeWithTemplate(slideItems: Item[], templateItems: Item[], addOverflowTemplateItems = false, resetAutoSize = true, templateClicked = false, mode: string = "", customDynamicValues: { [key: string]: string | [string, string][] } = {}, isOutputStyle = false) {
    slideItems = clone(slideItems || []).filter(Boolean)
    if (!templateItems.length) return slideItems

    // only get items that are not from a template
    slideItems = slideItems.filter((a) => !a.fromTemplate)

    const originalTemplateItems = templateItems

    // it's the wrong way around when a template is converted to a slide/output, but it breaks more than it fixes at this time.
    // should be reversed, but people have to invert the order of their template items order.
    templateItems = clone(templateItems) // .reverse()

    if (resetAutoSize) {
        templateItems.forEach((item) => {
            if (!item) return
            delete item.autoFontSize
        })
    }

    const sorted = sortItemsByType(templateItems, true)
    const sortedTemplateItems = clone(sorted)

    const hasScriptureDynamicValue = Object.keys(customDynamicValues).length && templateItems?.some((item) => item?.lines?.some((line) => line?.text?.some((text) => text.value?.includes("{scripture"))))

    // reduce template textboxes to slide items
    const slideTextboxes = hasScriptureDynamicValue ? 0 : slideItems.reduce((count, a) => (count += (a?.type || "text") === "text" ? 1 : 0), 0)
    // if template textboxes (without dynamic values) count matches all slide textboxes (with or without dynamic values), merge as normal textboxes
    const mergeDynamicAsText = !hasScriptureDynamicValue && slideTextboxes > 0 && (sorted.text?.length || 0) === slideTextboxes
    if (!templateClicked && slideTextboxes < (sortedTemplateItems.text?.length || 0)) {
        sortedTemplateItems.text = sortedTemplateItems.text.slice(0, slideTextboxes)
    }

    // remove slide items if no text
    if (addOverflowTemplateItems && templateItems.length < slideItems.length) {
        slideItems = slideItems.filter((a) => (a?.type || "text") !== "text" || getItemText(a).length)
    }

    let newSlideItems: Item[] = []
    slideItems.forEach((item: Item) => {
        if (!item) return

        let type: string = item.type || "text"
        if (type === "text" && hasScriptureDynamicValue) return

        if (hasDynamicValue(item) && !mergeDynamicAsText) type = "text_dynamic"

        const templateItem = clone(sortedTemplateItems[type]?.shift())
        if (!templateItem) return finish()

        item.style = templateItem.style || ""
        item.align = templateItem.align || ""

        // use template image unless it's empty
        if (type === "media" && templateItem.src) item.src = templateItem.src

        // don't alter text if item mode
        if (mode === "item") return finish()

        if (resetAutoSize) delete item.autoFontSize
        if (templateItem.textFit) item.textFit = templateItem.textFit
        else delete item.textFit

        if (templateItem.list) item.list = templateItem.list
        else delete item.list

        // use original line reveal if style template does not have the value set
        const hasLineReveal = item.lineReveal
        if (hasLineReveal && !addOverflowTemplateItems) templateItem.lineReveal = true
        // const hasClickReveal = item.clickReveal
        // if (hasClickReveal) templateItem.clickReveal = true

        // remove exiting styling & add new if set in template
        // WIP some keys are probably missing here...
        // NOTE: textFit is already handled above in the auto/textFit logic block
        const extraStyles = ["chords", "actions", "specialStyle", "scrolling", "bindings", "conditions", "clickReveal", "lineReveal", "fit", "filter", "flipped", "flippedY", "blend"]
        extraStyles.forEach((key) => {
            // output style template: keep slide item bindings unless the template item has any set
            if (isOutputStyle && key === "bindings" && !templateItem[key]?.length) return

            delete item[key]
            if (templateItem[key]) item[key] = templateItem[key]
        })

        if (type !== "text") return finish()

        const textFormatSets = getTextFormatSets(item)

        const templateItemHasDynamicValue = hasDynamicValue(templateItem)

        item.lines?.forEach((line, j) => {
            let templateLine = templateItem?.lines?.[j] || templateItem?.lines?.[0]
            if (!templateLine) return

            // remove empty text parts (if not completely empty)
            if (templateLine.text?.some((a) => a?.value?.trim().length)) templateLine.text = templateLine.text.filter((a) => a?.value?.trim().length)

            line.align = templateLine.align || ""
            line.text?.forEach((text, k) => {
                const templateText = templateLine.text?.[k] || templateLine.text?.[0]

                if (!text.customType?.includes("disableTemplate") && !/\{scripture(?:\d+)?_number\}/.test(templateText?.value || "")) {
                    let style = templateText?.style || ""
                    style = applyMixedTextFormatting(style, text.style, templateText?.style, textFormatSets, templateClicked)

                    text.style = style
                }

                const firstChar = templateText?.value?.[0] || ""

                // add dynamic values
                if ((!text.value?.length || text.value?.includes("{")) && templateItemHasDynamicValue && templateItem?.lines?.[j]) {
                    text.value = templateText!.value
                }

                if (!text.value?.[0]) return

                // add bullets
                if (firstChar === "•" || firstChar === "-") {
                    if (text.value[0] === firstChar) return
                    line.text[k].value = `${firstChar} ${text.value.trim()}`
                } else if (addOverflowTemplateItems && (text.value[0] === "•" || text.value[0] === "-")) {
                    // remove bullets
                    line.text[k].value = text.value.replace(text.value[0], "").trim()
                }
            })

            // remove empty values
            // line.text = line.text?.filter((a) => a?.value?.length) || []
        })

        finish()
        function finish() {
            newSlideItems.push(item)
        }
    })

    if (addOverflowTemplateItems || hasScriptureDynamicValue) {
        const remainingTextTemplateItems = !templateClicked || hasScriptureDynamicValue ? sorted.text?.slice(slideTextboxes) || [] : sortedTemplateItems.text || []

        if (hasScriptureDynamicValue) {
            remainingTextTemplateItems.forEach((item) => {
                // check if item has scripture value (and not {scripture_text})
                const regex = /\{scripture(?:\d+)?_[^}]*\}/g
                const text = getItemText(item)
                const isDecoration = (() => {
                    const matches = text?.match(regex)
                    if (!matches) return false
                    return matches.every((a) => !a.includes("_text}"))
                })()
                if (isDecoration) {
                    // prevent easy edit
                    item.decoration = true
                }
            })
        }

        sortedTemplateItems.text = removeTextValue(remainingTextTemplateItems)
    } else {
        delete sortedTemplateItems.text

        // // don't add overflow textboxes that are not empty or does not have a dynamic value ({) ?
        // sortedTemplateItems.text = sortedTemplateItems.text.filter(a => {
        //     const text = getItemText(a)
        //     return !text || text.includes("{")
        // })
    }

    // remove (non dynamic value) textbox items
    templateItems = templateItems.filter((a) => (a.type || "text") !== "text" || hasDynamicValue(a))
    // remove any duplicate values
    templateItems = templateItems.filter(
        (item) =>
            !newSlideItems.find((a) => {
                const currentItem = clone(a)
                delete currentItem.align
                delete currentItem.autoFontSize
                delete currentItem.fromTemplate

                return areObjectsEqual(currentItem, item)
            })
    )

    // this will ensure the correct order on the remaining items
    const remainingCount = Object.values(sortedTemplateItems).reduce((value, items) => (value += items.length), 0)
    let remainingTemplateItems = remainingCount ? templateItems.slice(remainingCount * -1) : []
    // add template marker
    remainingTemplateItems = remainingTemplateItems.map((a) => ({ ...a, fromTemplate: true }))
    // add behind existing items (any textboxes previously on top not in use will not be replaced by any underneath)
    newSlideItems = [...remainingTemplateItems, ...newSlideItems, ...(sortedTemplateItems.text || [])]

    newSlideItems = replaceScriptureValues(newSlideItems, originalTemplateItems, customDynamicValues)

    return newSlideItems // .reverse()
}

// WIP duplicate of getScriptureSlidesNew section in scripture.ts
function replaceScriptureValues(items: Item[], templateItems: Item[], customDynamicValues: { [key: string]: string | [string, string][] } = {}) {
    if (Object.keys(customDynamicValues).length) {
        // extra styles
        let verseNumberSize = 50 // get(scriptureSettings).numberSize || 50 // %
        let verseNumberStyle = `color: ${get(scriptureSettings).numberColor || "#919191"};text-shadow: none;`
        let verseNumberStyles: string[] = []
        let baseStyle = ""

        // find any text object with {scripture_number} and get the style
        templateItems.forEach((item) => {
            item.lines?.forEach((line) => {
                line.text?.forEach((textObj) => {
                    for (let i = 0; i <= 4; i++) {
                        const numberValue = `{scripture${i === 0 ? "" : i}_number}`
                        if (textObj.value?.includes(numberValue)) verseNumberStyles[i] = textObj.style || ""
                    }
                    if (textObj.value?.includes("{scripture_text}")) {
                        const textStyle = textObj.style || ""
                        if (textStyle && (item.textFit || "none") === "none") baseStyle = textStyle
                    }
                })
            })
        })

        // set custom dynamic values (scripture)
        let slideString = JSON.stringify(items)
        Object.keys(customDynamicValues).forEach((key) => {
            const value = customDynamicValues[key]
            if (typeof value === "string") {
                const escapedValue = JSON.stringify(value).slice(1, -1)
                slideString = slideString.replace(new RegExp(`{${key}}`, "g"), escapedValue)
            }
        })

        // remove style only values
        for (let i = 0; i <= 4; i++) {
            const numberValue = `{scripture${i === 0 ? "" : i}_number}`
            slideString = slideString.replaceAll(`${numberValue} `, "").replaceAll(numberValue, "")
        }

        items = JSON.parse(slideString)

        Object.keys(customDynamicValues).forEach((key) => {
            const value = customDynamicValues[key]
            if (Array.isArray(value)) {
                // verse content [number, text]
                items.forEach((item) => {
                    item.lines?.forEach((line) => {
                        const newTexts: { value: string; style: string; sourceDynamicKey?: string; customType?: string }[] = []
                        let insertAtPos = -1

                        // remove empty values (if {scripture_text})
                        if (line.text?.reduce((value, text) => (value += text.value), "")?.includes("_text}")) {
                            line.text = (line.text || []).filter((text) => text.value?.trim())
                        }

                        line.text?.forEach((text, i) => {
                            if (text.value?.includes(`{${key}}`)) {
                                insertAtPos = i
                                text.value = "" // remove original text
                                const style = text.style || ""

                                const bibleIndex = parseInt(key.replace(/\D/g, "")) || 0

                                value.forEach(([number, verseText], index) => {
                                    if (number && number !== "0") {
                                        const size = verseNumberSize * (i === 0 ? 1.2 : 1)
                                        const numberStyle = `;${verseNumberStyles[bibleIndex] || verseNumberStyles[0] || verseNumberStyle}font-size: ${size}px;margin-right: 0.3em;`
                                        newTexts.push({ value: number, style: style + numberStyle, customType: "disableTemplate" })
                                    }

                                    // Add trailing space if there is a next item on the slide
                                    const nextItem = (value as [string, string][])[index + 1]
                                    const needsSpace = !!nextItem && !verseText.endsWith(" ") && !verseText.endsWith("\n") && !verseText.endsWith(">")
                                    let val = needsSpace ? verseText + " " : verseText
                                    newTexts.push({ value: val, sourceDynamicKey: key + ":" + index, style: style + ";" + baseStyle })
                                })
                            }
                        })

                        if (insertAtPos > -1) {
                            line.text = [...line.text.slice(0, insertAtPos), ...newTexts, ...line.text.slice(insertAtPos + 1)]
                        }
                    })
                })
            }
        })

        // remove empty values
        items.forEach((item) => {
            item.lines?.forEach((line) => {
                line.text = Array.isArray(line.text) ? line.text.filter((text) => text.value) : []
            })
        })
    }

    return items
}

export function updateSlideFromTemplate(slide: Slide, template: Template, isFirst = false, removeOverflow = false, firstTemplateId?: string) {
    const settings = template.settings || {}
    if (!slide.settings) slide.settings = {}

    // if (settings.resolution || slide.settings.resolution) slide.settings.resolution = getResolution(settings.resolution)
    const firstTemplate = firstTemplateId ?? settings.firstSlideTemplate
    if (isFirst && (firstTemplate || removeOverflow)) slide.settings.template = firstTemplate || ""
    if (settings.backgroundColor || slide.settings.color) slide.settings.color = settings.backgroundColor || ""

    // add overlay items to slide items
    if (removeOverflow && settings.overlayId) {
        const overlayItems = get(overlays)[settings.overlayId]?.items || []
        slide.items.push(...overlayItems)
    }

    return slide
}

export function updateLayoutsFromTemplate(layouts: { [key: string]: Layout }, media: { [key: string]: Media }, template: Template, oldTemplate: Template, layoutId: string, slideRef: LayoutRef, templateMode: "global" | "group" | "slide", removeOverflow = false) {
    if (typeof layouts !== "object") layouts = {}
    if (typeof media !== "object") media = {}

    // only alter layout slides if clicking on the template
    if (templateMode === "global" && !removeOverflow) return { layouts, media }

    // no need to add background/actions to slide/group children
    if (slideRef.type !== "parent") return { layouts, media }

    const slideIndex = slideRef.index
    if (!layouts[layoutId]?.slides?.[slideIndex]) return { layouts, media }

    const slide = layouts[layoutId].slides[slideIndex]
    const settings = template.settings || {}
    const oldSettings = oldTemplate.settings || {}

    let bgId = ""
    if (settings.backgroundPath) {
        // find existing
        const existingId = Object.keys(media).find((id) => (media[id].path || media[id].id) === settings.backgroundPath)
        bgId = existingId || uid()
        if (!existingId) media[bgId] = { path: settings.backgroundPath, name: removeExtension(getFileName(settings.backgroundPath)) }
    } else if ((templateMode !== "global" || slideIndex === 0) && oldSettings.backgroundPath && oldSettings.backgroundPath === media[slide.background || ""]?.path) {
        // remove background if previous template has current background
        if (slide.background) slide.background = ""
    }

    if (settings.backgroundPath) slide.background = bgId
    if (settings.actions?.length) {
        if (!slide.actions) slide.actions = {}

        // remove existing
        const newSlideActions: any[] = []
        slide.actions.slideActions?.forEach((action) => {
            if (settings.actions?.find((a) => a.id === action.id || a.triggers?.[0] === action.triggers?.[0])) return
            newSlideActions.push(action)
        })

        slide.actions.slideActions = [...newSlideActions, ...settings.actions]
    }

    layouts[layoutId].slides[slideIndex] = slide
    return { layouts, media }
}

function getSlideItemsFromTemplate(templateSettings: TemplateSettings) {
    const newItems: Item[] = []

    // these are set by the output style: resolution, backgroundColor, backgroundPath
    // this is not relevant: firstSlideTemplate

    // add overlay items
    if (templateSettings.overlayId) {
        const overlayItems = get(overlays)[templateSettings.overlayId]?.items || []
        newItems.push(...overlayItems)
    }

    return newItems
}

function removeTextValue(items: Item[]) {
    items.forEach((item) => {
        if (!item.lines) return

        // && !text.value?.includes("{scripture")
        const hasDynamicValue = item.lines.some((line) => line.text?.some((text) => text.value?.includes("{")))

        item.lines = item.lines.map((line) => {
            if (hasDynamicValue) return { align: line.align, text: line.text }
            return { align: line.align, text: [{ style: line.text?.[0]?.style, value: "" }] }
        })
    })

    return items
}

export function getTemplateText(value) {
    // if text has {} it will not get removed (useful for preset text, and dynamic values)
    if (value?.includes("{")) return value
    return ""
}

export function isEmptyOrSpecial(item: Item) {
    const text = getItemText(item)
    if (!text.length) return true
    if (getTemplateText(text)) return true

    return false
}

export function isEmpty(item: Item) {
    return !getItemText(item).length
}

export function sortItemsByType(items: Item[], dynamicValueType: boolean = false) {
    const sortedItems: { [key: string]: Item[] } = {}

    items.forEach((item) => {
        if (!item) return

        let type: string = item.type || "text"
        if (dynamicValueType && hasDynamicValue(item)) type = "text_dynamic"
        if (!sortedItems[type]) sortedItems[type] = []

        sortedItems[type].push(item)
    })

    return sortedItems
}

function hasDynamicValue(item: Item) {
    if (!item.lines) return false

    // scripture dynamic values does not count as normal dynamic values
    const hasScriptureDynamicValue = item?.lines?.some((line) => line?.text?.some((text) => text.value?.includes("{scripture")))
    if (hasScriptureDynamicValue) return false

    return item.lines.some((line) => line.text?.some((text) => text.value?.includes("{")))
}

export function getItemsCountByType(items: Item[]) {
    const sortedItems = sortItemsByType(items)
    const typeCount: { [key: string]: number } = {}

    Object.keys(sortedItems).forEach((type) => {
        typeCount[type] = sortedItems[type].length
    })

    return typeCount
}

// OUTPUT COMPONENT

export const defaultLayers: string[] = ["background", "slide", "overlays"]

export const GET_DEFAULT_STYLE = () => ({ name: translateText("example.default") }) as Styles
export function getCurrentStyle(stylesUpdater: { [key: string]: Styles }, styleId: string | undefined): Styles {
    if (!styleId) return GET_DEFAULT_STYLE()
    return stylesUpdater[styleId] || GET_DEFAULT_STYLE()
}

export function getOutputTransitions(slideData: SlideData | null, styleTransition: any, transitionDataUpdater: any, disableTransitions: boolean) {
    let transitions: { [key: string]: Transition } = {}

    if (disableTransitions) {
        const disabled: Transition = { type: "none", duration: 0, easing: "" }
        transitions = { text: disabled, media: disabled, overlay: disabled }
        return clone(transitions)
    }

    const slideTransitions = {
        text: slideData?.transition?.type ? slideData.transition : null,
        media: slideData?.mediaTransition?.type ? slideData.mediaTransition : null
    }

    const styleTransitions = {
        text: styleTransition?.text || null,
        media: styleTransition?.media || null
    }

    transitions.text = slideTransitions.text || styleTransitions.text || transitionDataUpdater.text || {}
    transitions.media = slideTransitions.media || styleTransitions.media || transitionDataUpdater.media || {}
    transitions.overlay = styleTransitions.text || transitionDataUpdater.text || {}

    return clone(transitions)
}

export function getStyleTemplate(outSlide: OutSlide | null, currentStyle: Styles | undefined, slideDynamicValues?: { [key: string]: any }) {
    if (!currentStyle) return {} as Template

    // scripture
    const reference = _show(outSlide?.id).get("reference")
    // also check per-slide customDynamicValues so slides in non-scripture shows are detected correctly
    const hasScriptureDynamicValues = !!slideDynamicValues && Object.keys(slideDynamicValues).some((k) => k.startsWith("scripture"))
    const isScripture = outSlide?.id === "temp" || reference?.type === "scripture" || hasScriptureDynamicValues

    const translations: number = outSlide?.id === "temp" ? outSlide.translations || 1 : reference?.data?.translations || reference?.data?.version?.split("+")?.length || 1
    const translationKey = translations > 1 ? `_${translations}` : ""

    let templateId = isScripture ? currentStyle[`templateScripture${translationKey}`] || currentStyle.templateScripture : currentStyle.template
    let template = get(templates)[templateId || ""] || {}

    // use custom first slide template on first slide
    if (template?.settings?.firstSlideTemplate && outSlide?.index === 0 && outSlide?.id !== "temp") {
        templateId = template?.settings?.firstSlideTemplate
        if (get(templates)[templateId]) template = get(templates)[templateId]
    }

    return template
}

function itemHasAutoSize(item: Item) {
    const hasAutoSize = (item.textFit || "none") !== "none"
    if (hasAutoSize && (item.type || "text") === "text" && !getItemText(item).length) return false
    return hasAutoSize
}

export function slideHasAutoSizeItem(slide: Slide | Template) {
    return slide?.items?.some(itemHasAutoSize)
}

// the auto size text size has to be calculated if it is not stored yet
export function itemNeedsAutoSize(item: Item) {
    return itemHasAutoSize(item) && !item.autoFontSize
}

export function prepareOutputSlide(out: OutSlide, style: Styles, raw: Slide, outputId: string, refs: LayoutRef[], template: Template) {
    function render(source: Item[], templateItems: Item[], carousel: Carousel | null = null) {
        const items = setTemplateStyle(out, style, source, outputId, raw.customDynamicValues, false, { ...template, items: templateItems })
        return { slide: { ...raw, items }, carousel }
    }

    const items = template.items || []
    if (!template.settings?.lyricsCarousel || (template.settings.mode || "default") !== "default") return render(raw.items, items)

    // Strip reserved boxes even on fallback, before the ordinary dynamic-value merge.
    const slots = inspectSlots(items, getItemText)
    const regular = items.filter((_, i) => !slots.reserved[i])
    const show = get(showsCache)[out.id]
    const index = out.index
    if (!show || show.reference?.type === "scripture" || out.id === "temp" || out.id === "tempText" || (out.type && out.type !== "show") || typeof index !== "number" || !refs[index]) return render(raw.items, regular)

    const layout = out.layout || refs[index].layoutId
    const occurrences = carouselWindow(refs, index, out.id, layout, (bindings) => isOutputBound(bindings, outputId))
    if (!occurrences[1]) return render([], regular)
    if (!slots.valid || style.lines || unsupported(raw) || items.some(hasReveal)) return render(raw.items, regular)

    const boxes = slots.indices.map((i) => items[i])
    const lyrics: Lyric[] = []
    occurrences.forEach((ref, slot) => {
        if (!ref) return
        const slide = slot === 1 ? raw : show.slides[ref.id]
        if (!slide || unsupported(slide)) return
        const sources = slide.items.filter((item) => isLyric(item) && isOutputBound(item.bindings, outputId))
        lyrics.push({ ...ref, slot, layer: slots.indices[slot], item: boxes[slot], sources })
    })

    // Keep template stacking order across the two sibling renderers.
    const decorations = items.flatMap((item, i) => (slots.reserved[i] ? [] : [{ ...item, style: `${item.style || ""};z-index:${i + 1};` }]))
    const first = index === 0 && get(templates)[style.template || ""]?.settings?.firstSlideTemplate
    const scope = JSON.stringify([outputId, out.id, layout, first || style.template, items])
    return render(
        raw.items.filter((item) => !isLyric(item)),
        decorations,
        { scope, index, lyrics }
    )

    function isLyric(item: Item) {
        return (item.type || "text") === "text" && !item.decoration
    }
    function hasReveal(item: Item) {
        return item.clickReveal || item.lineReveal
    }
    function unsupported(slide: Slide) {
        return !Array.isArray(slide.items) || slide.timeline?.actions?.length || Object.keys(slide.customDynamicValues || {}).some((key) => key.startsWith("scripture")) || slide.items.some((item) => hasReveal(item) || (isLyric(item) && /\{[^}]+\}/.test(getItemText(item))))
    }
}

export function setTemplateStyle(outSlide: OutSlide | null, currentStyle: Styles, items: Item[] | undefined, outputId: string, slideDynamicValues?: { [key: string]: any }, preview = false, resolvedTemplate?: Template) {
    if (!Array.isArray(items)) return []

    const isDrawerScripture = outSlide?.id === "temp"
    const slideItems = isDrawerScripture ? outSlide.tempItems : items

    const customDynamicValues = isDrawerScripture ? outSlide.customDynamicValues : slideDynamicValues

    const template = resolvedTemplate || getStyleTemplate(outSlide, currentStyle, customDynamicValues)
    const templateItems = template.items || []
    const mode = template?.settings?.mode

    // console.log("[DEBUG - setTemplateStyle]", {
    //     outSlideId: outSlide?.id,
    //     templateId: currentStyle?.template,
    //     templateMode: mode,
    //     templateItemsCount: templateItems.length,
    //     slideItemsCount: slideItems?.length,
    //     templateAuto: templateItems?.find((i) => i.auto),
    //     outputId
    // })

    const newItems = mergeWithTemplate(slideItems || [], templateItems, true, true, false, mode, customDynamicValues, true) || []
    newItems.push(...getSlideItemsFromTemplate(template.settings || {}))

    // console.log("[DEBUG - setTemplateStyle] After merge", {
    //     newItemsCount: newItems.length,
    //     newItemsAuto: newItems?.find((i) => i.auto)
    // })

    return newItems.filter(checkSpecificOutput)

    function checkSpecificOutput(item: Item) {
        if (!item) return false
        if (preview) return true // always show in preview
        if (outSlide === null) return true // always show in slides preview
        return isOutputBound(item.bindings, outputId)
    }
}

// , currentSlide: Slide | null = null
export function getOutputLines(outSlide: OutSlide, styleLines = 0) {
    if (!outSlide?.id || outSlide.id === "temp") return { start: null, end: null } // , index: 0, max: 0

    const ref = _show(outSlide.id).layouts([outSlide.layout]).ref()[0]
    const showSlide: Slide | null =
        _show(outSlide.id)
            .slides([ref?.[outSlide.index ?? -1]?.id])
            .get()[0] || null
    const maxLines = showSlide ? getItemWithMostLines(showSlide) : 0

    const clickRevealItems = Array.isArray(showSlide?.items) ? showSlide.items.filter((a) => a?.clickReveal) : []
    const clickRevealed = clickRevealItems.length ? !!outSlide.itemClickReveal : true

    if (!maxLines) return { start: null, end: null, clickRevealed } // , index: 0, max: 0

    let progress = ((outSlide.line || 0) + 1) / maxLines

    const maxStyleLines = Number(styleLines || 0)

    // ensure last content is shown when e.g. two styles has 2 & 3 lines, and the slide has 4 lines
    const outputsList = isOutputWindow() ? get(allOutputs) : get(outputs)
    const amountOfLinesToShow: number = getFewestOutputLines(outputsList)
    if ((outSlide.line || 0) + amountOfLinesToShow > maxLines) progress = 1

    const linesIndex = Math.ceil(maxLines * progress) - 1
    let start = maxStyleLines ? maxStyleLines * Math.floor(linesIndex / maxStyleLines) : 0

    // current style lines does not match another output lines index
    // e.g. styles set to 5 lines & 2 lines, with slide text of 6 lines
    const highestLinePos = getHighestOutputLinePos()
    const isEnding = maxLines && highestLinePos + amountOfLinesToShow >= maxLines
    const overflow = maxStyleLines ? maxLines % maxStyleLines : 0
    if (isEnding && overflow > 0) start = maxLines - overflow

    const end = start + maxStyleLines

    // if the value is 3 & 2 lines, with slide text of 6 lines, the center will not match, but I probably can't do anything about that

    // lines reveal
    const linesRevealItems = (showSlide?.items || []).filter((a) => a?.lineReveal)
    const currentReveal = outSlide.revealCount ?? 0
    let linesStart: number | null = null
    let linesEnd: number | null = null
    if (linesRevealItems.length) {
        linesStart = maxStyleLines ? Math.max(0, currentReveal - maxStyleLines) : 0
        linesEnd = currentReveal
    }

    return {
        start: !!maxStyleLines ? start : null,
        end: !!maxStyleLines ? end : null,
        linesStart: !!linesRevealItems.length ? linesStart : null,
        linesEnd: !!linesRevealItems.length ? linesEnd : null,
        clickRevealed
    } // , index: linesIndex, max: maxStyleLines
}

function getHighestOutputLinePos() {
    const outputsList = isOutputWindow() ? get(allOutputs) : get(outputs)
    const outputIds = getActiveOutputs(outputsList, true, true, true)
    let highestLine = 0
    outputIds.forEach((outputId) => {
        const outputSlide = outputsList[outputId]?.out?.slide
        const line = Number(outputSlide?.line || 0)
        if (line > highestLine) highestLine = line
    })
    return highestLine
}

// METADATA

const defaultMetadataItemStyle = "top: 910px;left: 30px;width: 1860px;height: 150px;"
const defaultMetadataTextStyle = "font-size: 30px;color: rgb(255 255 255 / 0.8);text-shadow: 2px 2px 4px rgb(0 0 0 / 80%);"
export function getMetadata(show: Show | undefined, currentStyle: Styles, outSlide: OutSlide | null, _updater = get(templates)) {
    if (!show || !outSlide) return null

    const showCategory = get(categories)[show.category || ""] || {}
    const metadataValues = currentStyle.metadata || showCategory.metadata || {}
    const display = metadataValues.display || "never"
    if (typeof display !== "string" || display === "never") return null

    const shouldDisplay = (slideRef: any) => {
        // ignore disabled slides
        if (!slideRef || slideRef.data?.disabled) return false
        if (!metadataValues.ignoreEmpty) return true

        // needs to have text content
        const slide = show.slides?.[slideRef.id]
        return !!slide?.items?.some((item) => item.lines?.some((line) => line.text?.some((text) => text.value?.length)))
    }

    const ref = clone(_show(outSlide.id).layouts([outSlide.layout]).ref()[0] || [])
    const firstActiveSlideIndex = ref.findIndex(shouldDisplay)
    const lastActiveSlideIndex = ref.length - 1 - [...ref].reverse().findIndex(shouldDisplay)
    const displayMetadata = (display === "always" && shouldDisplay(ref[outSlide.index ?? -1])) || (display.includes("first") && outSlide?.index === firstActiveSlideIndex) || (display.includes("last") && outSlide?.index === lastActiveSlideIndex)
    if (!displayMetadata) return null

    // template
    let templateId: string = metadataValues.template || "metadata"
    // if first slide
    if (display === "first_last" && outSlide?.index === firstActiveSlideIndex) templateId = metadataValues.templateFirst || templateId
    if (display === "always") {
        templateId = metadataValues.templateAll || "metadata"
        // if first slide
        if (outSlide?.index === firstActiveSlideIndex) templateId = metadataValues.templateFirst || templateId
        else if (metadataValues.template && outSlide) {
            // if last slide
            if (outSlide?.index === lastActiveSlideIndex) templateId = metadataValues.template
        }
    }
    if (!get(templates)[templateId]) templateId = "metadata"

    const template = new TemplateHelper(templateId)
    const items = template.getItems()

    const hasDynamicValues = template.getPlainText().includes("{")
    if (!hasDynamicValues) {
        const value = joinMetadata(show.meta, "; ") || get(customMessageCredits)
        const textboxItem = items.findIndex((a) => a.lines)
        if (textboxItem === -1) {
            items.push({ style: defaultMetadataItemStyle, type: "text", lines: [{ align: "", text: [{ value, style: defaultMetadataTextStyle }] }] })
            return items
        } else {
            if (!items[textboxItem].lines?.[0].text?.[0]) items[textboxItem].lines = [{ align: "", text: [{ value, style: defaultMetadataTextStyle }] }]
            else items[textboxItem].lines![0].text![0].value = value
        }
    }

    return items
}
export function joinMetadata(metadata: { [key: string]: string }, divider = "; ") {
    return Object.values(metadata)
        .filter((a: string) => a.length)
        .join(divider)
}

export function getSlideFilter(slideData: SlideData | null) {
    return slideData?.filter ? "filter: " + slideData.filter + ";" : ""
    // let slideFilter = ""

    // if (!slideData) return slideFilter
    // if (Array.isArray(slideData.filterEnabled) && !slideData.filterEnabled?.includes("background")) return slideFilter

    // if (slideData.filter) slideFilter += "filter: " + slideData.filter + ";"
    // if (slideData["backdrop-filter"]) slideFilter += "backdrop-filter: " + slideData["backdrop-filter"] + ";"

    // return slideFilter
}

export function getBlending() {
    const blending = Object.values(get(outputs))[0]?.blending
    if (!blending) return ""

    if (!blending.left && !blending.right) return ""

    const opacity = (blending.opacity ?? 50) / 100
    const center = 50 + Number(blending.offset || 0)
    if (blending.centered) return `-webkit-mask-image: linear-gradient(${blending.rotate ?? 90}deg, rgb(0, 0, 0) ${center - blending.left}%, rgba(0, 0, 0, ${opacity}) ${center}%, rgb(0, 0, 0) ${center + Number(blending.right)}%);`
    return `-webkit-mask-image: linear-gradient(${blending.rotate ?? 90}deg, rgba(0, 0, 0, ${opacity}) 0%, rgb(0, 0, 0) ${blending.left}%, rgb(0, 0, 0) ${100 - blending.right}%, rgba(0, 0, 0, ${opacity}) 100%);`
}
