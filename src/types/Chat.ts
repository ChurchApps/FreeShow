export interface ChatPayload {
    id?: string
    sender?: string
    text?: string
    options?: string[]
    callbackUrl?: string
    socketId?: string
    metadata?: Record<string, any>
}

export interface ChatMessage extends ChatPayload {
    id: string
    sender: string
    text: string
    direction: "incoming" | "outgoing"
    timestamp: number
    response?: { value: string; timestamp: number }
    read: boolean
}

export interface ChatResponse {
    messageId: string
    value: string
    timestamp: number
    sender?: string
    callbackUrl?: string
    socketId?: string
    metadata?: Record<string, any>
}
