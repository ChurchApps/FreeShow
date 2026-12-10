import { get } from "svelte/store"
import { outputs, slideTimers } from "../../stores"
import { playFolder } from "../../utils/shortcuts"
import { clone } from "./array"
import { startFolderTimer } from "./output"
import { OutputHelper } from "./OutputHelper"

export function newSlideTimer(timerId: string, duration: number, folderPath = "") {
    if (duration <= 0) return

    if (get(slideTimers)[timerId]) {
        get(slideTimers)[timerId]?.timer?.clear()
    }

    slideTimers.update((a) => {
        a[timerId] = { time: 0, paused: true, sliderTimer: null, autoPlay: true, max: duration, timer: new Timer(timerEnded, duration * 1000, timerId), data: folderPath }
        return a
    })

    setTimeout(() => {
        get(slideTimers)[timerId]?.timer?.resume()
    }, 10)

    function timerEnded(id: string) {
        if (!get(slideTimers)[id]) return

        const data = get(slideTimers)[id].data || ""
        const syncedIds = data ? [id] : getSyncedTimerIds(id)

        outputs.update((a) => {
            syncedIds.forEach((outputId) => {
                if (a[outputId]?.out) a[outputId].out.transition = null
            })
            return a
        })

        slideTimers.update((a) => {
            syncedIds.forEach((outputId) => delete a[outputId])
            return a
        })

        if (data) {
            if (data.endsWith(".pdf")) {
                startFolderTimer(data, { type: "pdf", path: "" })
                OutputHelper.advanceOutput(id, "", { playNext: true })
            } else {
                playFolder(data)
            }
            return
        }

        syncedIds.forEach((outputId) => OutputHelper.advanceOutput(outputId, "", { playNext: true }))
    }
}

// if multiple outputs have timers that are essentially the same, then advance at the same time
function getSyncedTimerIds(id: string): string[] {
    const timers = get(slideTimers)
    const outs = get(outputs)
    const slide = outs[id]?.out?.slide
    const max = timers[id]?.max
    if (!slide?.id) return [id]

    const ids = [id]
    for (const [otherId, otherTimer] of Object.entries(timers)) {
        if (otherId === id || !otherTimer || otherTimer.paused || !otherTimer.autoPlay || otherTimer.data || otherTimer.max !== max) continue

        const otherSlide = outs[otherId]?.out?.slide
        const sameSlide = otherSlide?.id === slide.id && otherSlide?.layout === slide.layout && otherSlide?.index === slide.index && otherSlide?.line === slide.line
        if (!sameSlide) continue

        const remaining = otherTimer.remaining && otherTimer.start ? otherTimer.remaining - (Date.now() - otherTimer.start) : (otherTimer.max - otherTimer.time) * 1000
        if (remaining <= 500) {
            otherTimer.timer?.clear()
            ids.push(otherId)
        }
    }
    return ids
}

const Timer: any = function (this: any, callback: (id: string) => void, delay: number, timerId: string) {
    let timeout: NodeJS.Timeout | null
    let start: number
    let remaining: number = delay
    let options: any = {}

    this.clear = () => {
        if (timeout) clearTimeout(timeout)
        clearTimeout(options.sliderTimer)
        timeout = null
        options.sliderTimer = null
        slideTimers.update((a) => {
            delete a[timerId]
            return a
        })
    }

    this.pause = () => {
        options = get(slideTimers)[timerId]
        if (timeout) clearTimeout(timeout)
        clearTimeout(options.sliderTimer)
        timeout = null
        options.sliderTimer = null
        options.autoPlay = false
        remaining -= Date.now() - start
        options.time = options.max - remaining / 1000
        options.paused = true
        update()
    }

    this.resume = () => {
        if (timeout) return
        options = get(slideTimers)[timerId]
        if (!options) return
        start = Date.now()
        remaining = (options.max - options.time) * 1000
        options.remaining = remaining
        options.autoPlay = true
        timeout = setTimeout(() => {
            if (timeout) clearTimeout(timeout)
            timeout = null
            callback(timerId)
        }, remaining)
        options.paused = false
        sliderTime(timerId)
        update()
    }

    function update() {
        slideTimers.update((a) => {
            a[timerId] = { ...options, start }
            return a
        })
    }

    // if (options.autoPlay) this.resume()
}

function sliderTime(id: any) {
    let options = get(slideTimers)[id]
    if (!options) return
    if (options.sliderTimer || !options.timer || options.paused || !options.autoPlay) return

    options.sliderTimer = setTimeout(() => {
        options = clone(get(slideTimers)[id])
        if (!options || !options.sliderTimer || !options.timer || options.paused) return

        slideTimers.update((a) => {
            if (!options.remaining || !options.start) return a

            const remaining = options.remaining - (Date.now() - options.start)
            a[id].time = options.max - remaining / 1000
            a[id].time = Math.min(a[id].time, options.max)

            a[id].sliderTimer = null
            return a
        })

        setTimeout(() => {
            sliderTime(id)
        }, 10)
    }, 50)
}
