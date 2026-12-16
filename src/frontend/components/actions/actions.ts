import { writable, get } from "svelte/store"
import { uid } from "uid"
import { gainToDb, MIN_DB } from "../../audio/dBUtils"
import { actionHistory, actions, audioPlaylists, audioRouting, audioStreams, outputs, runningActions, scenes, shows, stageShows, styles } from "../../stores"
import { newToast, wait } from "../../utils/common"
import { translateText } from "../../utils/language"
import { getShowBPM } from "../drawer/audio/metronome"
import { getDynamicValue, isConditionMet } from "../edit/scripts/itemHelpers"
import { clone, keysToID } from "../helpers/array"
import { history } from "../helpers/history"
import { getFirstActiveOutput } from "../helpers/output"
import { getLayoutRef } from "../helpers/show"
import { _show } from "../helpers/shows"
import { actionData } from "./actionData"
import type { API_toggle } from "./api"
import { API_ACTIONS } from "./api"
import { sortByClosestMatch } from "./apiHelper"
import { convertOldMidiToNewAction } from "./midi"

export const actionTimeouts = writable(0)
const activeActionWaiters = new Set<() => void>()

export function stopAllActionTimeouts() {
    activeActionWaiters.forEach((cancel) => cancel())
    activeActionWaiters.clear()
    actionTimeouts.set(0)
    runningActions.set([])
}

export function runActionId(id: string, source = "action") {
    const action = get(actions)[id]
    if (!action) return

    runAction({ ...action, id }, { source })
}

export function runActionByName(name: string, source = "action") {
    if (name.includes("{")) name = getDynamicValue(name)
    const sortedActions = sortByClosestMatch(keysToID(get(actions)), name)
    if (!sortedActions.length) return
    runAction(sortedActions[0], { source })
}

const MAX_ACTION_HISTORY_ENTRIES = 200
const loopPrevention = { actionId: "", count: 0, timeout: null as NodeJS.Timeout | null }
export async function runAction(action, { midiIndex = -1, slideIndex = -1, outputIds = [] as string[], source = "action" } = {}, isCategoryAction = false) {
    // console.log(action)
    if (!action) return
    action = convertOldMidiToNewAction(action)

    const actionTriggers = action.triggers || []
    if (!actionTriggers.length) return

    // prevent infinite loops
    // if it's run more than once every 10ms it's probably looping
    if (loopPrevention.actionId === action.id) {
        loopPrevention.count++
        if (loopPrevention.count > 10) return
    } else {
        loopPrevention.actionId = action.id
        if (loopPrevention.timeout) clearTimeout(loopPrevention.timeout)
        loopPrevention.timeout = setTimeout(() => {
            loopPrevention.actionId = ""
            loopPrevention.count = 0
        }, 100)
    }

    const actionValues = action.actionValues || {}
    const actionConditions = action.conditions || {}

    // set to active
    runningActions.set([...get(runningActions), action.id])

    let stopped = false
    for (const actionId of actionTriggers) {
        if (stopped) break
        await runTrigger(actionId)
    }

    // remove from active (timeout to show outline)
    setTimeout(() => {
        runningActions.update((a) => {
            const currentIndex = a.findIndex((id) => action.id === id)
            if (currentIndex < 0) return a
            a.splice(currentIndex, 1)
            return a
        })
    }, 20)

    async function runTrigger(actionId: string) {
        const condition = actionConditions[actionId]
        if (condition && !isConditionMet(condition, "", "default", null, true)) return

        let triggerData = actionValues[actionId] || {}
        if (midiIndex > -1) triggerData = { ...triggerData, index: midiIndex }

        actionId = getActionTriggerId(actionId)

        if (actionId === "wait") {
            await new Promise<void>((resolve) => {
                let timeoutId: NodeJS.Timeout | null = null
                const finish = (cancelled = false) => {
                    if (timeoutId) clearTimeout(timeoutId)
                    if (cancelled) stopped = true
                    activeActionWaiters.delete(cancel)
                    actionTimeouts.set(activeActionWaiters.size)
                    resolve()
                }
                const cancel = () => finish(true)
                timeoutId = setTimeout(finish, (triggerData.number || 0) * 1000)
                activeActionWaiters.add(cancel)
                actionTimeouts.set(activeActionWaiters.size)
            })
            return
        }

        if (!API_ACTIONS[actionId]) {
            console.error("Missing API for trigger")
            return
        }

        if (actionId === "start_slide_timers" && slideIndex > -1) {
            const outputRef = outputIds.map((id) => get(outputs)[id]?.out?.slide).find(Boolean) || getFirstActiveOutput()?.out?.slide
            const showId = outputRef?.id || "active"
            const layoutRef = _show(showId)
                .layouts(outputRef?.layout ? [outputRef.layout] : "active")
                .ref()[0]
            if (layoutRef) {
                const slideId = layoutRef[slideIndex]?.id || ""
                const overlayIds = layoutRef[slideIndex]?.data?.overlays || []
                triggerData = { showId, slideId, overlayIds }
            }
        } else if (actionId === "send_midi" && triggerData.midi) triggerData = triggerData.midi

        if (actionId === "clear_slide" && !isCategoryAction) {
            // without this slide content might get "stuck", if cleared when transitioning
            await wait(10)
        }

        await API_ACTIONS[actionId](triggerData, { source })

        // add to history
        actionHistory.update((a) => {
            const time = Date.now()

            const previous = clone(a[0] || {})
            previous.count = 1
            previous.time = time

            const data = { action: actionId, data: triggerData, time, count: 1, source }
            const matchingPrevious = JSON.stringify(previous) === JSON.stringify(data)

            if (matchingPrevious) {
                a[0].time = time
                a[0].count++
            } else {
                a.unshift(data)
            }

            if (a.length > MAX_ACTION_HISTORY_ENTRIES) {
                a = a.slice(0, MAX_ACTION_HISTORY_ENTRIES)
            }

            return a
        })
    }
}

