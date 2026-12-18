// Small process helpers for the PowerPoint/LibreOffice import.
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import { execFile } from "child_process"

// Stops a process and its children without blocking the main thread (taskkill on Windows).
export function killProcessTree(pid: number | undefined): Promise<void> {
    return new Promise((resolve) => {
        if (!pid) return resolve()

        if (process.platform === "win32") {
            try {
                execFile("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 10000 }, () => resolve())
            } catch {
                resolve()
            }
            return
        }

        try {
            process.kill(pid, "SIGKILL")
        } catch {
            // already gone
        }
        resolve()
    })
}
