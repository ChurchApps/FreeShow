import { get } from "svelte/store"
import type { OutSlide } from "../../../types/Show"
import { clearAudio } from "../../audio/audioFading"
import { AudioPlayer } from "../../audio/audioPlayer"
import { activeEdit, activePage, activePopup, activeStage, contextActive, customMessageCredits, drawSettings, focusMode, outLocked, outputCache, outputs, outputSlideCache, overlays, overlayTimers, playingAudio, playingMetronome, playingVideos, selected, slideTimers, topContextActive } from "../../stores"
import { customActionActivation } from "../actions/actions"
import { startMetronome } from "../drawer/audio/metronome"
import { clone } from "../helpers/array"
import { clearOverlayTimer, getAllActiveOutputIds, getAllActiveOutputs, isOutCleared, setOutput } from "../helpers/output"
import { _show } from "../helpers/shows"
import { VideoPlayer } from "../media/video/videoPlayer"
import { getActiveTimelinePlayback } from "../timeline/TimelinePlayback"

export function clearAll(button = false) {
    if (get(outLocked)) return
    if (!button && (get(activePopup) || (get(selected).id && get(selected).id !== "scripture") || (get(activePage) === "edit" && get(activeEdit).items.length) || get(activeStage).items.length || get(contextActive) || get(topContextActive))) return

    // reset slide cache on Escape
    outputSlideCache.set({})

    const audioCleared = !Object.keys(get(playingAudio)).length && !get(playingMetronome)
    const videoCleared = !get(playingVideos).length
    const allCleared = isOutCleared(null) && audioCleared && videoCleared
    if (allCleared) return

    storeCache()

    getActiveTimelinePlayback()?.stop()

    const keepLastSlide = get(focusMode)
    clearBackground()
    clearSlide(!keepLastSlide)
    clearOverlays()
    clearAudio("", { clearPlaylist: true, commonClear: true })
    clearTimers()
    get(playingVideos).forEach((v) => VideoPlayer.stop(v.path))
}

function storeCache() {
    if (!get(outputCache)) outputCache.set({})

    const activeOutputs = getAllActiveOutputs()

    outputCache.update((a) => {
        // only store active outputs
        activeOutputs.forEach(({ id }) => {
            const out = get(outputs)[id]?.out
            if (out) a[id] = clone(out)
        })

        // audio
        a.playingAudioData = AudioPlayer.getAllPlaying().map((path) => {
            const playing = get(playingAudio)[path]
            return { path, metadata: { name: playing.name }, options: { startAt: playing.audio?.currentTime || 0 } }
        })
        a.playingMetronome = get(playingMetronome)

        return a
    })
}

export function restoreOutput() {
    if (get(outLocked) || !get(outputCache)) return

    const outputIds = getAllActiveOutputIds()

    outputs.update((a) => {
        Object.keys(get(outputCache)).forEach((id) => {
            if (id.includes("playing")) return
            // restore only selected outputs
            if (!outputIds.includes(id) || !a[id]) return
            a[id].out = get(outputCache)[id]
        })

        return a
    })

    // audio
    if (get(outputCache).playingAudioData) {
        get(outputCache).playingAudioData.forEach((data) => {
            AudioPlayer.start(data.path, data.metadata, data.options)
        })
    }
    if (get(outputCache).playingMetronome) startMetronome()

    outputCache.set(null)
}

export function clearBackground(specificOutputId = "") {
    const outputIds = specificOutputId ? [specificOutputId] : getAllActiveOutputIds()

    outputIds.forEach((outputId) => {
        setOutput("background", null, false, outputId)
    })

    customMessageCredits.set("") // unsplash
    customActionActivation("background_cleared")
}

// shouldClearAll = don't keep cached previous slide
export function clearSlide(shouldClearAll = false) {
    if (shouldClearAll) {
        outputSlideCache.set({})
    } else {
        // store position
        const slideCache: { [key: string]: OutSlide } = {}
        const activeOutputs = getAllActiveOutputs()
        activeOutputs.forEach((output) => {
            const slide = output?.out?.slide || null
            if (!slide?.id || slide.index === undefined) return

            // only store if not last slide & not in focus mode
            const layoutRef = _show(slide.id).layouts([slide.layout]).ref()[0] || []
            if (!get(focusMode) && slide.index >= layoutRef.length - 1) return

            slideCache[output.id] = slide
        })
        if (Object.keys(slideCache).length) {
            outputSlideCache.set(clone(slideCache))
        }

        // slide gets outlined if not blurred
        ;(document.activeElement as any)?.blur()
    }

    clearTimers("", false) // clear "Next slide timers"
    setOutput("slide", null)
    customActionActivation("slide_cleared")
}

export function clearOverlay(overlayId: string) {
    const activeOutputs = getAllActiveOutputs()

    activeOutputs.forEach((output) => {
        let outOverlays = output?.out?.overlays || []
        outOverlays = outOverlays.filter((id) => id !== overlayId)

        setOutput("overlays", outOverlays, false, output.id)

        // clear effects
        let outEffects: string[] = output?.out?.effects || []
        outEffects = outEffects.filter((id) => id !== overlayId)
        setOutput("effects", outEffects, false, output.id)
    })
}

export function clearOverlays(specificOutputId = "") {
    const outputIds = specificOutputId ? [specificOutputId] : getAllActiveOutputIds()

    outputIds.forEach((outputId) => {
        let outOverlays = clone(get(outputs)[outputId]?.out?.overlays || [])
        outOverlays = outOverlays.filter((id) => get(overlays)[id]?.locked)
        setOutput("overlays", outOverlays, false, outputId)

        // effects
        // let outEffects: string[] = get(outputs)[outputId]?.out?.effects || []
        setOutput("effects", [], false, outputId)
    })
}

export function clearTimers(specificOutputId = "", clearOverlayTimers = true) {
    if (specificOutputId && !get(slideTimers)[specificOutputId] && !get(outputs)[specificOutputId]?.out?.transition) return

    // clear slide timers
    setOutput("transition", null, false, specificOutputId)

    const outputIds = specificOutputId ? [specificOutputId] : getAllActiveOutputIds()

    Object.keys(get(slideTimers)).forEach((id) => {
        if (outputIds.includes(id)) get(slideTimers)[id].timer?.clear()
    })

    if (!clearOverlayTimers) return

    // clear overlay/effect timers
    outputIds.forEach((outputId) => {
        Object.values(get(overlayTimers)).forEach((a) => {
            if (a.outputId === outputId) {
                clearTimeout(a.timer)
                clearOverlayTimer(a.outputId, a.overlayId)
            }
        })
    })
}

export function clearDrawing() {
    drawSettings.update((a) => {
        if (!a.paint) return a
        a.paint.clear = true
        return a
    })
}

export function clearScene(specificOutputId = "") {
    if (get(outLocked)) return

    const outputIds = specificOutputId ? [specificOutputId] : getAllActiveOutputIds()

    outputIds.forEach((outputId) => {
        setOutput("scene", null, false, outputId)
    })

    customActionActivation("scene_cleared")
}
