import { type ChildProcess, exec, execFile, fork } from "child_process"
import fs from "fs"
import os from "os"
import path from "path"
import type { SpotifyState } from "../../types/Main"

// ----- BRIDGE LOGIC (Windows only) -----
if (process.env.SPOTIFY_BRIDGE === "true") {
    let client: any = null
    let commandQueue = Promise.resolve()
    let isExecuting = false

    const enqueueNativeCall = (fn: () => void) => {
        commandQueue = commandQueue
            .then(async () => {
                if (!client || isExecuting) return
                isExecuting = true
                try {
                    fn()
                } finally {
                    isExecuting = false
                }
            })
            .catch((err) => {
                isExecuting = false
                process.send?.({ type: "error", error: err?.message || String(err) })
            })
    }

    process.on("message", (msg: any) => {
        try {
            if (msg.type === "init") {
                try {
                    const isProd = process.env.NODE_ENV === "production" || !/[\\/]electron/.exec(process.execPath)
                    const mPath = isProd ? require("path").join(process.resourcesPath, "app.asar.unpacked/node_modules/libspotifyctl") : "libspotifyctl"
                    if (!client) {
                        client = new (require(mPath).SpotifyClient)()
                        client.start()
                    }
                    process.send?.({ type: "ready" })
                } catch (e: any) {
                    process.send?.({ type: "error", error: `Failed to init Spotify Controller: ${e.message}` })
                }
            } else if (msg.type === "getState") {
                enqueueNativeCall(() => {
                    if (!client) return
                    try {
                        const s = client.latestState()
                        if (s) {
                            if (s.albumArt?.length) s.albumArtBase64 = `data:image/jpeg;base64,${s.albumArt.toString("base64")}`
                            delete s.albumArt
                        }
                        process.send?.({ type: "state", state: s })
                    } catch (err: any) {
                        process.send?.({ type: "state", state: null })
                    }
                })
            } else if (msg.type === "command") {
                enqueueNativeCall(() => {
                    if (!client) return
                    const { command: c, value: v } = msg

                    try {
                        if (c === "playpause") {
                            const s = client.latestState()
                            if (s) {
                                if (s.statusName === "PLAYING") client.pause()
                                else client.play()
                            }
                        } else if (c === "next") client.next()
                        else if (c === "prev") client.previous()
                        else if (c === "seek") client.seekMs(v * 1000)
                        else if (c === "setVolume") {
                            if ("appVolume" in client) client.appVolume = Number(v)
                            else if (typeof client.setVolume === "function") client.setVolume(v)
                        } else if (c === "pause") client.pause()
                    } catch (err: any) {
                        process.send?.({ type: "error", error: `Command ${c} failed: ${err?.message || String(err)}` })
                    }
                })
            }
        } catch (e: any) {
            process.send?.({ type: "error", error: e.message })
        }
    })

    const cleanup = () => {
        if (client) {
            try {
                const activeClient = client
                client = null // Instantly block new enqueueNativeCall tasks
                if (typeof activeClient.removeAllListeners === "function") {
                    activeClient.removeAllListeners()
                }
                activeClient.close()
            } catch {}
        }
    }

    process.on("exit", cleanup)
    process.on("SIGINT", cleanup)
    process.on("SIGTERM", cleanup)
}

// ----- CLIENT LOGIC (Main Process) -----
const isMac = os.platform() === "darwin"
const isWin = os.platform() === "win32"
const isLinux = os.platform() === "linux"
let bridge: ChildProcess | null = null
let initialized = false
let pending: ((s: SpotifyState | null) => void) | null = null
let isDisabled = false

// retry backoff
let failCount = 0
let lastFailTime = 0
let backoffMs = isWin ? 60000 : 5000
const MAX_BACKOFF_MS = isWin ? 600000 : 60000
let hasLoggedCrash = false
function shouldSkipPoll(): boolean {
    return failCount > 0 && Date.now() - lastFailTime < backoffMs
}
function recordPollFailure() {
    failCount++
    lastFailTime = Date.now()
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS)
}
function resetPollFailure() {
    failCount = 0
    backoffMs = isWin ? 60000 : 5000
    hasLoggedCrash = false
}

function isMsvcp140Compatible(): string | null {
    const dllPath = [path.join(path.dirname(process.execPath), "msvcp140.dll"), path.join(process.env.SystemRoot || "C:\\Windows", "System32", "msvcp140.dll")].find((p) => fs.existsSync(p))
    if (!dllPath) return "Missing Visual C++ Redistributable (msvcp140.dll not found)."

    try {
        const buf = fs.readFileSync(dllPath)
        const sig = Buffer.from([0xbd, 0x04, 0xef, 0xfe]) // VS_FIXEDFILEINFO (0xFEEF04BD)
        for (let i = buf.indexOf(sig); i !== -1 && i + 16 <= buf.length; i = buf.indexOf(sig, i + 4)) {
            if (buf.readUInt32LE(i + 4) !== 0x00010000) continue
            const ms = buf.readUInt32LE(i + 8)
            const major = ms >>> 16
            const minor = ms & 0xffff
            // libspotifyctl.dll requires MSVC 14.40+ (constexpr std::mutex); older msvcp140.dll crashes in mtx_do_lock
            if (major < 14 || (major === 14 && minor < 40)) return `Incompatible Visual C++ Redistributable (msvcp140.dll v${major}.${minor}, requires >= 14.40).`
            return null
        }
    } catch {}
    return null
}

