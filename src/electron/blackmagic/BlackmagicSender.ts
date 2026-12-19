import type { Size } from "electron"
import type { PlaybackChannel } from "macadam"
import os from "os"
import util from "../ndi/vingester-util"
import { wait } from "../utils/helpers"
import { BlackmagicManager } from "./BlackmagicManager"
import { BufferManager } from "./BufferManager"
import { ImageBufferConverter, ImageBufferConverter10Bit, ImageBufferConverter10BitRGB, ImageBufferConverter12BitRGB } from "./ImageBufferConverter"
import { cardFormat, cardFrameBytes } from "./cardFormat"
import { getMacadam } from "./macadamLoader"

const SEGFAULT_PRONE_DEVICES: Set<string> = new Set()

interface PlaybackData {
    playback: PlaybackChannel
    scheduledFrames: number
    pixelFormat: string
    displayMode: string
    colorSpace?: string
    targetSize: Size
    expectedVideoFrameSize: number
    expectedAudioSampleCount: number
    lastVideoSizeWarningTime?: number
    lastAudioSizeWarningTime?: number
    isStarted: boolean
    lastFrameTime?: number
    audioChannels?: number
    scheduleFailCount?: number
    totalFramesDropped: number
    targetBufferSize: number
    deviceIndex: number
    enableKeying?: boolean
    keyOptions?: BmdKeyOptions
    needsReinit?: boolean
    recoveryAttempts?: number
    frameProcessing?: boolean
    conversionBackoffUntil?: number
    conversionErrorCount?: number
    frameDurationTicks?: number
    // last frame given to the card, in its pixel format
    lastConverted?: Buffer
    // frames scheduled on the card and not yet past their display time, oldest first
    onCard?: { time: number; buf: Buffer }[]
}

// pixel format used for keying; DeckLink drivers accept it on keying-capable devices (with the keyer enabled)
const KEYING_PIXEL_FORMAT = "8-bit BGRA"

/**
 * DeckLink keyer options. Unset fields keep the previous behaviour.
 * - external: true = fill and key on two connectors, false = the card mixes over its own input.
 *   Default: external when the device supports it.
 * - premultiplied: true = send the fill premultiplied by alpha (as rendered by Chromium),
 *   false = un-premultiply first (straight alpha). Default: false.
 */
export interface BmdKeyOptions {
    external?: boolean
    premultiplied?: boolean
}

interface AudioQueueState {
    queue: Buffer[]
    offset: number
    length: number
}

/**
 * Manages Blackmagic Design video output devices using the macadam library
 */
export class BlackmagicSender {
    // Track used device indices globally, to prevent multiple outputs from trying to use the same device
    private static usedDeviceIndices: Set<number> = new Set()
    // Global mutex: ensures only one macadam.playback() init runs at a time.
    // Simultaneous inits on different ports of the same physical card (e.g. DeckLink Duo 2 Mini)
    // can crash the DeckLink SDK native layer.
    private static macadamInitMutex: Promise<void> = Promise.resolve()
    // Core state
    static playbackData: { [key: string]: PlaybackData } = {}
    private static initGeneration: { [key: string]: number } = {}
    // per-output pool of card frames (4K is 16-33MB); a buffer is reused once every holder has released it
    private static freeBuffers = new Map<string, Buffer[]>()
    private static bufferRefs = new Map<Buffer, { outputId: string; count: number }>()
    static acquireBuffer(outputId: string, bytes: number): Buffer {
        const free = this.freeBuffers.get(outputId) || []
        const i = free.findIndex((b) => b.length === bytes)
        const buf = i >= 0 ? free.splice(i, 1)[0] : Buffer.allocUnsafe(bytes)
        this.bufferRefs.set(buf, { outputId, count: 1 })
        return buf
    }
    /** FS_CAP_STATS: buffers in use and free */
    static bufferStats(outputId: string): string {
        let used = 0
        for (const r of this.bufferRefs.values()) if (r.outputId === outputId) used++
        return `${used} in use, ${(this.freeBuffers.get(outputId) || []).length} free`
    }
    static retainBuffer(buf: Buffer) {
        const r = this.bufferRefs.get(buf)
        if (r) r.count++
    }
    static releaseBuffer(buf: Buffer | null | undefined) {
        if (!buf) return
        const r = this.bufferRefs.get(buf)
        if (!r || --r.count > 0) return
        this.bufferRefs.delete(buf)
        // a stopped output's buffers are left to the collector
        if (!this.playbackData[r.outputId]) return
        const free = this.freeBuffers.get(r.outputId) || []
        free.push(buf)
        this.freeBuffers.set(r.outputId, free)
    }
    // osr-capture native card-format converter, set by the capture worker when available
    static nativeCardConvert: ((frame: Buffer, width: number, height: number, format: number, into?: Buffer) => Buffer) | null = null
    // FS_CAP_STATS: per-output frame counters, reset each second
    static stats: { [outputId: string]: { [what: string]: number } } = {}
    private static note(outputId: string, what: string, value = 1, set = false) {
        if (!process.env.FS_CAP_STATS) return
        const s = (this.stats[outputId] ||= {})
        s[what] = set ? value : (s[what] || 0) + value
    }
    static initializationInProgress: { [key: string]: Promise<boolean> | undefined } = {}
    // settings of the initialization in progress, to tell if a request made meanwhile still has to be applied
    static initializationSettings: { [key: string]: string | undefined } = {}

    // Audio buffers cache
    static silentAudioBuffers: { [key: string]: Buffer } = {}

    // Audio state tracking (always enabled for Blackmagic)
    // Keep independent read cursors per output to avoid cross-output audio starvation.
    static audioQueuesByOutput: { [outputId: string]: AudioQueueState } = {}

    // Device configuration
    static devicePixelMode: "BGRA" | "ARGB" = os.endianness() === "BE" ? "ARGB" : "BGRA"

    // Control state
    static isPaused: { [key: string]: boolean } = {}
    private static readonly EMPTY_BUFFER = Buffer.alloc(0)
    private static readonly MAX_CONVERSION_BUFFER_BYTES = 128 * 1024 * 1024
    private static readonly CONVERSION_BUFFER_POOL_SIZE = 6
    private static conversionBufferPools: {
        [outputId: string]: {
            size: number
            buffers: Buffer[]
            index: number
        }
    } = {}
    // Caches for parsing repeated display mode strings
    private static frameRateCache: { [displayMode: string]: { nominal: number; accurate: number } } = {}

    // Configuration constants
    private static readonly CLEANUP_INTERVAL = 30 * 1000 // 30 seconds

    // Global cleanup timer
    private static globalCleanupTimer?: NodeJS.Timeout

    static get audioQueueLength(): number {
        return Object.values(this.audioQueuesByOutput).reduce((sum, q) => sum + q.length, 0)
    }

    static initialize(outputId?: string, deviceIndex?: number, displayModeName?: string, pixelFormat?: string, enableKeying?: boolean, audioChannels = 2, colorSpace = "rec709", keyOptions: BmdKeyOptions = {}) {
        // Start global memory cleanup
        if (!this.globalCleanupTimer) {
            this.globalCleanupTimer = setInterval(() => {
                this.performGlobalCleanup()
            }, this.CLEANUP_INTERVAL)
        }

        // If parameters are provided, handle the old initialization logic
        if (outputId && deviceIndex !== undefined && displayModeName && pixelFormat) {
            return this.initializeDevice(outputId, deviceIndex, displayModeName, pixelFormat, enableKeying || false, audioChannels, colorSpace, keyOptions)
        }

        // Return undefined if no device-specific initialization
        return Promise.resolve(undefined)
    }

