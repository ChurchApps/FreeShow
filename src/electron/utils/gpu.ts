// GPU device selection and runtime GPU health checks
import { app } from "electron"
import fs from "fs"
import path from "path"
import { ToMain } from "../../types/IPC/ToMain"
import { config } from "../data/store"
import { getMainWindow, hardwareAccelerationDisabled, isLinux, isMac } from "../index"
import { sendToMain } from "../IPC/main"

// Universal PCI vendor ids
const PCI_VENDOR_NAMES: { [id: number]: string } = {
    0x8086: "Intel",
    0x10de: "NVIDIA",
    0x1002: "AMD",
    0x1af4: "VirtIO",
    0x15ad: "VMware",
    0x5143: "Qualcomm"
}

function vaPackagesFor(vendorName: string): string[] {
    if (vendorName === "Intel") return ["intel-media-va-driver-non-free"]
    if (vendorName === "AMD") return ["mesa-va-drivers"]
    if (vendorName === "NVIDIA") return [] // Chromium blocks VA-API on NVIDIA on Linux
    return ["intel-media-va-driver-non-free", "mesa-va-drivers"]
}

export type GraphicsDeviceOption = { value: string; label: string }

// Linux: /dev/dri/renderD* -> name via sysfs PCI vendor/device ids
function listLinuxRenderNodes(): GraphicsDeviceOption[] {
    let nodes: string[] = []
    try {
        nodes = fs.readdirSync("/dev/dri").filter((n) => /^renderD\d+$/.test(n))
    } catch {
        return []
    }
    nodes.sort((a, b) => parseInt(a.slice(7), 10) - parseInt(b.slice(7), 10))
    const options = nodes.map((node) => {
        let label = node
        try {
            const devDir = `/sys/class/drm/${node}/device`
            const readHex = (f: string) => parseInt(fs.readFileSync(path.join(devDir, f), "utf8").trim(), 16)
            const vendorId = readHex("vendor")
            const deviceId = readHex("device")
            const vendor = PCI_VENDOR_NAMES[vendorId] || `0x${vendorId.toString(16)}`
            label = `${vendor} GPU (${node}, ${vendorId.toString(16)}:${deviceId.toString(16)})`
        } catch {
            // sysfs unreadable: keep the bare node name (still selectable)
        }
        return { value: `/dev/dri/${node}`, label }
    })
    // a single render node offers no real choice — "Auto" is already correct; hide the selector
    return options.length >= 2 ? options : []
}

// macOS: only a power PREFERENCE exists (see the header). Offered only on actual dual-GPU machines.
async function listMacGpuPreferences(): Promise<GraphicsDeviceOption[]> {
    try {
        const info: any = await app.getGPUInfo("basic")
        const devices = info?.gpuDevice || []
        if (devices.length < 2) return []
        return [
            { value: "high-performance", label: "" }, // labels are i18n'd in the frontend (settings.gpu_high_performance)
            { value: "low-power", label: "" }
        ]
    } catch {
        return []
    }
}

export async function listGraphicsDevices(): Promise<GraphicsDeviceOption[]> {
    if (isLinux) return listLinuxRenderNodes()
    if (isMac) return await listMacGpuPreferences()
    return [] // Windows: no reliable persistable mechanism (see header) — selector not shown
}

// When graphicsDevice is auto on multi-GPU Linux systems, prefer the GPU driving connected displays
function getOptimalLinuxRenderNode(): string | null {
    try {
        const nodes = fs.readdirSync("/dev/dri").filter((n) => /^renderD\d+$/.test(n))
        if (nodes.length < 2) return null

        // Pick the render node whose physical device owns an active display connector
        for (const n of nodes) {
            const devPath = path.resolve("/sys/class/drm", n, "device")
            const cardMatch = fs.readdirSync("/sys/class/drm").some((entry) => {
                if (!entry.includes("-")) return false
                try {
                    const isConnected = fs.readFileSync(path.join("/sys/class/drm", entry, "status"), "utf8").trim() === "connected"
                    return isConnected && path.resolve("/sys/class/drm", entry, "device") === devPath
                } catch {
                    return false
                }
            })
            if (cardMatch) return "/dev/dri/" + n
        }
        return null
    } catch {
        return null
    }
}

// ---- application (BEFORE app ready; switches must precede GPU process launch) ----

