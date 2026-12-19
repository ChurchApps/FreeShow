/**
 * IPC message handling for Blackmagic Design devices
 * Routes messages between the main process and renderer
 */

import type { BrowserWindow } from "electron"
import { BLACKMAGIC } from "../../types/Channels"
import type { Output } from "../../types/Output"
import type { Message } from "../../types/Socket"
import { CaptureHelper } from "../capture/CaptureHelper"
import { OutputBounds } from "../output/helpers/OutputBounds"
import { OutputValues } from "../output/helpers/OutputValues"
import { OutputHelper } from "../output/OutputHelper"
import { wait } from "../utils/helpers"
import { BlackmagicManager } from "./BlackmagicManager"
import { BlackmagicReceiver } from "./BlackmagicReceiver"
import { BlackmagicBridge as BlackmagicSender } from "./BlackmagicBridge"
import type { BmdKeyOptions } from "./BlackmagicSender"

/**
 * Handle incoming Blackmagic IPC messages
 */
export async function receiveBM(e: any, msg: Message) {
    let data: any = {}
    if (bmResponses[msg.channel]) data = await bmResponses[msg.channel](msg.data, e)

    if (data !== undefined) e.reply(BLACKMAGIC, { channel: msg.channel, data: JSON.stringify(data) })
}

/**
 * Message handlers for Blackmagic operations
 */
export const bmResponses: any = {
    GET_DEVICES: () => BlackmagicManager.getDevices(),

    // STOP_SENDER: (data: any) => BlackmagicSender.stop(data.id),

    RECEIVE_FRAME: (data: any) => BlackmagicReceiver.captureFrame(data),
    RECEIVE_FRAME_STOP: (data: any) => BlackmagicReceiver.stopFrame(data),
    RECEIVE_STREAM: (data: any) => BlackmagicReceiver.startCapture(data),
    STOP_RECEIVER: (data: any) => BlackmagicReceiver.stopReceiver(data),
    RESET_DEVICE: (data: any) => BlackmagicManager.resetDevice(data.deviceId)
}

/**
 * Initialize Blackmagic sender for a given output window
 * Sets up video output with appropriate resolution and configuration
 */
export async function initializeSender(data: Output, window: BrowserWindow, id: string) {
    if (!window || window.isDestroyed()) return
    if (data.enabled === false) {
        BlackmagicSender.stop(id)
        return
    }

    const bmdData = data.blackmagicData || {}

    // Get target resolution from display mode
    const displayMode = bmdData.displayMode || "1080p30"
    let blackmagicWidth = 1920
    let blackmagicHeight = 1080

    if (displayMode.includes("1080")) {
        blackmagicWidth = 1920
        blackmagicHeight = 1080
    } else if (displayMode.includes("720")) {
        blackmagicWidth = 1280
        blackmagicHeight = 720
    } else if (displayMode.includes("2k")) {
        blackmagicWidth = 2048
        blackmagicHeight = 1080
    } else if (displayMode.includes("4K") || displayMode.includes("4k") || displayMode.includes("2160")) {
        blackmagicWidth = 3840
        blackmagicHeight = 2160
    } else if (displayMode.includes("525i") || displayMode.includes("NTSC")) {
        blackmagicWidth = 720
        blackmagicHeight = 486
    } else if (displayMode.includes("625i") || displayMode.includes("PAL")) {
        blackmagicWidth = 720
        blackmagicHeight = 576
    }

    // the device's mode size wins over parsing the name, which differs by driver
    const device: any = BlackmagicManager.getDeviceById(bmdData.deviceId)
    const modeData = (device?.outputDisplayModes || device?.inputDisplayModes || []).find((m: any) => m?.name === displayMode)
    if (modeData?.width && modeData?.height) {
        blackmagicWidth = modeData.width
        blackmagicHeight = modeData.height
    }

    const windowBounds = window.getBounds()
    const adjustedBounds = {
        x: windowBounds.x,
        y: windowBounds.y,
        width: blackmagicWidth,
        height: blackmagicHeight
    }

    OutputBounds.updateBounds({ id, bounds: adjustedBounds })

    // Wait for window to resize
    await wait(100)
    if (!window || window.isDestroyed() || !OutputHelper.getOutput(id)) return

    const deviceId = bmdData.deviceId
    const deviceIndex = BlackmagicManager.getIndexById(deviceId)
    if (deviceIndex < 0) {
        console.warn(`[BMD] ${id}: output device ${deviceId || "(none selected)"} not found among ${BlackmagicManager.getDevices().length} Blackmagic devices`)
        return
    }

    // unset key type and alpha type keep the previous behaviour (external key if supported, straight alpha);
    // premultiplied is for an external switcher's keyer only, the card's internal keyer gets straight alpha
    const internalKey = bmdData.keyType === "internal"
    const keyOptions: BmdKeyOptions = {
        external: bmdData.keyType ? !internalKey : undefined,
        premultiplied: !internalKey && bmdData.alphaType === "premultiplied"
    }
    if (data.blackmagic) await BlackmagicSender.initialize(id, deviceIndex, bmdData.displayMode, bmdData.pixelFormat, bmdData.alphaKey, 2, bmdData.sdr !== false ? "rec709" : "passthrough", keyOptions)
    else BlackmagicSender.stop(id)

    // get & set custom frame rate
    const output = OutputHelper.getOutput(id)
    if (!output) return
    if (!output.captureOptions) output.captureOptions = CaptureHelper.getDefaultCapture(window, id)
    if (!bmdData.framerate?.[1] || !bmdData.framerate?.[0]) return
    const bmdFramerate = bmdData.framerate[1] / bmdData.framerate[0] // [ 1001, 30000 ]
    if (bmdFramerate < 10) return
    output.captureOptions.framerates.blackmagic = bmdFramerate
    OutputHelper.setOutput(id, output)

    OutputValues.updateValue({ key: "capture", value: { key: "blackmagic", value: !!data.blackmagic }, id })
}
