import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createIdleWatchdog, createImportRegistry, createImportTimeoutError, getAbortError, ImportCancelledError, isCancelledError, raceAbort, throwIfAborted } from "./importControl"

describe("cancel errors", () => {
    it("recognises cancelled and timed out imports", () => {
        expect(isCancelledError(new ImportCancelledError())).toBe(true)
        expect(isCancelledError(createImportTimeoutError())).toBe(true)
        expect(isCancelledError(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(true)
        expect(isCancelledError(new Error("boom"))).toBe(false)
        expect(isCancelledError(undefined)).toBe(false)
    })

    it("uses the reason of the signal", () => {
        const controller = new AbortController()
        controller.abort(createImportTimeoutError("too slow"))
        expect(getAbortError(controller.signal).message).toBe("too slow")
        expect(() => throwIfAborted(controller.signal)).toThrow("too slow")

        const plain = new AbortController()
        plain.abort()
        expect(isCancelledError(getAbortError(plain.signal))).toBe(true)
        expect(() => throwIfAborted(undefined)).not.toThrow()
    })
})

describe("raceAbort", () => {
    it("returns the result when it is not aborted", async () => {
        const controller = new AbortController()
        expect(await raceAbort(Promise.resolve(5), controller.signal)).toBe(5)
        expect(await raceAbort(Promise.resolve(6))).toBe(6)
    })

    it("does not wait for a promise that never ends once the signal is aborted", async () => {
        const controller = new AbortController()
        const waiting = raceAbort(new Promise<number>(() => {}), controller.signal)
        controller.abort(new ImportCancelledError("stop"))
        await expect(waiting).rejects.toThrow("stop")
    })

    it("rejects at once with an aborted signal and keeps the errors of the promise", async () => {
        const controller = new AbortController()
        await expect(raceAbort(Promise.reject(new Error("render failed")), controller.signal)).rejects.toThrow("render failed")

        controller.abort()
        await expect(raceAbort(Promise.resolve(1), controller.signal)).rejects.toThrow("Cancelled")
    })
})

describe("idle watchdog", () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it("fires when nothing happens for the idle time", () => {
        const onTimeout = vi.fn()
        createIdleWatchdog(1000, onTimeout)

        vi.advanceTimersByTime(999)
        expect(onTimeout).not.toHaveBeenCalled()
        vi.advanceTimersByTime(2)
        expect(onTimeout).toHaveBeenCalledTimes(1)

        // only once
        vi.advanceTimersByTime(5000)
        expect(onTimeout).toHaveBeenCalledTimes(1)
    })

    it("is restarted by activity", () => {
        const onTimeout = vi.fn()
        const watchdog = createIdleWatchdog(1000, onTimeout)

        for (let i = 0; i < 5; i++) {
            vi.advanceTimersByTime(800)
            watchdog.poke()
        }
        expect(onTimeout).not.toHaveBeenCalled()

        vi.advanceTimersByTime(1001)
        expect(onTimeout).toHaveBeenCalledTimes(1)
    })

    it("does not fire after it was stopped", () => {
        const onTimeout = vi.fn()
        const watchdog = createIdleWatchdog(1000, onTimeout)
        watchdog.stop()
        watchdog.poke()

        vi.advanceTimersByTime(10000)
        expect(onTimeout).not.toHaveBeenCalled()
    })
})

describe("import registry", () => {
    it("cancels a running import by file", () => {
        const registry = createImportRegistry()
        const controller = registry.start("a.pptx")
        const other = registry.start("b.pptx")

        expect(registry.cancel("a.pptx")).toBe(true)
        expect(controller.signal.aborted).toBe(true)
        expect(isCancelledError(getAbortError(controller.signal))).toBe(true)
        expect(other.signal.aborted).toBe(false)
        expect(registry.cancel("unknown.pptx")).toBe(false)
    })

    it("forgets finished imports and replaces an import of the same file", () => {
        const registry = createImportRegistry()
        const first = registry.start("a.pptx")
        const second = registry.start("a.pptx")
        expect(first.signal.aborted).toBe(true)
        expect(second.signal.aborted).toBe(false)

        // the old import ending does not remove the new one
        registry.finish("a.pptx", first)
        expect(registry.size()).toBe(1)
        registry.finish("a.pptx", second)
        expect(registry.size()).toBe(0)
        expect(registry.cancel("a.pptx")).toBe(false)
    })
})
