import type { Transition } from "../../types/Show"

type FadeTiming = Partial<Pick<Transition, "type" | "duration" | "easing" | "delay">>

function getFadeTiming({ type = "fade", duration = 500, easing = "sine", delay = 0 }: FadeTiming) {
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