export function applyGraphicsDeviceSelection() {
    if (config.get("disableHardwareAcceleration") === true) return // no GPU process to pin

    const configured = config.get("graphicsDevice") || ""

    if (isLinux) {
        // env override kept as a no-rebuild debugging lever; the Settings value is the product mechanism
        const autoNode = !configured ? getOptimalLinuxRenderNode() : null
        const node = process.env.FS_LINUX_RENDER_NODE || configured || autoNode
        if (!node) return
        if (!/^\/dev\/dri\/renderD\d+$/.test(node)) {
            console.warn(`[GPU] configured graphics device "${node}" is not a DRM render node path, using auto`)
            return
        }
        if (!fs.existsSync(node)) {
            // device gone (eGPU unplugged, hardware change): fall back to auto instead of a dead GPU process
            console.warn(`[GPU] configured graphics device ${node} does not exist on this system, using auto`)
            return
        }

        // On native Wayland, pinning a DRM render node can cause dmabuf buffer/modifier
        // import mismatches with the desktop compositor (fatal Wayland error 7 on NVIDIA,
        // scrambled/garbled display on dual-GPU AMD).
        const isWayland = Boolean(process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === "wayland")
        const ozonePlatform = app.commandLine.getSwitchValue("ozone-platform")
        // applyLinuxSwitches() defaults to --ozone-platform=x11 whenever DISPLAY is present
        const isOzoneWayland = ozonePlatform === "wayland" || (!app.commandLine.hasSwitch("ozone-platform") && isWayland && !process.env.DISPLAY)

        if (isOzoneWayland && !process.env.FS_LINUX_RENDER_NODE) {
            const vendor = linuxNodeVendor(node)
            console.warn(`[GPU] skipping GPU render node pinning for ${node} (${vendor || "unknown"}) under native Wayland to prevent dmabuf mismatch`)
            return
        }

        app.commandLine.appendSwitch("render-node-override", node)
        console.info(`[GPU] pinning GPU process DRM render node: --render-node-override=${node}${process.env.FS_LINUX_RENDER_NODE ? " (from FS_LINUX_RENDER_NODE)" : ""}`)
        return
    }

    if (isMac) {
        if (configured === "high-performance") {
            app.commandLine.appendSwitch("force_high_performance_gpu")
            console.info("[GPU] forcing high-performance GPU preference (--force_high_performance_gpu)")
        } else if (configured === "low-power") {
            app.commandLine.appendSwitch("force_low_power_gpu")
            console.info("[GPU] forcing low-power GPU preference (--force_low_power_gpu)")
        }
    }
    // Windows: nothing to apply (see header)
}

// ---- runtime health check -> verbose user notification ----

// hardware video decode needs a *_drv_video.so VA driver; many installs (e.g. Ubuntu live ISOs) ship none
const VA_DRIVER_DIRS = ["/usr/lib/x86_64-linux-gnu/dri", "/usr/lib/aarch64-linux-gnu/dri", "/usr/lib/dri", "/usr/lib64/dri", "/usr/local/lib/dri"]
// deduped: some of these directories link to each other
function findVaDrivers(): string[] {
    const found = new Set<string>()
    for (const dir of VA_DRIVER_DIRS) {
        try {
            for (const f of fs.readdirSync(dir)) if (f.endsWith("_drv_video.so")) found.add(f)
        } catch {
            // dir absent — expected on most systems
        }
    }
    return [...found]
}

// "enabled..." / "hardware..." = hardware acceleration active
function isHardware(status: string | undefined): boolean {
    return !!status && /^(enabled|hardware)/.test(status)
}

// Resolves once Chromium GPU feature status has settled
export const gpuStateSettled: Promise<void> = app
    .whenReady()
    .then(() => app.getGPUInfo("basic"))
    .then(
        () => undefined,
        () => undefined
    )

export function gpuCompositingAvailable(): boolean {
    if (hardwareAccelerationDisabled) return false
    try {
        const status = app.getGPUFeatureStatus() as unknown as Record<string, string>
        return isHardware(status.gpu_compositing)
    } catch {
        return false
    }
}

let healthNotified = false

