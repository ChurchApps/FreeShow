// plays the audio part of any given video element, and syncs the visible video to this

import { get } from "svelte/store"
import { Main } from "../../../../types/IPC/Main"
import { AudioAnalyser } from "../../../audio/audioAnalyser"
import { fadeinAllPlayingAudio, fadeoutAllPlayingAudio } from "../../../audio/audioFading"
import { requestMain } from "../../../IPC/main"
import { activeProject, isOptimizedMode, media, outputs, playerVideos, playingVideos, playingVideoState, projects, special, styles, transitionData } from "../../../stores"
import { playFolder } from "../../../utils/shortcuts"
import { customActionActivation } from "../../actions/actions"
import { getVimeoData, getYouTubeData } from "../../drawer/player/playerHelper"
import { clone } from "../../helpers/array"
import { downloadOnlineMedia, encodeFilePath, getExtension, getMediaType, locateMediaFile } from "../../helpers/media"
import { defaultLayers, getAllOutputs } from "../../helpers/output"
import { checkNextAfterMedia } from "../../helpers/showActions"
import { clearBackground } from "../../output/clear"
import { TimeInterpolator } from "./videoTime"

type VideoOptions = {
    isOnline?: boolean // youtube / vimeo
    paused?: boolean
    muted?: boolean
    loop?: boolean
    volume?: number
    speed?: number | string
    startAt?: number
    fromTime?: number
    toTime?: number
    type?: "background" | "item"
    hasActiveBg?: boolean
}
// online videos
type VirtualAudioElement = {
    currentTime: number
    timeTick: TimeInterpolator
    duration: number
    isLive?: boolean
    liveStartedAt?: number
    paused: boolean
    loop: boolean
    muted: boolean
}
export type VideoAudioData = {
    path: string
    audio: HTMLAudioElement | VirtualAudioElement
    crossfadeAudio?: HTMLAudioElement
    isSwapping?: boolean
    linkedOutputIds: string[]
    type?: "background" | "item"
    isOnline?: boolean
    replayGainMultiplier?: number
    softLoop?: number
    loop?: boolean
    fromTime?: number
    toTime?: number
    volume?: number
    speed?: number | string
}

export type PlayingVideoState = {
    currentTime: number
    /** when currentTime was read, in epoch ms */
    at?: number
    duration: number
    isLive?: boolean
    paused: boolean
    loop: boolean
    muted: boolean
    softLoop?: number
    softLoopOpacity?: number
    type?: "background" | "item"
    isFadingOut?: boolean
}

export class VideoPlayer {
    private static replayGainCache: Map<string, number> = new Map()

    private static isStarting = new Set<string>()
    private static isCancelled = new Set<string>()

    static async start(id: string, options: VideoOptions = {}, linkedOutputIds?: string[]): Promise<boolean> {
        if (!id) return false

        if (this.isStarting.has(id)) return true
        this.isStarting.add(id)
        this.removeCancelled(id, linkedOutputIds?.[0])

        // stop fading out if playing again
        if (this.isFadingOutKey(id, linkedOutputIds?.[0])) {
            this.removeFadingOut(id, linkedOutputIds?.[0])
            this.updateVolume(id)
        }

        const isVideo = options.isOnline || getMediaType(getExtension(id)) === "video"
        if (!isVideo) {
            this.isStarting.delete(id)
            return false
        }

        let audioPath = id
        if (!options.isOnline) {
            if (audioPath.startsWith("http")) {
                audioPath = (await downloadOnlineMedia(audioPath)) || audioPath
            } else {
                const located = await locateMediaFile(audioPath)
                if (!located) {
                    this.isStarting.delete(id)
                    return false
                }

                audioPath = located.path
            }
        }

        if (this.isCancelledKey(id, linkedOutputIds?.[0])) {
            this.isStarting.delete(id)
            return false
        }

        // check if already playing
        const existingPlaying = this.getPlayingExact(id, linkedOutputIds)
        if (existingPlaying) {
            if (options.paused) this.pause(id, linkedOutputIds?.[0])
            else this.play(id, linkedOutputIds?.[0])

            this.isStarting.delete(id)
            return true
        }

        const audio = await this.createAudio(audioPath, id, linkedOutputIds, options.isOnline)
        if (!audio) {
            this.isStarting.delete(id)
            return false
        }

        if (this.isCancelledKey(id, linkedOutputIds?.[0])) {
            this.destroyAudio(audio)
            this.isStarting.delete(id)
            return false
        }

        const startTime = this.getStartTime(id, options.startAt)
        if (startTime) {
            const initialTime = audio.duration > 0 && startTime > audio.duration ? 0 : startTime
            audio.currentTime = initialTime
            if ("timeTick" in audio) audio.timeTick.update(initialTime)
        }

        const globalOpts = { ...this.getOptions(id), ...options }
        const softLoop = globalOpts.softLoop || 0
        const loop = globalOpts.loop ?? false
        const fromTime = globalOpts.fromTime || 0
        const isLive = "isLive" in audio && audio.isLive
        const toTime = globalOpts.toTime || (isLive ? 0 : audio.duration)
        const volume = options.volume !== undefined ? options.volume : globalOpts.volume

        playingVideos.update((a) => {
            a.push({ path: id, audio, linkedOutputIds: linkedOutputIds || [], type: options.type || "background", isOnline: options.isOnline, softLoop, loop, fromTime, toTime, volume, speed: options.speed })
            return a
        })

        if (!options.isOnline) {
            this.getReplayGainMultiplier(id)
                .then((mult) => {
                    const gain = mult || 1
                    if (gain === 1) return

                    playingVideos.update((a) => {
                        const item = a.find((v) => v.path === id)
                        if (item) item.replayGainMultiplier = gain
                        return a
                    })
                    this.updateVolume(id)
                })
                .catch(() => {})
        }

        const hasCustomBounds = fromTime > 0 || (toTime > 0 && toTime < audio.duration)
        audio.loop = (options.loop ?? false) && !hasCustomBounds
        audio.muted = options.muted ?? false

        this.updateVolume(id)

        const mediaTransition = get(transitionData)?.media
        const durationMs = mediaTransition?.duration ?? 800
        const hasDelay = options.hasActiveBg && options.type !== "item"
        const delayMs = hasDelay && durationMs > 0 ? durationMs / 4 + 20 : 0

        if (globalOpts.speed && audio instanceof HTMLAudioElement) {
            const speedVal = Number(globalOpts.speed)
            if (!isNaN(speedVal) && speedVal > 0) this.setTempo(id, speedVal)
        }

        if (!options.paused) (audio as any).isPlayPending = true

        const startPlayback = async () => {
            if (this.isCancelledKey(id, linkedOutputIds?.[0])) return

            if (audio instanceof HTMLAudioElement) await this.attachToAnalyser(id, audio, linkedOutputIds || [])
            if (this.isCancelledKey(id, linkedOutputIds?.[0])) return

            delete (audio as any).isPlayPending
            if (!options.paused) this.play(id)

            if (!audio.muted && audio instanceof HTMLAudioElement && durationMs > 0 && options.hasActiveBg) {
                this.fadeIn(id, audio, durationMs)
            }

            this.initSyncClock()
        }

        if (delayMs > 0) setTimeout(startPlayback, delayMs)
        else startPlayback()

        const type = options.muted && options.loop ? "background" : !options.muted && !options.loop ? "foreground" : null
        videoStarting(type)

        this.isStarting.delete(id)
        return true
    }