    static async initializeDevice(outputId: string, deviceIndex: number, displayModeName: string, pixelFormat: string, enableKeying: boolean, audioChannels = 2, colorSpace = "rec709", keyOptions: BmdKeyOptions = {}) {
        // Check if initialization is already in progress for this device. Wait for it, then apply these settings
        // if they differ (e.g. the pixel format was changed while the previous change was still initializing).
        const settingsKey = JSON.stringify([deviceIndex, displayModeName, pixelFormat, enableKeying, audioChannels, colorSpace, keyOptions.external, !!keyOptions.premultiplied])
        let running = this.initializationInProgress[outputId]
        while (running) {
            console.log(`Initialization already in progress for ${outputId}, waiting for completion...`)
            const runningSettings = this.initializationSettings[outputId]
            const runningResult = await running.catch(() => false)

            // another request may have started meanwhile
            running = this.initializationInProgress[outputId]
            if (!running && runningSettings === settingsKey) return runningResult
        }

        const currentOutputDeviceIndex = this.playbackData[outputId]?.deviceIndex
        // prevent using a device if already in use by another output
        if (this.usedDeviceIndices.has(deviceIndex) && currentOutputDeviceIndex !== deviceIndex) {
            console.error(`Device index ${deviceIndex} is already in use by another output. Initialization aborted.`)
            return false
        }

        this.usedDeviceIndices.add(deviceIndex)

        // Create a promise that tracks this initialization
        const initPromise = this._performInitializeDevice(outputId, deviceIndex, displayModeName, pixelFormat, enableKeying, audioChannels, colorSpace, keyOptions)

        // Store the promise to prevent concurrent attempts
        this.initializationInProgress[outputId] = initPromise
        this.initializationSettings[outputId] = settingsKey

        try {
            const result = await initPromise
            if (!result) this.usedDeviceIndices.delete(deviceIndex)
            return result
        } finally {
            // Clean up the promise when done
            delete this.initializationInProgress[outputId]
            delete this.initializationSettings[outputId]
        }
    }

    static async _performInitializeDevice(outputId: string, deviceIndex: number, displayModeName: string, pixelFormat: string, enableKeying: boolean, audioChannels = 2, colorSpace = "rec709", keyOptions: BmdKeyOptions = {}) {
        const macadam = getMacadam()
        if (!macadam) {
            console.error("Cannot initialize Blackmagic device: macadam module not available")
            return false
        }

        // Skip immediately if this device is known to cause segfaults
        if (SEGFAULT_PRONE_DEVICES.has(outputId)) {
            console.warn(`Skipping initialization of problematic device ${outputId}`)
            return false
        }

        console.log(`Initializing Blackmagic sender [${outputId}] - Mode: ${displayModeName}, Format: ${pixelFormat}`)

        // Proper cleanup if sender already exists
        if (this.playbackData[outputId]) {
            try {
                const prevDeviceIndex = this.playbackData[outputId].deviceIndex
                if (typeof prevDeviceIndex === "number") this.usedDeviceIndices.delete(prevDeviceIndex)

                this.stop(outputId)
                // Add a small delay to ensure hardware has time to reset
                await wait(2000) // Extra long delay
            } catch (err) {
                console.error(`Error stopping existing sender: ${err instanceof Error ? err.message : String(err)}`)
            }
        }

        const generation = (this.initGeneration[outputId] = (this.initGeneration[outputId] || 0) + 1)
        this.isPaused[outputId] = false

        // Always use at least 2 audio channels to ensure proper audio support
        const actualAudioChannels = Math.max(2, audioChannels || 2)

        // The keyer needs a pixel format with alpha, which the settings no longer ask for when Alpha key is on.
        // Outputs saved before may still have a YUV format here.
        const requestedPixelFormat = pixelFormat
        if (enableKeying && !BlackmagicManager.isAlphaSupported(pixelFormat)) {
            pixelFormat = KEYING_PIXEL_FORMAT
            console.log(`[BMD] ${outputId}: Alpha key needs a pixel format with alpha, using ${pixelFormat} instead of ${requestedPixelFormat}`)
        } else if (!enableKeying) {
            pixelFormat = BlackmagicSender.formatWithoutKeying(outputId, deviceIndex, displayModeName, pixelFormat)
        }

        let attempts = 0
        const maxAttempts = 3

        while (attempts < maxAttempts) {
            if (this.initGeneration[outputId] !== generation) return false
            try {
                // Use completely isolated promise with timeout for macadam initialization
                // This is critical to prevent segfaults during hardware initialization
                const playback = await new Promise<PlaybackChannel>((resolve, reject) => {
                    // Timeout after 10 seconds
                    const timeoutId = setTimeout(() => {
                        reject(new Error("Playback initialization timed out after 10 seconds"))
                    }, 10000)

                    // Wrap in try-catch to ensure cleanup of timeout
                    try {
                        // Get display mode and pixel format objects
                        const displayMode = BlackmagicManager.getDisplayMode(displayModeName)
                        const pixelFormatValue = BlackmagicManager.getPixelFormat(pixelFormat)

                        if (!displayMode) {
                            clearTimeout(timeoutId)
                            return reject(new Error(`Invalid display mode: ${displayModeName}`))
                        }

                        if (!pixelFormatValue) {
                            clearTimeout(timeoutId)
                            return reject(new Error(`Invalid pixel format: ${pixelFormat}`))
                        }

                        // Serialize macadam.playback() calls globally to prevent
                        // simultaneous inits on the same physical card from crashing the native SDK.
                        let mutexRelease: () => void
                        const prevMutex = BlackmagicSender.macadamInitMutex
                        BlackmagicSender.macadamInitMutex = new Promise<void>((res) => {
                            mutexRelease = res
                        })

                        prevMutex
                            .then(() => {
                                // Pause active senders while the DeckLink SDK initializes a new device.
                                // Active frame scheduling on other ports of the same physical card can crash the native SDK.
                                const pausedOthers = Object.keys(BlackmagicSender.playbackData).filter((id) => id !== outputId && !BlackmagicSender.isPaused[id])
                                for (const otherId of pausedOthers) BlackmagicSender.isPaused[otherId] = true

                                const actualEnableKeying = enableKeying ? BlackmagicManager.isAlphaSupported(pixelFormat) : false

                                const playbackOptions: any = {
                                    deviceIndex,
                                    displayMode,
                                    pixelFormat: pixelFormatValue,
                                    channels: actualAudioChannels,
                                    sampleRate: macadam.bmdAudioSampleRate48kHz,
                                    sampleType: macadam.bmdAudioSampleType16bitInteger
                                }

                                if (actualEnableKeying) {
                                    playbackOptions.enableKeying = true
                                    const devices = BlackmagicManager.getDevices()
                                    const device = devices[deviceIndex]
                                    playbackOptions.isExternal = BlackmagicSender.resolveExternalKeying(device, keyOptions.external)
                                    // the card's own keyer mixes straight alpha; premultiplied is only for an external switcher
                                    if (!playbackOptions.isExternal) keyOptions = { ...keyOptions, premultiplied: false }
                                    console.log(`[BMD] ${outputId}: keying enabled (${playbackOptions.isExternal ? "external" : "internal"}, ${keyOptions.premultiplied ? "premultiplied" : "straight"} alpha)`)
                                }

                                return macadam.playback(playbackOptions).finally(() => {
                                    for (const otherId of pausedOthers) {
                                        if (BlackmagicSender.playbackData[otherId]) BlackmagicSender.isPaused[otherId] = false
                                    }
                                })
                            })
                            .then((result: any) => {
                                mutexRelease()
                                clearTimeout(timeoutId)
                                resolve(result as PlaybackChannel)
                            })
                            .catch((error: any) => {
                                mutexRelease()
                                clearTimeout(timeoutId)
                                reject(error)
                            })
                    } catch (err) {
                        clearTimeout(timeoutId)
                        reject(err)
                    }
                })

                // If stop() was called while macadam.playback() was awaiting, immediately release the device
                if (this.initGeneration[outputId] !== generation) {
                    try {
                        playback.stop()
                    } catch {
                        // ignore
                    }
                    return false
                }

                // Use BufferManager for optimal buffer size calculation
                const targetBufferSize = BufferManager.calculateOptimalBufferSize(displayModeName, pixelFormat)
                // the opened mode's own size; the name differs by driver ("4K2160p29.97" or "2160p29.97")
                const targetSize = playback.width && playback.height ? { width: playback.width, height: playback.height } : this.getDimensionsForDisplayMode(displayModeName)
                const expectedVideoFrameSize = this.getExpectedVideoFrameSize(targetSize, pixelFormat)
                const expectedAudioSampleCount = Math.round(48000 / BlackmagicSender.getAccurateFrameRate(displayModeName))
                const frameDurationTicks = Array.isArray(playback.frameRate) && playback.frameRate[0] > 0 ? playback.frameRate[0] : Math.round(60000 / BlackmagicSender.getAccurateFrameRate(displayModeName))

                // Clear conversion buffer pool for this output to handle resolution changes
                delete this.conversionBufferPools[outputId]

                // Clear device from problematic list if it initializes successfully
                SEGFAULT_PRONE_DEVICES.delete(outputId)

                // Setup playback data
                this.playbackData[outputId] = {
                    playback,
                    scheduledFrames: 0,
                    pixelFormat,
                    displayMode: displayModeName,
                    colorSpace,
                    targetSize,
                    expectedVideoFrameSize,
                    expectedAudioSampleCount,
                    frameDurationTicks,
                    lastVideoSizeWarningTime: 0,
                    lastAudioSizeWarningTime: 0,
                    isStarted: false,
                    audioChannels: actualAudioChannels,
                    totalFramesDropped: 0,
                    targetBufferSize,
                    deviceIndex,
                    enableKeying,
                    keyOptions,
                    needsReinit: false,
                    recoveryAttempts: 0,
                    lastFrameTime: Date.now()
                }

                this.audioQueuesByOutput[outputId] = { queue: [], offset: 0, length: 0 }

                return true
            } catch (err) {
                const errorMessage = err instanceof Error ? err.message : String(err)
                attempts++
                console.error(`Failed to initialize playback (attempt ${attempts}): ${errorMessage}`)

                // If keying is not supported, retry without keying
                if (enableKeying && (errorMessage.toLowerCase().includes("keying") || errorMessage.toLowerCase().includes("keyer"))) {
                    console.warn(`Blackmagic initialization failed due to keying issues. Retrying with keying disabled. Error: ${errorMessage}`)
                    enableKeying = false
                    // without the keyer the card may not accept the alpha format, so go back to the one that was set
                    pixelFormat = BlackmagicSender.formatWithoutKeying(outputId, deviceIndex, displayModeName, requestedPixelFormat)
                    attempts-- // Don't count this as a full attempt
                }

                if (attempts < maxAttempts) {
                    // Wait longer between each attempt
                    const waitTime = 2000 * attempts // Longer delays between attempts
                    console.log(`Waiting ${waitTime / 1000} seconds before retrying...`)
                    await wait(waitTime)
                    console.log(`Retrying initialization for ${outputId}...`)
                }
            }
        }

        console.error(`Failed to initialize ${outputId} after ${maxAttempts} attempts`)

        // Mark this device as problematic temporarily (will be cleared on successful init or manual reset)
        SEGFAULT_PRONE_DEVICES.add(outputId)
        console.warn(`Blackmagic device ${outputId} has been temporarily disabled due to initialization failures. Try changing resolution or restarting.`)

        return false
    }