export function toggleAction(data: API_toggle) {
    if (!data.id) return

    actions.update((a) => {
        if (!a[data.id]) return a

        const previousValue = a[data.id].enabled ?? true
        a[data.id].enabled = data.value ?? !previousValue

        return a
    })
}

let startupActionsTriggered = false
export function checkStartupActions() {
    if (startupActionsTriggered) return
    startupActionsTriggered = true

    customActionActivation("startup")
}

export function customActionActivation(id: string, specificActivation: any = null) {
    let actionTriggered = false
    Object.keys(get(actions)).forEach((actionId) => {
        const action = get(actions)[actionId]

        if (action.customActivation !== id || action.enabled === false) return
        if (specificActivation && action.specificActivation?.includes(id) && (!action.specificActivation.split("__")[1] || action.specificActivation.split("__")[1] !== specificActivation)) return

        runAction(action, { source: "custom_activation" })
        actionTriggered = true
    })

    if (actionTriggered && id === "startup") {
        newToast("toast.starting_action")
    }
}

export function isMatchingSlideAction(existingAction: any, triggerId: string, newActionValues: any = {}, canAddMultiple = false): boolean {
    // different action triggers
    const actionTriggerId = getActionTriggerId(existingAction?.triggers?.[0])
    if (actionTriggerId !== triggerId) return false

    // special handling for "start_scene" trigger: allow multiple if "bindings" are different
    if (triggerId === "start_scene") {
        const currentScenes = get(scenes)
        const existingSceneId = existingAction.actionValues?.start_scene?.id
        const newSceneId = newActionValues?.start_scene?.id ?? newActionValues?.id
        const existingBindings = (currentScenes[existingSceneId]?.bindings || []).slice().sort()
        const newBindings = (currentScenes[newSceneId]?.bindings || []).slice().sort()
        return JSON.stringify(existingBindings) === JSON.stringify(newBindings)
    }

    // if action cannot have multiple instances, replace any existing
    if (!canAddMultiple) return true

    // if action can have multiple instances, only replace if values are exactly the same
    const newValues = newActionValues?.[triggerId] !== undefined ? newActionValues : { [triggerId]: newActionValues }
    return JSON.stringify(existingAction.actionValues) === JSON.stringify(newValues)
}