export function scheduleGpuHealthCheck() {
    if (hardwareAccelerationDisabled) return

    let attempts = 0
    const attempt = () => {
        const win = getMainWindow()
        if ((!win || win.webContents.isLoading()) && ++attempts < 10) {
            setTimeout(attempt, 5000)
            return
        }
        runGpuHealthCheck().catch((err) => console.warn("[GPU-HEALTH] check failed:", err))
    }
    setTimeout(attempt, 20_000)
}

// 1920x1080 H.264 High 4.0 keyframe (Annex B), flat gray
const PROBE_KEYFRAME = "AAAAAWdkECisuA8ARPy4CIAAAAMAgAAAHgIAAAABaO4PLIsAAAFliIQEv/73rd+BTYekVa7pXOLTLq5Q0PVH2lKZ4tkgAAADAAADAAADAAADAADLprQ5tRHDh/oPAAADAAADAAB+AAADABlwAAAIqAAABCwAAAMDUAAAAwMkAAADA4gAAAMD+AAABMgAAAhoAAAQEAAAGKAAADsAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMBAQ=="

// decodes one frame with WebCodecs "prefer-hardware", which never falls back to software
// (MediaCapabilities powerEfficient is false on Linux even with VA-API)
async function probeHardwareDecode(): Promise<boolean | null> {
    const win = getMainWindow()
    if (!win || win.webContents.isLoading()) return null
    try {
        const result = await win.webContents.executeJavaScript(
            `(async () => {
                if (typeof VideoDecoder === "undefined" || typeof EncodedVideoChunk === "undefined") return null
                const config = { codec: "avc1.640028", codedWidth: 1920, codedHeight: 1080, hardwareAcceleration: "prefer-hardware" }
                const support = await VideoDecoder.isConfigSupported(config).catch(() => null)
                if (!support) return null
                if (!support.supported) return false
                const data = Uint8Array.from(atob("${PROBE_KEYFRAME}"), (c) => c.charCodeAt(0))
                return await new Promise((resolve) => {
                    let settled = false
                    const settle = (v) => { if (!settled) { settled = true; resolve(v) } }
                    const decoder = new VideoDecoder({ output: (frame) => { frame.close(); settle(true) }, error: () => settle(false) })
                    try {
                        decoder.configure(config)
                        decoder.decode(new EncodedVideoChunk({ type: "key", timestamp: 0, data }))
                        decoder.flush().then(() => settle(false), () => settle(false)).finally(() => { try { decoder.close() } catch {} })
                    } catch {
                        settle(false)
                    }
                })
            })()`,
            true
        )
        return typeof result === "boolean" ? result : null
    } catch {
        return null
    }
}

// whether an installed VA driver actually serves this vendor's GPU (Ubuntu ships several
// foreign-vendor Gallium drivers by default)
function vendorVaDriverPresent(vendorName: string, drivers: string[]): boolean {
    if (vendorName === "Intel") return drivers.some((d) => /^(iHD|i965)/.test(d))
    if (vendorName === "AMD") return drivers.some((d) => /^(radeonsi|r600)/.test(d))
    if (vendorName === "NVIDIA") return drivers.some((d) => /^(nvidia|vdpau)/.test(d))
    return drivers.length > 0
}

// PCI vendor name of a DRM render node via sysfs (same source as listLinuxRenderNodes)
function linuxNodeVendor(nodePath: string): string {
    try {
        const node = path.basename(nodePath)
        const vendorId = parseInt(fs.readFileSync(`/sys/class/drm/${node}/device/vendor`, "utf8").trim(), 16)
        return PCI_VENDOR_NAMES[vendorId] || ""
    } catch {
        return ""
    }
}

// vendors of every GPU with a render node (decode can come from any of them, not just the active one)
function allLinuxGpuVendors(): string[] {
    let nodes: string[] = []
    try {
        nodes = fs.readdirSync("/dev/dri").filter((n) => /^renderD\d+$/.test(n))
    } catch {
        return []
    }
    return [...new Set(nodes.map((n) => linuxNodeVendor(`/dev/dri/${n}`)).filter(Boolean))]
}

