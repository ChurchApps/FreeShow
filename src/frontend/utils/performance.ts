import { writable } from "svelte/store"
import type { PerformanceMetrics } from "../../electron/utils/performance"
import { Main } from "../../types/IPC/Main"
import { requestMain } from "../IPC/main"
import { translateText } from "./language"

export const MAX_POINTS = 60
export const TOTAL_MAX_POINTS = 300
export const POLL_INTERVAL_MS = 1000
export const GRAPH_W = 500
export const GRAPH_H = 72

const OUTPUT_COLORS = ["#60a5fa", "#22d3ee", "#2dd4bf", "#0ea5e9", "#06b6d4", "#3b82f6"]
const WORKER_COLORS: Record<string, string> = {
    main_process: "#34d399",
    smart_stt: "#a78bfa",
    stream_receiver: "#67e8f9",
    network: "#14b8a6",
    audio: "#86efac",
    storage: "#94a3b8"
}

export interface ShareSeries {
    key: string
    label: string
    color: string
    mergedKeys?: string[]
}

export interface StackedPath {
    key: string
    color: string
    area: string
    line: string
}

export interface DemandingItem {
    id: string
    title: string
    detail: string
    impact: "high" | "medium"
}

const MAX_LOG_POINTS = 3600 // cap exported session log at 1 hour

export const performanceHistory = writable<PerformanceMetrics[]>([])
const fullPerformanceLog: PerformanceMetrics[] = []
let pollTimer: ReturnType<typeof setInterval> | null = null
let inFlight = false

function pollOnce() {
    if (inFlight) return
    inFlight = true
    requestMain(Main.GET_PERFORMANCE_METRICS, undefined, (data) => {
        inFlight = false
        if (!data) return
        if (fullPerformanceLog.length >= MAX_LOG_POINTS) fullPerformanceLog.shift()
        fullPerformanceLog.push(data)
        performanceHistory.update((h) => [...h.slice(-(TOTAL_MAX_POINTS - 1)), data])
    })
}

export function stopPerformancePolling() {
    if (!pollTimer) return
    clearInterval(pollTimer)
    pollTimer = null
}

export function startPerformancePolling() {
    if (pollTimer) return
    pollOnce()
    pollTimer = setInterval(pollOnce, POLL_INTERVAL_MS)
    window.addEventListener("beforeunload", stopPerformancePolling, { once: true })
}