    static updateProperties(path: string) {
        const audio = this.getAudio(path)
        if (!audio) return

        const data = this.getOptions(path)

        playingVideos.update((a) => {
            const item = a.find((v) => v.path === path)
            if (item) {
                item.softLoop = data.softLoop || 0
                if (data.loop !== undefined) item.loop = data.loop
                item.fromTime = data.fromTime || 0
                item.toTime = data.toTime || ("isLive" in audio && audio.isLive ? 0 : audio.duration)
                const hasCustomBounds = item.fromTime > 0 || (item.toTime > 0 && item.toTime < audio.duration)
                audio.loop = !!item.loop && !hasCustomBounds
            }
            return a
        })

        if (data.volume !== undefined) {
            this.updateVolume(path)
            if (get(special).muteAudioWhenVideoPlays) {
                if (this.hasAudibleVideo()) fadeoutAllPlayingAudio()
                else fadeinAllPlayingAudio()
            }
        }
        if (data.speed && audio instanceof HTMLAudioElement) this.setTempo(path, parseFloat(data.speed))
        if (data.pitch !== undefined) this.setPitch(path, data.pitch)
    }

    static updateVolume(specificVideoPath: string | null = null, fadeDuration = 0) {
        const videos = (specificVideoPath ? get(playingVideos).filter((v) => v.path === specificVideoPath) : get(playingVideos)).filter((v) => !this.isFadingOutKey(v.path) && !this.isFadingInKey(v.path))
        videos.forEach((v) => {
            const vol = this.getVolume(v.path) * (v.replayGainMultiplier || 1)
            const audio = this.getAudio(v.path)
            if (audio && "volume" in audio) audio.volume = Math.min(1, Math.max(0, vol))

            v.linkedOutputIds.forEach((outputId) => {
                if (this.isFadingOutKey(v.path, outputId) || this.isFadingInKey(v.path, outputId)) return

                const outputVol = this.isOutputMuted(outputId) ? 0 : vol
                if (fadeDuration > 0) {
                    AudioAnalyser.rampSourceVolume(v.path, Math.max(0, outputVol), fadeDuration, outputId)
                } else {
                    AudioAnalyser.setSourceVolume(v.path, Math.max(0, outputVol), outputId)
                }
            })
        })
    }

    static isOutputMuted(outputId: string): boolean {
        const output = get(outputs)[outputId]
        const scene = output?.out?.scene
        const styleId = scene ? scene.style : output?.style

        if (scene && !styleId) return true

        const rawLayers = get(styles)[styleId || ""]?.layers
        const layers = Array.isArray(rawLayers) ? rawLayers : defaultLayers
        return !layers.includes("background")
    }

