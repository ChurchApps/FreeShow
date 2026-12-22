import type { ValidChannels } from "../../../types/Channels"
import { OUTPUT } from "../../../types/Channels"
import type { Message } from "../../../types/Socket"
import type { Output } from "../Output"
import { OutputHelper } from "../OutputHelper"
import { MediaLayers } from "./MediaLayers"
import { RenderGroups } from "./RenderGroups"

export class OutputSend {
    static sendToOutputWindow(msg: Message) {
        OutputHelper.getAllOutputs().forEach(sendToWindow)
        MediaLayers.broadcast(msg)

        function sendToWindow(output: Output & { id: string }) {
            if ((msg.data?.id && msg.data.id !== output.id) || !output?.window || output.window.isDestroyed()) return

            // the content is serialized for each window when sent, so it does not have to be cloned here
            let tempMsg: Message = { ...msg }
            if (msg.channel === "OUTPUTS") tempMsg = onlySendToMatchingId(tempMsg, output.id)
            // per-output seq; the page reports the last one it applied
            ;(tempMsg as any).seq = RenderGroups.stamp(output.id)

            output.window.webContents.send(OUTPUT, tempMsg)
            const surface = (output as any).captureWindow
            if (surface && !surface.isDestroyed()) surface.webContents.send(OUTPUT, tempMsg)

            // if (!output.previewWindow || output.previewWindow.isDestroyed()) return
            // output.previewWindow.webContents.send(OUTPUT, tempMsg)
        }

        function onlySendToMatchingId(tempMsg: Message, id: string) {
            if (!msg.data?.[id]) return tempMsg

            tempMsg.data = { [id]: msg.data[id] }
            return tempMsg
        }
    }

    static sendToWindow(id: string, msg: any, channel: ValidChannels = OUTPUT) {
        const output = OutputHelper.getOutput(id)
        if (!output?.window || output.window.isDestroyed()) return
        output.window.webContents.send(channel, msg)
        const surface = (output as any).captureWindow
        if (surface && !surface.isDestroyed()) surface.webContents.send(channel, msg)
        // if (!output.previewWindow || output.previewWindow.isDestroyed()) return
        // output.previewWindow.webContents.send(OUTPUT, msg)
    }
}
