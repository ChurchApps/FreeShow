import { get } from "svelte/store"
import { OUTPUT } from "../../types/Channels"
import { getCurrentStyle, getOutputTransitions } from "../components/helpers/output"
import { outputs, styles, transitionData } from "../stores"
import { send } from "./request"
import { easings } from "./transitions"

const MAX_DURATION = 2000
const EASING_STEPS = 20

let animation: Animation | null = null
let clearTimer: NodeJS.Timeout | null = null

/** fade the whole output page like the slide text, when its window is shown or hidden */
export function fadeOutputPage({ id, visible, delay = 0, instant = false }: { id: string; visible: boolean; delay?: number; instant?: boolean }) {
    const page = document.documentElement
    const content = document.querySelector("main")
    const isFading = !!animation
    const currentOpacity = Number(getComputedStyle(page).opacity)

    animation?.cancel()
    animation = null
    if (clearTimer) clearTimeout(clearTimer)

    const style = getCurrentStyle(get(styles), get(outputs)[id]?.style)
    const { type, duration: textDuration = 500, easing } = getOutputTransitions(null, style.transition, get(transitionData), false).text
    const duration = instant || type === "none" ? 0 : Math.min(textDuration, MAX_DURATION)

    // a hidden window always starts transparent, unless it's changed while it is still fading
    const from = visible && !isFading ? 0 : currentOpacity
    const to = visible ? 1 : 0
    // the window is transparent while fading, so the area around the slide has to be a part of the page
    // (the background of the root element or body would cover the window without any opacity)
    if (content) content.style.backgroundColor = get(outputs)[id]?.transparent ? "" : "#000000"

    page.style.opacity = visible ? "" : "0"

    if (!duration) {
        done()
        return
    }

    const ease = easings.find((a) => a.value === easing)?.function || ((t: number) => t)
    const keyframes = Array.from({ length: EASING_STEPS + 1 }, (_, i) => ({ opacity: Math.max(0, Math.min(1, from + (to - from) * ease(i / EASING_STEPS))) }))
    animation = page.animate(keyframes, { duration, delay, fill: "backwards" })
    animation.onfinish = () => {
        animation = null
        done()
    }

    function done() {
        // the window gets its own background back first
        if (visible && content) clearTimer = setTimeout(() => (content.style.backgroundColor = ""), 500)
        if (!instant) send(OUTPUT, ["FADE_DONE"], { id, visible })
    }
}
