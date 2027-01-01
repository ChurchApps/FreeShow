import { get, Unsubscriber } from "svelte/store"
import { uid } from "uid"
import type { TimelineAction } from "../../../types/Show"
import { activeEdit, activeProject, activeShow, projects, selected, shows, showsCache } from "../../stores"
import { hasNewerUpdate, waitUntilValueIsDefined } from "../../utils/common"
import { clone } from "../helpers/array"
import { _show } from "../helpers/shows"
import { getExtension, getMediaType, getVideoDuration } from "../helpers/media"
import { getLayoutRef } from "../helpers/show"
import { AudioPlayer } from "../../audio/audioPlayer"
import { timelineSections } from "./timeline"
import { loadShows } from "../helpers/setShow"

export type TimelineType = "slide" | "show" | "project"
export class TimelineActions {
    private type: TimelineType
    private ref: { id: string; layoutId?: string; slideId?: string } | null = null
    private actions: TimelineAction[] = []
    private unsubscriber: Unsubscriber | null = null
    private callback: (s: TimelineAction[], data?: { shouldLoop: boolean; endTime: number | null }) => void
    shouldLoop = false
    endTime: number | null = null // ms, trim point where playback ends

    constructor(type: TimelineType, actionUpdateCallback: (s: TimelineAction[], data?: { shouldLoop: boolean; endTime: number | null }) => void) {
        this.type = type
        this.callback = actionUpdateCallback

        if (type === "show") {
            this.unsubscriber = activeShow.subscribe((a) => {
                if (!a) return

                const type = a.type || "show"
                const id = a.id
                if (type !== "show" || !id) return

                this.updateRef()
            })
        } else if (type === "project") {
            this.unsubscriber = activeProject.subscribe((id) => {
                if (!id) return

                this.updateRef()
            })
        } else if (type === "slide") {
            // activeShow subscriber? - not needed because editor refreshes when show changes
            let previousEdit = { id: "", slide: -1 }
            this.unsubscriber = activeEdit.subscribe((a) => {
                if (!a) return

                const type = a.type || "show"
                const slideIndex = a.slide
                if (type !== "show" || typeof slideIndex !== "number") return

                const showId = get(activeShow)?.id || ""
                if (previousEdit.id === showId && previousEdit.slide === slideIndex) return
                previousEdit = { id: showId, slide: slideIndex }

                this.updateRef()
            })
        } else {
            this.updateRef()
        }
    }

    private async updateRef() {
        this.saveState()

        if (this.type === "show") {
            const showId = get(activeShow)?.id || ""
            let currentShow = get(showsCache)[showId]
            if (!currentShow) {
                // allow show to load
                await waitUntilValueIsDefined(() => get(showsCache)[showId])
                currentShow = get(showsCache)[showId]
                if (!currentShow) return
            }

            this.ref = { id: showId, layoutId: currentShow.settings?.activeLayout || "" }
        } else if (this.type === "project") {
            const projectId = get(activeProject) || ""
            this.ref = { id: projectId }
        } else if (this.type === "slide") {
            const showId = get(activeShow)?.id
            if (!showId) return

            const showRef = _show().layouts("active").ref()[0] || []
            const slideIndex = get(activeEdit)?.slide
            const slideId = showRef[slideIndex ?? -1]?.id
            if (!slideId) return

            this.ref = { id: showId, slideId }
        }

        this.loadActions()
        this.onUpdateCallbacks.forEach((cb) => cb())
    }

    onUpdateCallbacks: (() => void)[] = []
    onUpdate(callback: () => void) {
        this.onUpdateCallbacks.push(callback)
    }

    private closed = false
    close() {
        if (!this) return
        if (this.unsubscriber) this.unsubscriber()
        this.saveState()
        this.closed = true
    }

