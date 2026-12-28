import type { ExifData } from "exif"
import type { ICommonTagsResult } from "music-metadata"
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist"
import { get } from "svelte/store"
import { OUTPUT } from "../../../types/Channels"
import { Main } from "../../../types/IPC/Main"
import type { Variable } from "../../../types/Main"
import type { ProjectShowRef } from "../../../types/Projects"
import type { Item, LayoutRef, OutSlide, Show, Slide, SlideAction, SlideData } from "../../../types/Show"
import { clearAudio } from "../../audio/audioFading"
import { AudioMicrophone } from "../../audio/audioMicrophone"
import { AudioPlayer } from "../../audio/audioPlayer"
import { requestMain, sendMain } from "../../IPC/main"
import { isMainWindow, isOutputWindow } from "../../utils/common"
import { convertTXTToString, getTXT } from "../../utils/dynamicTXT"
import { send } from "../../utils/request"
import { convertRSSToString, getRSS } from "../../utils/rss"
import { runAction, slideHasAction } from "../actions/actions"
import type { API_output_style } from "../actions/api"
import { getInteraction } from "../drawer/pages/interactions"
import { getCurrentTimerValue, getTimeUntilClock, playPauseGlobal } from "../drawer/timers/timers"
import { getDynamicValue } from "../edit/scripts/itemHelpers"
import { getTextLines } from "../edit/scripts/textStyle"
import { clearBackground, clearOverlays, clearTimers } from "../output/clear"
import {
    activeEdit,
    activeFocus,
    activeInteractions,
    activePage,
    activeProject,
    activeRecording,
    activeShow,
    allOutputs,
    audioChannelsData,
    audioData,
    cachedDynamicValues,
    customMetadata,
    dynamicValueData,
    editingProjectTemplate,
    focusMode,
    interactions,
    media,
    outLocked,
    outputDisplay,
    outputs,
    overlays,
    playerVideos,
    playingAudio,
    playingMetronome,
    playingVideoState,
    projects,
    projectTemplates,
    shows,
    showsCache,
    slideTimers,
    special,
    stageShows,
    streamStats,
    styles,
    templates,
    timers,
    variables
} from "./../../stores"
import { clone, keysToID, sortByName } from "./array"
import { downloadOnlineMedia, encodeFilePath, getExtension, getFileName, getMedia, getMediaStyle, getMediaType, locateMediaFile, removeExtension } from "./media"
import { defaultLayers, getActiveOutputs, getAllActiveOutputIds, getAllNormalOutputs, getAllStageOutputs, getFirstActiveOutput, getFirstOutput, getWindowOutputId, isOutCleared, refreshOut, resolveOutputId, resolveOutputIds, setOutput, startFolderTimer } from "./output"
import { OutputHelper } from "./OutputHelper"
import { getSetChars } from "./randomValue"
import { loadShows } from "./setShow"
import { getCustomMetadata, getGroupName, getLayoutRef } from "./show"
import { _show } from "./shows"
import { addZero, getMonthName, getWeekday, joinTime, joinTimeBig, secondsToTime } from "./time"
import { stopTimers } from "./timerTick"
import { getActiveTimelinePlayback } from "../timeline/TimelinePlayback"

const getProjectIndex = {
    next: (index: number | null, items: ProjectShowRef[]) => {
        // change active show in project
        if (index === null) return 0
        index = items.findIndex((_a, i) => i - 1 === index)
        return index === null || index < 0 ? null : index
    },
    previous: (index: number | null, items: ProjectShowRef[]) => {
        // change active show in project
        if (index === null) return items.length - 1
        index = items.findIndex((_a, i) => i + 1 === index)
        return index === null || index < 0 ? null : index
    }
}

export function checkInput(e: any) {
    if (e.target?.closest?.(".edit") || e.ctrlKey || e.metaKey) return
    // TODO: combine with ShowButton.svelte click()

    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return
    if (get(activeProject) === null) return
    e.preventDefault()
    ;(document.activeElement as any)?.blur()

    const selectItem: "next" | "previous" = e.key === "ArrowDown" ? "next" : "previous"
    selectProjectShow(selectItem)
}

export function selectProjectShow(select: number | "next" | "previous") {
    const items = get(projects)[get(activeProject) || ""]?.shows || []
    const index: null | number = (get(focusMode) ? get(activeFocus).index : get(activeShow)?.index) ?? null
    const newIndex: number | null = !isNaN((select as any) || 0) ? Number(select || 0) : getProjectIndex[select](index, items)

    if (newIndex === null || !items[newIndex]) return

    // show
    if (!get(focusMode) && (items[newIndex].type || "show") === "show") {
        // async waiting for show to load
        setTimeout(async () => {
            // preload show (so the layout can be changed)
            await loadShows([items[newIndex].id])
            if (get(showsCache)[items[newIndex].id]) swichProjectItem(newIndex, items[newIndex].id)
        })
    }

    // set active show in project list
    if (get(focusMode)) activeFocus.set({ id: items[newIndex].id, index: newIndex, type: items[newIndex].type })
    else activeShow.set({ ...items[newIndex], index: newIndex })
}

export function swichProjectItem(pos: number, id: string) {
    const isTemplate = !!get(editingProjectTemplate)
    const projectId = isTemplate ? get(editingProjectTemplate) : get(activeProject)
    const store = isTemplate ? projectTemplates : projects

    if (!get(showsCache)[id]?.layouts || !get(store)[projectId!]?.shows?.[pos] || get(focusMode)) return
    let projectLayout: string = get(store)[projectId!].shows[pos].layout || ""

    // set active layout from project if it exists
    if (projectLayout) {
        if (!get(showsCache)[id].layouts[projectLayout]) projectLayout = Object.keys(get(showsCache)[id].layouts)[0]
        showsCache.update((a) => {
            if (!a[id].settings) a[id].settings = { activeLayout: "", template: null }
            a[id].settings.activeLayout = projectLayout
            return a
        })
    }

    // set project layout
    if (Object.keys(get(showsCache)[id].layouts)?.length > 1) {
        store.update((a) => {
            if (Object.keys(get(showsCache)[id].layouts)?.length < 2) delete a[projectId!].shows[pos].layout
            else a[projectId!].shows[pos].layout = get(showsCache)[id].settings?.activeLayout || ""
            return a
        })
    }
}

export function getItemWithMostLines(slide: Slide | { items: Item[] }) {
    let amount = 0
    if (!Array.isArray(slide.items)) return 0
    slide.items.forEach((item) => {
        const lines: number = (Array.isArray(item?.lines) ? item.lines.filter((line) => Array.isArray(line.text) && line.text.filter((text) => text.value !== undefined).length > 0) : [])?.length || 0
        if (lines > amount) amount = lines
    })
    return amount
}

// get output with fewest lines
export function getFewestOutputLines(updater = get(outputs)) {
    const outs = getActiveOutputs(updater, true, true, true)

    let currentLines = 0
    outs.forEach((id: string) => {
        const output = updater[id]
        if (!output.style) return

        const style = get(styles)[output.style]
        if (!style) return
        const styleLines = style.layers || defaultLayers
        if (Array.isArray(styleLines) && !styleLines.includes("slide")) return
        const lines = Number(style.lines || 0)
        if (!lines) return

        if (!currentLines || lines < currentLines) currentLines = lines
    })

    return Number(currentLines)
}

// get output with fewest revealed lines
export function getFewestOutputLinesReveal(updater = get(outputs)) {
    const outs = getActiveOutputs(updater, true, true, true)

    let currentLines = 0
    outs.forEach((id: string) => {
        const output = updater[id]
        const lines = Number(output.out?.slide?.revealCount || 0)
        if (!lines) return

        if (!currentLines || lines < currentLines) currentLines = lines
    })

    return Number(currentLines)
}

const triggerActionsBeforeOutput = {
    change_output_style: (actionValue: any) => {
        const layers = get(styles)[actionValue?.outputStyle]?.layers
        if (!Array.isArray(layers)) return false
        return !layers.includes("background")
    },
    clear_background: () => true,
    clear_overlays: () => true
}
function shouldTriggerBefore(action: any) {
    return action?.triggers?.find((trigger) => triggerActionsBeforeOutput[trigger]?.(action.actionValues?.[trigger]))
}

const perOutputActions: Record<string, (outputId: string) => void> = {
    clear_background: (outputId) => setOutput("background", null, false, outputId),
    clear_overlays: (outputId) => clearOverlays(outputId),
    clear_scene: (outputId) => setOutput("scene", null, false, outputId)
}
function runPerOutputAction(trigger: string, outputIds: string[]) {
    const action = perOutputActions[trigger]
    if (!action) return

    outputIds.forEach((outputId) => action(outputId))
}

export function checkActionTrigger(layoutData: SlideData, slideIndex = 0) {
    if (!Array.isArray(layoutData?.actions?.slideActions)) return

    const outputIds = getActiveOutputs(get(outputs), true, false, true)

    layoutData.actions.slideActions.forEach((a) => {
        if (!shouldTriggerBefore(a)) return

        const trigger = a?.triggers?.[0]
        if (trigger && trigger in perOutputActions) {
            runPerOutputAction(trigger, outputIds)
            return
        }

        runAction(a, { slideIndex, source: "slide" })
    })
}

