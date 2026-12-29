import type { BrowserWindow } from "electron"
import { isLinux } from "../.."
import { OutputHelper } from "../OutputHelper"

const DEFAULT_FADE_MS = 150
const MAX_FADE_MS = 2000
const STEP_MS = 16
// window managers on Linux animate windows when shown and hidden (GNOME scales them), keep it transparent during that
const LINUX_ANIMATION_MS = 200

/** Fades a displayed output window via native opacity. */
export class OutputFade {
    private static active = new Map<string, { timer: NodeJS.Timeout; hiding: boolean }>()

    static isHiding(id: string) {
        return !!this.active.get(id)?.hiding
    }

    static fadeIn(id: string, window: BrowserWindow, show: () => void, duration = DEFAULT_FADE_MS) {
        if (!duration || !this.canFade(id, window)) {
            this.reset(id)
            show()
            return
        }
        if (window.isVisible() && !this.isHiding(id)) return show()
        this.animate(id, window, true, show, duration)
    }

    static fadeOut(id: string, window: BrowserWindow, hide: () => void, duration = DEFAULT_FADE_MS) {
        if (this.isHiding(id)) return
        if (!duration || !window.isVisible() || !this.canFade(id, window)) {
            this.reset(id)
            hide()
            return
        }
        this.animate(id, window, false, hide, duration)
    }

    static reset(id: string) {
        this.remove(id)
        const window = OutputHelper.getOutput(id)?.window
        if (window && !window.isDestroyed()) window.setOpacity(1)
    }

    static remove(id: string) {
        clearInterval(this.active.get(id)?.timer)
        this.active.delete(id)
    }

    private static canFade(id: string, window: BrowserWindow) {
        const output = OutputHelper.getOutput(id)
        if (!output || output.osr || output.invisible || OutputHelper.renderWindow(output) !== window) return false
        return !Object.values(output.captureOptions?.options || {}).some(Boolean)
    }

    private static animate(id: string, window: BrowserWindow, visible: boolean, action: () => void, duration: number) {
        this.remove(id)
        const wasVisible = window.isVisible()
        const from = wasVisible ? window.getOpacity() : 0
        const to = visible ? 1 : 0
        const fadeMs = Math.min(duration, MAX_FADE_MS)
        const startTime = Date.now() + (isLinux && !wasVisible ? LINUX_ANIMATION_MS : 0)

        if (visible) {
            window.setOpacity(from)
            if (!wasVisible) action()
        }

        const timer = setInterval(() => {
            if (window.isDestroyed()) return this.remove(id)
            const t = Math.max(0, Math.min(1, (Date.now() - startTime) / fadeMs))
            window.setOpacity(from + (to - from) * t)
            if (t < 1) return
            this.remove(id)
            if (!visible) {
                action()
                if (isLinux) setTimeout(() => !this.active.has(id) && this.reset(id), LINUX_ANIMATION_MS)
                else window.setOpacity(1)
            }
        }, STEP_MS)
        this.active.set(id, { timer, hiding: !visible })
    }
}