    private hasChanged = false
    private async setChanged() {
        this.hasChanged = true
        this.callback(this.actions, { shouldLoop: this.shouldLoop, endTime: this.endTime })

        // auto save from time to time
        if (await hasNewerUpdate("TIMELINE_CHANGED", 2000)) return
        if (this.closed) return
        this.saveState()
    }
    private saveState() {
        if (!this.hasChanged) return
        this.hasChanged = false
        if (!this.ref || !this.actions) return

        if (this.type === "show") {
            const showId = this.ref.id
            const layoutId = this.ref.layoutId || ""

            showsCache.update((a) => {
                if (!a[showId]?.layouts?.[layoutId]) return a

                if (!a[showId].layouts[layoutId].timeline) a[showId].layouts[layoutId].timeline = { actions: [] }
                a[showId].layouts[layoutId].timeline!.actions = clone(this.actions)
                this.applyEndTime(a[showId].layouts[layoutId].timeline!)

                return a
            })
        } else if (this.type === "project") {
            const projectId = this.ref.id

            projects.update((a) => {
                if (!a[projectId]) return a

                if (!a[projectId].timeline) a[projectId].timeline = { actions: [] }
                a[projectId].timeline.actions = clone(this.actions)
                this.applyEndTime(a[projectId].timeline)

                return a
            })
        } else if (this.type === "slide") {
            const showId = this.ref?.id
            const slideId = this.ref?.slideId || ""

            showsCache.update((a) => {
                if (!a[showId]?.slides?.[slideId]) return a

                if (!a[showId].slides[slideId].timeline) a[showId].slides[slideId].timeline = { actions: [] }
                a[showId].slides[slideId].timeline!.actions = clone(this.actions)
                a[showId].slides[slideId].timeline!.loop = this.shouldLoop
                this.applyEndTime(a[showId].slides[slideId].timeline!)

                return a
            })
        }
    }

    // ACTIONS

    refreshActions() {
        this.loadActions()
    }

    private loadActions() {
        if (!this.ref) return

        let endTime: number | undefined
        if (this.type === "show") {
            const timeline = _show(this.ref.id).layouts([this.ref.layoutId]).get()[0]?.timeline
            this.actions = clone(timeline?.actions || [])
            endTime = timeline?.endTime
        } else if (this.type === "project") {
            const timeline = get(projects)[this.ref.id]?.timeline
            this.actions = clone(timeline?.actions || [])
            endTime = timeline?.endTime
        } else if (this.type === "slide") {
            const timeline = get(showsCache)[this.ref.id]?.slides?.[this.ref.slideId || ""]?.timeline
            this.actions = clone(timeline?.actions || [])
            this.shouldLoop = !!timeline?.loop
            endTime = timeline?.endTime
        }
        this.endTime = typeof endTime === "number" && endTime > 0 ? endTime : null

        this.callback(this.actions, { shouldLoop: this.shouldLoop, endTime: this.endTime })
    }

    // TRIM (end point)

    setEndTime(time: number | null) {
        const newTime = typeof time === "number" && time > 0 ? Math.round(time) : null
        if (newTime === this.endTime) return
        this.endTime = newTime
        this.setChanged()
    }

    private applyEndTime(timeline: { endTime?: number }) {
        if (this.endTime === null) delete timeline.endTime
        else timeline.endTime = this.endTime
    }

    toggleLoop() {
        this.shouldLoop = !this.shouldLoop
        this.setChanged()
        return this.shouldLoop
    }

    private getActionIndex(actionId: string) {
        return this.actions.findIndex((a) => a.id === actionId)
    }

    getAction(actionId: string) {
        return this.actions.find((a) => a.id === actionId) || null
    }

    getActions() {
        return this.actions
    }

    addAction(action: TimelineAction) {
        this.actions.push(action)
        this.setChanged()
    }

    deleteActions(actionIds: string[]) {
        actionIds.forEach((id) => {
            const actionIndex = this.getActionIndex(id)
            if (actionIndex !== -1) this.actions.splice(actionIndex, 1)
        })
        this.setChanged()
    }