export async function playPdf(data: OutSlide | null, next: boolean, loop = false, page?: number) {
    if (!data?.id || data?.type !== "pdf") return

    const located = await locateMediaFile(data.id)
    const targetId = located?.path || data.id

    GlobalWorkerOptions.workerSrc = "./assets/pdf.worker.min.mjs"
    const loadingTask = getDocument({ url: encodeFilePath(targetId) })
    const pdfDoc = await loadingTask.promise
    const pages = pdfDoc.numPages

    let nextPage: number
    if (page !== undefined) {
        nextPage = page
    } else {
        const currentPage = data.page !== undefined ? data.page : next ? -1 : pages
        nextPage = currentPage + (next ? 1 : -1)
    }

    if (nextPage > pages - 1) {
        if (!loop) return
        nextPage = 0
    }

    const projectItem = get(projects)[get(activeProject) || ""]?.shows?.[get(activeShow)?.index || 0]
    const name = data?.name || projectItem?.name || removeExtension(getFileName(targetId))

    setOutput("slide", { type: "pdf", id: targetId, page: nextPage, pages, name })
    clearBackground()

    const timer = projectItem?.data?.timer || 0
    if (timer) startFolderTimer(targetId, { type: "pdf", path: "" })
}

// go to random slide in current project
export function randomSlide() {
    if (get(outLocked)) return

    const currentOutput = getFirstActiveOutput()
    const slide = currentOutput?.out?.slide || null
    const currentShow = get(focusMode) ? get(activeFocus) : get(activeShow)
    const showId = slide?.id || currentShow?.id
    if (!showId) return

    const layoutId = slide?.layout || _show(showId).get("settings.activeLayout")
    const layout = _show(showId).layouts([layoutId]).ref()[0]

    const slideCount = layout?.length || 0
    if (slideCount < 2) return

    const currentSlideIndex = slide?.index ?? -1

    // get new random index that is not the currently selected one
    let randomIndex = -1
    do {
        randomIndex = randomNumber(slideCount)
    } while (randomIndex === currentSlideIndex)

    // play slide
    const data = layout?.[randomIndex]?.data
    checkActionTrigger(data, randomIndex)
    // allow custom actions to trigger first
    setTimeout(() => {
        setOutput("slide", { id: showId, layout: layoutId, index: randomIndex }, false)
        updateOut(showId, randomIndex, layout)
    })
}
function randomNumber(end: number) {
    return Math.floor(Math.random() * end)
}

export function updateOut(showId: string, index: number, layout: LayoutRef[], extra = true, specificOutputId = "", actionTimeout = 10) {
    if (get(activePage) !== "edit") activeEdit.set({ slide: index, items: [] })

    _show(showId).set({ key: "timestamps.used", value: new Date().getTime() })
    if (!layout) return
    const data = layout[index]?.data

    // holding "alt" key will disable all extra features
    if (!extra || !data) return

    // trigger start show action first
    const startShowId = data.actions?.startShow?.id || data.actions?.slideActions?.find((a) => a && a.actionValues?.start_show)?.actionValues?.start_show?.id
    if (startShowId) {
        startShow(startShowId)
        return
    }

    const bindings = data?.bindings || []
    const resolvedBindings = bindings.length ? resolveOutputIds(bindings) : []

    // get output slide
    const outputIds = specificOutputId ? (resolveOutputId(specificOutputId) ? [resolveOutputId(specificOutputId)!] : [specificOutputId]) : resolvedBindings.length ? resolvedBindings : getActiveOutputs(get(outputs), true, false, true)

    // divide next slide timer by number of line splits so total slide duration stays equal to nextTimer
    const amountOfLinesToShow = getFewestOutputLines()
    const showSlide = data.nextTimer && amountOfLinesToShow ? _show(showId).slides([layout[index].id]).get()?.[0] : null
    const slideLines = showSlide ? getItemWithMostLines(showSlide) : 0
    const maxSplits = amountOfLinesToShow && slideLines > amountOfLinesToShow ? Math.ceil(slideLines / amountOfLinesToShow) : 1
    const duration = (data.nextTimer || 0) / maxSplits

    // find any selected output with no lines
    const outputAtLine = outputIds.find((id: string) => get(outputs)[id]?.out?.slide?.line)
    // actions will only trigger on index 0 if multiple lines
    if (outputAtLine) {
        // restart any next slide timers
        outputIds.map(nextSlideTimers)
        return
    }

    outputIds.map(activateActions)

    async function activateActions(outputId: string) {
        let background = data.background || null

        // get slide background
        let isSlideBg = false
        if (!background) {
            const showSlide: Slide = _show(showId).slides([layout[index].id]).get()?.[0]
            if (showSlide?.settings?.backgroundImage) {
                background = showSlide.settings.backgroundImage
                isSlideBg = true
            }
            // WIP remove layout ghost bg after actual slide bg (we don't need ghosts for slide backgrounds)
        }

        // get ghost background
        if (!background) {
            layout.forEach((a, i) => {
                if (i <= index && !a.data.disabled) {
                    if (slideHasAction(a.data?.actions, "clear_background")) background = null
                    else if (a.data.background) background = a.data.background

                    const showMedia = _show(showId).get("media")?.[a.data.background || ""]
                    if (showMedia && (showMedia?.loop === false || showMedia?.videoType === "foreground")) background = null
                }
            })
        }

        // nextTimer - start next slide timer immediately before any awaits
        nextSlideTimers(outputId)

        // background
        if (background && (isSlideBg || _show(showId).get("media")?.[background])) {
            const bg = isSlideBg ? { path: background } : _show(showId).get("media")[background]
            const outputBg = get(outputs)[outputId]?.out?.background
            const bgPath = bg?.path || bg?.id
            const extension = getExtension(bgPath)
            const type = bg.type || (get(playerVideos)[bgPath] ? "player" : getMediaType(extension))
            const m = type === "video" || type === "image" || type === "media" ? await getMedia(bgPath) : { path: bgPath, data: clone(get(media)[bgPath]) }

            if (bg && m && m.path !== outputBg?.path) {
                const name = bg.name || get(playerVideos)[bgPath]?.name || removeExtension(getFileName(m.path))

                const outputStyle = get(styles)[get(outputs)[outputId]?.style || ""]
                const mediaStyle = getMediaStyle(m.data, outputStyle)
                mediaStyle.fit = m.data?.fit || ""
                delete mediaStyle.fitOptions

                // WIP getMediaLayerType - use what is set in show only
                // const mediaType = getMediaLayerType(media.path, mediaStyle)
                const loop = bg.loop !== false
                const muted = bg.muted !== false

                // player videos on a slide are treated as background, so we don't clear slide layers
                const isStandalone = type === "player" ? false : bg.videoType ? bg.videoType === "foreground" : mediaStyle.videoType === "foreground"

                const bgData = {
                    name,
                    type,
                    path: m.path,
                    cameraGroup: bg.cameraGroup || "",
                    id: bg.id || m.path, // path = cameras
                    loop,
                    muted,
                    ...mediaStyle,
                    isStandalone,
                    bindings
                }

                setOutput("background", bgData, false, outputId)
            }
        }

        // mics
        if (data.mics) {
            data.mics.forEach((mic) => {
                AudioMicrophone.start(mic.id, { name: mic.name })
            })
        }

        // audio
        if (Array.isArray(data.audio)) {
            // let clear action trigger first
            setTimeout(() => {
                data.audio?.forEach((audio: string) => {
                    const a = clone(_show(showId).get("media")?.[audio] || {})
                    if (!a) return

                    // don't start from 0 again if already playing
                    if (AudioPlayer.getPlaying(a.path)) return

                    AudioPlayer.start(a.path, { name: a.name }, { pauseIfPlaying: false })
                })
            }, 200)
        }

        // effects
        if (data.effects?.length) {
            // let clear action trigger first
            setTimeout(() => {
                setOutput("effects", data.effects, false, outputId, true)
            }, 200)
        }

        // overlays
        if (data.overlays?.length) {
            // let clear action trigger first
            setTimeout(() => {
                // send overlays again, because it sometimes don't have it for some reason
                send(OUTPUT, ["OVERLAYS"], get(overlays))

                setOutput("overlays", data.overlays, false, outputId, true)
            }, 200)
        }

        // DEPRECATED since <= 1.1.6, but still in use
        // actions per output
        if (data.actions) {
            if (data.actions.clearBackground) setOutput("background", null, false, outputId)
            if (data.actions.clearOverlays) clearOverlays(outputId)
        }
    }

    // actions
    // DEPRECATED since <= 1.1.6, but still in use
    if (data.actions) {
        // clear first
        if (data.actions.stopTimers) stopTimers()
        if (data.actions.clearAudio) clearAudio()

        // startShow is at the top
        if (data.actions.audioStream) AudioPlayer.start(data.actions.audioStream, { name: "" })
        // if (data.actions.sendMidi) sendMidi(_show(showId).get("midi")[data.actions.sendMidi])
        // if (data.actions.nextAfterMedia) // go to next when video/audio is finished
        if (data.actions.outputStyle) changeOutputStyle(data.actions as any)
        if (data.actions.startTimer) playSlideTimers({ showId, slideId: layout[index].id, overlayIds: data.overlays || [] })
    }

    if (data.actions?.slideActions?.length) {
        // let values update
        setTimeout(() => {
            playSlideActions(data.actions!.slideActions!, outputIds, index)
        }, actionTimeout)
    } else playOutputStyleTemplateActions(outputIds)

    function nextSlideTimers(outputId) {
        // clear any active slide timer for this output
        get(slideTimers)[outputId]?.timer?.clear()

        if ((duration || 0) > 0) {
            // outTransition.set({ duration })
            setOutput("transition", { duration }, false, outputId)
        } else {
            clearTimers(outputId, false)
        }
    }
}

