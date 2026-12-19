import { afterEach, describe, expect, it, vi } from "vitest"
import { BlackmagicSender } from "./BlackmagicSender"

describe("BlackmagicSender", () => {
    describe("initializeDevice while another initialization is running", () => {
        afterEach(() => {
            vi.restoreAllMocks()
            BlackmagicSender.playbackData = {}
        })

        function mockInit() {
            const calls: string[] = []
            vi.spyOn(BlackmagicSender, "_performInitializeDevice").mockImplementation(async (id, deviceIndex, _mode, pixelFormat) => {
                calls.push(pixelFormat)
                await new Promise((r) => setTimeout(r, 20))
                // the real initialization stores the open device
                BlackmagicSender.playbackData[id] = { deviceIndex } as any
                return true
            })
            return calls
        }

        it("applies a newer pixel format after the running initialization", async () => {
            const calls = mockInit()
            const first = BlackmagicSender.initializeDevice("race-1", 7, "1080p50", "8-bit YUV", true)
            const second = BlackmagicSender.initializeDevice("race-1", 7, "1080p50", "8-bit BGRA", true)
            await Promise.all([first, second])
            expect(calls).toEqual(["8-bit YUV", "8-bit BGRA"])
        })

        it("does not initialize twice for the same settings", async () => {
            const calls = mockInit()
            await Promise.all([BlackmagicSender.initializeDevice("race-2", 8, "1080p50", "8-bit BGRA", true), BlackmagicSender.initializeDevice("race-2", 8, "1080p50", "8-bit BGRA", true)])
            expect(calls).toEqual(["8-bit BGRA"])
        })
    })
})