export function exportPerformanceLog() {
    if (fullPerformanceLog.length === 0) return
    const payload = {
        exportedAt: new Date().toISOString(),
        sampleCount: fullPerformanceLog.length,
        samples: fullPerformanceLog
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `freeshow-performance-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
    a.click()
    URL.revokeObjectURL(url)
}

export function formatMemory(mb: number): string {
    if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`
    return `${mb} MB`
}

export function formatPercent(n: number): string {
    if (n <= 0) return "0%"
    if (n < 0.01) return "0.01%"
    if (n < 0.1) return `${n.toFixed(2)}%`
    return `${n.toFixed(1)}%`
}

export function cpuCeiling(peak: number): number {
    if (peak <= 4) return 5
    if (peak <= 8) return 10
    if (peak <= 16) return 20
    if (peak <= 35) return 40
    if (peak <= 60) return 70
    return 100
}

export function ramCeiling(peakMB: number): number {
    if (peakMB <= 512) return 512
    if (peakMB <= 1024) return 1024
    if (peakMB <= 2048) return 2048
    return Math.ceil(peakMB / 1024) * 1024
}

export function buildStackedPaths<K extends string>(pts: PerformanceMetrics[], cats: readonly { key: K; color: string }[], maxVal: number, getter: (pt: PerformanceMetrics, key: K) => number, maxPoints = MAX_POINTS): StackedPath[] {
    if (pts.length < 2 || maxVal <= 0) return []
    const n = pts.length
    const xStep = GRAPH_W / (maxPoints - 1)
    const xOffset = (maxPoints - n) * xStep

    const baselines = new Array<number>(n).fill(0)
    const paths: StackedPath[] = []

    for (const cat of cats) {
        const topValues = pts.map((pt, i) => Math.min(maxVal, baselines[i] + getter(pt, cat.key)))
        const topPoints = topValues.map((val, i) => `${(xOffset + i * xStep).toFixed(1)},${(GRAPH_H - (val / maxVal) * GRAPH_H).toFixed(1)}`)
        const bottomPoints = baselines.map((val, i) => `${(xOffset + i * xStep).toFixed(1)},${(GRAPH_H - (val / maxVal) * GRAPH_H).toFixed(1)}`).reverse()

        paths.push({
            key: cat.key,
            color: cat.color,
            area: `M ${topPoints.join(" L ")} L ${bottomPoints.join(" L ")} Z`,
            line: `M ${topPoints.join(" L ")}`
        })

        for (let i = 0; i < n; i++) baselines[i] = topValues[i]
    }

    return paths
}

export function getSeriesMetrics(pt: PerformanceMetrics, key: string): { cpu: number; memoryMB: number } {
    if (key === "mainUI") return pt.categories.mainUI
    if (key === "gpu") return pt.categories.gpu
    if (key === "background") {
        const workers = pt.workers || []
        const workerCpu = workers.reduce((s, w) => s + w.cpu, 0)
        const workerMem = workers.reduce((s, w) => s + w.memoryMB, 0)
        return {
            cpu: Math.max(0, pt.categories.background.cpu - workerCpu),
            memoryMB: Math.max(0, pt.categories.background.memoryMB - workerMem)
        }
    }
    if (key.startsWith("worker:")) {
        const id = key.slice(7)
        const match = (pt.workers || []).find((w) => w.id === id)
        return match ? { cpu: match.cpu, memoryMB: match.memoryMB } : { cpu: 0, memoryMB: 0 }
    }
    if (key.startsWith("out:")) {
        const id = key.slice(4)
        const match = pt.outputs.find((o) => o.id === id)
        return match ? { cpu: match.cpu, memoryMB: match.memoryMB } : { cpu: 0, memoryMB: 0 }
    }
    return { cpu: 0, memoryMB: 0 }
}

export function shareOfSeries(pt: PerformanceMetrics, key: string): number {
    const cpuSum = pt.categories.gpu.cpu + pt.categories.outputs.cpu + pt.categories.invisibleOutputs.cpu + pt.categories.mainUI.cpu + pt.categories.background.cpu
    const ramSum = pt.categories.gpu.memoryMB + pt.categories.outputs.memoryMB + pt.categories.invisibleOutputs.memoryMB + pt.categories.mainUI.memoryMB + pt.categories.background.memoryMB
    const m = getSeriesMetrics(pt, key)
    const cpuShare = cpuSum > 0 ? m.cpu / cpuSum : 0
    const ramShare = ramSum > 0 ? m.memoryMB / ramSum : 0

    // Weight CPU vs RAM by their actual share of system capacity (so tiny idle CPU doesn't dominate Total)
    const cpuPressure = cpuSum / 100
    const ramPressure = pt.systemMemoryMB > 0 ? ramSum / pt.systemMemoryMB : 0
    const totalPressure = cpuPressure + ramPressure
    if (totalPressure <= 0) return 0

    return ((cpuShare * cpuPressure + ramShare * ramPressure) / totalPressure) * 100
}

export function getSeriesValue(pt: PerformanceMetrics, series: ShareSeries, mode: "share" | "cpu" | "ram"): number {
    const keys = series.mergedKeys || [series.key]
    let sum = 0
    for (const k of keys) {
        if (mode === "share") sum += shareOfSeries(pt, k)
        else if (mode === "cpu") sum += getSeriesMetrics(pt, k).cpu
        else sum += getSeriesMetrics(pt, k).memoryMB
    }
    return sum
}

const MERGE_THRESHOLD_PERCENT = 2

export function getDetailedSeriesList(history: PerformanceMetrics[], outputs: Record<string, any>, capturedOutputs: Record<string, boolean>, options: { includeGpu: boolean; sortBy: "share" | "cpu" | "ram"; minPointsToSort?: number }): ShareSeries[] {
    const candidates: ShareSeries[] = [{ key: "mainUI", label: "Main window", color: "#38bdf8" }]
    if (options.includeGpu) {
        candidates.push({ key: "gpu", label: options.sortBy === "ram" ? "GPU process" : "GPU", color: "#818cf8" })
    }

    const workerLabels = new Map<string, string>()
    const outputIds = new Set<string>()
    let hasBackgroundOther = false
    for (const pt of history) {
        for (const w of pt.workers || []) workerLabels.set(w.id, w.label)
        for (const o of pt.outputs) outputIds.add(o.id)
        const other = getSeriesMetrics(pt, "background")
        if (other.cpu > 0 || other.memoryMB > 0) hasBackgroundOther = true
    }

    for (const [id, label] of workerLabels) {
        candidates.push({ key: `worker:${id}`, label, color: WORKER_COLORS[id] || "#94a3b8" })
    }

    let colorIdx = 0
    for (const id of outputIds) {
        const out = outputs?.[id]
        const name = out?.name || id
        const isCapture = !!out?.invisible || !!capturedOutputs?.[id]
        const label = isCapture ? `Capture: ${name}` : out?.stageOutput ? `Stage: ${name}` : `Output window: ${name}`
        candidates.push({ key: `out:${id}`, label, color: OUTPUT_COLORS[colorIdx % OUTPUT_COLORS.length] })
        colorIdx++
    }

    if (history.length === 0) return candidates

    // Merge any series that never reaches >= 2% share anywhere in the full history window into "Other"
    const visible: ShareSeries[] = []
    const mergedKeys: string[] = hasBackgroundOther ? ["background"] : []

    for (const s of candidates) {
        let peakPercent = 0
        for (const pt of history) {
            let pct = 0
            if (options.sortBy === "share") {
                pct = shareOfSeries(pt, s.key)
            } else if (options.sortBy === "cpu") {
                const denom = pt.categories.outputs.cpu + pt.categories.invisibleOutputs.cpu + pt.categories.mainUI.cpu + pt.categories.background.cpu
                pct = denom > 0 ? (getSeriesMetrics(pt, s.key).cpu / denom) * 100 : 0
            } else {
                const denom = pt.totalMemoryMB
                pct = denom > 0 ? (getSeriesMetrics(pt, s.key).memoryMB / denom) * 100 : 0
            }
            if (pct > peakPercent) peakPercent = pct
        }

        if (peakPercent >= MERGE_THRESHOLD_PERCENT) {
            visible.push(s)
        } else {
            mergedKeys.push(s.key)
        }
    }

    if (mergedKeys.length > 0) {
        visible.push({ key: "other", label: "Other", color: "#64748b", mergedKeys })
    }

    // Keep stable order while graph is filling up; sort by average usage once the full window is filled
    if (history.length >= (options.minPointsToSort ?? MAX_POINTS)) {
        const totals = new Map<string, number>()
        for (const s of visible) totals.set(s.key, 0)
        for (const pt of history) {
            for (const s of visible) {
                totals.set(s.key, (totals.get(s.key) || 0) + getSeriesValue(pt, s, options.sortBy))
            }
        }
        visible.sort((a, b) => (totals.get(b.key) || 0) - (totals.get(a.key) || 0))
    }

    return visible
}

export interface DemandingContext {
    ai: any
    aiSttStatus: { state?: string; message?: string } | null
    disabledServers: Record<string, any>
    connections: Record<string, any>
    stageShows: Record<string, any>
    outputs: Record<string, any>
    capturedOutputs: Record<string, boolean>
    effects: Record<string, any>
    playingVideos: any[]
    playingAudio: Record<string, any>
    icecastStatus: { connected?: boolean; connecting?: boolean }
    activeAudioEffects: string
    timecode: { type?: "send" | "receive"; mode?: string }
}

export function getDemandingFeatures(ctx: DemandingContext): DemandingItem[] {
    const items: DemandingItem[] = []
    const add = (id: string, title: string, detail: string = "", impact: "high" | "medium" = "high") => items.push({ id, title: translateText(title), detail: detail || translateText(title), impact })

    const enabledOutputs = Object.entries(ctx.outputs || {}).filter(([, o]) => o?.enabled)

    // Smart STT & Smart AI (Ollama local LLM only)
    if (ctx.aiSttStatus?.state === "listening") add("smart_stt", "settings.ai: STT")
    if (ctx.ai?.enabled && ctx.ai?.llm?.provider === "ollama") add("smart_ai", "settings.ai: AI", "Local Ollama LLM enabled")

    // OutputShow (only when clients are connected)
    const outputStreamClients = Object.keys(ctx.connections?.OUTPUT_STREAM || {}).length
    if (ctx.disabledServers?.output_stream === false && outputStreamClients > 0) {
        add("output_show", "OutputShow", `settings.connections: ${outputStreamClients}`)
    }

    // StageShow + Stage "Current output"
    const stageConns = Object.values(ctx.connections?.STAGE || {})
    const hasCurrentOutput = (layout: any) => Object.values(layout?.items || {}).some((item: any) => item?.type === "current_output")
    if (!ctx.disabledServers?.stage && stageConns.length > 0) {
        const activeIds = new Set(stageConns.map((c: any) => c?.active).filter(Boolean))
        const usingCurrentOutput = Array.from(activeIds).some((id) => hasCurrentOutput(ctx.stageShows?.[id])) || Object.values(ctx.stageShows || {}).some(hasCurrentOutput)
        if (usingCurrentOutput) add("stage_current_output", "StageShow — items.current_output", `settings.connections: ${stageConns.length}`)
    }

    // Captured outputs (one badge per captured output)
    for (const [id, out] of enabledOutputs) {
        if (out?.invisible || ctx.capturedOutputs?.[id]) {
            const name = out.name || id
            add(`capture_${id}`, `Capture: ${name}`, `${name} — frame capture active`)
        }
    }

    // Live Video / Camera / Screen / Web (one badge per media type)
    const liveTypes = new Set<string>()
    for (const [, out] of enabledOutputs) {
        const bg = out?.out?.background
        const bgType = bg?.type
        if ((bgType === "video" && !bg?.paused) || bgType === "camera" || bgType === "screen" || bgType === "web" || bgType === "player") liveTypes.add(bgType)
    }
    if ((ctx.playingVideos || []).some((v) => v && !v.paused)) liveTypes.add("video")
    for (const type of liveTypes) {
        const label = type.charAt(0).toUpperCase() + type.slice(1)
        add(`live_${type}`, label, label, type === "video" || type === "web" ? "medium" : "high")
    }

    // Active Effects
    const effectIds = new Set<string>()
    for (const [, out] of enabledOutputs) {
        if (Array.isArray(out?.out?.effects)) {
            for (const id of out.out.effects) effectIds.add(id)
        }
    }
    if (effectIds.size > 0) {
        const names = Array.from(effectIds)
            .map((id) => ctx.effects?.[id]?.name || id)
            .join(", ")
        add("effects", "tabs.effects", names)
    }

    // Output streaming / recording / compositing flags
    const outputFlags: [string, string, (o: any) => boolean, "high" | "medium"][] = [
        ["ndi", "guide_title.output: NDI", (o) => !!o?.ndi, "high"],
        ["blackmagic", "guide_title.output: Blackmagic", (o) => !!o?.blackmagic, "high"],
        ["omt", "guide_title.output: OMT", (o) => !!o?.omt, "high"],
        ["rtmp", "guide_title.output: RTMP", (o) => !!(o?.rtmpData?.enabled || o?.rtmp), "high"],
        ["webrtc", "guide_title.output: WebRTC", (o) => !!(o?.webrtcData?.enabled || o?.webrtc), "high"],
        ["recording", "guide_title.output: example.recording", (o) => !!o?.recording, "high"],
        ["transparent", "guide_title.output: settings.transparent", (o) => !!o?.transparent, "medium"]
    ]
    for (const [id, title, pred, impact] of outputFlags) {
        const count = enabledOutputs.filter(([, o]) => pred(o)).length
        if (count > 0) add(id, title, `Active: ${count}`, impact)
    }

    // Icecast, Audio Effects, Timecode
    if (ctx.icecastStatus?.connected) {
        add("icecast", "Icecast", "Connected and streaming audio")
    }
    if (ctx.activeAudioEffects && (Object.keys(ctx.playingAudio || {}).length > 0 || (ctx.playingVideos || []).length > 0)) {
        add("audio_effects", "popup.audio_effect", "Live audio processing active", "medium")
    }
    if (ctx.timecode?.type === "receive") {
        add("timecode", `popup.timecode`, ctx.timecode.mode ? `Mode: ${ctx.timecode.mode}` : "Timecode active", "medium")
    }

    return items.sort((a, b) => (a.impact === b.impact ? 0 : a.impact === "high" ? -1 : 1))
}
