import { get, Unsubscriber } from "svelte/store"
import { Main } from "../../../types/IPC/Main"
import type { TimelineAction } from "../../../types/Show"
import { sendMain } from "../../IPC/main"
import { clearAudio } from "../../audio/audioFading"
import { AudioPlayer } from "../../audio/audioPlayer"
import { activeEdit, activeShow, isTimelinePlaying, outputs, playingAudio, playingVideoState, showsCache, special, timecode } from "../../stores"
import { triggerFunction } from "../../utils/common"
import { runAction } from "../actions/actions"
import { clone } from "../helpers/array"
import { locateMediaFile } from "../helpers/media"
import { getAllActiveOutputIds, getFirstActiveOutput, resolveOutputId, setOutput } from "../helpers/output"
import { loadShows } from "../helpers/setShow"
import { _show } from "../helpers/shows"
import { VideoPlayer } from "../media/video/videoPlayer"
import { clearBackground } from "../output/clear"
import { ShowTimeline } from "./ShowTimeline"
import { SlideTimeline } from "./SlideTimeline"
import { TimelineType } from "./TimelineActions"
import { startListeningLTC, stopListeningLTC } from "./timecode"
import { getProjectShowDurations } from "./timeline"
import { tick } from "svelte"

let activePlayback: TimelinePlayback | null = null
export function getActiveTimelinePlayback(type: TimelineType | null = null) {
    const active = activePlayback
    if (type !== null && active?.type !== type) return null
    return active
}

// function getOrCreateTimeline(type: TimelineType) {
//     const active = getActiveTimelinePlayback(type)
//     if (active) return active
//     return new TimelinePlayback(type)
// }

// API ACTIONS
export async function startTimeline(type: TimelineType, showId?: string) {
    // A Show ID targets that show's active layout timeline even if a different
    // show is currently open in the UI.
    if (type === "show" && showId && showId !== get(activeShow)?.id) {
        await loadShows([showId])
        const show = get(showsCache)[showId]
        const layoutId = show?.settings?.activeLayout || ""
        const layout = show?.layouts?.[layoutId]
        if (!layout) return

        const player = new TimelinePlayback("show", { id: showId, layoutId })
        player.setActions(layout.timeline?.actions || [])
        player.setLoopState(!!layout.timeline?.loop)
        player.play()
        return
    }

    // open timeline if not already opened (temporary fix until the timeline can played without needing to be opened)
    special.update((a) => ({ ...a, timelineActive: true }))
    // wait until opened and mounted before starting
    await tick()

    // const timeline = getOrCreateTimeline(type)
    // timeline.play()

    triggerFunction(`start_${type}_timeline`)
}
export function pauseTimeline(type: TimelineType, showId?: string) {
    const timeline = getActiveTimelinePlayback(type)
    if (!timeline || (showId && timeline.getShowId() !== showId)) return
    timeline.pause()
}
export function stopTimeline(type: TimelineType, showId?: string) {
    const timeline = getActiveTimelinePlayback(type)
    if (!timeline || (showId && timeline.getShowId() !== showId)) return
    timeline.stop()
}
export function setTimelineTime(type: TimelineType, timeMs: number, showId?: string) {
    const timeline = getActiveTimelinePlayback(type)
    if (!timeline || (showId && timeline.getShowId() !== showId)) return
    timeline.setTime(timeMs)
}

const ONE_MINUTE = 60000
const MIN_DURATION = ONE_MINUTE * 5

export class TimelinePlayback {
    currentTime: number = 0 // ms
    isPlaying: boolean = false
    type: TimelineType
    private ref: { id: string; layoutId?: string; slideId?: string }

    getShowId() {
        return this.type === "show" ? this.ref.id : ""
    }

    getId() {
        return JSON.stringify(this.ref)
    }

    constructor(type: TimelineType, ref?: { id: string; layoutId?: string; slideId?: string }) {
        this.type = type

        if (ref) {
            this.ref = ref
        } else if (type === "show") {
            this.ref = { id: get(activeShow)?.id || "", layoutId: _show().get("settings.activeLayout") }
        } else if (type === "project") {
            this.ref = { id: get(activeShow)?.id || "" }
        } else if (type === "slide") {
            const showRef = _show().layouts("active").ref()[0] || []
            const slideIndex = get(activeEdit)?.slide
            const slideId = showRef[slideIndex ?? -1]?.id
            this.ref = { id: get(activeShow)?.id || "", slideId }

            // update item styles to state 0
            setTimeout(() => {
                // opening a slide timeline will reset the playing timeline because of this
                if (activePlayback && activePlayback.getId() === JSON.stringify(this.ref)) activePlayback.tick(false)
                else this.tick(false)
            })
        }

        // restore playing
        if (activePlayback && activePlayback.getId() === JSON.stringify(this.ref)) {
            return activePlayback
        }
    }