    private static async createAudio(audioPath: string, originalId: string, outputIds?: string[], isOnline?: boolean): Promise<HTMLAudioElement | VirtualAudioElement | null> {
        if (isOnline) {
            const playerData = get(playerVideos)[originalId] || get(projects)[get(activeProject) || ""]?.shows?.find((a) => a.id === originalId)?.data
            const path = playerData?.id || ""
            const data = await (playerData?.type === "youtube" ? getYouTubeData(path) : playerData?.type === "vimeo" ? getVimeoData(path) : null)

            const duration = data?.duration || 0
            const isLive = !!(data as any)?.isLive || duration <= 0
            const timeTick = new TimeInterpolator()
            const currentTime = isLive ? duration : 0
            if (currentTime > 0) timeTick.update(currentTime)

            return {
                currentTime,
                timeTick,
                duration,
                isLive,
                liveStartedAt: isLive && duration > 0 ? Date.now() - duration * 1000 : undefined,
                paused: true,
                loop: false,
                muted: false
            }
        }

        const audio = new Audio(encodeFilePath(audioPath))

        audio.addEventListener("ended", async () => {
            if (this.getOptions(originalId, outputIds)?.loop) {
                if (await checkNextAfterMedia(originalId, "media", outputIds)) return

                const startTime = this.getStartTime(originalId, undefined, outputIds)
                audio.currentTime = startTime
                if ("timeTick" in audio) (audio as any).timeTick.update(startTime)
                if (audio.paused && audio instanceof HTMLAudioElement) audio.play().catch(() => {})
                return
            }

            // If ended fired prematurely (e.g. video-only file with no audio track free-running to EOF),
            // switch to a virtual time ticker instead of clearing the background early.
            if (audio.duration > 1 && audio.currentTime < audio.duration - 1) {
                const duration = audio.duration
                const currentTime = Math.min(audio.currentTime, duration)
                const speedVal = Number(this.getOptions(originalId, outputIds)?.speed) || 1
                const timeTick = new TimeInterpolator(undefined, speedVal)
                timeTick.update(currentTime)
                timeTick.play()

                playingVideos.update((list) => {
                    const item = list.find((v) => v.path === originalId)
                    if (item) {
                        item.audio = { currentTime, timeTick, duration, paused: false, loop: !!item.loop, muted: true }
                    }
                    return list
                })
                try {
                    audio.removeAttribute("src")
                    audio.load()
                } catch {}
                return
            }

            // absolute end
            this.checkIfEnding(originalId, outputIds, true)
        })
        const loaded = await this.waitForAudio(originalId, audio)
        if (!loaded) return null

        return loaded
    }

    private static waitForAudio(pathOrId: string, audio: HTMLAudioElement): Promise<HTMLAudioElement | null> {
        if (audio.readyState >= 2) return Promise.resolve(audio)

        return new Promise((resolve) => {
            const timer = setTimeout(() => done(audio), 3000)
            const done = (result: HTMLAudioElement | null) => {
                clearTimeout(timer)
                audio.oncanplay = null
                audio.onerror = null
                resolve(result)
            }
            audio.oncanplay = () => done(audio)
            audio.onerror = () => {
                VideoPlayer.stop(pathOrId)
                done(null)
            }
        })
    }

    private static isCheckingEnding = new Set<string>()
    static async checkIfEnding(path: string, outputIds?: string[], force = false) {
        if (this.isCheckingEnding.has(path)) return
        this.isCheckingEnding.add(path)

        const playing = this.getPlaying(path, outputIds || [])
        if (!playing || (playing.audio.paused && !force)) return finish()

        const audio = this.getAudio(path, outputIds ? outputIds[0] : undefined)
        if (!audio) return finish()

        const isLive = "isLive" in audio && audio.isLive
        const customEndTime = this.getOptions(path, outputIds)?.toTime
        const endingTime = isLive && !customEndTime ? 0 : this.getEndTime(path, audio.duration, outputIds)

        // unknown length (e.g. live streams), does not have a defined ending
        if (endingTime <= 0 && !force) return finish()

        const offset = ((get(transitionData)?.media?.duration ?? 800) / 1000) * 0.5
        if (audio.currentTime < endingTime - offset && !force) return finish()

        // check and execute next after media regardless of loop
        if (await checkNextAfterMedia(path, "media", outputIds)) return finish()

        // should loop
        if (this.getOptions(path, outputIds)?.loop) {
            if (audio.currentTime >= endingTime || force) {
                const startTime = this.getStartTime(path, undefined, outputIds)
                audio.currentTime = startTime
                if ("timeTick" in audio) (audio as any).timeTick.update(startTime)
                if (audio.paused && audio instanceof HTMLAudioElement) audio.play().catch(() => {})
            }
            return finish()
        }

        // if video has a custom end time less than duration, fade out and pause on the new end time
        if (endingTime < audio.duration) {
            const durationMs = get(transitionData)?.media?.duration ?? 800
            if (durationMs > 0 && audio instanceof HTMLAudioElement && !this.isFadingOutKey(path, outputIds?.[0]) && !audio.paused) {
                this.fadeOut(path, audio, durationMs, outputIds?.[0]).then(() => {
                    this.pause(path, outputIds?.[0])
                    audio.currentTime = endingTime
                    if ("timeTick" in audio) (audio as any).timeTick.update(endingTime)
                    this.removeFadingOut(path, outputIds?.[0])
                })
                return finish()
            }
            if (audio.currentTime >= endingTime || force) {
                this.pause(path, outputIds?.[0])
                audio.currentTime = endingTime
                if ("timeTick" in audio) (audio as any).timeTick.update(endingTime)
                return finish()
            }
        }

        const background = get(outputs)[outputIds?.[0] || ""]?.out?.background
        // project media folder
        if (background?.folderPath) {
            playFolder(background.folderPath)
            return finish()
        }

        const localLoop = playing.loop

        // check and execute next after media regardless of loop
        if ((await checkNextAfterMedia(path, "media", outputIds)) || localLoop) return finish()

        if (get(special).clearMediaOnFinish === false) return finish()

        setTimeout(() => {
            const checkOutputIds = outputIds?.length ? outputIds : [outputIds?.[0] || ""]
            checkOutputIds.forEach((outputId) => {
                if (!outputId) return

                // double check that output is still the same
                const outputState = get(outputs)[outputId]?.out?.background
                const newVideoPath: string = outputState?.path || outputState?.id || ""
                if (newVideoPath === path) clearBackground(outputId)
            })

            finish()
        }, 200) // WAIT FOR NEXT AFTER MEDIA TO FINISH

        function finish() {
            VideoPlayer.isCheckingEnding.delete(path)
        }
    }

