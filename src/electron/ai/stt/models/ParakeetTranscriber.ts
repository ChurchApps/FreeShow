import path from "path"
import type { SttEngineOptions } from "../../../../types/ai/AiSettings"
import { LocalModelManager } from "../../setup/LocalModelManager"
import { ParakeetSetupManager } from "../../setup/models/parakeet"
import { ensureSherpaRuntime, getSherpaWorkerEnv, isSherpaRuntimeReady } from "../../setup/sherpa-onnx"
import type { TranscriberSegment } from "../sttHelper"
import { ParakeetDriver, type ParakeetWorkerRequest, type ParakeetWorkerResponse } from "./parakeetWorker"

const WORKER_START_TIMEOUT = 60000
const WORKER_FLUSH_TIMEOUT = 5000
const WORKER_STALL_TIMEOUT = 60000
const WORKER_STALL_CHECK_INTERVAL = 5000

// Runs Parakeet in its own process like Nemotron, so a slow decode never blocks the app
export class ParakeetTranscriber {
    private options: SttEngineOptions
    private onSegment: (segment: TranscriberSegment) => void
    private onError: (message: string) => void
    private onInterim?: (text: string) => void

    private child: Electron.UtilityProcess | null = null
    private fallback: ParakeetDriver | null = null
    private stopped = false
    private hotwords: string[]

    private readyResolve: ((ok: boolean) => void) | null = null
    private stoppedResolve: (() => void) | null = null
    private startErrorMessage = ""

    private lastWorkerMessageAt = 0
    private stallTimer: NodeJS.Timeout | null = null
    private restarting = false
    private modelDir = ""
    private runtimeDir = ""

    constructor(options: SttEngineOptions, onSegment: (segment: TranscriberSegment) => void, onError: (message: string) => void, onInterim?: (text: string) => void) {
        this.options = options
        this.hotwords = options.hotwords || []
        this.onSegment = onSegment
        this.onError = onError
        this.onInterim = onInterim
    }

    async start() {
        this.modelDir = LocalModelManager.getModelDir("parakeet")
        this.runtimeDir = LocalModelManager.getEngineDir("sherpa-onnx")
        if (!isSherpaRuntimeReady(this.runtimeDir)) await ensureSherpaRuntime(this.runtimeDir, ParakeetSetupManager.getDownloadManager())
        if (await this.startWorker()) return true
        if (this.startErrorMessage) throw new Error(this.startErrorMessage)

        this.fallback = new ParakeetDriver({
            language: this.options.language,
            hotwords: this.hotwords,
            modelDir: this.modelDir,
            runtimeDir: this.runtimeDir,
            onSegment: this.onSegment,
            onInterim: this.onInterim,
            onError: this.onError
        })
        await this.fallback.start()
        return true
    }

    async stop() {
        this.stopped = true
        this.clearStallTimer()

        const { child } = this
        this.child = null

        if (child) {
            try {
                this.post(child, { type: "stop" })
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, WORKER_FLUSH_TIMEOUT)
                    this.stoppedResolve = () => {
                        clearTimeout(timer)
                        resolve()
                    }
                })
            } catch {}
            try {
                child.kill()
            } catch {}
        }

        if (this.fallback) {
            await this.fallback.stop()
            this.fallback = null
        }
        return true
    }

    pushAudio(buffer: Uint8Array) {
        if (this.child) {
            this.post(this.child, { type: "audio", data: buffer })
            return true
        }
        if (!this.fallback) return false
        this.fallback.pushAudio(buffer)
        return true
    }

    // the book names of the Bible now open; applies from the next phrase, without reloading the model
    setHotwords(hotwords: string[]) {
        this.hotwords = hotwords
        if (this.child) this.post(this.child, { type: "hotwords", hotwords })
        else this.fallback?.setHotwords(hotwords)
    }

    private async startWorker(): Promise<boolean> {
        let child: Electron.UtilityProcess
        try {
            const { utilityProcess } = require("electron") as typeof import("electron")
            if (!utilityProcess?.fork) return false
            child = utilityProcess.fork(path.join(__dirname, "./parakeetWorker.js"), [], { serviceName: "FreeShow AI transcription (Parakeet)", env: getSherpaWorkerEnv(this.runtimeDir) })
        } catch (err) {
            console.error("[parakeet] Could not spawn the decode process:", err)
            return false
        }

        this.child = child
        this.lastWorkerMessageAt = Date.now()
        this.armStallWatchdog()

        child.on("message", (msg: ParakeetWorkerResponse) => this.handleWorkerMessage(msg))
        child.on("exit", (code) => {
            if (this.child !== child) return
            this.child = null
            this.readyResolve?.(false)
            this.stoppedResolve?.()
            if (!this.stopped) this.onError(`Parakeet transcription process exited unexpectedly (code ${code})`)
        })

        this.post(child, { type: "start", language: this.options.language, hotwords: this.hotwords, modelDir: this.modelDir, runtimeDir: this.runtimeDir })

        const ok = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => {
                this.readyResolve = null
                resolve(false)
            }, WORKER_START_TIMEOUT)
            this.readyResolve = (value: boolean) => {
                clearTimeout(timer)
                this.readyResolve = null
                resolve(value)
            }
        })

        if (!ok) {
            this.child = null
            try {
                child.kill()
            } catch {}
        }
        return ok
    }

    private handleWorkerMessage(message: ParakeetWorkerResponse) {
        if (!message || typeof message !== "object") return
        this.lastWorkerMessageAt = Date.now()

        const handlers: Record<string, () => void> = {
            segment: () => message.type === "segment" && this.onSegment(message.segment),
            interim: () => message.type === "interim" && this.onInterim?.(message.text),
            ready: () => this.readyResolve?.(true),
            stopped: () => this.stoppedResolve?.(),
            error: () => {
                if (message.type !== "error") return
                if (this.readyResolve) {
                    this.startErrorMessage = message.message
                    this.readyResolve(false)
                } else if (!this.stopped) {
                    this.onError(message.message)
                }
            }
        }

        handlers[message.type]?.()
    }

    private post(child: Electron.UtilityProcess, message: ParakeetWorkerRequest) {
        try {
            child.postMessage(message)
        } catch (err) {
            console.error("[parakeet] Failed to reach the decode process:", err)
        }
    }

    private clearStallTimer() {
        if (this.stallTimer) {
            clearInterval(this.stallTimer)
            this.stallTimer = null
        }
    }

    private armStallWatchdog() {
        this.clearStallTimer()
        this.stallTimer = setInterval(() => void this.checkStall(), WORKER_STALL_CHECK_INTERVAL)
        this.stallTimer.unref?.()
    }

    private async checkStall() {
        if (this.stopped || this.restarting || !this.child) return
        if (Date.now() - this.lastWorkerMessageAt < WORKER_STALL_TIMEOUT) return

        this.restarting = true
        console.info(`[parakeet] Decode process went silent for ${Math.round((Date.now() - this.lastWorkerMessageAt) / 1000)}s - restarting process`)

        const { child } = this
        this.child = null
        try {
            child?.kill()
        } catch {}
        this.onInterim?.("")

        try {
            const ok = await this.startWorker()
            if (!ok && !this.stopped) this.onError(this.startErrorMessage || "Parakeet transcription process could not be restarted")
        } finally {
            this.restarting = false
        }
    }
}
