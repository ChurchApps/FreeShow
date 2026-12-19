import { afterEach, describe, expect, it, vi } from "vitest"
import { BlackmagicSender } from "./BlackmagicSender"

describe("BlackmagicSender keying", () => {
    describe("resolveExternalKeying", () => {
        const both = { supportsExternalKeying: true, supportsInternalKeying: true }

        it("keeps the previous default: external when supported", () => {
            expect(BlackmagicSender.resolveExternalKeying(both, undefined)).toBe(true)
            expect(BlackmagicSender.resolveExternalKeying(undefined, undefined)).toBe(true)
            expect(BlackmagicSender.resolveExternalKeying({ supportsExternalKeying: false, supportsInternalKeying: true }, undefined)).toBe(false)
        })

        it("uses internal keying when chosen and supported", () => {
            expect(BlackmagicSender.resolveExternalKeying(both, false)).toBe(false)
        })

        it("falls back to the mode the device supports", () => {
            expect(BlackmagicSender.resolveExternalKeying({ supportsExternalKeying: true, supportsInternalKeying: false }, false)).toBe(true)
            expect(BlackmagicSender.resolveExternalKeying({ supportsExternalKeying: false, supportsInternalKeying: true }, true)).toBe(false)
        })
    })

    describe("convertVideoFrameFormat alpha", () => {
        const size = { width: 1, height: 1 }
        // premultiplied white at 50 % (as rendered by Chromium)
        const frame = () => Buffer.from([128, 128, 128, 128])

        it("sends premultiplied pixels unchanged", () => {
            BlackmagicSender.devicePixelMode = "BGRA"
            expect([...BlackmagicSender.convertVideoFrameFormat(frame(), "8-bit BGRA", size, undefined, false)]).toEqual([128, 128, 128, 128])
        })

        it("un-premultiplies for straight alpha", () => {
            BlackmagicSender.devicePixelMode = "BGRA"
            const out = BlackmagicSender.convertVideoFrameFormat(frame(), "8-bit BGRA", size, undefined, true)
            expect(out[3]).toBe(128)
            expect(out[0]).toBeGreaterThanOrEqual(254)
        })
    })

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
            const second = BlackmagicSender.initializeDevice("race-1", 7, "1080p50", "8-bit BGRA", true, 2, "rec709", { premultiplied: true })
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