function playSlideActions(slideActions: SlideAction[], outputIds: string[] = [], slideIndex = -1) {
    slideActions = clone(slideActions)

    // run these actions on each active output
    if (outputIds.length > 1) {
        Object.keys(perOutputActions).forEach((id) => {
            const existingIndex = slideActions.findIndex((a) => a && a.triggers?.[0] === id)
            if (existingIndex < 0) return

            runPerOutputAction(id, outputIds)
            slideActions.splice(existingIndex, 1)
        })
    }

    slideActions.forEach((a) => {
        // no need to "re-run" actions triggered right before output
        if (shouldTriggerBefore(a)) return

        runAction(a, { slideIndex, outputIds, source: "slide" })
    })

    playOutputStyleTemplateActions(outputIds)
}

// play any output style template actions
function playOutputStyleTemplateActions(outputIds: string[]) {
    outputIds.forEach((outputId) => {
        const outputStyleId = get(outputs)[outputId]?.style || ""
        if (!outputStyleId) return

        const styleTemplateId = get(styles)[outputStyleId]?.template || ""
        if (!styleTemplateId) return

        const templateSettings = get(templates)[styleTemplateId]?.settings?.actions
        if (!Array.isArray(templateSettings) || !templateSettings.length) return

        templateSettings.forEach((action) => runAction(action, { source: "slide" }))
    })
}

export async function startShow(showId: string) {
    if (!showId) return

    await loadShows([showId])
    if (!get(showsCache)[showId]) return
    const activeLayout = get(showsCache)[showId].settings?.activeLayout || ""

    // slideClick() - Slides.svelte
    const slideRef = getLayoutRef(showId)

    // get first non-disabled slide
    let index = 0
    while (slideRef[index] && slideRef[index]?.data?.disabled) index++
    if (!slideRef[index]) return

    // don't start if already started
    const outSlide = getFirstActiveOutput()?.out?.slide
    if (outSlide?.id === showId && outSlide?.layout === activeLayout && outSlide?.index === index) return

    const slideData = slideRef[index]?.data
    checkActionTrigger(slideData, index)

    setOutput("slide", { id: showId, layout: activeLayout, index, line: 0 })
    // timeout has to be 1200 to let output data update properly (in case slide has special actions)
    updateOut(showId, index, slideRef, true, "", 1200)
}

export function changeSingleOutputStyle(outputId: string, styleId: string) {
    const output = get(outputs)[outputId]
    if (!output || (output.style || "") === styleId) return

    outputs.update((a) => {
        if (a[outputId]) a[outputId].style = styleId
        return a
    })

    refreshOut([outputId])
}

export function changeOutputStyle(data: API_output_style) {
    // pre 1.5.0 (deprecated)
    let outputStyle: string | undefined = (data as any).outputStyle
    const styleOutputs: any = (data as any).styleOutputs
    if (outputStyle || styleOutputs) {
        const type = styleOutputs?.type || "active"
        const outputsList = styleOutputs?.outputs || []

        getActiveOutputs(get(outputs), type === "active", true, true).forEach((outputId) => {
            const targetStyle = type === "specific" ? outputsList[outputId] : outputStyle
            if (targetStyle) changeSingleOutputStyle(outputId, targetStyle)
        })
        return
    }

    const targetId = data.outputId ? resolveOutputId(data.outputId) || data.outputId : null
    const outputIds = targetId ? [targetId] : getAllNormalOutputs().map((a) => a.id)
    outputIds.forEach((outputId) => changeSingleOutputStyle(outputId, data.styleId || ""))
}

function playGroup(globalGroupIds: string[], { showRef, outSlide, currentShowId }, extra = true, direction: "next" | "previous" = "next") {
    if (!globalGroupIds.length || get(outLocked)) return

    let targetIndex
    let fallbackIndex
    let firstMatchingGroup

    showRef.forEach((ref) => {
        if (!globalGroupIds.includes(ref.id) || ref.data?.disabled) return

        if (firstMatchingGroup === undefined) firstMatchingGroup = ref.layoutIndex

        if (direction === "next") {
            // play first matching group after current
            if (outSlide?.index === undefined || targetIndex !== undefined || ref.layoutIndex <= outSlide.index) return
            targetIndex = ref.layoutIndex
        } else {
            // play last matching group before current
            fallbackIndex = ref.layoutIndex // track last for looping
            if (outSlide?.index === undefined || ref.layoutIndex >= outSlide.index) return
            targetIndex = ref.layoutIndex
        }
    })

    const index = targetIndex ?? fallbackIndex ?? firstMatchingGroup
    if (index === undefined) return

    const activeLayout = _show(currentShowId).get("settings.activeLayout")

    // don't output if already outputted
    if (outSlide?.id === currentShowId && outSlide?.layout === activeLayout && outSlide?.index === index) return

    // WIP duplicate of "slideClick" in Slides.svelte
    const data = showRef[index]?.data
    checkActionTrigger(data, index)
    // allow custom actions to trigger first
    setTimeout(() => {
        setOutput("slide", { id: currentShowId, layout: activeLayout, index, line: 0 })
        updateOut(currentShowId, index, showRef, extra, "")
    })

    setTimeout(() => {
        // defocus search input
        ;(document.activeElement as any)?.blur()
    }, 10)

    return true
}

export function playNextGroup(globalGroupIds: string[], { showRef, outSlide, currentShowId }, extra = true) {
    return playGroup(globalGroupIds, { showRef, outSlide, currentShowId }, extra, "next")
}

export function playPreviousGroup(globalGroupIds: string[], { showRef, outSlide, currentShowId }, extra = true) {
    return playGroup(globalGroupIds, { showRef, outSlide, currentShowId }, extra, "previous")
}

// go to next slide if current output slide has nextAfterMedia action
const nextActive: string[] = []
export async function checkNextAfterMedia(endedId: string, type: "media" | "audio" | "timer" = "media", outputIds: string | string[] = "") {
    const targetOutputIds = Array.isArray(outputIds) ? (outputIds.length ? outputIds : getAllActiveOutputIds()) : outputIds ? [outputIds] : getAllActiveOutputIds()
    if (!targetOutputIds.length) return false

    let didAdvance = false
    for (const outputId of targetOutputIds) {
        if (!outputId || nextActive.includes(outputId)) continue

        const currentOutput = get(outputs)[outputId]
        if (!currentOutput) continue

        const slideOut = currentOutput.out?.slide
        if (!slideOut) continue

        const layoutSlide = _show(slideOut.id).layouts([slideOut.layout]).ref()[0]?.[slideOut.index ?? -1]
        if (!layoutSlide) continue

        // check that current slide has the ended media!
        if (type === "media" || type === "audio") {
            const showMedia = _show(slideOut.id).media().get()
            // find all matching paths because some slides with same background might have different media ids
            let allMediaIds: string[] = []
            for (const m of showMedia) {
                const localPath = await downloadOnlineMedia(m.path)
                if (localPath === endedId || m.path === endedId || m.key === endedId) allMediaIds.push(m.key)
            }

            // don't go to next if current slide don't has outputted media
            if (type === "media") {
                if (!allMediaIds.includes(layoutSlide.data?.background || "") && layoutSlide.data?.background !== endedId) continue
            } else if (type === "audio") {
                if (!layoutSlide.data?.audio?.find((id) => allMediaIds.includes(id))) continue
            }
        } else if (type === "timer") {
            const slide = _show(slideOut.id).get("slides")?.[layoutSlide.id]
            const slideTimer = slide?.items?.find((a) => a.type === "timer" && (a.timer?.id || a.timerId) === endedId)
            if (!slideTimer) continue
        }

        const nextAfterMedia = layoutSlide?.data?.actions?.nextAfterMedia
        if (!nextAfterMedia) continue

        nextActive.push(outputId)
        setTimeout(() => {
            nextActive.splice(nextActive.indexOf(outputId), 1)
        }, 600) // MAKE SURE NEXT SLIDE HAS TRANSITIONED

        OutputHelper.advanceOutput(outputId, "", { playNext: true })
        didAdvance = true
    }

    return didAdvance
}

export function playSlideTimers({ showId = "active", slideId = "", overlayIds = [] as string[] }) {
    if (!slideId) {
        const outSlide: OutSlide | null = getFirstOutput()?.out?.slide || null
        if (!outSlide) return

        showId = outSlide.id || ""

        const layoutRef = _show(showId).layouts([outSlide.layout]).ref()[0]
        if (!layoutRef) return
        slideId = layoutRef[outSlide.index ?? -1]?.id || ""
    }

    const showSlides: { [key: string]: Slide } = _show(showId).get("slides") || {}
    const slide = showSlides[slideId]
    if (!slide) return

    // find all timers in current slide & any overlay placed on the slide
    const slideItems = slide.items || []
    const allOverlayItems = overlayIds.map((id: string) => get(overlays)[id]?.items).flat()
    const items = [...slideItems, ...allOverlayItems]

    items.forEach((item) => {
        if (item?.type !== "timer") return
        const timerId = item.timer?.id || item.timerId || ""
        playPauseGlobal(timerId, get(timers)[timerId], true)
    })
}

export function sendMidi(data: any) {
    sendMain(Main.SEND_MIDI, data)
}

// DYNAMIC VALUES