    //

    private static getPlayingVideos(path: string, outputId?: string) {
        return get(playingVideos).filter((v) => v.path === path && (!outputId || v.linkedOutputIds.includes(outputId)))
    }

    private static getKey(path: string, outputId?: string) {
        return outputId ? `${path}_${outputId}` : path
    }

    private static isCancelledKey(path: string, outputId?: string): boolean {
        const key = this.getKey(path, outputId)
        return this.isCancelled.has(key) || this.isCancelled.has(path)
    }

    private static removeCancelled(path: string, outputId?: string): void {
        const key = this.getKey(path, outputId)
        this.isCancelled.delete(key)
        this.isCancelled.delete(path)
    }

    private static destroyAudio(audio: HTMLAudioElement | VirtualAudioElement | null | undefined) {
        if (!audio) return

        if (audio instanceof HTMLAudioElement) {
            try {
                audio.pause()
                audio.removeAttribute("src")
                audio.src = ""
            } catch {}
        } else if ("timeTick" in audio) {
            audio.paused = true
            audio.timeTick.pause()
        }
    }

    private static isFadingOutKey(path: string, outputId?: string): boolean {
        const key = this.getKey(path, outputId)
        return this.isFadingOut.some((k) => k === key || k === path || k.startsWith(`${path}_`))
    }

    private static removeFadingOut(path: string, outputId?: string): void {
        const key = this.getKey(path, outputId)
        this.isFadingOut = this.isFadingOut.filter((k) => k !== key && k !== path && !k.startsWith(`${path}_`))
    }

    private static isFadingInKey(path: string, outputId?: string): boolean {
        const key = this.getKey(path, outputId)
        return this.isFadingIn.some((k) => k === key || k === path || k.startsWith(`${path}_`))
    }

    private static removeFadingIn(path: string, outputId?: string): void {
        const key = this.getKey(path, outputId)
        this.isFadingIn = this.isFadingIn.filter((k) => k !== key && k !== path && !k.startsWith(`${path}_`))
    }

    static play(path: string, outputId?: string) {
        if (this.isFadingOutKey(path, outputId)) {
            this.removeFadingOut(path, outputId)
            this.updateVolume(path)
        }

        const videos = this.getPlayingVideos(path, outputId)
        if (!videos.length) return

        videos.forEach((video) => {
            delete (video.audio as any).isPlayPending
            const audio = video.audio
            if (!audio) return

            // go back to start if played after paused when reached end time
            const isLive = "isLive" in audio && audio.isLive
            const customEndTime = this.getOptions(path, video.linkedOutputIds)?.toTime
            const endingTime = isLive && !customEndTime ? 0 : this.getEndTime(path, audio.duration, video.linkedOutputIds)
            if (endingTime > 0 && audio.currentTime >= endingTime - 0.1) {
                const startTime = this.getStartTime(path, undefined, video.linkedOutputIds)
                audio.currentTime = startTime
                if ("timeTick" in audio) (audio as any).timeTick.update(startTime)
            }

            if (audio instanceof HTMLAudioElement) {
                AudioAnalyser.resumeContext()
                audio.play().catch((err) => console.warn("[VideoPlayer] play failed:", err?.name))
            } else if ("timeTick" in audio) {
                if (audio.isLive && !audio.liveStartedAt) audio.liveStartedAt = Date.now()
                audio.paused = false
                audio.timeTick.play()
            }
        })

        if (get(special).muteAudioWhenVideoPlays && this.hasAudibleVideo()) {
            fadeoutAllPlayingAudio()
        }

        this.initSyncClock()
    }

    static pause(path: string, outputId?: string) {
        const videos = this.getPlayingVideos(path, outputId)
        if (!videos.length) return

        videos.forEach((video) => {
            delete (video.audio as any).isPlayPending
            if (video.crossfadeAudio) video.crossfadeAudio.pause()

            const audio = video.audio
            if (!audio) return

            if (audio instanceof HTMLAudioElement) {
                audio.pause()
            } else if ("timeTick" in audio) {
                audio.paused = true
                audio.timeTick.pause()
            }
        })

        if (get(special).muteAudioWhenVideoPlays && !this.hasAudibleVideo()) {
            fadeinAllPlayingAudio()
        }

        this.initSyncClock()
    }