    static performGlobalCleanup() {
        // Clean up unused silent audio buffers
        this.cleanupSilentAudioBuffers()
    }

    static cleanupSilentAudioBuffers() {
        // Keep only commonly used channel configurations
        const commonChannels = [1, 2, 6, 8]
        const activeDisplayModes = new Set(Object.values(this.playbackData).map((d) => d.displayMode))

        for (const bufferKey in this.silentAudioBuffers) {
            const separatorIndex = bufferKey.indexOf("_")
            const channels = parseInt(separatorIndex === -1 ? bufferKey : bufferKey.slice(0, separatorIndex), 10)
            const displayMode = separatorIndex === -1 ? "default" : bufferKey.slice(separatorIndex + 1)

            if (!commonChannels.includes(channels) || (displayMode !== "default" && !activeDisplayModes.has(displayMode))) {
                delete this.silentAudioBuffers[bufferKey]
            }
        }
    }

    static isDeviceStable(outputId: string): boolean {
        return !SEGFAULT_PRONE_DEVICES.has(outputId)
    }

    static resetProblematicDevice(outputId: string): boolean {
        if (SEGFAULT_PRONE_DEVICES.has(outputId)) {
            SEGFAULT_PRONE_DEVICES.delete(outputId)
            return true
        }
        return false
    }

    private static resolveFrameRates(displayMode: string): { nominal: number; accurate: number } {
        const cached = this.frameRateCache[displayMode]
        if (cached) return cached

        let result: { nominal: number; accurate: number }
        if (displayMode.includes("59.94") || displayMode.includes("5994")) result = { nominal: 60, accurate: 59.94 }
        else if (displayMode.includes("29.97") || displayMode.includes("2997")) result = { nominal: 30, accurate: 29.97 }
        else if (displayMode.includes("23.98") || displayMode.includes("2398")) result = { nominal: 24, accurate: 23.976 }
        else if (displayMode.includes("60")) result = { nominal: 60, accurate: 60 }
        else if (displayMode.includes("50")) result = { nominal: 50, accurate: 50 }
        else if (displayMode.includes("30")) result = { nominal: 30, accurate: 30 }
        else if (displayMode.includes("25")) result = { nominal: 25, accurate: 25 }
        else if (displayMode.includes("24")) result = { nominal: 24, accurate: 24 }
        else result = { nominal: 30, accurate: 30 } // Default fallback

        this.frameRateCache[displayMode] = result
        return result
    }

    // Parse nominal frame rate for FPS expectations and health checks.
    static getExpectedFrameRate(displayMode: string): number {
        return this.resolveFrameRates(displayMode).nominal
    }

    // Get accurate fractional frame rate for audio sample count calculations.
    static getAccurateFrameRate(displayMode: string): number {
        return this.resolveFrameRates(displayMode).accurate
    }

    // Calculate expected video frame size for validation
    static getExpectedVideoFrameSize(size: Size, pixelFormat: string): number {
        const { width, height } = size

        if (pixelFormat.includes("YUV")) {
            // 10-bit YUVA: rows padded to 256 bytes (64 pixels)
            if (pixelFormat.includes("YUVA")) return Math.ceil(width / 64) * 256 * height
            // 10-bit YUV uses v210 format: 8/3 bytes per pixel (16 bytes per 6 pixels)
            // rows padded to 128 bytes (48 pixels)
            if (pixelFormat.includes("10")) return cardFrameBytes(width, height, 7)
            // YUV420 planar: Y full res + U/V at quarter res
            if (pixelFormat.includes("420")) {
                return width * height + (width / 2) * (height / 2) * 2 // Y + U + V
            }
            // YUV422 packed (8-bit): 2 bytes per pixel for UYVY
            if (pixelFormat.includes("422")) {
                return width * height * 2
            }
            // Default YUV (assume 8-bit 422)
            return width * height * 2
        }

        if (pixelFormat.includes("12-bit RGB") || pixelFormat.includes("12BitRGB")) {
            // 12-bit RGB: 36 bits per pixel packed in 4.5 bytes
            return Math.ceil(width * height * 4.5)
        }

        if (pixelFormat.includes("10-bit RGB") || pixelFormat.includes("10BitRGB")) {
            // 10-bit RGB: 30 bits per pixel = 3.75 bytes per pixel (packed in 32-bit words = 4 bytes)
            return width * height * 4
        }

        if (pixelFormat.includes("ARGB") || pixelFormat.includes("BGRA")) {
            return width * height * 4 // 4 bytes per pixel
        }

        if (pixelFormat.includes("RGB")) {
            return width * height * 3 // 3 bytes per pixel
        }

        // Default estimate
        return width * height * 2
    }

