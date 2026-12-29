import type { BrowserWindow } from "electron"
import { isLinux } from "../.."
import { OutputHelper } from "../OutputHelper"

const FADE_MS = 150
const STEP_MS = 16

/** Fades a displayed output window via native opacity on Windows/macOS. */
export class OutputFade {
    private static timers = new Map<string, NodeJS.Timeout>()
    private static hiding = new Set<string>()

    static isHiding(id: string) {
        return this.hiding.has(id)
    }

    static fadeIn(id: string, window: BrowserWindow, show: () => void) {
        if (!this.canFade(id, window)) {
            this.reset(id)
            show()
            return
        }
        if (window.isVisible() && !this.isHiding(id)) {
            show()
            return
        }
        this.animate(id, window, true, show)
    }

    static fadeOut(id: string, window: BrowserWindow, hide: () => void) {
        if (this.isHiding(id)) return
        if (!window.isVisible() || !this.canFade(id, window)) {
            this.reset(id)
            hide()
            return
        }
        this.animate(id, window, false, hide)
    }

    static reset(id: string) {
        this.cancel(id)
        const window = OutputHelper.getOutput(id)?.window
        if (window && !window.isDestroyed() && !isLinux) window.setOpacity(1)
    }

    static remove(id: string) {
        this.cancel(id)
    }

    private static canFade(id: string, window: BrowserWindow) {
        if (isLinux) return false
        const output = OutputHelper.getOutput(id)
        if (!output || output.osr || output.invisible || OutputHelper.renderWindow(output) !== window) return false
        return !Object.values(output.captureOptions?.options || {}).some(Boolean)
    }

    private static animate(id: string, window: BrowserWindow, visible: boolean, action: () => void) {
        this.cancel(id)
        const wasVisible = window.isVisible()
        const from = wasVisible ? window.getOpacity() : 0
        const to = visible ? 1 : 0
        const steps = Math.max(1, Math.round(FADE_MS / STEP_MS))
        let step = 0

        if (visible) {
            window.setOpacity(from)
            if (!wasVisible) action()
        } else {
            this.hiding.add(id)
        }

        const timer = setInterval(() => {
            if (window.isDestroyed()) {
                this.cancel(id)
                return
            }
            step++
            const t = Math.min(1, step / steps)
            window.setOpacity(from + (to - from) * t)
            if (t >= 1) {
                this.cancel(id)
                if (!visible) {
                    action()
                    window.setOpacity(1)
                }
            }
        }, STEP_MS)
        this.timers.set(id, timer)
    }

    private static cancel(id: string) {
        const timer = this.timers.get(id)
        if (timer) clearInterval(timer)
        this.timers.delete(id)
        this.hiding.delete(id)
    }
}