    static isFadingOut: string[] = []
    static isStopping = new Set<string>()
    static async stop(path: string, outputId?: string, reachedEnd = false) {
        const key = this.getKey(path, outputId)
        this.isCancelled.add(key)

        const playing = get(playingVideos).find((v) => v.path === path && (!outputId || v.linkedOutputIds.includes(outputId)))
        if (!this.audioExists(path, outputId ? [outputId] : undefined)) return

        if (this.isStopping.has(key)) return
        this.isStopping.add(key)
        setTimeout(() => this.isStopping.delete(key), 20)

        const audio = this.getAudio(path, outputId)

        const nonActiveOutputs = getAllOutputs()
            .filter((a) => !a.enabled || !a.active)
            .map((a) => a.id)
        const linkedOutputIds = clone(playing?.linkedOutputIds || [])
        const stopInOutputIds = outputId ? [outputId] : linkedOutputIds.filter((id) => !nonActiveOutputs.includes(id))
        const remainingOutputIds = linkedOutputIds.filter((id) => !stopInOutputIds.includes(id))
        const shouldStop = remainingOutputIds.length === 0

        const isItem = playing?.type === "item"
        const alreadyFading = this.isFadingOutKey(path, outputId)

        if (shouldStop && audio && !reachedEnd && !audio.paused && !isItem && !alreadyFading) {
            const durationMs = get(transitionData)?.media?.duration ?? 800
            if (durationMs > 0) {
                if (audio instanceof HTMLAudioElement) {
                    const faded = await this.fadeOut(path, audio, durationMs, outputId)
                    if (!faded) return
                } else if ("timeTick" in audio) {
                    this.isFadingOut.push(key)
                    await new Promise<void>((resolve) => setTimeout(resolve, durationMs))
                    if (!this.isFadingOutKey(path, outputId)) return

                    this.removeFadingOut(path, outputId)
                }
            }
        }

        if (shouldStop) this.pause(path, outputId)

        this.removeFadingOut(path, outputId)

        const detachOutputIds = Array.from(new Set(shouldStop ? [...stopInOutputIds, ...(outputId ? [outputId] : [])] : stopInOutputIds))
        detachOutputIds.forEach((outId) => AudioAnalyser.detach(path, outId))

        playingVideos.update((a) => {
            const index = a.findIndex((v) => v.path === path && (!outputId || v.linkedOutputIds.includes(outputId)))
            if (index === -1) return a

            // reset
            if (shouldStop) {
                this.destroyAudio(a[index].audio)
                a.splice(index, 1)
            } else {
                a[index].linkedOutputIds = remainingOutputIds
            }

            return a
        })

        playingVideoState.update((state) => {
            const targets = outputId && !shouldStop ? [outputId, ...stopInOutputIds] : stopInOutputIds
            targets.forEach((outId) => {
                delete state[`${path}_${outId}`]
                if (playing?.path) delete state[`${playing.path}_${outId}`]
            })
            return state
        })

        videoEnding()
    }

    private static async fadeOut(path: string, audio: HTMLAudioElement, durationMs: number, outputId?: string): Promise<boolean> {
        if (!audio) return true
        const key = this.getKey(path, outputId)
        if (!this.isFadingOutKey(path, outputId)) this.isFadingOut.push(key)

        // WIP account for transition offset
        // if (!clearOutput) duration /= 2.4 // a little less than half the time

        if (audio.volume > 0 && !audio.muted) {
            AudioAnalyser.rampSourceVolume(path, 0, durationMs, outputId)
        }

        await new Promise<void>((resolve) => setTimeout(resolve, durationMs))

        const fadeIndex = this.isFadingOut.indexOf(key)
        if (fadeIndex === -1 && !this.isFadingOutKey(path, outputId)) return false
        this.removeFadingOut(path, outputId)

        try {
            audio.volume = 0
        } catch {}
        AudioAnalyser.setSourceVolume(path, 0, outputId)
        return true
    }

    static isFadingIn: string[] = []
    private static async fadeIn(path: string, audio: HTMLAudioElement, durationMs: number): Promise<void> {
        if (!this.isFadingInKey(path)) this.isFadingIn.push(path)
        const targetVolume = this.getVolume(path) * (this.getPlaying(path)?.replayGainMultiplier ?? 1)
        const playing = this.getPlaying(path)
        const linkedOutputIds = playing?.linkedOutputIds || []

        try {
            audio.volume = Math.min(1, Math.max(0, targetVolume))
        } catch {}

        if (linkedOutputIds.length) {
            linkedOutputIds.forEach((outputId) => {
                const vol = this.isOutputMuted(outputId) ? 0 : targetVolume
                if (vol > 0) AudioAnalyser.rampSourceVolume(path, vol, durationMs, outputId, 0)
                else AudioAnalyser.setSourceVolume(path, 0, outputId)
            })
        } else {
            AudioAnalyser.rampSourceVolume(path, targetVolume, durationMs, undefined, 0)
        }

        await new Promise<void>((resolve) => setTimeout(resolve, durationMs))

        this.removeFadingIn(path)
        try {
            audio.volume = Math.min(1, Math.max(0, targetVolume))
        } catch {}

        this.updateVolume(path)
    }