    private static getDimensionsForDisplayMode(displayMode: string): { width: number; height: number } {
        const normalized = displayMode.toLowerCase().replace(/\s+/g, "")

        // Check for 8K resolutions
        if (normalized.includes("8k") && normalized.includes("4320")) return { width: 7680, height: 4320 }
        if (normalized.includes("8kdci")) return { width: 8192, height: 4320 }

        // Check for 4K resolutions
        if (normalized.includes("4k") && normalized.includes("2160")) return { width: 3840, height: 2160 }
        if (normalized.includes("4kdci")) return { width: 4096, height: 2160 }
        // UHD names without the 4K/8K prefix (macOS driver)
        if (normalized.includes("4320")) return { width: 7680, height: 4320 }
        if (normalized.includes("2160")) return { width: 3840, height: 2160 }

        // Check for 2K resolutions
        if (normalized.includes("2kdci")) return { width: 2048, height: 1080 }
        if (normalized.includes("2k")) return { width: 2048, height: 1080 }

        // Check for HD resolutions
        if (normalized.includes("1080")) return { width: 1920, height: 1080 }
        if (normalized.includes("720")) return { width: 1280, height: 720 }

        // Check for SD resolutions
        if (normalized.includes("525") || normalized.includes("ntsc")) return { width: 720, height: 486 }
        if (normalized.includes("625") || normalized.includes("pal")) return { width: 720, height: 576 }

        // default to 1080p if mode is not recognized
        console.warn(`Unrecognized display mode: ${displayMode}, defaulting to 1080p`)
        return { width: 1920, height: 1080 }
    }

    // get dimensions from display mode
    static getTargetDimensions(captureId: string): { width: number; height: number } {
        const displayMode = this.playbackData[captureId]?.displayMode || "1080p30"
        return this.getDimensionsForDisplayMode(displayMode)
    }

    private static getReusableConversionBuffer(outputId: string, byteSize: number): Buffer {
        let pool = this.conversionBufferPools[outputId]

        if (!pool || pool.size !== byteSize) {
            // Log when we're recreating the pool (indicates resolution change)
            if (pool && pool.size !== byteSize) {
                console.log(`Resolution change detected for ${outputId}: ${pool.size} -> ${byteSize} bytes`)
            }

            pool = {
                size: byteSize,
                buffers: Array.from({ length: this.CONVERSION_BUFFER_POOL_SIZE }, () => Buffer.allocUnsafe(byteSize)),
                index: 0
            }
            this.conversionBufferPools[outputId] = pool
        }

        const buffer = pool.buffers[pool.index]
        pool.index = (pool.index + 1) % pool.buffers.length
        return buffer
    }

    // frames to schedule now so `depth` stay queued behind the one on air, by the card's clock (bufferedFrames() does not match it)
    static framesWanted(outputId: string): number {
        const data = this.playbackData[outputId]
        if (!data?.playback || data.needsReinit || this.isPaused[outputId]) return 0
        let buffered = 0
        try {
            buffered = data.playback.bufferedFrames()
        } catch {
            return 0
        }
        if (!data.isStarted) return buffered > data.targetBufferSize ? 0 : 1
        const depth = Math.min(2, Math.max(1, Math.ceil(data.targetBufferSize / 4)))
        const duration = data.frameDurationTicks || 1000
        let streamTime: number | undefined
        try {
            streamTime = data.playback.scheduledTime()?.streamTime
        } catch {
            streamTime = undefined
        }
        if (typeof streamTime !== "number") return buffered > depth ? 0 : 1
        // | 0: wrap-safe for the 32-bit streamTime; a slot under a period away is realigned in submitFrame
        const lead = (data.scheduledFrames * duration - streamTime) | 0
        const queued = Math.max(1, Math.ceil(lead / duration)) - 1
        return Math.max(0, depth - queued)
    }

    static canAcceptFrame(outputId: string): boolean {
        if (SEGFAULT_PRONE_DEVICES.has(outputId)) return false

        const data = this.playbackData[outputId]
        if (!data || !data.playback || data.needsReinit || this.isPaused[outputId]) return false
        if (data.frameProcessing) return false

        const now = Date.now()
        if (data.conversionBackoffUntil && now < data.conversionBackoffUntil) return false

        return this.framesWanted(outputId) > 0
    }

    // A shared-texture readback can hand us a frame already in the card's pixel format (osr-capture converts
    // BGRA->UYVY on the GPU on Windows, on the CPU elsewhere), letting us skip convertVideoFrameFormat. This
    // is only safe for an exact-match config; canAcceptRawUyvy() is the gate.
    static canAcceptRawUyvy(captureId: string, size: Size): boolean {
        const data = this.playbackData[captureId]
        if (!data) return false
        // UYVY carries no alpha, so a keyer (fill+key) still needs the BGRA/alpha path.
        if (data.enableKeying) return false
        // osr-capture emits 8-bit packed 4:2:2 (UYVY). Only engage when the card is in that exact format.
        const fmt = data.pixelFormat || ""
        const is8bit422 = fmt.includes("YUV") && fmt.includes("422") && !fmt.includes("10") && !fmt.includes("12")
        if (!is8bit422) return false
        // osr-capture converts with BT.601 full range; only engage when the card colour space matches, so we
        // don't introduce a 601/709 shift. (Adding BT.709 to the native converter would broaden this.)
        const cs = (data.colorSpace || "").toLowerCase()
        if (!(cs.includes("601") || cs.includes("170"))) return false
        // A UYVY buffer can't be cheaply resized here, so the render size must already equal the card mode.
        const target = this.getTargetDimensions(captureId)
        return !!target && target.width === size.width && target.height === size.height
    }

