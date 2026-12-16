import { app } from "electron"
import os from "os"
import { getMainWindow } from ".."
import { OutputHelper } from "../output/OutputHelper"

export interface PerformanceCategory {
    cpu: number
    memoryMB: number
}

export interface OutputPerformanceMetric {
    id: string
    invisible: boolean
    cpu: number
    memoryMB: number
}

export interface WorkerPerformanceMetric {
    id: string
    label: string
    cpu: number
    memoryMB: number
}

export interface PerformanceMetrics {
    timestamp: number
    totalCpu: number
    systemCpu: number
    totalMemoryMB: number
    systemMemoryMB: number
    systemUsedMemoryMB: number
    cpuCount: number
    categories: {
        mainUI: PerformanceCategory
        gpu: PerformanceCategory
        outputs: PerformanceCategory
        invisibleOutputs: PerformanceCategory
        background: PerformanceCategory
    }
    outputs: OutputPerformanceMetric[]
    workers: WorkerPerformanceMetric[]
}

const WORKER_LABELS: Record<string, string> = {
    "ai transcription": "Smart STT",
    "stream receiver": "Stream receiver",
    network: "Network",
    audio: "Audio",
    storage: "Storage"
}

function roundCpu(n: number): number {
    if (n <= 0) return 0
    if (n < 0.01) return 0.01
    if (n < 0.1) return Math.round(n * 100) / 100
    return Math.round(n * 10) / 10
}

function roundCat(c: PerformanceCategory): PerformanceCategory {
    return { cpu: roundCpu(c.cpu), memoryMB: Math.round(c.memoryMB) }
}

function addMetric<T extends { cpu: number; memoryMB: number }>(map: Map<string, T>, id: string, base: Omit<T, "cpu" | "memoryMB">, cpu: number, memoryMB: number) {
    const existing = map.get(id)
    if (existing) {
        existing.cpu += cpu
        existing.memoryMB += memoryMB
    } else {
        map.set(id, { ...base, cpu, memoryMB } as T)
    }
}

function classifyWorker(metric: Electron.ProcessMetric): { id: string; label: string } | null {
    if (metric.type === "Browser") return { id: "main_process", label: "Main process" }

    const service = (metric.serviceName || metric.name || "").toLowerCase()
    for (const [needle, label] of Object.entries(WORKER_LABELS)) {
        if (service.includes(needle)) return { id: label.toLowerCase().replace(/\s+/g, "_"), label }
    }

    if (metric.type === "Tab") return { id: "other_renderer", label: "Hidden window" } // Likely DevTools
    if (metric.serviceName || metric.name) {
        const raw = (metric.serviceName || metric.name || "").split(".").pop() || metric.type
        return { id: `svc_${raw.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`, label: raw.replace(/Service$/i, "") }
    }
    return null
}

let prevTimestamp = 0
let prevCumulativeByPid = new Map<number, number>()
let prevSystemCpuTimes: { idle: number; total: number } | null = null

function getSystemCpuPercent(): number {
    let idle = 0
    let total = 0
    for (const cpu of os.cpus()) {
        idle += cpu.times.idle
        total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq
    }

    let percent = 0
    if (prevSystemCpuTimes) {
        const deltaTotal = total - prevSystemCpuTimes.total
        if (deltaTotal > 0) percent = ((deltaTotal - (idle - prevSystemCpuTimes.idle)) / deltaTotal) * 100
    }
    prevSystemCpuTimes = { idle, total }
    return roundCpu(Math.max(0, Math.min(100, percent)))
}

