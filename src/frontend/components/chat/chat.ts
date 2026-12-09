import { get, writable } from "svelte/store"
import { uid } from "uid"
import { STAGE } from "../../../types/Channels"
import type { ChatMessage, ChatPayload } from "../../../types/Chat"
import { Main } from "../../../types/IPC/Main"
import { sendMain } from "../../IPC/main"
import { connections } from "../../stores"
import { send } from "../../utils/request"

export const chatMessages = writable<ChatMessage[]>([])
export const chatOpen = writable<boolean>(false)
export const chatToast = writable<ChatMessage | null>(null)

function syncChatToStage() {
    if (Object.keys(get(connections).STAGE || {}).length > 0) {
        send(STAGE, ["CHAT"], get(chatMessages))
    }
}

let toastTimer: ReturnType<typeof setTimeout> | null = null
const TOAST_DURATION_MS = 5000 // 5 seconds

function normalizeOptions(options?: string[]): string[] | undefined {
    if (!Array.isArray(options) || !options.length) return undefined

    const cleaned = options.map((opt) => String(opt ?? "").trim()).filter(Boolean)
    return cleaned.length ? cleaned : undefined
}

export function receiveChatMessage(data: ChatPayload): ChatMessage | null {
    const text = String(data?.text ?? "").trim()
    if (!text) return null

    const isOpen = get(chatOpen)
    const msg: ChatMessage = {
        id: data.id || uid(8),
        sender: (data.sender || "External").trim(),
        direction: "incoming",
        text,
        timestamp: Date.now(),
        options: normalizeOptions(data.options),
        callbackUrl: data.callbackUrl,
        socketId: data.socketId,
        read: isOpen,
        metadata: data.metadata
    }

    chatMessages.update((list) => [...list, msg])
    syncChatToStage()

    if (!isOpen) showChatToast(msg)

    return msg
}

function showChatToast(msg: ChatMessage) {
    if (toastTimer) clearTimeout(toastTimer)
    chatToast.set(msg)

    toastTimer = setTimeout(() => {
        toastTimer = null
        chatToast.update((current) => (current?.id === msg.id ? null : current))
    }, TOAST_DURATION_MS)
}

export function dismissChatToast() {
    if (toastTimer) {
        clearTimeout(toastTimer)
        toastTimer = null
    }
    chatToast.set(null)
}

export function respondToChatMessage(messageId: string, value: string) {
    const timestamp = Date.now()
    let targetMessage: ChatMessage | undefined

    chatMessages.update((list) =>
        list.map((msg) => {
            if (msg.id !== messageId) return msg
            targetMessage = {
                ...msg,
                read: true,
                response: { value, timestamp }
            }
            return targetMessage
        })
    )

    if (!targetMessage) return

    syncChatToStage()
    chatToast.update((current) => (current?.id === messageId ? null : current))

    sendMain(Main.CHAT_RESPONSE, {
        messageId,
        value,
        timestamp,
        sender: targetMessage.sender,
        callbackUrl: targetMessage.callbackUrl,
        socketId: targetMessage.socketId,
        metadata: targetMessage.metadata
    })
}

export function sendOutgoingChatMessage(text: string, sender = "FreeShow"): ChatMessage | null {
    const trimmed = text.trim()
    if (!trimmed) return null

    const msg: ChatMessage = {
        id: uid(8),
        sender,
        direction: "outgoing",
        text: trimmed,
        timestamp: Date.now(),
        read: true
    }

    chatMessages.update((list) => [...list, msg])
    syncChatToStage()

    sendMain(Main.CHAT_MESSAGE, {
        id: msg.id,
        sender: msg.sender,
        direction: msg.direction,
        text: msg.text,
        timestamp: msg.timestamp
    })

    return msg
}

export function markAllChatRead() {
    chatMessages.update((list) => list.map((msg) => (msg.read ? msg : { ...msg, read: true })))
}

export function getChatMessages() {
    return get(chatMessages)
}