    static scheduleFrame(outputId: string, videoFrame: Buffer, audioFrame: Buffer | null, framerate = 0, preConverted = false) {
        // Skip immediately if this device is known to cause segfaults
        if (SEGFAULT_PRONE_DEVICES.has(outputId)) {
            return
        }

        // Skip processing entirely if the device is paused or being reinitialized
        if (!this.playbackData[outputId] || this.playbackData[outputId]?.needsReinit || this.isPaused[outputId]) {
            return
        }

        // Verify we have valid data
        const data = this.playbackData[outputId]
        if (!data || !data.playback) {
            return
        }

        // Never allow conversion/scheduling work to queue up for this output.
        // If one frame is still processing, drop the incoming frame.
        if (data.frameProcessing) {
            data.totalFramesDropped = (data.totalFramesDropped || 0) + 1
            this.note(outputId, "busy")
            return
        }

        const now = Date.now()

        // Back off briefly after conversion allocation failures.
        if (data.conversionBackoffUntil && now < data.conversionBackoffUntil) {
            data.totalFramesDropped = (data.totalFramesDropped || 0) + 1
            this.note(outputId, "backoff")
            return
        }

        // Lightweight guard against accidentally flooding schedule() calls.
        // Keep this tied to target FPS so 59.94/60 outputs are not artificially slowed.
        const targetFps = Math.max(1, Number.isFinite(framerate) && framerate > 0 ? framerate : this.getExpectedFrameRate(data.displayMode))
        const frameDurationMs = 1000 / targetFps
        const minInterval = Math.max(1, Math.floor(frameDurationMs * 0.75))
        if (data.lastFrameTime && now - data.lastFrameTime < minInterval) {
            this.note(outputId, "fast")
            return // Skip this frame - coming too fast
        }
        data.lastFrameTime = now

        const size = data.targetSize

        // Avoid huge accidental allocations in converters.
        if (videoFrame.length > this.MAX_CONVERSION_BUFFER_BYTES || data.expectedVideoFrameSize > this.MAX_CONVERSION_BUFFER_BYTES) {
            if (now - (data.lastVideoSizeWarningTime || 0) > 5000) {
                data.lastVideoSizeWarningTime = now
                console.error(`Skipping oversized frame conversion: input=${videoFrame.length} bytes, expectedOutput=${data.expectedVideoFrameSize} bytes, limit=${this.MAX_CONVERSION_BUFFER_BYTES} bytes`)
            }
            data.totalFramesDropped = (data.totalFramesDropped || 0) + 1
            return
        }

        data.frameProcessing = true

        // pre-converted frames go now so same-tick repeats follow them; others convert in a later tick
        const work = () => {
            try {
                // Skip empty frames
                if (!videoFrame || videoFrame.length === 0) {
                    return
                }

                // Check buffer status
                let bufferedFrames = 0
                try {
                    bufferedFrames = data.playback.bufferedFrames()

                    // Keep buffer minimal once started to prevent accumulation
                    this.note(outputId, "buffered", bufferedFrames, true)
                } catch (err) {
                    console.log(`Buffer check error: ${err instanceof Error ? err.message : String(err)}`)
                    return // Skip frame on any error
                }

                try {
                    // Log frame info and detect actual resolution
                    const now = Date.now()
                    let convertedFrame
                    if (preConverted) {
                        // Frame already converted to target pixel format (e.g. UYVY via osr-capture)
                        if (videoFrame.length !== data.expectedVideoFrameSize) {
                            if (now - (data.lastVideoSizeWarningTime || 0) > 5000) {
                                data.lastVideoSizeWarningTime = now
                                console.warn(`Skipping pre-converted frame with wrong size: got ${videoFrame.length} bytes, expected ${data.expectedVideoFrameSize} bytes for ${size.width}x${size.height} in ${data.pixelFormat}`)
                            }
                            data.totalFramesDropped = (data.totalFramesDropped || 0) + 1
                            return
                        }
                        convertedFrame = videoFrame
                    } else {
                        const expectedBytesForDeclaredSize = size.width * size.height * 4
                        const maxAllowedInputBytes = expectedBytesForDeclaredSize * 4 // More lenient for HiDPI

                        // Guard against HiDPI/invalid frame payloads before conversion allocates.
                        if (videoFrame.length !== expectedBytesForDeclaredSize) {
                            const actualPixels = videoFrame.length / 4
                            const actualHeight = Math.round(actualPixels / size.width)

                            // Only reject truly invalid frames (negative/zero height or extremely oversized)
                            if (videoFrame.length > maxAllowedInputBytes || actualHeight <= 0 || !Number.isFinite(actualHeight)) {
                                if (now - (data.lastVideoSizeWarningTime || 0) > 5000) {
                                    data.lastVideoSizeWarningTime = now
                                    console.warn(`Skipping invalid source frame: got ${videoFrame.length} bytes (~${size.width}x${actualHeight}), expected ${expectedBytesForDeclaredSize} bytes (${size.width}x${size.height})`)
                                }
                                data.totalFramesDropped = (data.totalFramesDropped || 0) + 1
                                return
                            }

                            // Log size mismatch but continue processing (might be valid HiDPI or scaling issue)
                            if (now - (data.lastVideoSizeWarningTime || 0) > 10000) {
                                data.lastVideoSizeWarningTime = now
                                console.log(`Processing frame with size mismatch: got ${videoFrame.length} bytes (~${size.width}x${actualHeight}), expected ${expectedBytesForDeclaredSize} bytes (${size.width}x${size.height})`)
                            }
                        }

                        // Convert frame format
                        try {
                            const reusableOutputBuffer = this.getReusableConversionBuffer(outputId, data.expectedVideoFrameSize)
                            convertedFrame = this.convertVideoFrameFormat(videoFrame, data.pixelFormat, size, reusableOutputBuffer, data.enableKeying === true && !data.keyOptions?.premultiplied, outputId)
                            data.conversionErrorCount = 0
                        } catch (err) {
                            console.error(`Frame conversion error: ${err instanceof Error ? err.message : String(err)}`)
                            this.note(outputId, "convertError")

                            const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
                            if (message.includes("allocation failed") || message.includes("out of memory")) {
                                const failCount = (data.conversionErrorCount || 0) + 1
                                data.conversionErrorCount = failCount
                                const backoffMs = Math.min(2000, 100 * 2 ** Math.min(5, failCount))
                                data.conversionBackoffUntil = Date.now() + backoffMs
                                data.totalFramesDropped = (data.totalFramesDropped || 0) + 1
                            }
                            return
                        }
                    }

                    // Validate frame sizes
                    if (convertedFrame.length !== data.expectedVideoFrameSize && now - (data.lastVideoSizeWarningTime || 0) > 5000) {
                        data.lastVideoSizeWarningTime = now
                        console.warn(`Video frame size mismatch: got ${convertedFrame.length} bytes, expected ${data.expectedVideoFrameSize} bytes for ${size.width}x${size.height} in ${data.pixelFormat}`)
                    }

                    if (data.lastConverted !== convertedFrame) {
                        this.retainBuffer(convertedFrame)
                        this.releaseBuffer(data.lastConverted)
                        data.lastConverted = convertedFrame
                    }
                    this.submitFrame(outputId, data, convertedFrame, audioFrame, bufferedFrames, now)
                } catch (err) {
                    console.error(`Schedule error: ${err instanceof Error ? err.message : String(err)}`)

                    // If schedule fails completely, mark device as problematic
                    if (err instanceof Error && (err.message.includes("Already stopped") || err.message.includes("Failed") || err.message.includes("Error"))) {
                        // Mark for reinitialization
                        data.needsReinit = true
                        this.isPaused[outputId] = true

                        // Schedule recovery with longer delay
                        setTimeout(() => {
                            this.reinitializePlayback(outputId, data.deviceIndex, data.displayMode, data.pixelFormat, data.enableKeying || false, data.audioChannels || 2, data.keyOptions)
                        }, 2000)
                    }
                }
            } catch (err) {
                console.error(`General error in frame processing: ${err instanceof Error ? err.message : String(err)}`)
            } finally {
                data.frameProcessing = false
            }
        }
        if (preConverted) work()
        else setTimeout(work, 0)
    }

