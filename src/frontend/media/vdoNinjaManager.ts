import VDONinja from "@vdoninja/sdk"
import { get, writable, type Writable } from "svelte/store"
import { uid } from "uid"
import { AudioAnalyser } from "../audio/audioAnalyser"
import { currentWindow, outputs, showsCache } from "../stores"
import { newToast } from "../utils/common"

export interface VdoStreamInfo {
    id: string
    streamID: string
    room?: string
    name: string
}

interface ActiveView {
    stream: MediaStream
    refs: number
    streamID: string
    room: string
}

export function sanitizeVdoRoom(room: string): string {
    return (room || "").replace(/[^a-zA-Z0-9_]/g, "")
}

export function generateVdoRoom(): string {
    return "freeshow_" + uid(12).toLowerCase()
}

export function parseVdoId(id: string): { room: string; streamID: string } {
    const idx = id.indexOf(":")
    return idx > 0 ? { room: id.slice(0, idx), streamID: id.slice(idx + 1) } : { room: "", streamID: id }
}

export function formatVdoId(streamID: string, room?: string): string {
    return room ? `${room}:${streamID}` : streamID
}

export function getVdoInviteUrl(room: string): string {
    return `https://vdo.ninja/?room=${encodeURIComponent(room)}`
}

class VdoNinjaManager {
    private sdk: VDONinja | null = null
    private connectedRoom = ""
    private connectPromise: Promise<void> | null = null
    private activeViews = new Map<string, ActiveView>()
    private listeners = new Map<string, Set<(stream: MediaStream) => void>>()
    private attachedOutputs = new Map<string, { outputId: string; vdoId: string; audioElem: HTMLAudioElement }>()
    private outputsSubscribed = false
    private drawerActive = false

    public roomStreams: Writable<VdoStreamInfo[]> = writable([])
    public connectionState: Writable<"disconnected" | "connecting" | "connected" | "error"> = writable("disconnected")
    public currentRoom: Writable<string> = writable("")

    private ensureOutputAudioWatcher() {
        if (this.outputsSubscribed || get(currentWindow) === "output") return
        this.outputsSubscribed = true
        outputs.subscribe(() => this.syncAllOutputAudio())
    }

    private syncAllOutputAudio() {
        if (get(currentWindow) === "output") return

        const currentOutputs = get(outputs) || {}
        const shows = get(showsCache) || {}
        const desired = new Map<string, { outputId: string; vdoId: string }>()

        for (const [outputId, out] of Object.entries(currentOutputs)) {
            if (!out || out.enabled === false || out.stageOutput) continue

            const bg = out.out?.background
            if (bg?.type === "vdo") {
                const vdoId = bg.path || bg.id || ""
                if (vdoId) desired.set(`${outputId}|${vdoId}`, { outputId, vdoId })
            }

            const outSlide = out.out?.slide
            if (outSlide?.id && outSlide.layout && outSlide.index !== undefined) {
                const show = shows[outSlide.id]
                const layoutSlide = show?.layouts?.[outSlide.layout]?.slides?.[outSlide.index]
                const slide = layoutSlide?.id ? show?.slides?.[layoutSlide.id] : null
                for (const item of slide?.items || []) {
                    if (item?.device?.type === "vdo" && item.device.id) {
                        desired.set(`${outputId}|${item.device.id}`, { outputId, vdoId: item.device.id })
                    }
                }
            }
        }

        for (const [pairKey, { outputId, vdoId, audioElem }] of Array.from(this.attachedOutputs.entries())) {
            if (!desired.has(pairKey)) {
                AudioAnalyser.detach(`vdo:${vdoId}`, outputId)
                audioElem.pause()
                audioElem.srcObject = null
                this.attachedOutputs.delete(pairKey)
            }
        }

        for (const [pairKey, { outputId, vdoId }] of desired.entries()) {
            const view = this.activeViews.get(vdoId)
            const audioTracks = view?.stream.getAudioTracks() || []
            if (audioTracks.length === 0) continue

            const key = `vdo:${vdoId}`
            if (this.attachedOutputs.has(pairKey) && AudioAnalyser.hasSource(key, outputId)) continue

            const audioStream = new MediaStream(audioTracks)
            // Chromium requires a muted playing <audio> element for remote WebRTC MediaStreams to feed Web Audio API
            const audioElem = new Audio()
            audioElem.muted = true
            audioElem.srcObject = audioStream
            audioElem.play().catch(() => {})

            this.attachedOutputs.set(pairKey, { outputId, vdoId, audioElem })
            AudioAnalyser.attach(key, audioStream, outputId).then(() => {
                AudioAnalyser.setSourceVolume(key, 1, outputId)
                AudioAnalyser.resumeContext()
                AudioAnalyser.recorderActivate()
            })
        }
    }

