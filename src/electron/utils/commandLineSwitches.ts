// Chromium command-line switches applied before app "ready"
import os from "os"
import { app } from "electron"
import { config } from "../data/store"

function appendEnableFeatures(features: string) {
    const existing = app.commandLine.getSwitchValue("enable-features")
    const merged = [...new Set([...existing.split(","), ...features.split(",")].filter(Boolean))].join(",")
    app.commandLine.appendSwitch("enable-features", merged)
}

function appendJsFlag(flag: string) {
    const existing = app.commandLine.getSwitchValue("js-flags").trim()
    const flagKey = flag.split("=")[0]
    if (existing.includes(flagKey)) return
    app.commandLine.appendSwitch("js-flags", existing ? `${existing} ${flag}` : flag)
}

export function applyCommandLineSwitches() {
    // Prevent Chromium from suspending muted background media in offscreen capture windows
    app.commandLine.appendSwitch("disable-background-media-suspend")

    // Bound Chromium HTTP and media caches so long services do not accumulate unbounded cache RAM
    if (!app.commandLine.hasSwitch("disk-cache-size")) app.commandLine.appendSwitch("disk-cache-size", String(64 * 1024 * 1024))
    if (!app.commandLine.hasSwitch("media-cache-size")) app.commandLine.appendSwitch("media-cache-size", String(64 * 1024 * 1024))

    // Prompt V8 GC to sweep dead JS objects earlier on <=16 GB machines without constraining high-RAM rigs
    const totalGB = os.totalmem() / (1024 * 1024 * 1024)
    if (totalGB <= 8.5) appendJsFlag("--max-old-space-size=768")
    else if (totalGB <= 16.5) appendJsFlag("--max-old-space-size=1024")

    if (process.platform === "linux") applyLinuxSwitches()
}

function applyLinuxSwitches() {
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
        // we need to manually pass "disable-accelerated-video-decode" because Chromium has enabled this by default in newer versions
        app.commandLine.appendSwitch("disable-accelerated-video-decode")
        console.info("[LINUX] FS_LINUX_VAAPI=0: VA-API hardware video decode DISABLED")
    } else if (renderNodePinned && !linuxVaapi) {
        // On multi-GPU Linux with --render-node-override, VA-API can decode on a different
        // DRM node than Chromium's pinned GBM device, causing gbm_bo_import to fail and
        // crash the GPU process (exit_code=8704). Users can still opt in with FS_LINUX_VAAPI=1.
        app.commandLine.appendSwitch("disable-accelerated-video-decode")
        console.info("[LINUX] VA-API hardware video decode skipped (--render-node-override is active; set FS_LINUX_VAAPI=1 to force)")
    } else if (config.get("disableHardwareAcceleration") !== true) {
        let vaapiFeatures = "AcceleratedVideoDecodeLinuxGL,AcceleratedVideoEncoder,VaapiIgnoreDriverChecks"
        if (linuxVaapi === "zero") vaapiFeatures += ",AcceleratedVideoDecodeLinuxZeroCopyGL"
        appendEnableFeatures(vaapiFeatures)
        console.info(`[LINUX] VA-API hardware video decode enabled by default (--enable-features=${app.commandLine.getSwitchValue("enable-features")})`)
    }

    if (process.env.FS_LINUX_MEDIA_LOG === "1") {
        app.commandLine.appendSwitch("enable-logging", "stderr")
        app.commandLine.appendSwitch("vmodule", "*vaapi*=2,*video_decoder*=2")
    }
}