export function winInitSpotify() {
    if (initialized || !isWin || isDisabled || shouldSkipPoll()) return

    const runtimeError = isMsvcp140Compatible()
    if (runtimeError) {
        isDisabled = true
        console.warn(`[Spotify] Spotify controller disabled: ${runtimeError} You can download and install it from here: https://aka.ms/vs/17/release/vc_redist.x64.exe`)
        return
    }

    initialized = true
    try {
        bridge = fork(__filename, [], { env: { ...process.env, SPOTIFY_BRIDGE: "true" }, stdio: ["ignore", "inherit", "inherit", "ipc"] })
        bridge
            .on("message", (msg: any) => {
                if (msg.type === "ready") {
                    resetPollFailure()
                } else if (msg.type === "state" && pending) {
                    const r = msg.state
                    pending(r?.title ? { isPlaying: r.statusName === "PLAYING", title: r.title, artist: r.artist, albumArt: r.albumArtBase64, positionSec: (r.positionMs || 0) / 1000, durationSec: (r.durationMs || 0) / 1000, volume: r.appVolume ?? 1, platform: "win32" } : null)
                    pending = null
                } else if (msg.type === "error") {
                    if (msg.error?.includes("Visual C++ Redistributable") || msg.error?.includes("Failed to load shared library")) isDisabled = true
                    console.warn("[Spotify] Bridge error:", msg.error)
                }
            })
            .on("exit", (code, signal) => {
                initialized = false
                bridge = null

                // Windows fatal exit codes:
                // 3221225477 (0xC0000005) is STATUS_ACCESS_VIOLATION (e.g. mtx_do_lock MSVCP140 mismatch)
                // 3221225781 (0xC0000135) is STATUS_DLL_NOT_FOUND (missing MSVCP140.dll / VCRUNTIME140.dll)
                if (code === 3221225477 || code === -1073741819 || code === 3221225781 || code === -1073741515) {
                    isDisabled = true
                    if (!hasLoggedCrash) {
                        hasLoggedCrash = true
                        console.warn(`[Spotify] Spotify controller bridge disabled due to missing or incompatible Visual C++ Redistributable (exit code: ${code}).`)
                    }
                    return
                }

                if (code !== 0 || signal) {
                    recordPollFailure()
                    if (!hasLoggedCrash) {
                        hasLoggedCrash = true
                        console.warn(`[Spotify] Bridge failed (code: ${code}, signal: ${signal}). Waiting ${Math.round(backoffMs / 1000)}s before retry.`)
                    }
                }
            })
            .send({ type: "init" })
    } catch (e) {
        initialized = false
        console.error("[Spotify] Failed to start bridge:", e)
    }
}

const macScript = (c?: string) => `try
    tell application "System Events"
        set isRunning to (exists process "Spotify")
    end tell
    if isRunning then
        tell application "Spotify"
            ${
                c ||
                `set isP to player state is playing
            set t to name of current track
            set a to artist of current track
            set d to (duration of current track) / 1000
            set p to player position
            set art to ""
            try
                set art to artwork url of current track
            end try
            set v to sound volume
            return (isP as text) & "|SEC|" & t & "|SEC|" & a & "|SEC|" & p & "|SEC|" & d & "|SEC|" & art & "|SEC|" & v`
            }
        end tell
    else
        return "NOT_RUNNING"
    end if
on error
    return "NOT_RUNNING"
end try`