    // schedule a converted frame with its audio; starts playback once enough is buffered
    private static submitFrame(outputId: string, data: PlaybackData, convertedFrame: Buffer, audioFrame: Buffer | null, bufferedFrames: number, now: number) {
        // Get audio safely with correct sample count for the display mode
        // Use queued audio to get exactly the right amount for this frame
        const audioChannels = data.audioChannels || 2
        const outputAudioQueue = this.audioQueuesByOutput[outputId]
        const audioData = outputAudioQueue && outputAudioQueue.length > 0 && audioFrame !== null ? this.getAudioForFrame(outputId, audioChannels, data.displayMode) : this.getSilentAudio(audioChannels, data.displayMode)

        // Validate audio buffer size
        const expectedSampleCount = data.expectedAudioSampleCount
        const expectedAudioSize = expectedSampleCount * 2 * audioChannels
        if (audioData.length !== expectedAudioSize && now - (data.lastAudioSizeWarningTime || 0) > 5000) {
            data.lastAudioSizeWarningTime = now
            console.warn(`Audio buffer size mismatch: got ${audioData.length} bytes, expected ${expectedAudioSize} bytes (samples: ${expectedSampleCount}, channels: ${data.audioChannels})`)
        }

        // Calculate stream time in DeckLink timescale units (duration ticks) for this frame.
        const frameDurationTicks = data.frameDurationTicks || 1000
        // keep each frame at least one period ahead of the card's clock, or the card drops it as late
        if (data.isStarted) {
            try {
                const streamTime = data.playback.scheduledTime()?.streamTime
                if (typeof streamTime === "number") {
                    // | 0: wrap-safe for the 32-bit streamTime
                    const lead = (data.scheduledFrames * frameDurationTicks - streamTime) | 0
                    if (lead < frameDurationTicks) {
                        data.scheduledFrames += Math.ceil((frameDurationTicks - lead) / frameDurationTicks)
                        this.note(outputId, "realigned")
                    }
                    this.note(outputId, "streamTime", streamTime, true)
                }
            } catch {
                // no position to align to; schedule in sequence
            }
        }
        const currentTime = data.scheduledFrames * frameDurationTicks

        // Calculate correct sample frame count based on actual frame rate
        // For 48kHz audio: sampleFrameCount = 48000 / frameRate
        // Use accurate fractional frame rate for precise audio sizing
        const correctSampleFrameCount = expectedSampleCount

        // Schedule the frame directly with playback.schedule()
        const frameDataToSchedule = {
            video: convertedFrame,
            audio: audioData,
            sampleFrameCount: correctSampleFrameCount,
            time: currentTime
        }

        // Use the original schedule method but with BufferManager backpressure check
        try {
            // Schedule the frame using the original method
            data.playback.schedule(frameDataToSchedule)
            // held until its display time passes on the card's clock (played() completions do not arrive)
            this.retainBuffer(convertedFrame)
            ;(data.onCard ||= []).push({ time: currentTime, buf: convertedFrame })
            this.releasePlayed(data, frameDurationTicks)

            // Assume scheduling was successful if no error was thrown
            data.scheduledFrames++
            this.note(outputId, "scheduled")
            this.note(outputId, "frameTime", currentTime, true)

            try {
                data.playback.hardwareTime()
                data.playback.scheduledTime()
            } catch {
                // Ignore timing errors
            }

            // Start playback if needed - use smaller buffer for faster start and lower latency
            if (!data.isStarted && bufferedFrames >= Math.min(2, data.targetBufferSize)) {
                try {
                    console.log(`Starting BlackMagic playback with ${bufferedFrames} buffered frames`)
                    data.playback.start({ startTime: 0 })
                    data.isStarted = true
                } catch (err) {
                    if (err instanceof Error && err.message !== "Already started") {
                        console.error(`Error starting playback: ${err.message}`)
                    } else {
                        data.isStarted = true
                    }
                }
            }
        } catch (scheduleErr) {
            console.error(`Frame scheduling error: ${scheduleErr instanceof Error ? scheduleErr.message : String(scheduleErr)}`)
            this.note(outputId, "scheduleError")

            // Handle schedule failures
            data.scheduleFailCount = (data.scheduleFailCount || 0) + 1

            // If we're failing too often, reduce buffer target
            if (data.scheduleFailCount > 5) {
                data.targetBufferSize = Math.max(3, data.targetBufferSize - 1)
                data.scheduleFailCount = 0
                console.log(`Reduced buffer target to ${data.targetBufferSize} due to schedule failures`)
            }
        }
    }

    // releases frames whose display period has ended on the card's clock
    private static releasePlayed(data: PlaybackData, frameDurationTicks: number) {
        const onCard = data.onCard
        if (!onCard?.length) return
        let streamTime: number | undefined
        try {
            streamTime = data.playback.scheduledTime()?.streamTime
        } catch {
            return
        }
        if (typeof streamTime !== "number") return
        while (onCard.length && ((streamTime - (onCard[0].time + frameDurationTicks)) | 0) >= 0) this.releaseBuffer(onCard.shift()!.buf)
    }

    // the card plays out continuously; with no new frame, the last converted one goes again
    static repeatLastFrame(outputId: string, audioFrame: Buffer | null): boolean {
        const data = this.playbackData[outputId]
        if (!data?.playback || data.needsReinit || this.isPaused[outputId] || !data.lastConverted) return false
        // a new frame is about to go out
        if (data.frameProcessing) return true
        try {
            const bufferedFrames = data.playback.bufferedFrames()
            this.note(outputId, "repeat")
            this.submitFrame(outputId, data, data.lastConverted, audioFrame, bufferedFrames, Date.now())
        } catch (err) {
            console.error(`Blackmagic repeat error: ${err instanceof Error ? err.message : String(err)}`)
        }
        return true
    }

    static async reinitializePlayback(outputId: string, deviceIndex: number, displayMode: string, pixelFormat: string, enableKeying: boolean, audioChannels = 2, keyOptions: BmdKeyOptions = {}) {
        console.log(`Reinitializing playback for ${outputId}`)

        this.isPaused[outputId] = true

        if (this.playbackData[outputId]) {
            const current = this.playbackData[outputId]
            current.recoveryAttempts = (current.recoveryAttempts || 0) + 1

            if (current.recoveryAttempts > 5) {
                console.warn(`Warning: Multiple recovery attempts (${current.recoveryAttempts}) for ${outputId}`)
            }
        }

        // Clean up old playback data with defensive error handling
        if (this.playbackData[outputId]) {
            try {
                // Try to stop the playback, but ignore any errors
                try {
                    this.playbackData[outputId].playback.stop()
                } catch (err) {
                    // Ignore errors during stop
                }
            } catch (err) {
                console.error(`Error cleaning up old playback: ${(err as Error).message}`)
            }
        }

        try {
            await wait(1000)

            // Release the device index before deleting playbackData so initializeDevice
            // doesn't see it as still-in-use and refuse to reinitialize.
            this.usedDeviceIndices.delete(deviceIndex)
            delete this.playbackData[outputId]

            const success = await this.initializeDevice(outputId, deviceIndex, displayMode, pixelFormat, enableKeying, audioChannels, undefined, keyOptions)

            if (success) {
                console.log(`Successfully reinitialized playback for ${outputId}`)
                this.isPaused[outputId] = false
            } else {
                console.error(`Failed to reinitialize playback for ${outputId}`)
            }
        } catch (err) {
            console.error(`Error during reinitialization: ${(err as Error).message}`)

            setTimeout(() => {
                this.initializeDevice(outputId, deviceIndex, displayMode, pixelFormat, enableKeying, audioChannels, undefined, keyOptions).then((success) => {
                    if (success) {
                        this.isPaused[outputId] = false
                    }
                })
            }, 3000)
        }
    }

    static ensureSilentAudioBuffer(channels: number, displayMode?: string) {
        // Create a unique key for this buffer configuration
        const bufferKey = displayMode ? `${channels}_${displayMode}` : `${channels}_default`

        if (!this.silentAudioBuffers[bufferKey]) {
            // Calculate sample count based on display mode (48kHz audio / frame rate)
            let sampleCount = 1920 // Default for 25fps

            if (displayMode) {
                // Use accurate fractional frame rate for precise audio buffer sizing
                const accurateFrameRate = BlackmagicSender.getAccurateFrameRate(displayMode)
                sampleCount = Math.round(48000 / accurateFrameRate)
            }

            const bufferSize = sampleCount * 2 * channels
            this.silentAudioBuffers[bufferKey] = Buffer.alloc(bufferSize)
        }
    }

