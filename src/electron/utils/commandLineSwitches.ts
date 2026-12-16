// Chromium command-line switches applied before app "ready"
import { app } from "electron"
import { config } from "../data/store"

function appendEnableFeatures(features: string) {
    const existing = app.commandLine.getSwitchValue("enable-features")
    const merged = [...new Set([...existing.split(","), ...features.split(",")].filter(Boolean))].join(",")
    app.commandLine.appendSwitch("enable-features", merged)
}

export function applyCommandLineSwitches() {
    // Prevent Chromium from suspending muted background media in offscreen capture windows
    app.commandLine.appendSwitch("disable-background-media-suspend")

    if (process.platform === "linux") applyLinuxSwitches()
}

function getLinuxPasswordStore(env: NodeJS.ProcessEnv = process.env): "gnome-libsecret" | "kwallet5" | "kwallet6" {
    const override = env.FS_PASSWORD_STORE
    if (override === "gnome-libsecret" || override === "kwallet5" || override === "kwallet6") return override

    const desktop = `${env.XDG_CURRENT_DESKTOP || ""} ${env.DESKTOP_SESSION || ""}`.toLowerCase()
    if (desktop.includes("kde") || desktop.includes("plasma")) return env.KDE_SESSION_VERSION === "6" ? "kwallet6" : "kwallet5"

    // Chromium otherwise selects basic_text on some wlroots desktops (e.g.
    // Hyprland), even when a Secret Service keyring is available on the session bus.
    return "gnome-libsecret"
}

function applyLinuxSwitches() {
    // Electron/Chromium may choose the insecure `basic_text` backend on Linux
    // desktops that don't identify as GNOME or KDE. Prefer the Secret Service by
    // default, while preserving an explicit command-line selection and supporting
    // KWallet. If the requested keyring is unavailable, safeStorage reports false
    // and ChurchTools credentials are not silently saved in plaintext.
    if (!app.commandLine.getSwitchValue("password-store")) {
        app.commandLine.appendSwitch("password-store", getLinuxPasswordStore())
    }

    // Note: Electron 38+ defaults --ozone-platform-hint to "auto", which selects native Wayland when
    // WAYLAND_DISPLAY is set. Chromium initializes the Ozone backend before main-process JS runs,
    // so app.commandLine.appendSwitch("ozone-platform", "x11") here is too late to switch platforms.
    // Users on Wayland who need multi-monitor output window positioning (setPosition/setBounds) or
    // Ctrl+click window dragging should launch with --ozone-platform=x11 on the CLI / .desktop entry.

    // Keep vsync enabled by default for smooth frame pacing on visible output windows;
    // updateOsrPaintDrive() already drives offscreen paints on Linux. Headless/compositor-less
    // setups where BeginFrame stalls can opt in with FS_LINUX_DISABLE_VSYNC=1.
    if (process.env.FS_LINUX_DISABLE_VSYNC === "1") {
        app.commandLine.appendSwitch("disable-gpu-vsync")
        app.commandLine.appendSwitch("disable-frame-rate-limit")
        console.info("[LINUX] FS_LINUX_DISABLE_VSYNC=1: GPU vsync and frame rate limit DISABLED")
    }

    // Offscreen/background windows on Linux need throttling disabled so paint events keep arriving
    app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion")
    app.commandLine.appendSwitch("disable-renderer-backgrounding")
    app.commandLine.appendSwitch("disable-background-timer-throttling")
    app.commandLine.appendSwitch("disable-backgrounding-occluded-windows")

    // VA-API hardware video decode/encode
    const linuxVaapi = process.env.FS_LINUX_VAAPI
    const renderNodePinned = app.commandLine.hasSwitch("render-node-override")
    if (linuxVaapi === "0") {
        console.info("[LINUX] FS_LINUX_VAAPI=0: VA-API hardware video decode DISABLED")
    } else if (renderNodePinned && !linuxVaapi) {
        // On multi-GPU Linux with --render-node-override, VA-API can decode on a different
        // DRM node than Chromium's pinned GBM device, causing gbm_bo_import to fail and
        // crash the GPU process (exit_code=8704). Users can still opt in with FS_LINUX_VAAPI=1.
        console.info("[LINUX] VA-API hardware video decode skipped (--render-node-override is active; set FS_LINUX_VAAPI=1 to force)")
    } else if (config.get("disableHardwareAcceleration") !== true) {
        let vaapiFeatures = "AcceleratedVideoDecodeLinuxGL,AcceleratedVideoEncoder,VaapiIgnoreDriverChecks"
        if (linuxVaapi === "zero") vaapiFeatures += "AcceleratedVideoDecodeLinuxZeroCopyGL"
        appendEnableFeatures(vaapiFeatures)
        console.info(`[LINUX] VA-API hardware video decode enabled by default (--enable-features=${app.commandLine.getSwitchValue("enable-features")})`)
    }

    if (process.env.FS_LINUX_MEDIA_LOG === "1") {
        app.commandLine.appendSwitch("enable-logging", "stderr")
        app.commandLine.appendSwitch("vmodule", "*vaapi*=2,*video_decoder*=2")
    }
}