    updateTimes(dragInitialTimes: Map<string, number>, delta: number) {
        this.actions = this.actions.map((a) => {
            if (!dragInitialTimes.has(a.id)) return a
            return { ...a, time: dragInitialTimes.get(a.id)! + delta }
        })
        this.setChanged()
    }

    updateAction(actionId: string, newData: Partial<TimelineAction>) {
        const actionIndex = this.getActionIndex(actionId)
        if (actionIndex === -1) return

        this.actions[actionIndex] = { ...this.actions[actionIndex], ...newData }
        this.setChanged()
    }

    duplicateActions(actionIds: string[]) {
        const newActions: TimelineAction[] = []
        actionIds.forEach((id) => {
            const action = this.getAction(id)
            if (!action) return

            newActions.push({ ...clone(action), id: uid(6) })
        })

        this.actions.push(...newActions)
        this.setChanged()

        return newActions.map((a) => a.id)
    }

    // DROP

    handleDrop(e: DragEvent, dropTime: number) {
        const existingAudioActions = this.actions.some((a) => a.type === "audio")
        const existingVideoActions = this.actions.some((a) => a.type === "video")

        const selection = get(selected)
        let id: string = selection.id || ""
        let dataToProcess = selection.data || []

        // external files
        const files = e.dataTransfer?.files
        if (files && files.length > 0) {
            for (let i = 0; i < files.length; i++) {
                const file = files[i]

                if (file.type.startsWith("audio/") || getMediaType(getExtension(file.name)) === "audio") {
                    const path = window.api.showFilePath(file)
                    id = "audio"
                    dataToProcess = [{ path, name: file.name }]
                } else if (file.type.startsWith("video/") || getMediaType(getExtension(file.name)) === "video") {
                    const path = window.api.showFilePath(file)
                    id = "video"
                    dataToProcess = [{ path, name: file.name }]
                }
            }
        }

        if (id === "show_drawer") id = "show"
        if (id === "media") {
            const firstItem = dataToProcess[0]
            if (firstItem) {
                const type = firstItem.type || getMediaType(getExtension(firstItem.path || firstItem.name || ""))
                if (type === "video") {
                    id = "video"
                }
            }
        }

        const supportedTypes = Object.keys(timelineSections[this.type] || {})
        if (!id || !dataToProcess.length || !supportedTypes.includes(id)) return

        const layoutRef = getLayoutRef()

        dataToProcess.forEach(async (item) => {
            const time = (id === "audio" && !existingAudioActions) || (id === "video" && !existingVideoActions) ? 0 : dropTime
            const type = id
            const data = await getData()
            const name = getName() || id

            if (data === null) return

            const action: TimelineAction = { id: uid(6), time, type, data, name }
            if (id === "audio") action.duration = await AudioPlayer.getDuration(item.path)
            else if (id === "video") action.duration = await getVideoDuration(item.path)

            this.addAction(action)

            async function getData() {
                if (id === "action") return { triggers: item.triggers || [], actionValues: item.actionValues || {} }
                if (id === "slide") return { id: layoutRef[item.index]?.id, index: item.index, ...(item.line !== undefined ? { line: item.line } : {}) }
                if (id === "show") {
                    let show = get(showsCache)[item.id]
                    if (!show) {
                        await loadShows([item.id])
                        show = get(showsCache)[item.id]
                    }
                    if (!show) return null

                    return { id: item.id, layoutId: show.settings?.activeLayout || "" }
                }

                return item
            }

            function getName() {
                if (id === "slide") {
                    const slideId = layoutRef[item.index]?.id
                    const groupSlideId = layoutRef[item.index]?.parent?.id || slideId
                    const slideGroup = get(showsCache)[item?.showId]?.slides?.[groupSlideId]?.group
                    return slideGroup || ""
                }

                if (id === "show") {
                    return get(shows)[item.id]?.name || ""
                }

                return item.name || ""
            }
        })
    }
}