export function getPerformanceMetrics(): PerformanceMetrics {
    const now = Date.now()
    const elapsedSec = prevTimestamp > 0 ? Math.max(0.1, (now - prevTimestamp) / 1000) : 0
    const nextCumulativeByPid = new Map<number, number>()

    const cpuCount = Math.max(1, os.cpus().length)
    const systemMemoryMB = Math.round(os.totalmem() / (1024 * 1024))
    const systemUsedMemoryMB = Math.round((os.totalmem() - os.freemem()) / (1024 * 1024))

    const mainWindow = getMainWindow()
    const mainWindowPid = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getOSProcessId() : -1

    // Map OS PIDs to output IDs (a displayed output with capture has both a window and a captureWindow)
    const pidToOutput = new Map<number, { id: string; invisible: boolean }>()
    for (const output of OutputHelper.getAllOutputs()) {
        const isCapture = !!output.invisible || !!output.osr || !!output.captureOptions
        if (output.window && !output.window.isDestroyed()) {
            pidToOutput.set(output.window.webContents.getOSProcessId(), { id: output.id, invisible: isCapture && !output.captureWindow })
        }
        if (output.captureWindow && !output.captureWindow.isDestroyed()) {
            pidToOutput.set(output.captureWindow.webContents.getOSProcessId(), { id: output.id, invisible: true })
        }
    }

    const categories = {
        mainUI: { cpu: 0, memoryMB: 0 },
        gpu: { cpu: 0, memoryMB: 0 },
        outputs: { cpu: 0, memoryMB: 0 },
        invisibleOutputs: { cpu: 0, memoryMB: 0 },
        background: { cpu: 0, memoryMB: 0 }
    }

    const outputTotals = new Map<string, OutputPerformanceMetric>()
    const workerTotals = new Map<string, WorkerPerformanceMetric>()
    let totalCpu = 0
    let totalMemoryMB = 0

    for (const metric of app.getAppMetrics()) {
        // Use cumulativeCPUUsage delta alongside percentCPUUsage (which can report 0 on Windows)
        const cumulative = metric.cpu?.cumulativeCPUUsage || 0
        nextCumulativeByPid.set(metric.pid, cumulative)
        const deltaPercent = elapsedSec > 0 && prevCumulativeByPid.has(metric.pid) ? (Math.max(0, cumulative - (prevCumulativeByPid.get(metric.pid) || 0)) / elapsedSec) * 100 : 0
        const cpu = Math.max(0, Math.max(metric.cpu?.percentCPUUsage || 0, deltaPercent) / cpuCount)

        // Closest approximation to Windows Task Manager's Private Working Set
        const ws = metric.memory?.workingSetSize || 0
        const priv = metric.memory?.privateBytes || 0
        const memoryMB = Math.max(0, (priv > 0 && ws > 0 ? Math.min(priv, ws) : priv || ws) / 1024)

        totalCpu += cpu
        totalMemoryMB += memoryMB

        const outputMatch = pidToOutput.get(metric.pid)
        if (outputMatch) {
            const target = outputMatch.invisible ? categories.invisibleOutputs : categories.outputs
            target.cpu += cpu
            target.memoryMB += memoryMB
            addMetric(outputTotals, outputMatch.id, { id: outputMatch.id, invisible: outputMatch.invisible }, cpu, memoryMB)
        } else if (metric.type === "GPU") {
            categories.gpu.cpu += cpu
            categories.gpu.memoryMB += memoryMB
        } else if (metric.pid === mainWindowPid) {
            categories.mainUI.cpu += cpu
            categories.mainUI.memoryMB += memoryMB
        } else {
            const worker = classifyWorker(metric)
            if (worker) addMetric(workerTotals, worker.id, worker, cpu, memoryMB)
            categories.background.cpu += cpu
            categories.background.memoryMB += memoryMB
        }
    }

    prevTimestamp = now
    prevCumulativeByPid = nextCumulativeByPid

    const clampedCpu = roundCpu(Math.min(100, totalCpu))
    const finalize = <T extends { cpu: number; memoryMB: number }>(map: Map<string, T>) =>
        Array.from(map.values())
            .map((x) => ({ ...x, cpu: roundCpu(x.cpu), memoryMB: Math.round(x.memoryMB) }))
            .sort((a, b) => b.cpu - a.cpu)

    return {
        timestamp: now,
        totalCpu: clampedCpu,
        systemCpu: Math.max(getSystemCpuPercent(), clampedCpu),
        totalMemoryMB: Math.round(totalMemoryMB),
        systemMemoryMB,
        systemUsedMemoryMB,
        cpuCount,
        categories: {
            mainUI: roundCat(categories.mainUI),
            gpu: roundCat(categories.gpu),
            outputs: roundCat(categories.outputs),
            invisibleOutputs: roundCat(categories.invisibleOutputs),
            background: roundCat(categories.background)
        },
        outputs: finalize(outputTotals),
        workers: finalize(workerTotals)
    }
}
