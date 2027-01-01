import type { BrowserWindow } from "electron"
import { EventEmitter } from "events"
import { beforeEach, describe, expect, it, vi } from "vitest"

const WAIT = 0
const RELOAD = 1

const showMessageBox = vi.fn()
vi.mock("electron", () => ({ dialog: { showMessageBox } }))
vi.mock("../IPC/responsesMain", () => ({ createLog: (err: Error) => err, logError: vi.fn() }))

const { watchForHang } = await import("./hangRecovery")
const settle = () => new Promise((resolve) => setImmediate(resolve))

describe("watchForHang", () => {
    const reload = vi.fn()
    let window: EventEmitter

    beforeEach(() => {
        vi.clearAllMocks()
        window = new EventEmitter()
        watchForHang(window as BrowserWindow, () => ({ preview: { reload: "Last på nytt" } }), reload)
    })

    it("reloads when asked to", async () => {
        showMessageBox.mockResolvedValue({ response: RELOAD })
        window.emit("unresponsive")
        await settle()

        expect(reload).toHaveBeenCalledOnce()
    })

    it("asks again if it is still stuck after waiting", async () => {
        showMessageBox.mockResolvedValue({ response: WAIT })
        window.emit("unresponsive")
        await settle()
        window.emit("unresponsive")
        await settle()

        expect(showMessageBox).toHaveBeenCalledTimes(2)
        expect(reload).not.toHaveBeenCalled()
    })

    it("shows one prompt at a time, and closes it when the window recovers", async () => {
        // an aborted message box answers with its cancelId
        showMessageBox.mockImplementation((_window, { signal, cancelId }) => new Promise((resolve) => signal.addEventListener("abort", () => resolve({ response: cancelId }))))
        window.emit("unresponsive")
        window.emit("unresponsive")
        window.emit("responsive")
        await settle()

        expect(showMessageBox).toHaveBeenCalledOnce()
        expect(reload).not.toHaveBeenCalled()
    })

    it("uses the app's language, with English as fallback", () => {
        showMessageBox.mockResolvedValue({ response: WAIT })
        window.emit("unresponsive")

        expect(showMessageBox.mock.calls[0][1].buttons).toEqual(["Wait", "Last på nytt"])
    })
})