const commonOnly = ["time_str", "project_section_notes", "project_section_time", "project_item_number", "project_items_count", "show_name_next", "show_text_full", "slide_group_text", "slide_text_", "layout_notes", "slide_group_upcoming", "slide_notes_next", "slide_change_time", "exif_", "audio_subtitle", "audio_genre", "audio_year", "audio_volume", "stream_"]
const deprecatedDynamicValues = ["show_name_next", "project_section_next", "project_section_time_next", "slide_group_next", "slide_group_next_color", "slide_notes_next", "slide_text_previous", "slide_text_current", "slide_text_next"]

function insertOffsetVariants(idList: string[]): string[] {
    // dynamic values that should also display +1 variants
    const offsetVariants = ["project_section", "show_name", "slide_group", "slide_notes", "slide_text"]

    const result: string[] = []
    idList.forEach((id) => {
        result.push(id)
        if (offsetVariants.includes(id)) result.push(`${id}+1`)
    })
    return result
}

export const dynamicValueText = (id: string) => `{${id}}`
export function getDynamicIds(noVariables = false, mode: null | "scripture" | "dropdown" = null, showAll: boolean = true): string[] {
    const rawMainValues = Object.keys(dynamicValues).filter((id) => !deprecatedDynamicValues.includes(id) && (showAll ? true : !commonOnly.find((cId) => id.startsWith(cId))))
    const mainValues = mode !== "dropdown" ? insertOffsetVariants(rawMainValues) : rawMainValues

    const metaValues = showAll ? Object.keys(getCustomMetadata()).map((id) => `meta_${id.replaceAll(" ", "_").toLowerCase()}`) : []
    const mergedValues = [...(mode === "scripture" ? Object.keys(scriptureDynamicValues) : []), ...mainValues, ...metaValues]
    if (noVariables) return mergedValues

    const timersList: string[] = []
    sortByName(Object.values(get(timers)))
        .filter((a) => a.name)
        .forEach(({ name }) => {
            timersList.push(`timer_${getVariableNameId(name)}`)
            if (showAll) {
                timersList.push(`timer_m_${getVariableNameId(name)}`)
                timersList.push(`timer_s_${getVariableNameId(name)}`)
                timersList.push(`timer_mp_${getVariableNameId(name)}`)
                timersList.push(`timer_sp_${getVariableNameId(name)}`)
                timersList.push(`timer_seconds_${getVariableNameId(name)}`)
            }
        })

    const rssValues = sortByName(get(special).dynamicRSS || [])
        .filter((a) => a.name)
        .map(({ name }) => `rss_${getVariableNameId(name)}`)

    const txtValues = sortByName(get(special).dynamicTXT || [])
        .filter((a) => a.name)
        .map(({ name }) => `txt_${getVariableNameId(name)}`)

    if (timersList.length) mergedValues.push(...timersList)
    if (rssValues.length) mergedValues.push(...rssValues)
    if (txtValues.length) mergedValues.push(...txtValues)
    mergedValues.push(...getVariablesIds(showAll))
    return mergedValues
}

export function getVariablesIds(showAll: boolean = false) {
    // WIP sort by type?
    const variablesList = sortByName(Object.values<Variable>(get(variables)).filter((a) => a?.name))
    const variableValues = variablesList.filter((a) => a.type !== "text_set").map(({ name }) => `$${getVariableNameId(name)}`)
    const variableSetNameValues = variablesList.filter((a) => a.type === "random_number" && (a.sets?.length || 0) > 1).map(({ name }) => `variable_set_${getVariableNameId(name)}`)
    const randomNumberVariableHistory = showAll ? variablesList.filter((a) => a.type === "random_number").map(({ name }) => `$${getVariableNameId(name)}_history`) : []

    const variableTextSets: string[] = []
    variablesList
        .filter((a) => a.type === "text_set")
        .forEach((set) => {
            const name = `$` + getVariableNameId(set.name)
            if (showAll) variableTextSets.push(name) // list all sets at once
            set.textSetKeys?.filter(Boolean).forEach((key) => {
                variableTextSets.push(`${name}__${getVariableNameId(key)}`)
            })
        })

    return [...variableValues, ...variableSetNameValues, ...randomNumberVariableHistory, ...variableTextSets]
}

// currently resolving text variables, used to stop circular references
const resolvingVariables: Set<string> = new Set()