// check if user has read/write permissions to any /dev/dri render node
function linuxDriPermissionDenied(): boolean {
    try {
        const nodes = fs.readdirSync("/dev/dri").filter((n) => /^renderD\d+$/.test(n) || /^card\d+$/.test(n))
        if (!nodes.length) return false
        // if user cannot read and write any available node, permissions are missing
        return !nodes.some((n) => {
            try {
                fs.accessSync(`/dev/dri/${n}`, fs.constants.R_OK | fs.constants.W_OK)
                return true
            } catch {
                return false
            }
        })
    } catch {
        return false
    }
}

async function runGpuHealthCheck() {
    if (healthNotified) return

    let status: Record<string, string> = {}
    try {
        status = app.getGPUFeatureStatus() as unknown as Record<string, string>
    } catch (err) {
        console.warn("[GPU-HEALTH] getGPUFeatureStatus failed:", err)
        return
    }

    const compositingHw = isHardware(status.gpu_compositing)
    const statusDecodeHw = isHardware(status.video_decode)
    const hwDecodeProbe = await probeHardwareDecode()
    // probe verdict wins; when it couldn't run, fall back to the (optimistic) feature status
    const videoDecodeHw = hwDecodeProbe !== null ? hwDecodeProbe : statusDecodeHw

    if (compositingHw && videoDecodeHw) {
        console.info(`[GPU-HEALTH] healthy: hardware compositing + hardware video decode (probe=${hwDecodeProbe ?? "unavailable"})`)
        return
    }

    // active GPU vendor (for the VA package suggestion + naming the device in the message)
    let vendorName = ""
    try {
        const info: any = await app.getGPUInfo("basic")
        const d = info?.gpuDevice?.find((g: any) => g.active) ?? info?.gpuDevice?.[0]
        vendorName = PCI_VENDOR_NAMES[d?.vendorId] || info?.auxAttributes?.glVendor || ""
    } catch {
        // vendor stays unknown; the notification still fires
    }

    // compositing dead = GPU init failed entirely; otherwise compositing is fine but video decode is
    // software (a few CPU cores per 4K60 stream — choppy playback, starved outputs)
    const issue: "compositing" | "video-decode" = compositingHw ? "video-decode" : "compositing"

    // driver scan feeds the remediation message only: target the GPU selected in Settings, or on
    // auto every GPU missing its vendor driver (on dual-GPU machines the fix is often the iGPU's)
    let vaDriverMissing = false
    let permissionDenied = false
    let packages: string[] = []
    if (isLinux) {
        permissionDenied = linuxDriPermissionDenied()
        const drivers = findVaDrivers()
        const configuredNode = config.get("graphicsDevice") || ""
        const candidateVendors = configuredNode ? [linuxNodeVendor(configuredNode) || vendorName] : allLinuxGpuVendors()
        const missingVendors = (candidateVendors.length ? candidateVendors : [vendorName])
            .filter((v) => v !== "NVIDIA") // Chromium blocks NVIDIA VA-API by default; avoid false missing-driver alarms
            .filter((v) => !vendorVaDriverPresent(v, drivers))
        vaDriverMissing = missingVendors.length > 0
        packages = [...new Set(missingVendors.flatMap((v) => vaPackagesFor(v)))]
        console.info(`[GPU-HEALTH] VA drivers found: ${drivers.length ? drivers.join(", ") : "NONE"} (gpus=${candidateVendors.join("+") || "?"} missing=${missingVendors.join("+") || "none"}) permissionDenied=${permissionDenied}`)
    }

    healthNotified = true
    // notify once per distinct issue/platform/GPU/packages
    const notice = [issue, process.platform, vendorName, packages.join(","), permissionDenied].join("|")
    if (config.get("gpuHealthNotice") === notice) {
        console.info(`[GPU-HEALTH] degraded (already reported): issue=${issue} gpu_compositing=${status.gpu_compositing} video_decode=${status.video_decode} probe=${hwDecodeProbe ?? "unavailable"} vendor=${vendorName || "?"}`)
        return
    }
    config.set("gpuHealthNotice", notice)
    console.info(`[GPU-HEALTH] degraded: issue=${issue} gpu_compositing=${status.gpu_compositing} video_decode=${status.video_decode} probe=${hwDecodeProbe ?? "unavailable"} vendor=${vendorName || "?"} vaDriverMissing=${vaDriverMissing} permissionDenied=${permissionDenied}`)
    sendToMain(ToMain.GPU_HEALTH, { issue, platform: process.platform, vendorName, vaDriverMissing, packages, permissionDenied })
}