    private listenerPaused: boolean = false
    play(isListener: boolean = false) {
        this.listenerPaused = false
        if (isListener) return

        this.playingAudio = []
        this.playingVideoPaths = []

        this.lastSentFrame = -1
        this.setAsPlayer()
        isTimelinePlaying.set(true)
        this.initTimecode()

        this.isPlaying = true
        this.startLoop()
        this.startListeners()

        this.runCallbacks(this.onPlayCallbacks)
    }

    pause(isListener: boolean = false) {
        if (isListener) {
            this.listenerPaused = true
            this.checkMediaPause(this.actions)
            return
        }
        if (!this.isPlaying) return

        if (activePlayback === this) {
            isTimelinePlaying.set(false)
            if (this.type === "project") {
                sendMain(Main.TIMECODE_STOP)
                stopListeningLTC()
            }
        }

        this.isPlaying = false
        this.stopLoop()
        this.stopListeners()

        this.checkMediaPause(this.actions)

        this.runCallbacks(this.onPauseCallbacks)
    }

    stop() {
        this.lastSentFrame = -1
        if (activePlayback === this) {
            activePlayback = null
            isTimelinePlaying.set(false)
            if (this.type === "project") {
                sendMain(Main.TIMECODE_STOP)
                stopListeningLTC()
            }
        }

        this.isPlaying = false
        this.setTime(0)
        this.stopLoop()
        this.stopListeners()

        this.checkMediaStop(this.actions)

        this.runCallbacks(this.onStopCallbacks)

        if (this.type === "slide") this.tick(false)
    }

    close() {
        if (this.isPlaying) return
        this.stop()
    }

    setTime(time: number, isSeeking: boolean = false) {
        if (this.type === "slide") this.setAsPlayer()

        this.currentTime = time
        if (this.onTimeCallback) this.onTimeCallback(this.currentTime)

        if (isSeeking && !this.isPlaying) this.tick(false)
    }

    reset() {
        this.lastSentFrame = -1
        this.updateDuration()
        this.setTime(0)
        this.stop()
    }

    // ACTIONS

    private actions: TimelineAction[] = []
    setActions(actions: TimelineAction[]) {
        this.actions = actions
        this.updateDuration()
        this.resolveMediaPaths(actions)
    }

    private async resolveMediaPaths(actions: TimelineAction[]) {
        for (const action of actions) {
            if (action.data?.path && (action.type === "audio" || action.type === "video")) {
                const located = await locateMediaFile(action.data.path)
                if (located?.path) {
                    action.data.path = located.path
                }
            }
        }
    }

    private shouldLoop: boolean = false
    setLoopState(shouldLoop: boolean) {
        this.shouldLoop = shouldLoop
    }

    private showDurations: Record<string, number> = {}
    private duration: number = MIN_DURATION // s
    updateDuration() {
        // at least 5 minutes or 1 minute after last action
        const lastActionTime = this.actions.length > 0 ? Math.max(...this.actions.map((a) => a.time + (a.duration || 0) * 1000)) : 0
        let duration = Math.max(MIN_DURATION, lastActionTime + ONE_MINUTE)

        // WIP set max duration to audio length if any (and no futher actions)

        // get show durations
        if (this.type === "project") {
            this.showDurations = getProjectShowDurations(this.actions)
            Object.entries(this.showDurations).some(([showId, d]) => {
                const actionTime = this.actions.find((a) => a.type === "show" && a.data?.id === showId)?.time || 0
                const dMs = actionTime + d * 1000 + ONE_MINUTE
                if (dMs > duration) {
                    duration = Math.max(MIN_DURATION, dMs)
                    return true
                }
                return false
            })
        }

        this.duration = duration
        for (const callback of this.onDurationCallbacks) callback(this.duration)
    }

    private setAsPlayer() {
        if (activePlayback && activePlayback === this) return

        activePlayback?.stop()
        activePlayback = this
    }

    // LOOP

    private animationFrameId: number | null = null
    private lastTime: number = 0
    private previousTickTime: number = 0
    private startLoop() {
        this.lastTime = performance.now()
        this.previousTickTime = this.currentTime
        this.stopLoop()
        this.next()
    }