export function addSlideAction(slideIndex: number, actionId: string, actionValue: any = {}, allowMultiple = false) {
    if (slideIndex < 0) return

    const ref = getLayoutRef()
    if (!ref[slideIndex]) return

    const slideActions = clone(ref[slideIndex].data?.actions) || {}

    const id = uid()
    if (!slideActions.slideActions) slideActions.slideActions = []
    const actionValues: { [key: string]: any } = {}
    if (actionValue) actionValues[actionId] = actionValue

    const action = { id, triggers: [actionId], actionValues }

    // Check if this action type can have multiple instances
    const data = actionData[actionId]
    const canAddMultiple = data?.canAddMultiple || allowMultiple

    const existingIndex = slideActions.slideActions.findIndex((a) => isMatchingSlideAction(a, actionId, actionValues, canAddMultiple))
    if (existingIndex > -1) slideActions.slideActions[existingIndex] = { ...action, id: slideActions.slideActions[existingIndex].id }
    else slideActions.slideActions.push(action)

    history({ id: "SHOW_LAYOUT", newData: { key: "actions", data: slideActions, indexes: [slideIndex] } })
}

export function slideHasAction(slideActions: any, key: string) {
    return slideActions?.slideActions?.find((a) => a.triggers?.includes(key))
}

export function getActionIcon(id: string) {
    const actionTriggers = get(actions)[id]?.triggers || {}
    if (actionTriggers.length > 1) return "actions"

    const trigger = getActionTriggerId(actionTriggers[0])
    return actionData[trigger]?.icon || "actions"
}

export function getActionTriggerId(id: string) {
    let trigger = id || ""
    if (trigger.includes(":")) trigger = trigger.slice(0, trigger.indexOf(":"))
    return trigger
}

// extra names

const namedObjects = {
    run_action: () => get(actions),
    start_show: () => get(shows),
    id_select_show: () => get(shows),
    start_scene: () => get(scenes),
    start_audio_stream: () => get(audioStreams),
    start_playlist: () => get(audioPlaylists),
    id_select_stage_layout: () => get(stageShows),
    start_output_recording: () => get(outputs),
    stop_output_recording: () => get(outputs)
}
export function getActionName(actionId: string, actionValue: any): string {
    if (!actionValue) return ""

    if (actionId === "change_output_style") {
        return get(styles)[actionValue.outputStyle]?.name || ""
    }

    if (actionId === "start_metronome") {
        const beats = (actionValue.beats || 4) === 4 ? "" : " | " + actionValue.beats
        if (actionValue.metadataBPM) actionValue.tempo = getShowBPM()
        return (actionValue.tempo || 120) + beats
    }

    if (actionId === "change_volume") {
        const chName = actionValue.channelId && actionValue.channelId !== "main" ? (get(audioRouting)?.channels?.find((c) => c.id === actionValue.channelId)?.name || actionValue.channelId) + ": " : ""
        const rawVolume = Number(actionValue.volume ?? 1)
        const volumeValue = rawVolume > 5 ? rawVolume / 100 : rawVolume
        const dbValue = Math.max(MIN_DB, Math.min(6, gainToDb(volumeValue)))
        return `${chName}${dbValue.toFixed(1)} dB`
    }

    if (actionId === "mute") {
        const channelId = actionValue.id || "main"
        const ch = get(audioRouting)?.channels?.find((c) => c.id === channelId)
        const chName = ch?.name || (channelId === "main" ? translateText("audio.main") : channelId)
        const state = typeof actionValue.value === "boolean" ? (actionValue.value ? translateText("actions.mute") : translateText("actions.unmute")) : "Toggle"
        return `${chName}: ${state}`
    }

    if (!namedObjects[actionId]) return ""

    return namedObjects[actionId]()[actionValue.id]?.name || ""
}
