import type { BrowserWindow } from "electron"
import { dialog } from "electron"
import type { Dictionary } from "../../types/Settings"
import { createLog, logError } from "../IPC/responsesMain"

/**
 * Offers to reload the main window when it is stuck. Closing it asks the window itself (see callClose),
 * so it could otherwise only be force quit. Outputs have their own process and keep showing until the reload.
 */
export function watchForHang(window: BrowserWindow, getStrings: () => Dictionary, reload: () => void) {
    let prompt: AbortController | null = null

    // emitted again for as long as the window is stuck, so "Wait" asks again later
    window.on("unresponsive", async () => {
        if (prompt) return
        logError(createLog(new Error("Main window became unresponsive")), "main")

        prompt = new AbortController()
        const strings = getStrings()
        const { response } = await dialog.showMessageBox(window, {
            type: "warning",
            message: strings.error?.not_responding || "FreeShow is not responding",
            detail: strings.error?.not_responding_info || "Outputs keep showing while you wait. Reloading closes them, and unsaved changes are lost.",
            buttons: [strings.animate?.wait || "Wait", strings.preview?.reload || "Reload"],
            defaultId: 0,
            cancelId: 0,
            signal: prompt.signal
        })
        prompt = null

        if (response === 1) reload()
    })

    window.on("responsive", () => prompt?.abort())
}