    static getSilentAudio(channels = 2, displayMode?: string): Buffer {
        this.ensureSilentAudioBuffer(channels, displayMode)
        const bufferKey = displayMode ? `${channels}_${displayMode}` : `${channels}_default`
        return this.silentAudioBuffers[bufferKey]
    }

    static sendAudioBuffer(buffer: Buffer, { sampleRate, channelCount }: { sampleRate: number; channelCount: number }) {
        // Queue incoming audio chunks for slicing exact frame amounts per output frame.
        // Blackmagic expects PCM 16-bit integer audio, which is the same format we receive
        const outputIds = Object.keys(this.playbackData)
        if (buffer.length > 0 && outputIds.length > 0) {
            for (const outputId of outputIds) {
                if (!this.audioQueuesByOutput[outputId]) {
                    this.audioQueuesByOutput[outputId] = { queue: [], offset: 0, length: 0 }
                }

                const outputQueue = this.audioQueuesByOutput[outputId]
                outputQueue.queue.push(buffer)
                outputQueue.length += buffer.length
            }
        }

        // Keep buffered audio size reasonable (max 2 seconds of audio)
        const maxBufferSize = sampleRate * 2 * channelCount * 2 // 2 seconds
        for (const outputId of outputIds) {
            const outputQueue = this.audioQueuesByOutput[outputId]
            if (outputQueue && outputQueue.length > maxBufferSize) {
                // Remove oldest audio while preserving chunked structure.
                this.dropOldestAudioBytes(outputQueue, outputQueue.length - maxBufferSize)
            }
        }
    }

    static getAudioForFrame(outputId: string, channelCount: number, displayMode: string): Buffer {
        // Calculate exact audio samples needed for this frame
        const accurateFrameRate = this.getAccurateFrameRate(displayMode)
        const expectedSampleCount = Math.round(48000 / accurateFrameRate)
        const expectedAudioSize = expectedSampleCount * 2 * channelCount // 2 bytes per sample (16-bit)

        const outputQueue = this.audioQueuesByOutput[outputId]
        if (!outputQueue) {
            return this.getSilentAudio(channelCount, displayMode)
        }

        // If we don't have enough audio yet, return silent audio
        if (outputQueue.length < expectedAudioSize) {
            return this.getSilentAudio(channelCount, displayMode)
        }

        // Extract exact amount needed for this frame.
        return this.readAudioBytes(outputQueue, expectedAudioSize)
    }

    private static readAudioBytes(outputQueue: AudioQueueState, byteCount: number): Buffer {
        if (byteCount <= 0 || outputQueue.length < byteCount) {
            return this.EMPTY_BUFFER
        }

        const result = Buffer.allocUnsafe(byteCount)
        let writeOffset = 0
        let remaining = byteCount

        while (remaining > 0 && outputQueue.queue.length > 0) {
            const head = outputQueue.queue[0]
            const availableInHead = head.length - outputQueue.offset
            const take = Math.min(remaining, availableInHead)

            head.copy(result, writeOffset, outputQueue.offset, outputQueue.offset + take)

            writeOffset += take
            remaining -= take
            outputQueue.offset += take
            outputQueue.length -= take

            if (outputQueue.offset >= head.length) {
                outputQueue.queue.shift()
                outputQueue.offset = 0
            }
        }

        return result
    }

    private static dropOldestAudioBytes(outputQueue: AudioQueueState, byteCount: number): void {
        let remaining = byteCount
        while (remaining > 0 && outputQueue.queue.length > 0) {
            const head = outputQueue.queue[0]
            const availableInHead = head.length - outputQueue.offset
            const drop = Math.min(remaining, availableInHead)

            outputQueue.offset += drop
            outputQueue.length -= drop
            remaining -= drop

            if (outputQueue.offset >= head.length) {
                outputQueue.queue.shift()
                outputQueue.offset = 0
            }
        }
    }

    // unpremultiply: convert Chromium's premultiplied pixels to straight alpha (keying with straight alpha only)
    static convertVideoFrameFormat(frame: Buffer, format: string, size: Size, reusableOutputBuffer?: Buffer, unpremultiply = false, outputId?: string) {
        // Check specific bit-depth RGB formats FIRST before generic checks
        if (format.includes("12Bit") || format.includes("12-bit") || format.includes("12 bit")) {
            const isLE = format.includes("RGBLE") || format.includes("RGB LE")
            if (isLE) {
                if (this.devicePixelMode === "BGRA") return ImageBufferConverter12BitRGB.BGRAtoRGBLE(frame, size, reusableOutputBuffer)
                else return ImageBufferConverter12BitRGB.ARGBtoRGBLE(frame, size, reusableOutputBuffer)
            }
            // Compatibility fallback:
            // Some setups show severe vertical artifacts with R12B packing,
            // while R12L packing is stable. Use LE packing for 12-bit RGB too.
            if (this.devicePixelMode === "BGRA") return ImageBufferConverter12BitRGB.BGRAtoRGBLE(frame, size, reusableOutputBuffer)
            else return ImageBufferConverter12BitRGB.ARGBtoRGBLE(frame, size, reusableOutputBuffer)
        } else if (format.includes("RGBXLE") && (format.includes("10Bit") || format.includes("10-bit") || format.includes("10 bit"))) {
            if (this.devicePixelMode === "BGRA") return ImageBufferConverter10BitRGB.BGRAtoRGBXLE(frame, size, reusableOutputBuffer)
            else return ImageBufferConverter10BitRGB.ARGBtoRGBXLE(frame, size, reusableOutputBuffer)
        } else if (format.includes("RGBX") && !format.includes("RGBXLE") && (format.includes("10Bit") || format.includes("10-bit") || format.includes("10 bit"))) {
            if (this.devicePixelMode === "BGRA") return ImageBufferConverter10BitRGB.BGRAtoRGBX(frame, size, reusableOutputBuffer)
            else return ImageBufferConverter10BitRGB.ARGBtoRGBX(frame, size, reusableOutputBuffer)
        } else if ((format.includes("10Bit") || format.includes("10-bit") || format.includes("10 bit")) && format.includes("RGB")) {
            if (this.devicePixelMode === "BGRA") return ImageBufferConverter10BitRGB.BGRAtoRGB(frame, size, reusableOutputBuffer)
            else return ImageBufferConverter10BitRGB.ARGBtoRGB(frame, size, reusableOutputBuffer)
        } else if (format.includes("YUV")) {
            const colorSpace = this.playbackData[outputId || ""]?.colorSpace || "rec709"
            // same bytes as the GPU conversion (cardFormat.ts)
            const card = cardFormat(format, colorSpace, false)
            if (card && this.nativeCardConvert) return this.nativeCardConvert(frame, size.width, size.height, card, reusableOutputBuffer)
            if (format.includes("10")) {
                if (this.devicePixelMode === "BGRA") return ImageBufferConverter10Bit.BGRAtoYUV(frame, size, reusableOutputBuffer, colorSpace)
                else return ImageBufferConverter10Bit.ARGBtoYUV(frame, size, reusableOutputBuffer, colorSpace)
            } else {
                if (this.devicePixelMode === "BGRA") return ImageBufferConverter.BGRAtoYUV(frame, size, reusableOutputBuffer, colorSpace)
                else return ImageBufferConverter.ARGBtoYUV(frame, size, reusableOutputBuffer, colorSpace)
            }
        } else if (format.includes("RGBXLE")) {
            const result = reusableOutputBuffer && reusableOutputBuffer.length >= frame.length ? reusableOutputBuffer : Buffer.allocUnsafe(frame.length)
            frame.copy(result, 0, 0, frame.length)
            if (this.devicePixelMode === "BGRA") ImageBufferConverter.BGRAtoRGBXLE(result)
            else ImageBufferConverter.ARGBtoRGBXLE(result)
            return result
        } else if (format.includes("RGBLE")) {
            if (this.devicePixelMode === "BGRA") return ImageBufferConverter.BGRAtoRGBLE(frame, reusableOutputBuffer)
            else return ImageBufferConverter.ARGBtoRGBLE(frame, reusableOutputBuffer)
        } else if (format.includes("RGBX")) {
            const result = reusableOutputBuffer && reusableOutputBuffer.length >= frame.length ? reusableOutputBuffer : Buffer.allocUnsafe(frame.length)
            frame.copy(result, 0, 0, frame.length)
            if (this.devicePixelMode === "BGRA") util.ImageBufferAdjustment.BGRAtoBGRX(result)
            else ImageBufferConverter.ARGBtoRGBX(result)
            return result
        } else if (format.includes("ARGB")) {
            if (this.devicePixelMode === "BGRA") {
                const result = reusableOutputBuffer && reusableOutputBuffer.length >= frame.length ? reusableOutputBuffer : Buffer.allocUnsafe(frame.length)
                frame.copy(result, 0, 0, frame.length)
                // Un-premultiply BGRA before swizzling to ARGB for straight-alpha DeckLink keyer
                if (unpremultiply) ImageBufferConverter.unpremultiplyBGRA(result)
                ImageBufferConverter.BGRAtoARGB(result)
                return result
            }
            // devicePixelMode === "ARGB": un-premultiply in-place on a copy
            if (unpremultiply) {
                const result = reusableOutputBuffer && reusableOutputBuffer.length >= frame.length ? reusableOutputBuffer : Buffer.allocUnsafe(frame.length)
                frame.copy(result, 0, 0, frame.length)
                ImageBufferConverter.unpremultiplyARGB(result)
                return result
            }
            return frame
        } else if (format.includes("BGRA")) {
            if (this.devicePixelMode === "ARGB") {
                const result = reusableOutputBuffer && reusableOutputBuffer.length >= frame.length ? reusableOutputBuffer : Buffer.allocUnsafe(frame.length)
                frame.copy(result, 0, 0, frame.length)
                // Un-premultiply ARGB before swizzling to BGRA for straight-alpha DeckLink keyer
                if (unpremultiply) ImageBufferConverter.unpremultiplyARGB(result)
                util.ImageBufferAdjustment.ARGBtoBGRA(result)
                return result
            }
            // devicePixelMode === "BGRA": un-premultiply in-place on a copy
            if (unpremultiply) {
                const result = reusableOutputBuffer && reusableOutputBuffer.length >= frame.length ? reusableOutputBuffer : Buffer.allocUnsafe(frame.length)
                frame.copy(result, 0, 0, frame.length)
                ImageBufferConverter.unpremultiplyBGRA(result)
                return result
            }
            return frame
        } else if (format.includes("RGB")) {
            if (this.devicePixelMode === "BGRA") return ImageBufferConverter.BGRAtoRGB(frame, reusableOutputBuffer)
            else return ImageBufferConverter.ARGBtoRGB(frame, reusableOutputBuffer)
        }

        return frame
    }