    static stopByOutputIds(outputIds: string[]) {
        const videosToStop = get(playingVideos).filter((v) => v.linkedOutputIds?.some((id) => outputIds.includes(id)))
        videosToStop.forEach((v) => this.stop(v.path))
    }

    static seekTo(path: string, outputId: string, time: number) {
        this.setAudioValue(path, outputId, "currentTime", time)
    }

    static toggleLoop(path: string, outputId: string) {
        const playing = this.getPlaying(path, outputId ? [outputId] : undefined)
        if (!playing) return

        const newLoop = !playing.loop
        playingVideos.update((a) => {
            const item = a.find((v) => v.path === path)
            if (item) {
                item.loop = newLoop
                const fromTime = item.fromTime || 0
                const toTime = item.toTime || item.audio.duration
                const hasCustomBounds = fromTime > 0 || (toTime > 0 && toTime < item.audio.duration)
                item.audio.loop = newLoop && !hasCustomBounds
            }
            return a
        })
        this.initSyncClock()
    }

    static toggleMute(path: string, outputId: string) {
        this.setAudioValue(path, outputId, "muted", !this.getAudio(path, outputId)?.muted)

        if (get(special).muteAudioWhenVideoPlays) {
            if (this.hasAudibleVideo()) fadeoutAllPlayingAudio()
            else fadeinAllPlayingAudio()
        }
    }

    static isAudible(video: VideoAudioData | null | undefined): boolean {
        if (!video || !video.audio) return false
        if (video.audio.paused || video.audio.muted) return false
        if (this.isFadingOutKey(video.path) || this.isStopping.has(video.path)) return false
        if (this.getVolume(video.path) <= 0) return false
        if (video.linkedOutputIds?.length && video.linkedOutputIds.every((outId) => this.isOutputMuted(outId))) return false
        return true
    }

    static hasAudibleVideo(): boolean {
        return get(playingVideos).some((v) => this.isAudible(v))
    }

    private static setAudioValue(path: string, outputId: string, key: string, value: any) {
        const audio = this.getAudio(path, outputId)
        if (!audio) return

        const isLive = "isLive" in audio && audio.isLive
        if (key === "currentTime" && !isLive && audio.duration > 0 && value > audio.duration + 3) value = 0

        audio[key] = value

        if (key === "currentTime" && "timeTick" in audio) audio.timeTick.update(value)

        this.initSyncClock()
    }

    // GET

    static getPlayingExact(path: string, outputIds?: string[]): VideoAudioData | null {
        if (!outputIds?.length) return this.getPlaying(path)
        return get(playingVideos).find((v) => v.path === path && outputIds.every((id) => v.linkedOutputIds.includes(id))) || null
    }

    static getPlaying(path: string, outputIds?: string[]): VideoAudioData | null {
        return get(playingVideos).find((v) => v.path === path && (outputIds?.length ? outputIds.some((id) => v.linkedOutputIds.includes(id)) : true)) || null
    }

    static getAudio(path: string, outputId?: string) {
        const video = get(playingVideos).find((v) => v.path === path && (!outputId || v.linkedOutputIds.includes(outputId)))
        return video?.audio || null
    }

    static getOptions(path: string, outputIds?: string[]) {
        const globalOpts = get(media)[path] || {}
        const playing = this.getPlaying(path, outputIds)
        if (!playing) return globalOpts

        return {
            ...globalOpts,
            ...(playing.volume !== undefined ? { volume: playing.volume } : {}),
            ...(playing.speed !== undefined ? { speed: String(playing.speed) } : {}),
            ...(playing.fromTime !== undefined ? { fromTime: playing.fromTime } : {}),
            ...(playing.toTime !== undefined ? { toTime: playing.toTime } : {}),
            ...(playing.loop !== undefined ? { loop: playing.loop } : {}),
            ...(playing.softLoop !== undefined ? { softLoop: playing.softLoop } : {})
        }
    }

    static getVolume(path: string, outputIds?: string[]) {
        return this.getOptions(path, outputIds)?.volume ?? 1
    }

    static getStartTime(path: string, startAt?: number | undefined, outputIds?: string[]) {
        const data = this.getOptions(path, outputIds)
        const startTime = Math.max(startAt || 0, data.fromTime || 0)
        return startTime
    }
    static getEndTime(path: string, duration: number, outputIds?: string[]) {
        const data = this.getOptions(path, outputIds)
        const endTime = data.toTime || duration
        return endTime
    }