export function getVariableValue(dynamicId: string, ref: any = null): string | string[] {
    if (dynamicId.includes("variable_set_")) {
        const nameId = dynamicId.slice(13)
        const variable = Object.values(get(variables)).find((a) => getVariableNameId(a.name) === nameId)
        if (variable?.type !== "random_number") return ""

        return variable.setName || ""
    }

    if (dynamicId.includes("$") || dynamicId.includes("variable_")) {
        const nameId = dynamicId.includes("$") ? dynamicId.slice(1) : dynamicId.slice(9)
        let variable = Object.values(get(variables)).find((a) => getVariableNameId(a.name) === nameId)

        if (!variable && nameId.endsWith("_history")) {
            const baseNameId = nameId.slice(0, -8)
            variable = Object.values(get(variables)).find((a) => getVariableNameId(a.name) === baseNameId)
            if (variable && variable.type === "random_number") {
                const multipleSets = (variable.sets?.length || 0) > 1
                return variable.setLog?.map(({ name, number }) => `${multipleSets ? `${name}: ` : ""}${number}`).join("<br>") || ""
            }
        }
        if (!variable && nameId.includes("__")) {
            const rawTextSetId = nameId.slice(0, nameId.indexOf("__"))
            variable = Object.values(get(variables)).find((a) => getVariableNameId(a.name) === rawTextSetId)
            if (!variable) {
                const textSetId = rawTextSetId.replace(/#\d+/, "")
                variable = Object.values(get(variables)).find((a) => getVariableNameId(a.name) === textSetId)
            }
        }
        if (!variable) return ""

        if (variable.type === "number") return Number(variable.number || 0).toString()
        if (variable.type === "random_number") return (variable.number || 0).toString().padStart(getSetChars(variable.sets), "0")
        if (variable.type === "text_set") {
            // list all entires
            if (!nameId.includes("__")) {
                return (variable.textSets || [])
                    .map((set) => {
                        return Object.values(set).join(", ")
                    })
                    .join("<br>")
            }

            const setIndex = variable.activeTextSet ?? 0
            const setId = nameId.slice(nameId.indexOf("__") + 2)
            const setName = variable.textSetKeys?.find((name) => getVariableNameId(name) === setId) || ""
            return [variable.textSets?.[setIndex]?.[setName] || "", ...(variable.textSets?.map((set) => set[setName] || "") || [])]
        }

        if (variable.enabled === false) return ""
        // circular references (a variable referencing a variable referencing itself) would recurse forever
        if (variable.text?.includes(dynamicId) || !ref || resolvingVariables.has(dynamicId)) return variable.text || ""

        resolvingVariables.add(dynamicId)
        const replacedText = replaceDynamicValues(variable.text || "", ref)
        resolvingVariables.delete(dynamicId)
        return replacedText
    }

    return ""
}

// Helper to escape characters like $, *, +, etc.
const escapeRegExp = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// Dynamic value replacement regular expression:
// \{             -> Opening brace
// (${safeId})    -> Full variable ID matching non-greedily before offsets/index/fallbacks
// (?:([+-]\d+))? -> Optional offset (+num or -num)
// (?:#(\d+))?    -> Optional index (#num)
// (?:[|?](.*?))? -> Optional fallback (|default or ?default)
// \}             -> Closing brace
const createRegex = (id: string) => {
    const safeId = escapeRegExp(id)
    return new RegExp(`\\{(${safeId})(?:([+-]\\d+))?(?:#(\\d+))?(?:[|?]([^}]*))?\\}`, "g")
}

/** Replace with input value or fallback **/
const replaceTokens = (str: string, id: string, inputs: string[] = []) => {
    return str.replace(createRegex(id), (match: string, _varId: string, _offset: string | undefined, num: string | undefined, fallback: string | undefined) => {
        // 1. Determine index: Use the #num if it exists, otherwise default to 0
        const index = num !== undefined ? parseInt(num, 10) : 0

        // 2. Get value from array
        const value = inputs[index]

        // 3. Return priority: Input Value -> Fallback -> Original Match
        if (value !== undefined) return value === "" ? (fallback ?? "") : value
        return fallback ?? match
    })
}

const dynamicIdsCache = new Map<string, Set<string>>()
function getValidDynamicIds(mode = ""): Set<string> {
    if (!dynamicIdsCache.has(mode)) {
        const customIds = ["slide_text", "active_project_name", "active_layers", "active_styles", "output_windows_active", "outputs_locked", "stage_output_layout", "log_song_usage"]
        const ids = [...getDynamicIds(false, mode as any), ...deprecatedDynamicValues, ...customIds]
        const set = new Set(
            ids.flatMap((id) => {
                const baseId = id.replace(/(?:[+-]\d+)$/, "")
                return [baseId, baseId.replace("$", "variable_")]
            })
        )
        dynamicIdsCache.set(mode, set)
        setTimeout(() => dynamicIdsCache.clear(), 3000)
    }
    return dynamicIdsCache.get(mode)!
}

export function replaceDynamicValues(text: string, { showId, layoutId, slideIndex, type, id, mode }: any, _updater = 0, popup = false) {
    if (!text || typeof text !== "string" || !text.includes("{")) return text || ""

    const isOutputWin = isOutputWindow()

    if (type === "stage") {
        const stageLayoutId: string = isOutputWin ? Object.values(get(outputs))[0]?.stageOutput || id : id
        const sourceOutputId = get(stageShows)[stageLayoutId]?.settings?.output
        const outputStores = isOutputWin ? get(allOutputs) : get(outputs)
        const outputId = sourceOutputId && outputStores[sourceOutputId] ? sourceOutputId : getActiveOutputs(outputStores, false, true, true)[0]
        const outSlide = outputStores[outputId]?.out?.slide
        showId = outSlide?.id
        slideIndex = outSlide?.index ?? -1
    }

    const currentShow = showId ? _show(showId).get() || null : null
    if (type === "show" && !currentShow) return ""

    // remove unused scripture dynamic values ({scripture_X} / {scriptureNUM_X})
    const regex = /\{scripture(?:\d+)?_[^}]*\}/g
    if (regex.test(text) && !popup) text = text.replace(regex, "")

    const validIds = getValidDynamicIds(mode || "")
    const matches = text.match(/\{([^}]+)\}/g) || []
    const processed = new Set<string>()

    for (const token of matches) {
        // Parse dynamicId by checking full ID first (supports # in variable names), then ignoring optional offset ([+-]\d+), index (#\d+), or fallbacks (|/?)
        const baseWithoutFallback = token.slice(1, -1).replace(/[|?].*$/, "")
        const dynamicId = validIds.has(baseWithoutFallback) ? baseWithoutFallback : baseWithoutFallback.match(/^(.+?)(?:[+-]\d+)?(?:#\d+)?$/)?.[1] || ""
        if (!dynamicId || processed.has(dynamicId) || !validIds.has(dynamicId)) continue
        processed.add(dynamicId)

        // get offset from {dynamicId+num} or {dynamicId-num}
        const match = createRegex(dynamicId).exec(text)
        const offset = match?.[2] ? parseInt(match[2], 10) : 0

        const newValue = getDynamicValueText(dynamicId, currentShow, offset)
        text = replaceDynamicValueWithFallback(text, dynamicId, newValue)

        // $ = variable_
        if (dynamicId.startsWith("$")) text = replaceDynamicValueWithFallback(text, dynamicId.replace("$", "variable_"), newValue)
    }

    return text

    // append {variable?no value} to add fallback
    function replaceDynamicValueWithFallback(text: string, dynamicId: string, newValue: string | string[]): string {
        if (!Array.isArray(newValue)) newValue = [newValue]
        return replaceTokens(text, dynamicId, newValue)
    }

    function getDynamicValueText(dynamicId: string, show: Show | null, offset = 0): string | string[] {
        // request from frontend
        if (isOutputWin && dynamicId.startsWith("interaction_")) {
            const matches = [...text.matchAll(createRegex(dynamicId))]
            if (matches.length === 0) return requestDynamicValue(dynamicId)
            const results: string[] = []
            matches.forEach(([_, _off, num]) => {
                const idx = num ? parseInt(num, 10) : 0
                results[idx] = requestDynamicValue(num ? `${dynamicId}#${num}` : dynamicId) as string
            })
            return results
        }

        // VARIABLE
        if (dynamicId.startsWith("variable_set_") || dynamicId.startsWith("$") || dynamicId.startsWith("variable_")) {
            return getVariableValue(dynamicId, { showId, layoutId, slideIndex, type, id: dynamicId })
        }

        if (dynamicId.startsWith("timer_")) {
            let totalSec = dynamicId.startsWith("timer_seconds_")
            let minP = dynamicId.startsWith("timer_mp_")
            let secP = dynamicId.startsWith("timer_sp_")
            let min = !minP && dynamicId.startsWith("timer_m_")
            let sec = !secP && !totalSec && dynamicId.startsWith("timer_s_")

            const nameId = dynamicId.slice(totalSec ? 14 : min || sec ? 8 : minP || secP ? 9 : 6)
            const timer = keysToID(get(timers)).find((a) => getVariableNameId(a.name) === nameId)
            if (!timer) return minP || secP ? "00" : min || sec || totalSec ? "0" : "00:00"

            const today = new Date()
            const currentTime = Math.floor(getCurrentTimerValue(timer, { id: timer.id }, today))

            const overflow = !!timer.overflow
            const isOverflowing = getTimerOverflow()

            if (totalSec) {
                if (isOverflowing) return `-${Math.abs(currentTime)}`
                return currentTime.toString()
            }

            if ((min || sec || minP || secP) && isOverflowing) {
                if (min || minP || !overflow) return minP || secP ? "00" : "0"
                const absTime = Math.abs(currentTime)
                return (currentTime < 0 ? "" : "-") + (secP || minP ? absTime.toString().padStart(2, "0") : absTime.toString())
            }

            if (min || minP) {
                const minsValue = currentTime >= 60 ? Math.floor(currentTime / 60) : 0
                return minP ? minsValue.toString().padStart(2, "0") : minsValue.toString()
            }
            if (sec || secP) {
                const secsValue = currentTime % 60
                return secP ? secsValue.toString().padStart(2, "0") : secsValue.toString()
            }

            const timeValue = joinTimeBig(typeof currentTime === "number" ? currentTime : 0)
            if (isOverflowing) return `-${timeValue}`
            return timeValue

            function getTimerOverflow() {
                if (!timer?.overflow) return false
                if (currentTime < 0) return true
                if (timer.type !== "counter") return false
                let start = timer.start || 0
                let end = timer.end || 0
                if (start < end) return currentTime > end
                return currentTime < end
            }
        }

        if (dynamicId.startsWith("rss_")) {
            const nameId = dynamicId.slice(4)
            const rss = get(special).dynamicRSS?.find((a) => getVariableNameId(a.name) === nameId)
            if (!rss) return ""

            return convertRSSToString(getRSS(rss.url, rss.updateInterval), rss.divider, rss.count)
        }

        if (dynamicId.startsWith("txt_")) {
            const nameId = dynamicId.slice(4)
            const txt = get(special).dynamicTXT?.find((a) => getVariableNameId(a.name) === nameId)
            if (!txt) return ""

            return convertTXTToString(getTXT(txt.url, txt.updateInterval), txt.divider)
        }

        let outputId: string = getWindowOutputId()
        let output = get(outputs)[outputId]

        // set to normal output, if stage output, for video time
        const stageLayoutId = output?.stageOutput
        if (stageLayoutId) {
            const sourceOutputId = get(stageShows)[stageLayoutId]?.settings?.output
            const outputStores = isOutputWin ? get(allOutputs) : get(outputs)
            outputId = sourceOutputId && outputStores[sourceOutputId] ? sourceOutputId : getActiveOutputs(outputStores, false, true, true)[0]
            output = outputStores[outputId]
        }

        const outSlide: OutSlide | null = output?.out?.slide || null

        if (!showId || (outSlide?.id && type !== "show")) {
            showId = outSlide?.id
            layoutId = outSlide?.layout
            slideIndex = outSlide?.index ?? -1
            show = showId ? _show(showId).get() || null : null
        }
        if (!show) show = showId ? _show(showId).get() || null : null

        // META
        if (dynamicId.startsWith("meta_")) {
            const key = dynamicId.slice(5).replaceAll("_", " ")
            if (!show || !Object.keys(show)) return ""
            let customKey = get(customMetadata).custom.find((a) => a.toLowerCase() === key) || key
            if (customKey === "ccli") customKey = "CCLI"
            return show.meta?.[customKey] || ""
        }

        const activeLayout = layoutId ? [layoutId] : "active"
        const ref = _show(showId).layouts(activeLayout).ref()[0] || []
        const layout = _show(showId).layouts(activeLayout).get()[0] || {}

        const outBackground = output?.out?.background || null
        const bgPath = outBackground?.path || ""

        const allVideoStates = keysToID(get(playingVideoState)).filter((a) => !a.type || a.type === "background")
        const videoData = (outputId ? allVideoStates.find((a) => a.id.includes(outputId)) : null) || allVideoStates.find((a) => !a.paused) || allVideoStates[0]

        const playingAudioIds = AudioPlayer.getAllPlaying(false)
        const activeAudio = get(playingAudio)[playingAudioIds[0]]?.audio
        const audioTime = (isOutputWin ? get(dynamicValueData).audioTime : activeAudio?.currentTime) || 0
        const audioDuration = (isOutputWin ? get(dynamicValueData).audioDuration : activeAudio?.duration) || 0

        let projectIndex = get(projects)[get(activeProject) || ""]?.shows?.findIndex((a) => a.id === showId) ?? -1
        // if (projectIndex < 0) projectIndex = get(activeShow)?.index ?? -2
        const projectRef = { id: get(activeProject) || "", index: projectIndex }

        const audioPath = AudioPlayer.getPath(playingAudioIds[playingAudioIds.length - 1]) // get newest

        // custom - only from external source (Companion)
        // or used to set variable value: https://github.com/ChurchApps/FreeShow/issues/1720
        if (dynamicId === "active_project_name") {
            const activeProjectId = get(activeProject) || ""
            return get(projects)[activeProjectId]?.name || ""
        } else if (dynamicId === "active_layers") {
            const backgroundActive = !isOutCleared("background")
            const slideActive = !isOutCleared("slide")
            const overlaysActive = !isOutCleared("overlays")
            const audioActive = Object.keys(get(playingAudio)).length || get(playingMetronome)
            return [backgroundActive ? "background" : "", slideActive ? "slide" : "", overlaysActive ? "overlays" : "", audioActive ? "audio" : ""].filter(Boolean).join(", ")
        } else if (dynamicId === "active_styles") {
            const activeOutputIds = getAllNormalOutputs().map((a) => a.id)
            const outputStyleIds = activeOutputIds.map((oId) => get(outputs)[oId].style || "").filter(Boolean)
            const outputStyleNames = outputStyleIds.map((styleId) => get(styles)[styleId]?.name).filter(Boolean)
            return outputStyleNames.sort((a, b) => a.localeCompare(b)).join(", ")
        } else if (dynamicId === "output_windows_active") {
            return get(outputDisplay) ? "true" : "false"
        } else if (dynamicId === "outputs_locked") {
            return get(outLocked) ? "true" : "false"
        } else if (dynamicId === "stage_output_layout") {
            const stageOutputId = getAllStageOutputs()?.[0]?.stageOutput || ""
            const stageLayoutName = get(stageShows)[stageOutputId]?.name || ""
            return stageLayoutName
        } else if (dynamicId === "log_song_usage") {
            return get(special).logSongUsage ? "true" : "false"
        }

        if (scriptureDynamicValues[dynamicId]) {
            return scriptureDynamicValues[dynamicId]() || ""
        }

        if (!dynamicValues[dynamicId]) return ""

        const rawValue = dynamicValues[dynamicId]({ show, ref, slideIndex, layout, projectRef, outSlide, bgPath, videoData, audioTime, audioDuration, audioPath, offset }) ?? ""
        const value = Array.isArray(rawValue) ? rawValue : rawValue.toString()

        // send data to output
        const sendToOutput = ["audio_time", "audio_countdown", "audio_duration"]
        if (sendToOutput.includes(dynamicId) && isMainWindow()) {
            send(OUTPUT, ["DYNAMIC_VALUE_DATA"], { audioTime, audioDuration })
        }

        return value
    }
}

let lastShowsDataRequest = 0
function requestShowsData() {
    const now = Date.now()
    if (now - lastShowsDataRequest < 1000) return
    lastShowsDataRequest = now
    send(OUTPUT, ["MAIN_SHOWS_DATA"])
}

function requestDynamicValue(id: string) {
    send(OUTPUT, ["MAIN_REQUEST_DYNAMIC_VALUE"], { dynamicId: id })
    return get(cachedDynamicValues)[id] || ""
}

const dynamicValues = {
    // time
    time_date: ({ offset }) => addZero(getOffsetDate(offset, "date").getDate()),
    time_month: ({ offset }) => addZero(getOffsetDate(offset, "month").getMonth() + 1),
    time_year: ({ offset }) => getOffsetDate(offset, "year").getFullYear(),
    time_hours: ({ offset }) => addZero(getOffsetDate(offset, "hours").getHours()),
    time_minutes: ({ offset }) => addZero(getOffsetDate(offset, "minutes").getMinutes()),
    time_seconds: ({ offset }) => addZero(getOffsetDate(offset, "seconds").getSeconds()),
    // time_weeknum: () => "52",

    time_str_day: ({ offset }) => getWeekday(getOffsetDate(offset, "date").getDay(), true),
    time_str_month: ({ offset }) => getMonthName(getOffsetDate(offset, "month").getMonth(), true),

    // project
    project_section: ({ outSlide, offset }) => {
        const active = getActiveProjectSection({ outSlide }, offset)
        return active?.name || ""
    },
    project_section_next: ({ outSlide }) => {
        const active = getActiveProjectSection({ outSlide }, 1)
        return active?.name || ""
    }, // DEPRECATED
    project_section_notes: ({ outSlide, offset }) => {
        const active = getActiveProjectSection({ outSlide }, offset)
        return active?.notes || ""
    },
    project_section_time: ({ offset }) => getActiveProjectSection({}, offset)?.data?.time || "00:00",
    project_section_time_next: () => getActiveProjectSection({}, 1)?.data?.time || "00:00", // DEPRECATED
    project_section_time_until_next: ({ offset }) => {
        const projectTime = getActiveProjectSection({}, 1 + offset)?.data?.time
        return projectTime ? joinTimeBig(getTimeUntilClock(getActiveProjectSection({}, 1 + offset)?.data?.time)) : "00:00"
    },
    project_item_number: ({ projectRef }) => {
        // get outputted index
        let index = projectRef?.index ?? -1
        if (index < 0) {
            // get any opened index
            const activeItem = get(focusMode) ? get(activeFocus) : get(activeShow)
            if (typeof activeItem?.index === "number" && activeItem.index >= 0) index = activeItem.index
        }
        return (Number(index ?? -1) + 1).toString()
    },
    project_items_count: ({ projectRef }) => {
        const projectItems = get(projects)[projectRef?.id || ""]?.shows || []
        return projectItems.length
    },

    // show
    show_name: ({ show, projectRef, offset }) => {
        if (!offset) return show?.name || ""
        const projectItems = get(projects)[projectRef?.id || ""]?.shows || []
        let currentIndex = projectRef?.index ?? 0
        currentIndex -= projectItems.slice(0, currentIndex).reduce((count, a) => (a?.type === "section" ? count + 1 : count), 0)
        const filteredProjectItems = projectItems.filter((a) => a && a.type !== "section")
        const targetShowId = filteredProjectItems[currentIndex + offset]?.id
        if (targetShowId && !get(shows)[targetShowId] && isOutputWindow()) requestShowsData()
        return get(shows)[targetShowId]?.name || ""
    },
    show_name_next: ({ projectRef }) => {
        const nextShowId = get(projects)[projectRef?.id]?.shows?.find((a, i) => a && a.type !== "section" && i > projectRef.index)?.id
        if (nextShowId && !get(shows)[nextShowId] && isOutputWindow()) requestShowsData()
        return get(shows)[nextShowId ?? -1]?.name || ""
    }, // DEPRECATED

    layout_slides: ({ ref }) => ref.length,
    layout_notes: ({ layout }) => layout.notes || "",

    slide_number: ({ slideIndex }) => (Number(slideIndex ?? -1) + 1).toString(),
    slide_group: ({ show, ref, slideIndex, outSlide, offset }) => {
        const parentRef = getRefSlide(ref, slideIndex, offset, true)
        const group = show?.slides?.[parentRef?.id]?.group || ""
        return getGroupName({ show, showId: outSlide?.id }, parentRef?.id, group, parentRef?.layoutIndex, false, false)
    },
    slide_group_color: ({ show, ref, slideIndex, offset }) => {
        const parentRef = getRefSlide(ref, slideIndex, offset, true)
        const groupColor = show?.slides?.[parentRef?.id]?.color || ""
        return groupColor
    },
    slide_group_next: ({ show, ref, slideIndex, outSlide }) => {
        const parentRef = getRefSlide(ref, slideIndex, 1, true)
        const group = show?.slides?.[parentRef?.id]?.group || ""
        return getGroupName({ show, showId: outSlide?.id }, parentRef?.id, group, parentRef?.layoutIndex, false, false)
    }, // DEPRECATED
    slide_group_next_color: ({ show, ref, slideIndex }) => {
        const parentRef = getRefSlide(ref, slideIndex, 1, true)
        const groupColor = show?.slides?.[parentRef?.id]?.color || ""
        return groupColor
    }, // DEPRECATED
    slide_group_upcoming: ({ show, ref, slideIndex, outSlide }) => {
        if (slideIndex < 0) return ""
        let nextGroupIndex = slideIndex + 1
        while ((ref[nextGroupIndex]?.type !== "parent" || isGroupSlidesDisabled(ref, nextGroupIndex)) && nextGroupIndex < ref.length) nextGroupIndex++
        const group = show?.slides?.[ref[nextGroupIndex]?.id]?.group || ""
        return getGroupName({ show, showId: outSlide?.id }, ref[nextGroupIndex]?.id, group, ref[nextGroupIndex]?.layoutIndex, false, false)
    },
    slide_group_upcoming_color: ({ show, ref, slideIndex }) => {
        if (slideIndex < 0) return ""
        let nextGroupIndex = slideIndex + 1
        while ((ref[nextGroupIndex]?.type !== "parent" || isGroupSlidesDisabled(ref, nextGroupIndex)) && nextGroupIndex < ref.length) nextGroupIndex++
        const groupColor = show?.slides?.[ref[nextGroupIndex]?.id]?.color || ""
        return groupColor
    },
    slide_notes: ({ show, ref, slideIndex, offset }) => {
        const slideRef = getRefSlide(ref, slideIndex, offset)
        return show?.slides?.[slideRef?.id]?.notes || ""
    },
    slide_notes_next: ({ show, ref, slideIndex }) => {
        const nextSlideRef = getRefSlide(ref, slideIndex, 1)
        return show?.slides?.[nextSlideRef?.id]?.notes || ""
    }, // DEPRECATED
    slide_change_time: () => getNextSlideTimeLeft(),

    // text
    slide_text: ({ show, ref, slideIndex, outSlide, offset }) => getSlideText({ outSlide, show, ref, slideIndex }, offset),
    slide_text_previous: ({ show, ref, slideIndex, outSlide }) => getSlideText({ outSlide, show, ref, slideIndex }, -1), // DEPRECATED
    slide_text_current: ({ show, ref, slideIndex, outSlide }) => getSlideText({ outSlide, show, ref, slideIndex }, 0), // DEPRECATED
    slide_text_next: ({ show, ref, slideIndex, outSlide }) => getSlideText({ outSlide, show, ref, slideIndex }, 1), // DEPRECATED
    slide_group_text: ({ show, ref, slideIndex, outSlide, offset }) => getGroupText({ outSlide, show, ref, slideIndex }, offset),
    show_text_full: ({ show, ref }) => ref.map((a) => getTextLines(show?.slides?.[a.id]).join("<br>")).join("<br><br>"),

    // image (exif)
    exif_datetime: ({ bgPath }) => getExifData(bgPath, "DateTimeOriginal"),
    exif_aperture: ({ bgPath }) => getExifData(bgPath, "ApertureValue"),
    exif_brightness: ({ bgPath }) => getExifData(bgPath, "BrightnessValue"),
    exif_exposure: ({ bgPath }) => getExifData(bgPath, "ExposureTime"),
    exif_fnumber: ({ bgPath }) => getExifData(bgPath, "FNumber"),
    exif_flash: ({ bgPath }) => getExifData(bgPath, "Flash"),
    exif_focallength: ({ bgPath }) => getExifData(bgPath, "FocalLength"),
    exif_iso: ({ bgPath }) => getExifData(bgPath, "ISO"),
    exif_interopoffset: ({ bgPath }) => getExifData(bgPath, "InteropOffset"),
    exif_lightsource: ({ bgPath }) => getExifData(bgPath, "LightSource"),
    exif_shutterspeed: ({ bgPath }) => getExifData(bgPath, "ShutterSpeedValue"),
    exif_lens: ({ bgPath }) => getExifData(bgPath, "LensMake"),
    exif_lensmodel: ({ bgPath }) => getExifData(bgPath, "LensModel"),
    exif_gps: ({ bgPath }) => `${getExifData(bgPath, "GPSLatitudeRef", "gps")}${getExifData(bgPath, "GPSLatitude", "gps")?.split(",")[0]} ${getExifData(bgPath, "GPSLongitudeRef", "gps")}${getExifData(bgPath, "GPSLongitude", "gps")?.split(",")[0]} ${getExifData(bgPath, "GPSAltitude", "gps")}`.trim(),
    exif_device: ({ bgPath }) => `${getExifData(bgPath, "Make", "image")} ${getExifData(bgPath, "Model", "image")}`.trim(),
    exif_software: ({ bgPath }) => getExifData(bgPath, "Software", "image"),

    // video
    video_time: ({ videoData }) => joinTime(secondsToTime(videoData?.currentTime || 0)),
    video_countdown: ({ videoData }) => joinTime(secondsToTime(videoData?.duration > 0 ? videoData.duration - Math.floor(videoData?.currentTime || 0) : 0)),
    video_duration: ({ videoData }) => joinTime(secondsToTime(videoData?.duration || 0)),

    // audio
    audio_title: ({ audioPath }) => getMetadata(audioPath).title || removeExtension(getFileName(audioPath)) || "",
    audio_subtitle: ({ audioPath }) => (getMetadata(audioPath).subtitles || []).join(", "),
    audio_artist: ({ audioPath }) => getArtist(getMetadata(audioPath)),
    audio_album: ({ audioPath }) => getMetadata(audioPath).album || "",
    audio_genre: ({ audioPath }) => (getMetadata(audioPath).genres || []).join(", "),
    audio_year: ({ audioPath }) => getMetadata(audioPath).date || "",
    // audio_cover: ({audioPath}) => getMetadata(audioPath).picture?.[0].data, // buffer
    // disk: {no: null, of: null}
    // track: {no: null, of: null}
    audio_time: ({ audioTime }) => joinTime(secondsToTime(audioTime)),
    audio_countdown: ({ audioTime, audioDuration }) => joinTime(secondsToTime(audioDuration > 0 ? audioDuration - Math.floor(audioTime) : 0)),
    audio_duration: ({ audioDuration }) => joinTime(secondsToTime(audioDuration)),
    audio_volume: () => Math.round((get(audioChannelsData).main?.volume ?? 1) * 100),

    // streaming
    stream_status: () => (getFirstStreamedOutput() ? "Live" : ""),
    stream_duration: () => getStreamDuration(),
    stream_fps: () => String(get(streamStats)[getFirstStreamedOutput()?.id || ""]?.fps ?? ""),
    stream_bitrate: () => String(get(streamStats)[getFirstStreamedOutput()?.id || ""]?.bitrate ?? ""),
    stream_recording_duration: () => getRecordingDuration(),

    // interaction
    interaction_players: ({ show }) => getInteractionPlayers(show),
    interaction_players_count: ({ show }) => getInteractionPlayersCount(show),
    interaction_question: ({ show }) => getInteractionQuestion(show),
    interaction_input_options: ({ show }) => getInteractionInputOptions(show),
    interaction_option_percentages: ({ show }) => getInteractionOptionPercentages(show),
    interaction_time: ({ show }) => getInteractionTime(show),
    interaction_answer: ({ show }) => getInteractionAnswer(show),
    interaction_player_answers: ({ show }) => getInteractionPlayerAnswers(show),
    interaction_player_answer_latest: ({ show }) => getInteractionPlayerAnswerLatest(show),
    interaction_leaderboard: ({ show }) => getInteractionLeaderboard(show)
}

// placeholder values
const scriptureDynamicValues = {
    scripture_text: () => "In the beginning...",
    scripture_book: () => "Genesis",
    scripture_book_abbr: () => "Gen",
    scripture_chapter: () => "1",
    scripture_verses: () => "1-3",
    scripture_reference: () => "Genesis 1:1-3", // current slide only
    scripture_reference_full: () => "Genesis 1:1-10", // across all slides
    scripture_reference_last: () => "Last slide only", // full reference, only on last slide
    scripture_name: () => "King James Version", // version
    // scripture_name_abbr: () => "KJV",
    // chapter_verses, book_chapters
    // add number for collections scripture1_

    // not replaced directly, but the style is used:
    scripture_number: () => "1",
    scripture_red_jesus: () => "Words",
    scripture_undertitle: () => "Title"
}

function getOffsetDate(offset = 0, unit: "date" | "month" | "year" | "hours" | "minutes" | "seconds" = "date") {
    const d = new Date()
    if (!offset) return d
    if (unit === "month") d.setMonth(d.getMonth() + offset)
    else if (unit === "year") d.setFullYear(d.getFullYear() + offset)
    else if (unit === "hours") d.setHours(d.getHours() + offset)
    else if (unit === "minutes") d.setMinutes(d.getMinutes() + offset)
    else if (unit === "seconds") d.setSeconds(d.getSeconds() + offset)
    else d.setDate(d.getDate() + offset)
    return d
}

function getRefSlide(ref: any[], index: number, offset: number, parent: boolean = false) {
    let idx = index + offset
    while (offset !== 0 && idx >= 0 && idx < ref.length && ref[idx] && ref[idx].data?.disabled) {
        idx += offset
    }
    if (parent) idx = ref[idx]?.parent?.layoutIndex ?? idx
    return ref[idx] || null
}

function isGroupSlidesDisabled(ref: any[], index: number) {
    const slideRef = ref[index]
    const groupSlideCount = 1 + (slideRef?.children?.length || 0)
    return Array(groupSlideCount)
        .fill(null)
        .every((_, i) => ref?.[index + i]?.data?.disabled)
}

export function getGroupText({ outSlide, show, ref, slideIndex }, groupOffset: number = 0) {
    if (!show) return ""

    // fallback to current slide text if scripture
    if (outSlide?.id === "temp") return getSlideText({ outSlide, show, ref, slideIndex }, groupOffset)

    const outIndex = outSlide?.index ?? slideIndex
    const parentIndex = ref?.[outIndex]?.parent?.layoutIndex ?? outIndex

    // remove all children slides, and any disabled groups (except for the outputted one)
    ref = clone(ref).filter((a, i) => (i === parentIndex ? true : a.type === "parent" ? !isGroupSlidesDisabled(ref, i) : false))

    const newParentIndex = ref.findIndex((a) => a.layoutIndex === parentIndex)
    const newLayoutRef = ref?.[newParentIndex + groupOffset]
    const newSlideId = newLayoutRef?.id
    if (!newSlideId) return ""

    const slideData = show.slides[newSlideId]
    const groupSlides = [newSlideId, ...(slideData?.children || [])]

    let slidesText: string[] = []
    groupSlides.forEach((slideId) => {
        const slide = show.slides?.[slideId]
        let slideItemLines = getTextLines(slide, true)

        // correct order
        slideItemLines = clone(slideItemLines)
        slideItemLines.reverse()

        slidesText.push(slideItemLines.join("<br>"))
    })

    // remove any trailing <br> tags and whitespace
    const mergedText = slidesText
        .join("<br>")
        .trim()
        .replace(/(<br\s*\/?>\s*)+$/i, "")

    // return [text, ...slidesText]
    return mergedText
}

function getSlideText({ outSlide, show, ref, slideIndex }, offset: number = 0) {
    let slideItemLines: string[] = []
    if (outSlide?.id === "temp") {
        if (slideIndex < 0) slideItemLines = getTextLines({ items: outSlide?.previousSlides?.[0] }, true)
        else if (slideIndex > 0) slideItemLines = getTextLines({ items: outSlide?.nextSlides?.[0] }, true)
        else slideItemLines = getTextLines({ items: outSlide?.tempItems }, true)
    } else {
        const slideRef = getRefSlide(ref, slideIndex, offset)
        const slide = show?.slides?.[slideRef?.id]
        slideItemLines = getTextLines(slide, true)
    }

    // correct order
    slideItemLines = clone(slideItemLines)
    slideItemLines.reverse()

    // return all items first, then each individual to make it work with the #index system
    return [slideItemLines.join("<br><br>"), ...slideItemLines]
}

function getNextSlideTimeLeft() {
    if (isOutputWindow()) return requestDynamicValue("slide_change_time")

    let timeLeft: number | null = null

    // active show timeline
    const showTimeline = getActiveTimelinePlayback("show")
    if (showTimeline) {
        const nextSlideTime = showTimeline.getNextActionTime("slide")
        if (nextSlideTime !== null) {
            timeLeft = Math.max(0, Math.ceil((nextSlideTime - showTimeline.currentTime) / 1000))
        }
    }

    // next slide timer on the first active output
    const outputId = getFirstActiveOutput()?.id || ""
    const timer = get(slideTimers)[outputId]
    if (timer?.timer && timer?.max) {
        const timerLeft = Math.max(0, Math.ceil(timer.max - timer.time))
        timeLeft = timeLeft === null ? timerLeft : Math.min(timeLeft, timerLeft)
    }

    return timeLeft === null ? "" : timeLeft.toString()
}

export function getVariableNameId(name: string) {
    if (typeof name !== "string") return ""
    return name.toLowerCase().trim().replaceAll(" ", "_")
}

export function createCSSVariables(variableUpdater = get(variables), _dynamicUpdaters: any = null, type: "default" | "stage" = "default", _updateTrigger: any = null) {
    // add all number variables
    const numberVariables = Object.values(variableUpdater || {}).filter((a) => a && (a.type === "number" || a.type === "random_number" || (a.type === "text" && a.text?.includes("{"))))
    let css = numberVariables.reduce((css, v) => (css += `--variable-${getVariableNameId(v.name)}: ${v.type === "text" ? getDynamicValue(v.text || "", type) : (v.number ?? (v.default || 0))};`), "")

    // add color dynamic values
    css += `--slide-group-color: ${getDynamicValue("slide_group_color", type)};`
    css += `--slide-group-next-color: ${getDynamicValue("slide_group_next_color", type)};`
    // css += `--slide-group-color-next: ${getDynamicValue("slide_group_color+1", type)};`
    css += `--slide-group-upcoming-color: ${getDynamicValue("slide_group_upcoming_color", type)};`

    return css
}

// PROJECT SECTION DATA

function getActiveProjectSection(data: any = {}, offset = 0): ProjectShowRef | null {
    const project = get(projects)[get(activeProject) || ""]
    if (!project?.shows) return null

    const sections = project.shows.filter((a) => a?.type === "section")
    if (!sections.length) return null

    const hasTime = project.shows.find((a) => a?.data?.time)
    if (!hasTime) {
        // get active outputted if any
        const showId = data.outSlide?.id
        let showIndex = project.shows.findIndex((a, i) => a && a.id === showId && (data.outSlide?.projectIndex === undefined || i === data.outSlide.projectIndex))
        if (showIndex < 0) showIndex = project.shows.findIndex((a) => a && a.id === showId)

        const activeSectionIndex = sections.findLastIndex((a) => {
            const i = project.shows.indexOf(a)
            return i <= showIndex
        })
        const targetIndex = (activeSectionIndex >= 0 ? activeSectionIndex : 0) + offset
        return sections[targetIndex] || null
    }

    const active = getClosestProjectSectionByTime()
    const activeSection = project.shows.find((a) => a && a.id === active?.closestPassedId) || sections[0]
    const activeSectionIndex = sections.indexOf(activeSection)
    const targetIndex = activeSectionIndex + offset
    return sections[targetIndex] || null
}

function getClosestProjectSectionByTime() {
    const project = get(projects)[get(activeProject) || ""]
    if (!project?.shows) return null

    let closestPassedTime = 0
    let closestUpcommingTime = 0
    let closestPassedId = ""
    let closestUpcommingId = ""
    project.shows.forEach((a) => {
        const time = a?.data?.time
        if (!time || a?.type !== "section") return

        const timeUntil = getTimeUntilClock(time)
        if (timeUntil < 0 && (!closestPassedTime || timeUntil > closestPassedTime)) {
            closestPassedTime = timeUntil
            closestPassedId = a.id
        }
        if (timeUntil > 0 && (!closestUpcommingTime || timeUntil < closestUpcommingTime)) {
            closestUpcommingTime = timeUntil
            closestUpcommingId = a.id
        }
    })

    return { closestPassedId, closestUpcommingId }
}

// EXIF

function getExifData(backgroundPath: string, key: string, parent: string = "exif"): string {
    if (!backgroundPath.endsWith(".jpg") && !backgroundPath.endsWith(".jpeg") && !backgroundPath.endsWith(".tiff") && !backgroundPath.endsWith(".cr2") && !backgroundPath.endsWith(".nef")) return ""

    const exif = getExif(backgroundPath)
    if (!exif) return ""

    const value = exif[parent]?.[key]
    if (!value) return ""

    if (typeof value === "number") return value.toFixed(2).replace(".00", "")
    return value.toString()
}

const exifCache: Map<string, ExifData> = new Map()
function getExif(path: string) {
    if (exifCache.has(path)) return exifCache.get(path)!

    requestMain(Main.READ_EXIF, { id: path }, (data) => {
        if (!data?.exif) return
        exifCache.set(path, data.exif)
    })

    return null
}

// STREAMING

function getFirstStreamedOutput() {
    const outputStores = isOutputWindow() ? get(allOutputs) : get(outputs)
    return keysToID(outputStores).find((o) => (o.rtmp && o.rtmpData?.streaming) || (o.webrtc && o.webrtcData?.streaming)) || null
}

function getStreamDuration() {
    const out = getFirstStreamedOutput()
    return formatElapsed((out?.rtmp ? out.rtmpData?.startedAt : out?.webrtcData?.startedAt) || 0)
}

function getRecordingDuration() {
    const rec = get(activeRecording)
    const first: any = rec?.outputs ? Object.values(rec.outputs)[0] : null
    return formatElapsed(first ? first.startedAt || rec?.startedAt || 0 : 0)
}

function formatElapsed(startedAt: number) {
    return joinTime(secondsToTime(startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0))
}

// AUDIO METADATA

function getMetadata(audioPath: string) {
    return get(audioData)[audioPath]?.metadata || {}
}

// artist is set from music-metadata's getArtist() in the main process
function getArtist(metadata: ICommonTagsResult) {
    if (!metadata) return ""
    return metadata.artist || metadata.albumArtist || metadata.originalArtist || ""
}

// INTERACTION

function getInteractionId(show: Show | null): string | null {
    if (!show) return null

    let interactionId = show?.reference?.data?.id

    // get any active ones
    if (!interactionId) interactionId = get(activeInteractions)[0]

    return interactionId || null
}

function _getInteraction(show: Show | null) {
    const interactionId = getInteractionId(show)
    if (!interactionId) return null

    return getInteraction(interactionId) || null
}

function getInteractionPlayers(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    return interaction
        .getClients()
        .map((p) => p.name)
        .join(", ")
}

function getInteractionPlayersCount(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    return String(interaction.getClientsCount())
}

function getInteractionQuestion(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    const questions = interaction.getQuestion()
    return [questions.join("<br>"), ...questions]
}

function getInteractionInputOptions(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    const options = interaction.getInputOptions()
    return [options.join("<br>"), ...options]
}

function getInteractionTime(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    return interaction.getTime()
}

function getInteractionAnswer(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    return interaction.getAnswer()
}

function getInteractionPlayerAnswers(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    const answers = interaction.getPlayerAnswers()
    return [answers.join(", "), ...answers]
}

function getInteractionPlayerAnswerLatest(show: Show | null) {
    const interaction = _getInteraction(show)
    if (!interaction) return ""

    return interaction.getPlayerAnswerLatest()
}

function getInteractionLeaderboard(show: Show | null) {
    const interaction = _getInteraction(show)
    if (interaction) {
        const leaderboard = interaction.getLeaderboard()
        return [leaderboard.join("<br>"), ...leaderboard]
    }

    // fallback to previous leaderboard when closed
    const interactionId = getInteractionId(show)
    const savedInteraction = interactionId ? get(interactions)[interactionId] : null
    const lastHistory = savedInteraction?.history?.at(-1)
    if (lastHistory?.leaderboard) {
        const leaderboard = lastHistory.leaderboard.map((c: any) => `${c.name}: ${c.score}`)
        return [leaderboard.join("<br>"), ...leaderboard]
    }

    return ""
}

function getInteractionOptionPercentages(show: Show | null) {
    const interaction = _getInteraction(show)
    if (interaction) {
        const percentages = interaction.getOptionPercentages()
        return percentages.length > 0 ? percentages : ""
    }

    // fallback to previous option percentages when closed
    const interactionId = getInteractionId(show)
    const savedInteraction = interactionId ? get(interactions)[interactionId] : null
    const lastHistory = savedInteraction?.history?.at(-1)
    if (lastHistory?.inputs && savedInteraction?.inputs) {
        const inputIndex = lastHistory.inputs.length - 1
        const input = savedInteraction.inputs[inputIndex]
        const historyInput = lastHistory.inputs[inputIndex]
        if (input && input.type === "multi_choice" && input.options && historyInput?.answers) {
            const totalAnswers = historyInput.answers.length
            const percentages = input.options.map((o: any) => {
                if (totalAnswers === 0) return "0%"
                const chosenCount = historyInput.answers.filter((ans: any) => {
                    if (!ans || ans.value === undefined) return false
                    const clientValues = Array.isArray(ans.value) ? ans.value : [ans.value]
                    return clientValues.includes(o.value)
                }).length
                const percent = Math.round((chosenCount / totalAnswers) * 100)
                return `${percent}%`
            })
            return [percentages.join("<br>"), ...percentages]
        }
    }

    return ""
}