export async function getSpotifyState(): Promise<SpotifyState | null> {
    try {
        if (isMac) {
            if (shouldSkipPoll()) return null

            return await new Promise((res) =>
                exec(`osascript -e '${macScript().replace(/'/g, "'\\''")}'`, (e, out) => {
                    if (e || out?.includes("NOT_RUNNING")) {
                        recordPollFailure()
                        return res(null)
                    }

                    resetPollFailure()

                    const p = out?.trim().split("|SEC|")
                    res(!p || p.length < 5 ? null : { isPlaying: p[0] === "true", title: p[1], artist: p[2], positionSec: parseFloat(p[3]) || 0, durationSec: parseFloat(p[4]) || 0, albumArt: p[5] || undefined, volume: (parseInt(p[6]) || 0) / 100, platform: "darwin" })
                })
            )
        }
        if (isWin) {
            if (!initialized) winInitSpotify()
            if (!bridge?.connected) return null
            return await new Promise((res) => {
                pending?.(null)
                pending = res
                bridge?.send({ type: "getState" })
                setTimeout(() => pending === res && (pending(null), (pending = null)), 500)
            })
        }
        if (isLinux) {
            if (shouldSkipPoll()) return null

            return await new Promise((res) => {
                const dbus = "dbus-send --print-reply --dest=org.mpris.MediaPlayer2.spotify /org/mpris/MediaPlayer2 org.freedesktop.DBus.Properties.Get string:'org.mpris.MediaPlayer2.Player'"
                exec(`${dbus} string:'Metadata' && ${dbus} string:'PlaybackStatus' && ${dbus} string:'Position' && ${dbus} string:'Volume'`, (e, out) => {
                    if (e) {
                        recordPollFailure()

                        const isServiceUnknown = e.message?.includes("org.freedesktop.DBus.Error.ServiceUnknown") || e.message?.includes("ServiceUnknown")
                        if (!isServiceUnknown) console.error("[Spotify] Linux error:", e)
                        return res(null)
                    }

                    resetPollFailure()

                    const title = out.match(/string\s+"xesam:title"\s+variant\s+string\s+"([^"]+)"/)?.[1]
                    const artist = out.match(/string\s+"xesam:artist"\s+variant\s+array\s+\[\s+string\s+"([^"]+)"/)?.[1]
                    const len = parseInt(out.match(/string\s+"mpris:length"\s+variant\s+uint64\s+(\d+)/)?.[1] || "0")
                    const art = out.match(/string\s+"mpris:artUrl"\s+variant\s+string\s+"([^"]+)"/)?.[1]
                    const pos = parseInt(out.match(/\bint64\s+(\d+)/)?.[1] || "0")
                    const vol = parseFloat(out.match(/double\s+([\d.]+)/)?.[1] || "1")
                    res(title ? { isPlaying: out.includes("Playing"), title, artist: artist || "Unknown", positionSec: pos / 1000000, durationSec: len / 1000000, albumArt: art, volume: vol, platform: "linux" } : null)
                })
            })
        }
    } catch (e) {
        recordPollFailure()
        console.error("[Spotify] State error:", e)
    }
    return null
}

const ALLOWED_SPOTIFY_COMMANDS = new Set(["playpause", "next", "prev", "seek", "setVolume", "pause"])

export async function executeSpotifyCommand(cmd: string, val?: number): Promise<void> {
    try {
        if (!ALLOWED_SPOTIFY_COMMANDS.has(cmd)) return
        const safeVal = typeof val === "number" && Number.isFinite(val) ? val : undefined

        if (isMac) {
            const scripts: Record<string, string | undefined> = {
                playpause: "playpause",
                next: "next track",
                prev: "previous track",
                seek: safeVal !== undefined ? `set player position to ${safeVal}` : undefined,
                setVolume: safeVal !== undefined ? `set sound volume to ${Math.round(safeVal * 100)}` : undefined,
                pause: "pause"
            }
            const scriptBody = scripts[cmd]
            if (scriptBody) execFile("osascript", ["-e", macScript(scriptBody)], (e) => e && console.error("[Spotify] Mac command error:", e))
        } else if (isWin && bridge?.connected) bridge.send({ type: "command", command: cmd, value: safeVal })
        else if (isWin) {
            winInitSpotify()
            setTimeout(() => bridge?.send({ type: "command", command: cmd, value: safeVal }), 500)
        } else if (isLinux) {
            const destArgs = ["--dest=org.mpris.MediaPlayer2.spotify", "/org/mpris/MediaPlayer2"]
            const mpris = "org.mpris.MediaPlayer2.Player"
            const run = (args: string[]) =>
                execFile("dbus-send", ["--type=method_call", ...destArgs, ...args], (e) => {
                    if (e) {
                        const isServiceUnknown = e.message?.includes("org.freedesktop.DBus.Error.ServiceUnknown") || e.message?.includes("ServiceUnknown")
                        if (!isServiceUnknown) console.error("[Spotify] Linux command error:", e)
                    }
                })
            if (cmd === "playpause") run([`${mpris}.PlayPause`])
            else if (cmd === "next") run([`${mpris}.Next`])
            else if (cmd === "prev") run([`${mpris}.Previous`])
            else if (cmd === "pause") run([`${mpris}.Pause`])
            else if (cmd === "setVolume" && safeVal !== undefined) run(["org.freedesktop.DBus.Properties.Set", `string:${mpris}`, "string:Volume", `variant:double:${safeVal}`])
            else if (cmd === "seek" && safeVal !== undefined) {
                execFile("dbus-send", ["--print-reply", ...destArgs, "org.freedesktop.DBus.Properties.Get", `string:${mpris}`, "string:Metadata"], (e, out) => {
                    if (e) {
                        const isServiceUnknown = e.message?.includes("org.freedesktop.DBus.Error.ServiceUnknown") || e.message?.includes("ServiceUnknown")
                        if (!isServiceUnknown) console.error("[Spotify] Linux seek error:", e)
                        return
                    }
                    const id = out?.match(/string\s+"mpris:trackid"\s+variant\s+string\s+"([^"]+)"/)?.[1]
                    if (id && /^\/[A-Za-z0-9_/]+$/.test(id)) run([`${mpris}.SetPosition`, `objpath:${id}`, `int64:${Math.round(safeVal * 1000000)}`])
                })
            }
        }
    } catch (e) {
        console.error("[Spotify] Command error:", e)
    }
}
