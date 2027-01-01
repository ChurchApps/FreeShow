import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../stores", () => ({ playingVideoState: {} }))

const { syncVideoToAudio } = await import("./videoSync")

const DURATION = 20
const TICKS_PER_SECOND = 10
const TICK = 1 / TICKS_PER_SECOND

/** a looping video that stands still while it seeks */
class FakeVideo {
    paused = false
    loop = true
    duration = DURATION
    readyState = 4
    playbackRate = 1
    seeks = 0
    private time = 0
    private seekingFor = 0

    /** @param seekTimes how long each seek takes, in seconds; the last one repeats */
    constructor(private seekTimes: number[]) {}

    get seeking() {
        return this.seekingFor > 0
    }
    get currentTime() {
        return this.time
    }
    set currentTime(value: number) {
        this.seekingFor = this.seekTimes[Math.min(this.seeks, this.seekTimes.length - 1)]
        this.seeks++
        this.time = value
    }

    advance(seconds: number) {
        if (this.seeking) this.seekingFor -= seconds
        else this.time = (this.time + seconds * this.playbackRate) % DURATION
    }
}

/** plays for a minute, with the clock jumping 5 seconds ahead at the given times */
function play(seekTimes: number[], jumpsAt: number[]) {
    const video = new FakeVideo(seekTimes)
    let clock = 0
    let last: number | null = null
    for (let tick = 0; tick < 60 * TICKS_PER_SECOND; tick++) {
        vi.advanceTimersByTime(TICK * 1000)
        video.advance(TICK)
        clock = (clock + TICK + (jumpsAt.includes(tick / TICKS_PER_SECOND) ? 5 : 0)) % DURATION
        syncVideoToAudio(video as unknown as HTMLVideoElement, clock, last)
        last = clock
    }
    return { seeks: video.seeks, drift: Math.abs(video.currentTime - clock) }
}

describe("syncVideoToAudio", () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ["performance"] }))
    afterEach(() => void vi.useRealTimers())

    it("seeks once per jump when seeking is fast", () => {
        const { seeks, drift } = play([0.1], [10, 30])
        expect(seeks).toBe(2)
        expect(drift).toBeLessThan(0.1)
    })

    it.each([1.2, 2, 3])("gets back in sync when every seek takes %ss", (seekTime) => {
        const { seeks, drift } = play([seekTime], [10])
        expect(seeks).toBeLessThanOrEqual(3)
        expect(drift).toBeLessThan(0.3)
    })

    it("does not overshoot after a single slow seek", () => {
        // the slow one lands behind and is corrected, the next jump is not
        const { seeks } = play([1.9, 0.1], [10, 30])
        expect(seeks).toBe(3)
    })
})