    private async ensureSdk(room?: string): Promise<VDONinja> {
        const targetRoom = room || ""

        if (this.sdk && this.sdk.state.connected && this.connectedRoom === targetRoom) {
            return this.sdk
        }

        if (this.connectPromise && this.connectedRoom === targetRoom) {
            await this.connectPromise
            if (this.sdk) return this.sdk
        }

        if (this.sdk) await this.teardownSdk()

        this.connectedRoom = targetRoom
        this.connectionState.set("connecting")

        const sdk = new VDONinja({
            room: targetRoom || undefined,
            salt: "vdo.ninja",
            autoRecover: true
        })

        const addOrUpdateStream = (streamID: string, label?: string) => {
            const cleanId = String(streamID || "").trim()
            if (!cleanId) return
            const entry: VdoStreamInfo = {
                id: formatVdoId(cleanId, this.connectedRoom || undefined),
                streamID: cleanId,
                room: this.connectedRoom || undefined,
                name: String(label || cleanId).trim()
            }

            this.roomStreams.update((list) => {
                const idx = list.findIndex((s) => s.streamID === cleanId)
                if (idx >= 0) {
                    list[idx] = entry
                    return [...list]
                }
                return [...list, entry]
            })
        }

        sdk.on("track", (event) => {
            const { track, streamID } = event.detail
            if (!streamID || !track) return

            for (const key of [formatVdoId(streamID, this.connectedRoom || undefined), streamID]) {
                const view = this.activeViews.get(key)
                if (view) {
                    if (!view.stream.getTracks().some((t) => t.id === track.id)) {
                        view.stream.addTrack(track)
                    }
                    this.listeners.get(key)?.forEach((cb) => cb(view.stream))
                }
            }
            if (track.kind === "audio") this.syncAllOutputAudio()
        })

        sdk.on("listing", (event: any) => {
            const detail = event?.detail
            if (Array.isArray(detail?.list)) {
                const parsed: VdoStreamInfo[] = []
                const seen = new Set<string>()
                for (const entry of detail.list) {
                    const streamID = typeof entry === "string" ? entry.trim() : String(entry?.streamID || entry?.streamId || entry?.id || "").trim()
                    if (!streamID || seen.has(streamID)) continue
                    seen.add(streamID)
                    const label = typeof entry === "object" && entry ? String(entry.label || entry.name || streamID).trim() : streamID
                    parsed.push({
                        id: formatVdoId(streamID, this.connectedRoom || undefined),
                        streamID,
                        room: this.connectedRoom || undefined,
                        name: label
                    })
                }
                this.roomStreams.set(parsed)
            } else if (detail?.streamID) {
                addOrUpdateStream(detail.streamID, detail.label)
            }
        })

        sdk.on("videoaddedtoroom", (event: any) => {
            const detail = event?.detail
            const streamID = detail?.streamID || detail?.streamId || detail?.id
            if (streamID) addOrUpdateStream(streamID, detail?.label || detail?.name)
        })

        sdk.on("disconnected", (event) => {
            if (!event.detail?.intentional) this.connectionState.set("disconnected")
        })

        this.sdk = sdk

        this.connectPromise = (async () => {
            try {
                await sdk.connect()
                if (targetRoom) await sdk.joinRoom({ room: targetRoom })
                this.connectionState.set("connected")
                this.currentRoom.set(targetRoom)
            } catch (err: any) {
                this.connectionState.set("error")
                newToast(err?.message || "Failed to connect to VDO.Ninja")
                throw err
            } finally {
                this.connectPromise = null
            }
        })()

        await this.connectPromise
        return sdk
    }

    private async teardownSdk() {
        const sdk = this.sdk
        this.sdk = null
        this.connectedRoom = ""
        this.roomStreams.set([])
        this.currentRoom.set("")
        this.connectionState.set("disconnected")

        for (const { outputId, vdoId, audioElem } of this.attachedOutputs.values()) {
            AudioAnalyser.detach(`vdo:${vdoId}`, outputId)
            audioElem.pause()
            audioElem.srcObject = null
        }
        this.attachedOutputs.clear()

        for (const view of this.activeViews.values()) {
            view.stream.getTracks().forEach((t) => t.stop())
        }
        this.activeViews.clear()
        this.listeners.clear()

        if (sdk) {
            try {
                await sdk.disconnect()
            } catch {
                // ignore teardown errors
            }
        }
    }

    public setDrawerActive(active: boolean): void {
        this.drawerActive = active
        this.checkAutoDisconnect()
    }

    private checkAutoDisconnect(): void {
        if (!this.drawerActive && this.activeViews.size === 0 && this.sdk) {
            this.disconnectRoom()
        }
    }

    public async connectRoom(room: string): Promise<void> {
        const cleanRoom = sanitizeVdoRoom(room)
        if (!cleanRoom) return
        await this.ensureSdk(cleanRoom)
    }

    public async disconnectRoom(): Promise<void> {
        await this.teardownSdk()
    }

    public async subscribeStream(id: string, onStreamUpdate?: (stream: MediaStream) => void): Promise<MediaStream> {
        this.ensureOutputAudioWatcher()
        const { room, streamID } = parseVdoId(id)

        let view = this.activeViews.get(id)
        if (view) {
            view.refs++
            if (onStreamUpdate) {
                if (!this.listeners.has(id)) this.listeners.set(id, new Set())
                this.listeners.get(id)!.add(onStreamUpdate)
            }
            this.syncAllOutputAudio()
            return view.stream
        }

        const stream = new MediaStream()
        view = { stream, refs: 1, streamID, room }
        this.activeViews.set(id, view)

        if (onStreamUpdate) {
            if (!this.listeners.has(id)) this.listeners.set(id, new Set())
            this.listeners.get(id)!.add(onStreamUpdate)
        }

        const sdk = await this.ensureSdk(room || this.connectedRoom || undefined)
        await sdk.view(streamID, { audio: true, video: true })

        return stream
    }

    public unsubscribeStream(id: string, onStreamUpdate?: (stream: MediaStream) => void): void {
        if (onStreamUpdate) this.listeners.get(id)?.delete(onStreamUpdate)

        const view = this.activeViews.get(id)
        if (!view) return

        view.refs--
        if (view.refs <= 0) {
            this.activeViews.delete(id)
            this.listeners.delete(id)
            view.stream.getTracks().forEach((t) => t.stop())
            try {
                this.sdk?.stopViewing(view.streamID)
            } catch {
                // ignore
            }
            this.checkAutoDisconnect()
        }
    }
}

export const vdoNinjaManager = new VdoNinjaManager()

if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", () => {
        vdoNinjaManager.disconnectRoom()
    })
}