    /**
     * Without the keyer, cards often refuse the alpha formats used for keying (they are not in the driver's list then).
     * An alpha format left over from keying (e.g. Alpha key was just turned off) is replaced by the first listed format.
     */
    static formatWithoutKeying(outputId: string, deviceIndex: number, displayModeName: string, pixelFormat: string): string {
        if (!BlackmagicManager.isAlphaSupported(pixelFormat)) return pixelFormat
        const device: any = BlackmagicManager.getDevices()[deviceIndex]
        const formats: string[] | undefined = device?.outputDisplayModes?.find((m: any) => m?.name === displayModeName)?.videoModes
        if (!formats?.length || formats.includes(pixelFormat)) return pixelFormat
        console.log(`[BMD] ${outputId}: ${pixelFormat} is not available without Alpha key, using ${formats[0]}`)
        return formats[0]
    }

    /** External keying when wanted and supported, otherwise the mode the device does support. */
    static resolveExternalKeying(device: { supportsExternalKeying?: boolean; supportsInternalKeying?: boolean } | undefined, wantExternal?: boolean): boolean {
        const canExternal = device?.supportsExternalKeying ?? true
        const canInternal = device?.supportsInternalKeying ?? false
        if (wantExternal === false) return !canInternal && canExternal
        return canExternal
    }

    static stop(outputId: string): boolean {
        // Bump generation so any in-flight initialize() releases the device on completion
        this.initGeneration[outputId] = (this.initGeneration[outputId] || 0) + 1

        const data = this.playbackData[outputId]
        if (!data) return false

        if (typeof data.deviceIndex === "number") this.usedDeviceIndices.delete(data.deviceIndex)
        this.releaseBuffer(data.lastConverted)
        data.lastConverted = undefined
        data.onCard = []
        this.freeBuffers.delete(outputId)
        // drop refs to frames still on the card
        for (const [buf, r] of this.bufferRefs) if (r.outputId === outputId) this.bufferRefs.delete(buf)

        console.log(`Stopping Blackmagic output: ${outputId}`)

        try {
            // Stop all timers immediately

            // Stop the actual playback
            if (data.playback) {
                try {
                    data.playback.stop()
                } catch (stopErr) {
                    const stopMessage = stopErr instanceof Error ? stopErr.message : String(stopErr)
                    const ignorableStopError = stopMessage.includes("Failed to stop scheduled playback") || stopMessage.includes("Already stopped")

                    if (ignorableStopError) console.warn(`Blackmagic output ${outputId} already stopping/stopped: ${stopMessage}`)
                    else console.error(`Error stopping Blackmagic output: ${stopMessage}`)
                }
            }

            // Set paused flag
            this.isPaused[outputId] = true

            // Remove from tracking
            delete this.playbackData[outputId]
            delete this.initializationInProgress[outputId]
            delete this.conversionBufferPools[outputId]

            // Clear per-output queued audio
            delete this.audioQueuesByOutput[outputId]

            console.log(`Successfully stopped output ${outputId}`)
            return true
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err)
            console.error(`Error stopping output ${outputId}: ${message}`)

            // Force cleanup even if there was an error
            delete this.playbackData[outputId]
            delete this.initializationInProgress[outputId]
            delete this.conversionBufferPools[outputId]
            delete this.audioQueuesByOutput[outputId]

            return false
        }
    }

    static stopAll(): void {
        console.log("Stopping all Blackmagic outputs...")

        // Stop global cleanup timer
        if (this.globalCleanupTimer) {
            clearInterval(this.globalCleanupTimer)
            this.globalCleanupTimer = undefined
        }

        // Stop all outputs
        const outputIds = Object.keys(this.playbackData)
        outputIds.forEach((outputId) => {
            this.stop(outputId)
        })

        // Force clear all tracking data
        this.playbackData = {}
        this.isPaused = {}
        this.silentAudioBuffers = {}
        this.initializationInProgress = {}
        this.conversionBufferPools = {}
        this.audioQueuesByOutput = {}

        console.log(`Stopped ${outputIds.length} outputs`)
    }

    // Shutdown method for application exit
    static shutdown(): void {
        console.log("Shutting down BlackmagicSender...")
        this.stopAll()
    }
}
