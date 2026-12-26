import type { BrowserWindow } from "electron"
import { isLinux } from "../.."
import { OUTPUT } from "../../../types/Channels"
import { OutputHelper } from "../OutputHelper"

// Fades the page of a displayed output when its window is shown or hidden,
// so it looks like the slide transition instead of depending on the animation of the window manager.
export class OutputFade {
    // the page limits its duration to 2 seconds, so this is only reached if it does not respond
    private static readonly MAX_WAIT_MS = 2500
    // the window managers on Linux animate new windows, it should be done before any content is visible
    private static readonly LINUX_SHOW_DELAY_MS = 150

    private static pending = new Map<string, { visible: boolean; timeout: NodeJS.Timeout; onDone: () => void }>()
    // hidden with a transparent page
    private static faded = new Set<string>()

    static isHiding(id: string) {
        return this.pending.get(id)?.visible === false
    }

    static fadeIn(id: string, window: BrowserWindow, show: () => void) {
        if (!this.canFade(id, window)) {
            this.reset(id)
            show()
            return
        }

        // still visible, just reverse it
        const delay = isLinux && !this.isHiding(id) ? this.LINUX_SHOW_DELAY_MS : 0
        const alreadyVisible = window.isVisible() && !this.isHiding(id)
        show()
        if (alreadyVisible) return

        this.start(id, window, true, delay, () => this.restoreBackground(id))
    }

    static fadeOut(id: string, window: BrowserWindow, hide: () => void) {
        if (this.isHiding(id)) return

        if (!window.isVisible() || !this.canFade(id, window)) {
            if (this.pending.has(id)) this.reset(id)
            hide()
            return
        }

        this.start(id, window, false, 0, () => {
            this.faded.add(id)
            hide()
        })
    }

    /** the page has completed its fade */
    static done(sender: Electron.WebContents, data: { id: string; visible: boolean }) {
        const pending = this.pending.get(data?.id)
        if (!pending || pending.visible !== data.visible || OutputHelper.getOutput(data.id)?.window?.webContents !== sender) return

        this.finish(data.id)
    }

    /** show the page right away, needed if a hidden window will be captured */
    static reset(id: string) {
        const isPending = this.pending.has(id)
        if (this.isHiding(id)) this.finish(id)
        else this.cancel(id)
        if (!this.faded.delete(id) && !isPending) return

        this.send(id, { visible: true, instant: true })
        this.restoreBackground(id)
    }

    static remove(id: string) {
        this.cancel(id)
        this.faded.delete(id)
    }

    // the captured page should always be fully visible
    private static canFade(id: string, window: BrowserWindow) {
        const output = OutputHelper.getOutput(id)
        if (!output || output.osr || output.invisible || OutputHelper.renderWindow(output) !== window) return false
        const isCaptured = Object.values(output.captureOptions?.options || {}).some(Boolean)
        return !isCaptured
    }

    private static start(id: string, window: BrowserWindow, visible: boolean, delay: number, onDone: () => void) {
        this.cancel(id)
        this.faded.delete(id)

        window.setBackgroundColor("#00000000")
        this.pending.set(id, { visible, onDone, timeout: setTimeout(() => this.finish(id), this.MAX_WAIT_MS + delay) })
        this.send(id, { visible, delay })
    }

    // only the displayed window, not its capture surface
    private static send(id: string, data: { visible: boolean; delay?: number; instant?: boolean }) {
        const window = OutputHelper.getOutput(id)?.window
        if (window && !window.isDestroyed()) window.webContents.send(OUTPUT, { channel: "FADE", data: { id, ...data } })
    }

    private static restoreBackground(id: string) {
        const output = OutputHelper.getOutput(id)
        if (!output?.window || output.window.isDestroyed()) return

        if (OutputHelper.renderWindow(output) === output.window) OutputHelper.Lifecycle.updateRenderBackground(id)
        else output.window.setBackgroundColor(output.transparent ? "#00000000" : "#000000")
    }

    private static finish(id: string) {
        const pending = this.pending.get(id)
        if (!pending) return

        this.cancel(id)
        if (OutputHelper.getOutput(id)?.window?.isDestroyed() === false) pending.onDone()
    }

    private static cancel(id: string) {
        clearTimeout(this.pending.get(id)?.timeout)
        this.pending.delete(id)
    }
}