    private static storedDurations: Map<string, number> = new Map()
    static async getDuration(path: string): Promise<number> {
        if (!path) return 0
        if (this.storedDurations.has(path)) return this.storedDurations.get(path)!

        const audio = this.getAudio(path)
        if (audio && audio.duration > 0 && audio.duration !== Infinity) {
            this.storedDurations.set(path, audio.duration)
            return audio.duration
        }

        return new Promise((resolve) => {
            const el = document.createElement("audio")
            el.setAttribute("src", encodeFilePath(path))
            el.preload = "metadata"

            const cleanup = (duration: number) => {
                try {
                    el.pause()
                    el.src = ""
                    el.removeAttribute("src")
                    el.load()
                } catch {}
                el.remove()
                this.storedDurations.set(path, duration)
                resolve(duration)
            }

            el.addEventListener("loadedmetadata", () => cleanup(el.duration || 0), { once: true })
            el.addEventListener("error", () => cleanup(0), { once: true })
        })
    }

    // STATE

    static audioExists(path: string, outputIds?: string[]) {
        const playing = get(playingVideos).find((v) => v.path === path)
        if (!playing) return false

        if (!outputIds?.length) return true
        return outputIds.some((id) => playing.linkedOutputIds.includes(id))
    }

    // static isPaused(path: string) {
    //     return !!this.getPlaying(path)?.audio?.paused
    // }

    static setPitch(path: string, value: number, outputId?: string) {
        AudioAnalyser.setPitch(path, value, outputId)
    }

    // some videos don't like high playback speed (above 5.9)
    // https://issues.chromium.org/issues/40167938
    static setTempo(path: string, value: number, outputId?: string) {
        const audio = this.getAudio(path, outputId)
        if (!audio) return

        if (audio instanceof HTMLAudioElement) {
            audio.playbackRate = value
            if ("preservesPitch" in audio) audio.preservesPitch = true
        } else if ("timeTick" in audio) {
            audio.timeTick.setSpeed(value)
        }
        AudioAnalyser.setTempo(path, 1, outputId)
    }

    static async getReplayGainMultiplier(path: string): Promise<number> {
        if (this.replayGainCache.has(path)) return this.replayGainCache.get(path) || 1
        try {
            const audioMetadata = await requestMain(Main.READ_AUDIO_METADATA, { filePath: path })
            const mult = audioMetadata?.replayGainMultiplier || 1
            this.replayGainCache.set(path, mult)
            return mult
        } catch (e) {
            console.error("Failed to read ReplayGain metadata for video", e)
            return 1
        }
    }

    // SYNC

    private static async attachToAnalyser(path: string, audio: HTMLAudioElement, outputIds: string[]) {
        if (!outputIds.length) return

        const data = this.getOptions(path)

        for (const outputId of outputIds) {
            if (AudioAnalyser.hasSource(path, outputId)) continue
            await AudioAnalyser.attach(path, audio, outputId)
            const vol = this.isOutputMuted(outputId) ? 0 : audio.volume
            AudioAnalyser.setSourceVolume(path, vol, outputId)
            AudioAnalyser.setTempo(path, 1, outputId)
            if (data.pitch !== undefined) AudioAnalyser.setPitch(path, data.pitch, outputId)
            AudioAnalyser.recorderActivate()
        }
    }

    private static syncClockTimer: NodeJS.Timeout | null = null

    private static initSyncClock() {
        if (this.syncClockTimer) clearInterval(this.syncClockTimer)
        this.syncState() // update immediately
        this.syncClockTimer = setInterval(() => this.syncState(), get(isOptimizedMode) ? 300 : 100)
    }

    private static syncState() {
        let isPlaying = false

        playingVideoState.update((a) => {
            get(playingVideos).forEach((video) => {
                const audio = video.audio
                if (!audio) return

                if (audio instanceof HTMLAudioElement && !audio.paused) {
                    AudioAnalyser.resumeContext()
                }

                if ("timeTick" in audio) audio.currentTime = audio.timeTick.value

                const isLive = "isLive" in audio && audio.isLive
                if (isLive) {
                    const elapsed = audio.liveStartedAt ? (Date.now() - audio.liveStartedAt) / 1000 : 0
                    audio.duration = Math.max(audio.duration, audio.currentTime, elapsed)
                }

                if (!isLive && audio.duration > 0 && audio.currentTime > audio.duration + 3) {
                    audio.currentTime = 0
                    if ("timeTick" in audio) audio.timeTick.update(0)
                }

                const outputIds = video.linkedOutputIds || []

                // check if ended before it actually ends, so we can fade out while next starts
                // this also accounts for clearing player videos
                this.checkIfEnding(video.path, outputIds)

                let audibleOnlineOutputId: string | null = null
                if (video.isOnline) {
                    const unmutedOutputIds = outputIds.filter((outId) => !this.isOutputMuted(outId))
                    // prioritize not invisible outputs
                    audibleOnlineOutputId = unmutedOutputIds.find((outId) => !get(outputs)[outId]?.invisible) || unmutedOutputIds[0] || null
                }

                outputIds.forEach((outputId) => {
                    const id = `${video.path}_${outputId}`
                    const softLoop = video.softLoop || 0
                    const softLoopOpacity = this.handleSoftLoop(video, video.audio, softLoop, video.loop || false)
                    const activeAudio = video.audio
                    const outputMuted = this.isOutputMuted(outputId)
                    const isMuted = video.isOnline ? activeAudio.muted || outputId !== audibleOnlineOutputId : activeAudio.muted || outputMuted
                    const isPaused = (activeAudio as any).isPlayPending ? false : activeAudio.paused

                    a[id] = {
                        currentTime: Number.isFinite(activeAudio.currentTime) ? activeAudio.currentTime : 0,
                        at: Date.now(),
                        duration: Number.isFinite(activeAudio.duration) && activeAudio.duration > 0 ? activeAudio.duration : 0,
                        isLive: "isLive" in activeAudio && !!activeAudio.isLive,
                        paused: isPaused,
                        loop: video.loop || false,
                        muted: isMuted,
                        softLoop,
                        softLoopOpacity,
                        type: video.type || "background",
                        isFadingOut: this.isFadingOutKey(video.path, outputId)
                    }
                })

                if (!video.audio.paused) isPlaying = true
            })

            return a
        })

        if (!isPlaying) {
            if (this.syncClockTimer) {
                clearInterval(this.syncClockTimer)
                this.syncClockTimer = null
            }
        }
    }

