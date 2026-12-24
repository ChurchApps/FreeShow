import { writable } from "svelte/store"
import type { Transition } from "../../types/Show"
import { transitionDefaults } from "./transitions"

export type IntroState = "auto" | "waiting" | "ready"

type FadeTiming = Partial<Pick<Transition, "type" | "duration" | "easing" | "delay">>

const FADE_END_MARGIN_MS = 100

function getFadeTiming({ type = transitionDefaults.type, duration = transitionDefaults.duration, easing = transitionDefaults.easing, delay = transitionDefaults.delay }: FadeTiming) {
    return { type, duration, easing, delay }
}

export function isCrossfade(outgoing: FadeTiming, incoming: FadeTiming) {
    const outro = getFadeTiming(outgoing)
    const intro = getFadeTiming(incoming)
    return outro.type === "fade" && intro.type === "fade" && outro.duration > 0 && outro.duration === intro.duration && outro.easing === intro.easing && outro.delay === intro.delay
}

export function getStackedAlpha(alpha: number, alphaAbove: number) {
    if (alphaAbove >= 1) return alpha
    return Math.min(1, alpha / (1 - alphaAbove))
}

export function createCrossfades() {
    const { subscribe, set, update } = writable<{ [key: string]: boolean }>({})
    const timers = new Map<string, ReturnType<typeof setTimeout>>()

    function setAdditive(key: string, isAdditive: boolean) {
        update((crossfades) => ({ ...crossfades, [key]: isAdditive }))
    }

    function start(key: string, outgoing: FadeTiming, incoming: FadeTiming, startsTogether = true) {
        const isInterrupting = timers.has(key)
        clearTimeout(timers.get(key))

        const longestDuration = Math.max(getFadeTiming(outgoing).duration, getFadeTiming(incoming).duration)
        const timer = setTimeout(() => {
            timers.delete(key)
            setAdditive(key, false)
        }, longestDuration + FADE_END_MARGIN_MS)
        timers.set(key, timer)

        setAdditive(key, startsTogether && !isInterrupting && isCrossfade(outgoing, incoming))
    }

    function cancel() {
        set({})
    }

    function destroy() {
        timers.forEach((timer) => clearTimeout(timer))
        timers.clear()
    }

    return { subscribe, start, cancel, destroy }
}