    private next() {
        this.animationFrameId = requestAnimationFrame(() => this.loop())
    }

    private stopLoop() {
        if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId)
        this.animationFrameId = null
    }

    private receiveTime: boolean = false
    private loop() {
        if (!this.isPlaying) {
            this.stopLoop()
            return
        }

        if (this.type === "project") this.offset = get(timecode).offset || 0
        this.receiveTime = this.type === "project" && get(timecode)?.type === "receive"

        this.tick()
        this.next()
    }

    // TICK

    // time in ms
    private offset: number = 0
    private getTimeWithOffset(time: number) {
        return time + this.offset
    }

    private lastSlideTrigger = ""
    private tick(updateTime: boolean = true) {
        if (this.listenerPaused) return

        if (!this.receiveTime) {
            const now = performance.now()
            const delta = now - this.lastTime
            this.lastTime = now

            if (updateTime) this.currentTime += delta
        }

        const previousTime = this.previousTickTime
        this.previousTickTime = this.currentTime

        this.hasPlayed = []

        // run actions
        for (const action of this.actions) {
            if (action.type === "audio") {
                this.checkAudio(action)
                continue
            }

            if (action.type === "video") {
                this.checkVideo(action)
                continue
            }

            if (action.type === "show") {
                this.checkShow(action, previousTime)
                continue
            }

            if (action.type === "style") continue

            const shouldPlay = action.time >= this.getTimeWithOffset(previousTime) && action.time < this.getTimeWithOffset(this.currentTime)
            if (shouldPlay) {
                this.playAction(action, this.ref)
            }
        }

        this.playClosestSlide(this.actions)
        this.styleActions(this.actions)

        // loop back when reached last action
        if (this.isPlaying && this.shouldLoop) {
            const lastActionTime = this.actions.length > 0 ? Math.max(...this.actions.map((a) => a.time + (a.duration || 0) * 1000)) : 0
            if (this.getTimeWithOffset(this.currentTime) >= lastActionTime) {
                this.currentTime = 0

                this.sendTimecode()
                if (this.onTimeCallback) this.onTimeCallback(this.currentTime)
                return
            }
        }

        // check end
        if (this.currentTime >= this.duration) {
            this.currentTime = this.duration
            this.pause()
        }

        this.sendTimecode()
        if (this.onTimeCallback) this.onTimeCallback(this.currentTime)
    }

    private previousSlide: { id?: string; index?: number; line?: number } = {}
    private playAction(action: TimelineAction, ref: typeof this.ref) {
        if (action.type === "action") {
            runAction({ id: action.id, ...action.data }, { source: "timeline" })
        } else if (action.type === "slide") {
            this.previousSlide = action.data
            ShowTimeline.playSlide(action.data, ref)

            const triggerId = `${action.data.id}-${action.data.index}-${action.data.line || 0}`
            this.lastSlideTrigger = triggerId
        } else {
            console.log("Unknown Timeline Action:", action)
        }
    }

    private playingAudio: string[] = []
    private playingVideoPaths: string[] = []
    private hasPlayed: string[] = []
    private checkAudio(action: TimelineAction) {
        const path = action.data?.path
        if (!path || this.hasPlayed.includes(path)) return
        this.hasPlayed.push(path)

        const audioStart = action.time
        const audioEnd = action.time + (action.duration || 0) * 1000
        const shouldPlay = this.getTimeWithOffset(this.currentTime) >= audioStart && this.getTimeWithOffset(this.currentTime) < audioEnd
        let playing = get(playingAudio)[path]

        if (!shouldPlay) {
            if (playing) AudioPlayer.stop(path)
            return
        }

        const hasBeenPlaying = this.playingAudio.includes(path)
        if (!playing) {
            // was playing, but has been cleared
            if (hasBeenPlaying) return

            AudioPlayer.start(path, { name: "" }, { pauseIfPlaying: false, playMultiple: true })
            playing = get(playingAudio)[path]
        } else if (playing.paused) {
            AudioPlayer.play(path)
        }

        if (!hasBeenPlaying) this.playingAudio.push(path)
        if (!playing?.audio) return

        // seek to correct position (with tolerance)
        const tolerance = 50 // ms // 20 is too low
        const seekPos = (this.getTimeWithOffset(this.currentTime) - audioStart) / 1000
        const currentAudioTime = playing.audio.currentTime || 0
        const diff = Math.abs(currentAudioTime - seekPos) * 1000
        if (diff > tolerance) AudioPlayer.setTime(path, seekPos)
    }

    private checkVideo(action: TimelineAction) {
        const path = action.data?.path
        if (!path) return

        const videoStart = action.time
        const videoEnd = action.time + (action.duration || 0) * 1000
        const shouldPlay = this.getTimeWithOffset(this.currentTime) >= videoStart && this.getTimeWithOffset(this.currentTime) < videoEnd
        const outputIds = this.getVideoOutputIds(action)

        outputIds.forEach((outputId) => {
            const key = `${path}_${outputId}`
            if (this.hasPlayed.includes(key)) return
            this.hasPlayed.push(key)

            const currentBackground = get(outputs)[outputId]?.out?.background
            const hasBeenPlaying = this.playingVideoPaths.includes(key)

            if (!shouldPlay) {
                if (currentBackground?.path === path) clearBackground(outputId)
                const idx = this.playingVideoPaths.indexOf(key)
                if (idx > -1) this.playingVideoPaths.splice(idx, 1)
                return
            }

            if (currentBackground?.path !== path) {
                if (hasBeenPlaying) return // was playing but cleared manually
                setOutput("background", { name: action.name, path, type: "video" }, false, outputId)
            }

            const videoData = get(playingVideoState)[key]
            if (!videoData || (videoData.type && videoData.type !== "background")) return

            // play the video if paused and timeline is playing
            if (videoData.paused && this.isPlaying) VideoPlayer.play(path, outputId)

            // seek to correct position (with tolerance)
            const seekPos = (this.getTimeWithOffset(this.currentTime) - videoStart) / 1000
            const diff = Math.abs(videoData.currentTime - seekPos)
            const tolerance = this.isPlaying ? 0.5 : 0.05 // seconds
            if (diff > tolerance) VideoPlayer.seekTo(path, outputId, seekPos)

            if (!hasBeenPlaying) this.playingVideoPaths.push(key)
        })
    }

    private getVideoOutputIds(action: TimelineAction) {
        const targetOutputId = action.data?.outputId
        if (targetOutputId) {
            const outputId = resolveOutputId(targetOutputId)
            return outputId ? [outputId] : []
        }
        return getAllActiveOutputIds()
    }

    // check if any audio/video is playing and pause it
    private checkMediaPause(actions: TimelineAction[]) {
        for (const action of actions) {
            if (action.type === "audio") {
                const a = action.data
                if (a && a.path && get(playingAudio)[a.path] && !get(playingAudio)[a.path].paused) {
                    AudioPlayer.pause(a.path)
                }
            }

            if (action.type === "video") {
                const a = action.data
                if (a && a.path) {
                    const activeOutputIds = this.getVideoOutputIds(action)
                    activeOutputIds.forEach((outputId) => {
                        const currentBackground = get(outputs)[outputId]?.out?.background
                        if (a.path && currentBackground?.path === a.path) {
                            // if (!videoData.paused) ...
                            VideoPlayer.pause(a.path, outputId)
                        }
                    })
                }
            }

            if (action.type === "show") {
                const data = this.getShowLayoutFromRef(action.data)
                const showTimelineActions = data?.layout?.timeline?.actions || []
                if (showTimelineActions.length) this.checkMediaPause(showTimelineActions)
            }
        }
    }

    // check if any audio/video is playing and stop it
    private checkMediaStop(actions: TimelineAction[]) {
        for (const action of actions) {
            if (action.type === "audio") {
                const a = action.data
                if (a && a.path && get(playingAudio)[a.path]) {
                    clearAudio(a.path)
                }
            }

            if (action.type === "video") {
                const a = action.data
                if (a && a.path) {
                    const activeOutputIds = this.getVideoOutputIds(action)
                    activeOutputIds.forEach((outputId) => {
                        const currentBackground = get(outputs)[outputId]?.out?.background
                        if (currentBackground?.path === a.path) {
                            clearBackground(outputId)
                        }
                    })
                }
            }

            if (action.type === "show") {
                const data = this.getShowLayoutFromRef(action.data)
                const showTimelineActions = data?.layout?.timeline?.actions || []
                if (showTimelineActions.length) this.checkMediaStop(showTimelineActions)
            }
        }
    }

    private isLoaded: string[] = []
    private getShowLayoutFromRef(ref: { id?: string; layoutId?: string }) {
        const showId = ref.id
        if (!showId) return null

        const show = get(showsCache)[showId]
        if (!show) {
            if (this.isLoaded.includes(showId)) return null

            this.isLoaded.push(showId)
            loadShows([showId])
            return null
        }

        const layoutId = ref.layoutId || show.settings?.activeLayout || ""
        const layout = show.layouts?.[layoutId]
        if (!layout) return null

        return { layout: clone(layout), ref: { id: showId, layoutId } }
    }

    private checkShow(action: TimelineAction, previousTime: number) {
        const data = this.getShowLayoutFromRef(action.data)
        if (!data?.layout) return

        const timeline = data.layout.timeline

        // if show does not have any timeline actions, just start the first slide instead
        if (!timeline?.actions?.length) {
            const shouldPlay = action.time >= this.getTimeWithOffset(previousTime) && action.time < this.getTimeWithOffset(this.currentTime)
            if (!shouldPlay) return

            // start first slide
            const firstSlideId = data.layout.slides?.[0]?.id
            if (!firstSlideId) return

            ShowTimeline.playSlide({ id: firstSlideId, index: 0 }, data.ref)
            return
        }

        const showStart = action.time

        // update times to match new timeline position
        const showTimelineActions = timeline.actions.map((a) => ({ ...a, time: a.time + showStart }))

        for (const action of showTimelineActions) {
            if (action.type === "audio") {
                this.checkAudio(action)
                continue
            }

            if (action.type === "video") {
                this.checkVideo(action)
                continue
            }

            const shouldPlay = action.time >= this.getTimeWithOffset(previousTime) && action.time < this.getTimeWithOffset(this.currentTime)
            if (shouldPlay) {
                this.playAction(action, data.ref)
            }
        }

        this.playClosestSlide(showTimelineActions)
    }

    // play the closest slide with less time than current time
    private slideCount = 0
    private playClosestSlide(actions: TimelineAction[]) {
        // throttle as this does not need to be as precise
        this.slideCount++
        if (this.slideCount < 10) return
        this.slideCount = 0

        const slideActions = actions.filter((a) => a.type === "slide")
        if (!slideActions.length) return

        // const now = this.getTimeWithOffset(this.currentTime) + 50 // add small offset to not interfere with exact timing of actions
        // const closestSlide = slideActions.reduce((prev, curr) => (curr.time > (prev?.time ?? -1) && curr.time <= now ? curr : prev), null as TimelineAction | null)
        // add small offset to not interfere with exact timing of actions
        const closestSlide = this.getPreviousAction(slideActions, 50)
        if (!closestSlide) return

        const lastAction = slideActions.reduce((prev, curr) => (curr.time > (prev?.time || 0) ? curr : prev), null as TimelineAction | null)
        const isLastAction = lastAction?.id === closestSlide.id
        if (isLastAction) return

        const triggerId = `${closestSlide.data.id}-${closestSlide.data.index}-${closestSlide.data.line || 0}`
        if (this.lastSlideTrigger === triggerId) return

        this.playAction(closestSlide, this.ref)
    }

    private styleActions(actions: TimelineAction[]) {
        const itemStyleActions = actions.filter((a) => a.type === "style")
        if (!itemStyleActions.length) return

        // group by style key & indexes
        const groupedActions = new Map<string, TimelineAction[]>()
        for (const action of itemStyleActions) {
            const key = action.data?.key
            if (!key) continue

            const indexes = action.data?.indexes ? action.data.indexes.join(",") : ""
            const groupKey = `${key}-${indexes}`

            if (!groupedActions.has(groupKey)) groupedActions.set(groupKey, [])
            groupedActions.get(groupKey)?.push(action)
        }

        const currentTime = this.getTimeWithOffset(this.currentTime)
        groupedActions.forEach((actions, _key) => {
            const previous = this.getPreviousAction(actions)
            const next = this.getNextAction(actions)
            const value = SlideTimeline.interpolateValue(previous, next, currentTime)
            if (value === null) return

            SlideTimeline.triggerAction((previous || next)!, value, this.ref)
        })
    }

    private getPreviousAction(actions: TimelineAction[], offset: number = 0) {
        const now = this.getTimeWithOffset(this.currentTime) + offset
        return actions.reduce((prev, curr) => (curr.time > (prev?.time ?? -1) && curr.time <= now ? curr : prev), null as TimelineAction | null)
    }

    private getNextAction(actions: TimelineAction[]) {
        const now = this.getTimeWithOffset(this.currentTime)
        return actions.reduce((next, curr) => (curr.time > now && (next === null || curr.time < next.time) ? curr : next), null as TimelineAction | null)
    }

    // TIMECODE

    private initTimecode() {
        if (this.type !== "project") return

        const type = get(timecode).type || "send"
        const mode = get(timecode).mode || "LTC"
        let shouldSend = true
        if (type === "send" && mode === "LTC" && !get(timecode).audioOutput) shouldSend = false
        else if (type === "receive" && mode === "LTC" && !get(timecode).audioInput) shouldSend = false
        else if (type === "send" && mode === "MTC" && !get(timecode).midiOutput) shouldSend = false
        else if (type === "receive" && mode === "MTC" && !get(timecode).midiInput) shouldSend = false

        const framerate = get(timecode).framerate || 25
        const data = { midiInput: get(timecode).midiInput || "", midiOutput: get(timecode).midiOutput || "" }
        if (shouldSend) sendMain(Main.TIMECODE_START, { type, mode, framerate, data })

        if (type === "receive" && mode === "LTC") {
            this.setTime(0)
            startListeningLTC()
        }
    }

    private lastSentFrame: number = -1
    private sendTimecode() {
        if (this.type !== "project") return

        const type = get(timecode).type || "send"
        const mode = get(timecode).mode || "LTC"
        if (type === "send" && mode === "LTC" && !get(timecode).audioOutput) return
        if (type === "send" && mode === "MTC" && !get(timecode).midiOutput) return

        // limit to framerate
        const framerate = get(timecode).framerate || 25
        const frameDuration = 1000 / framerate
        const currentFrame = Math.floor(this.currentTime / frameDuration)

        if (currentFrame === this.lastSentFrame) return
        this.lastSentFrame = currentFrame

        sendMain(Main.TIMECODE_VALUE, this.currentTime)
    }

    // LISTEN

    private outputsUnsubscriber: Unsubscriber | null = null
    private startListeners() {
        if (this.type === "show") {
            let firstOutputId = getFirstActiveOutput()?.id || ""
            if (!firstOutputId) return

            let skippedFirst = false
            this.outputsUnsubscriber = outputs.subscribe((a) => {
                if (!skippedFirst) {
                    skippedFirst = true
                    return
                }
                if (ShowTimeline.isRecording()) return

                let outSlide = a[firstOutputId]?.out?.slide
                if (!outSlide || outSlide.id !== this.ref?.id || outSlide.layout !== this.ref?.layoutId || outSlide.index === undefined) return

                const layoutRef = _show(outSlide.id).layouts([outSlide.layout]).ref()[0] || []
                let layoutSlide = layoutRef[outSlide.index]
                if (!layoutSlide) return
                if (this.previousSlide.id === layoutSlide.id && this.previousSlide.index === outSlide.index && (this.previousSlide.line || 0) === (outSlide.line || 0)) return

                const slideActions = this.actions.filter((a) => a.type === "slide")

                // find next matching
                if (
                    slideActions.some((action) => {
                        if (action.time >= this.currentTime && action.data.id === layoutSlide.id && action.data.index === outSlide.index && (action.data.line || 0) === (outSlide.line || 0)) {
                            this.setTime(action.time)
                            return true
                        }
                        return false
                    })
                )
                    return

                // find any matching
                slideActions.some((action) => {
                    if (action.data.id === layoutSlide.id && action.data.index === outSlide.index && (action.data.line || 0) === (outSlide.line || 0)) {
                        this.setTime(action.time)
                        return true
                    }
                    return false
                })
            })
        }
    }
    private stopListeners() {
        if (this.outputsUnsubscriber) {
            this.outputsUnsubscriber()
            this.outputsUnsubscriber = null
        }
    }

    // EVENTS

    private runCallbacks(callbacks: (() => void)[]) {
        for (const callback of callbacks) callback()
    }

    private onPlayCallbacks: (() => void)[] = []
    onPlay(callback: () => void) {
        this.onPlayCallbacks.push(callback)
    }

    private onPauseCallbacks: (() => void)[] = []
    onPause(callback: () => void) {
        this.onPauseCallbacks.push(callback)
    }

    private onStopCallbacks: (() => void)[] = []
    onStop(callback: () => void) {
        this.onStopCallbacks.push(callback)
    }

    private onDurationCallbacks: ((duration: number) => void)[] = []
    onDuration(callback: (duration: number) => void) {
        this.onDurationCallbacks.push(callback)
    }

    private onTimeCallback: ((time: number) => void) | null = null
    onTime(callback: (time: number) => void) {
        if (this.onTimeCallback) console.error("Only one time callback allowed!")
        this.onTimeCallback = callback
    }
}