    // SOFT LOOP

    private static handleSoftLoop(video: VideoAudioData, audio: HTMLAudioElement | VirtualAudioElement, softLoop: number, loop: boolean): number {
        if (!softLoop) return 0

        const crossfadeAudio = video.crossfadeAudio as HTMLAudioElement | undefined

        if (softLoop <= 0 || !loop || audio.duration <= softLoop || audio.paused) {
            if (crossfadeAudio) {
                try {
                    crossfadeAudio.pause()
                    crossfadeAudio.src = ""
                } catch {}
                delete video.crossfadeAudio
            }
            if (audio instanceof HTMLAudioElement && !this.isFadingOutKey(video.path) && !this.isFadingInKey(video.path)) {
                this.updateVolume(video.path)
            }
            return 0
        }

        const fromTime = video.fromTime || 0
        const toTime = video.toTime || audio.duration
        const remaining = toTime - audio.currentTime

        if (remaining > softLoop) {
            if (crossfadeAudio) {
                try {
                    crossfadeAudio.pause()
                    crossfadeAudio.src = ""
                } catch {}
                delete video.crossfadeAudio
            }
            if (audio instanceof HTMLAudioElement && !this.isFadingOutKey(video.path) && !this.isFadingInKey(video.path)) {
                this.updateVolume(video.path)
            }
            return 0
        }

        if (audio instanceof HTMLAudioElement) {
            let nextAudio = crossfadeAudio
            if (!nextAudio) {
                nextAudio = new Audio(audio.src)
                nextAudio.currentTime = fromTime
                nextAudio.volume = 0
                const hasCustomBounds = fromTime > 0 || (toTime > 0 && toTime < audio.duration)
                nextAudio.loop = loop && !hasCustomBounds
                nextAudio.addEventListener("play", () => {})
                video.crossfadeAudio = nextAudio
            }

            if (nextAudio.paused && !(nextAudio as any).isPlayPending) {
                ;(nextAudio as any).isPlayPending = true
                nextAudio
                    .play()
                    .catch(() => {})
                    .finally(() => {
                        delete (nextAudio as any).isPlayPending
                    })
            }

            const fadeProgress = (softLoop - remaining) / softLoop
            const baseVol = this.getVolume(video.path) * (video.replayGainMultiplier ?? 1)

            // Scale GainNode via AudioAnalyser to support volumes above 1.0 (e.g. 1.25 / 125%)
            const currentVol = Math.max(0, baseVol * (1 - fadeProgress))
            audio.volume = Math.min(1, Math.max(0, currentVol))
            ;(video.linkedOutputIds || []).forEach((outId) => {
                AudioAnalyser.setSourceVolume(video.path, this.isOutputMuted(outId) ? 0 : currentVol, outId)
            })

            const nextVol = Math.max(0, baseVol * fadeProgress)
            nextAudio.volume = Math.min(1, Math.max(0, nextVol))

            // Seamless swap when near loop boundary
            if (remaining <= 0.1 && !video.isSwapping) {
                video.isSwapping = true

                const oldAudio = audio
                video.audio = nextAudio
                nextAudio.volume = Math.min(1, Math.max(0, baseVol))
                if (nextAudio.paused) nextAudio.play().catch(() => {})
                video.crossfadeAudio = oldAudio
                oldAudio.pause()
                oldAudio.currentTime = fromTime

                const linkedOutputIds = video.linkedOutputIds || []
                linkedOutputIds.forEach((outId) => {
                    AudioAnalyser.updateSource(video.path, nextAudio, outId)
                })
                this.updateVolume(video.path)

                setTimeout(() => delete video.isSwapping, 300)
                return 0
            }
        }

        return Math.max(0, Math.min(1, (softLoop - remaining) / softLoop))
    }
}

const SCENE_FADE_DURATION = 500
// Scene/Style layer updater listeners
outputs.subscribe(() => {
    VideoPlayer.updateVolume(null, SCENE_FADE_DURATION)
})
styles.subscribe(() => {
    VideoPlayer.updateVolume(null, SCENE_FADE_DURATION)
})

function videoEnding() {
    setTimeout(() => {
        customActionActivation("video_end")
    })
}
function videoStarting(type: "foreground" | "background" | null) {
    customActionActivation("video_start")

    if (type === "foreground") customActionActivation("video_start_foreground")
    else if (type === "background") customActionActivation("video_start_background")
}
