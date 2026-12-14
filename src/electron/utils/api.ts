import express from "express"
import http from "http"
import OSC from "osc-js"
import "./oscPatch"
import { Server, type Socket } from "socket.io"
import { uid } from "uid"
import type { ChatMessage, ChatResponse } from "../../types/Chat"
import { ToMain } from "../../types/IPC/ToMain"
import { requestToMain, sendToMain } from "../IPC/main"
import { waitUntilValueIsDefined } from "./helpers"

const app = express()
const servers: { [key: string]: http.Server | OSC } = {}
const DEFAULT_PORTS = { WebSocket: 5505, REST: 5506 }

// AUTH

let apiPassword = ""
const setApiPassword = (password?: string) => (apiPassword = (password || "").trim())

function getAuthToken(...sources: any[]): string | undefined {
    for (const src of sources) {
        if (!src) continue
        if (typeof src === "string") {
            if (src.toLowerCase().startsWith("bearer ")) return src.slice(7).trim()
            if (src === apiPassword) return src
        } else if (Array.isArray(src)) {
            const found = src.find((v) => typeof v === "string" && (v === apiPassword || v.toLowerCase().startsWith("bearer ")))
            if (found) return found.toLowerCase().startsWith("bearer ") ? found.slice(7).trim() : found
        } else if (typeof src === "object") {
            const token = src.auth || src.password || src.token || src.key || src.apiKey || src.authKey || src.authorization || src["x-api-key"]
            if (token) return String(token).trim()
        }
    }

    return undefined
}

const checkAuth = (token?: string) => !apiPassword || token === apiPassword

// WebSocket on 5506, REST on +1 (5506), but works with 5505 as well!
export function startWebSocketAndRest(options?: { port?: number; password?: string }) {
    stopApiListener()
    setApiPassword(options?.password)

    startRestListener(options?.port ? options.port + 1 : DEFAULT_PORTS.REST)
    startWebSocket(options?.port || DEFAULT_PORTS.WebSocket)
    startOSC(options?.port || DEFAULT_PORTS.WebSocket)
}

// WEBSOCKET

let ioServer: Server | null = null
function startWebSocket(PORT: number) {
    const server = (servers.WebSocket = http.createServer(app))

    if (!PORT) PORT = DEFAULT_PORTS.WebSocket
    server.listen(PORT, () => {
        console.info(`WebSocket: Starting server at port ${PORT.toString()}`)
    })

    server.once("error", (err) => {
        if ((err as any).code === "EADDRINUSE") server.close()
    })

    ioServer = new Server(server, { cors: { origin: "*" } })
    ioServer.on("connection", connected)
}

const AUTH_ROOM = "authenticated"

function connected(socket: Socket) {
    log("Client connected.")
    sendToMain(ToMain.WEBSOCKET, "connected")

    if (checkAuth(getAuthToken(socket.handshake.auth, socket.handshake.headers?.authorization, socket.handshake.headers, socket.handshake.query))) {
        socket.join(AUTH_ROOM)
    }

    socket.on("data", async (data: string | any) => {
        let parsedData
        try {
            parsedData = data && typeof data === "string" ? JSON.parse(data) : data || {}
        } catch (err) {
            console.error("Could not parse socket data\n", err)
            return
        }

        if (!checkAuth(getAuthToken(socket.handshake.auth, socket.handshake.headers?.authorization, socket.handshake.headers, socket.handshake.query, parsedData))) {
            log("Unauthorized request (401)", true)
            safeEmit("data", { status: 401, error: "Unauthorized" })
            return
        }

        socket.join(AUTH_ROOM)

        if (parsedData.isVariable) {
            await sendVariables(Array.isArray(parsedData.keys) ? parsedData.keys : [])
            return
        }

        const returnData = await receivedData(parsedData, log, socket.id)
        if (!returnData) return

        safeEmit("data", returnData)
    })

    socket.on("disconnect", () => {
        log("Client disconnected.")
    })

    // Variable polling: only one request per client is in flight, any that arrive meanwhile are merged into one follow-up.
    // A client that kept polling while the app was closed sends its whole backlog at once when it connects
    // (one request per second closed), which would otherwise flood the main window and stall every other request.
    let variablesInFlight = false
    let queuedVariableKeys: Set<string> | null = null
    async function sendVariables(keys: string[]) {
        if (variablesInFlight) {
            const queued = queuedVariableKeys || (queuedVariableKeys = new Set<string>())
            keys.forEach((key) => queued.add(key))
            return
        }

        variablesInFlight = true
        try {
            let nextKeys: string[] | null = keys
            while (nextKeys && socket.connected) {
                const values = (await requestToMain(ToMain.GET_DYNAMIC_VALUES, nextKeys)) || {}
                safeEmit("data", { isVariable: true, values })

                const queued = queuedVariableKeys
                queuedVariableKeys = null
                nextKeys = queued ? [...queued] : null
            }
        } finally {
            variablesInFlight = false
            queuedVariableKeys = null
        }
    }

    function safeEmit(event: string, payload: any) {
        try {
            if (socket && (socket as any).connected !== false) socket.emit(event, payload)
        } catch (err) {
            console.error(`Error emitting ${event} to socket:`, err)
        }
    }

    function log(msg: string, isError = false) {
        console.info(`WebSocket: ${msg}`)
        if (isError) safeEmit("error", msg)
    }
}

// REST

let restHandlersInitialized = false
function startRestListener(PORT: number) {
    const server = (servers.REST = app.listen(PORT, () => {
        console.info(`REST: Listening for data at port ${PORT.toString()}`)
    }))

    server.once("error", (err: any) => {
        if (err.code === "EADDRINUSE") server.close()
    })

    if (restHandlersInitialized) return
    restHandlersInitialized = true

    app.use(express.json())
    // app.use(cors()) // if a browser should send body data (https://stackoverflow.com/a/63547498/10803046)
    app.all("/", async (req, res) => {
        if (!checkAuth(getAuthToken(req.headers.authorization, req.headers, req.query, req.body))) {
            res.status(401).json({ status: 401, error: "Unauthorized" })
            return
        }

        // {action: ACTION_ID, ...{}}
        let data = req.body || {}
        // ?action=ACTION_ID&data={}
        if (!data.action && req.query.action) {
            try {
                data = { action: req.query.action, ...JSON.parse((req.query.data || "{}") as string) }
            } catch (err) {
                data = { action: req.query.action }
            }
        }

        const returnData = await receivedData(data, (msg: string) => console.info(`REST: ${msg}`))
        // 204 No Content if action returns empty data or does not exist
        if (!returnData) {
            res.status(204).send()
            return
        }

        res.json(returnData)
    })
}

// Open Sound Control

function startOSC(PORT: number) {
    // const osc = new OSC({ plugin: new OSC.WebsocketServerPlugin() }) // ws://ip:port
    const osc = (servers.OSC = new OSC({ plugin: new OSC.DatagramPlugin() })) // UDP

    osc.on("/freeshow/*", async (msg: OSC.Message) => {
        // const active = msg.args[1] || 0
        let args: any = {}
        try {
            const data = msg.args[0]
            args = data && typeof data === "string" ? JSON.parse(data) : data || {}
        } catch (err) {
            console.error("OSC: Could not parse JSON!\n", err)
        }

        if (!checkAuth(getAuthToken(args, msg.args))) {
            osc.send(new OSC.Message(msg.address, JSON.stringify({ status: 401, error: "Unauthorized" })))
            return
        }

        const action = msg.address.replace("/freeshow", "")
        const returnData = await receivedData({ action, ...(typeof args === "object" ? args : {}) }, (a: string) => console.info(`OSC: ${a}`))
        if (!returnData) return

        const message = new OSC.Message(msg.address, returnData)
        osc.send(message)
    })

    osc.on("open", () => {
        console.info(`OSC: Listening for data at port ${PORT.toString()}`)
    })
    osc.on("error", (err: any) => {
        console.info(`OSC: Error. ${JSON.stringify(err)}`)
    })

    osc.open({ port: PORT, host: "0.0.0.0" })
}

// let OSC_SENDER: null | OSC = null // must work with different ip:port
export function emitOSC(msg: { signal: any; data: string }) {
    if (typeof msg.data !== "string") return

    const port: number = msg.signal?.port || 8080
    const host: string = msg.signal?.host || "0.0.0.0"

    // @ts-ignore
    const OSC_SENDER = new OSC({ plugin: new OSC.DatagramPlugin({ send: { host, port } }) })

    OSC_SENDER.on("open", sendMessage)
    // set local host/port to 0.0.0.0:0 to allow sending to LAN devices
    OSC_SENDER.open({ host: "0.0.0.0", port: 0 })

    // const IS_OPEN = 1
    // if (OSC_SENDER?.status() === IS_OPEN) {
    //     sendMessage()
    // }

    OSC_SENDER.on("error", (err: any) => {
        console.error("OSC EMIT ERROR:", err)
        OSC_SENDER.close()
    })

    function sendMessage() {
        if (!OSC_SENDER) return

        const data = msg.data.split(" ")
        const address = data.shift() || ""
        const message = new OSC.Message(address, ...data.map(convertToType))
        console.info(`Emitting OSC at ${host}:${String(port)}:`, message.address)

        OSC_SENDER.send(message)
        // ensure message is sent
        setTimeout(() => {
            try {
                OSC_SENDER.close()
            } catch (err) {
                // already closed
            }
        }, 100)
    }
}

function convertToType(value: string) {
    if (value === "true") return true
    if (value === "false") return false
    if (value === "") return value
    const num = Number(value)
    if (!isNaN(num)) return num
    return value
}

// DATA

async function receivedData(data: any = {}, log: (...msg: any[]) => void, socketId?: string): Promise<any> {
    if (!data?.action) return log("Received message from client, but missing 'action' key.", true)
    log(`Received action ${String(data.action)}`)

    if (data.action === "send_chat_message") return handleChatMessage(data, socketId)

    const get = data.action.startsWith("get_")
    if (get) data.returnId = uid(5)

    sendToMain(ToMain.API_TRIGGER2, data)

    if (!data.returnId) return

    const returnData = await waitUntilValueIsDefined(() => returnDataObj[data.returnId], 50, 10000)
    delete returnDataObj[data.returnId]
    log(`Sending data ${String(data.action)}`)
    return returnData
}

const returnDataObj: { [key: string]: any } = {}
export function apiReturnData(data: any) {
    const id = data.returnId
    if (!id) return

    delete data.returnId
    returnDataObj[id] = data
}

// CHAT

const pendingChatResponses: { [messageId: string]: any } = {}
const waitingChatResponses = new Set<string>()
async function handleChatMessage(data: any, socketId?: string) {
    const messageId = data.id || uid(8)
    data.id = messageId
    if (socketId) data.socketId = socketId

    const shouldWait = !socketId && !data.callbackUrl && Array.isArray(data.options) && data.options.length > 0
    if (shouldWait) waitingChatResponses.add(messageId)
    sendToMain(ToMain.API_TRIGGER2, data)

    if (!shouldWait) return { id: messageId, status: "received" }

    const response = await waitUntilValueIsDefined(() => pendingChatResponses[messageId], 100, 60000)
    waitingChatResponses.delete(messageId)
    delete pendingChatResponses[messageId]
    return response || { messageId, status: "timeout" }
}

export async function emitChatResponse(payload: ChatResponse) {
    if (!payload?.messageId) return

    const { callbackUrl, socketId: _socketId, ...responseData } = payload

    if (waitingChatResponses.has(payload.messageId)) {
        pendingChatResponses[payload.messageId] = responseData
    }

    if (ioServer) {
        try {
            ioServer.to(AUTH_ROOM).emit("chat_response", responseData)
        } catch (err) {
            console.error("WebSocket: Error emitting chat_response:", err)
        }
    }

    if (callbackUrl && /^https?:\/\//i.test(callbackUrl)) {
        try {
            await fetch(callbackUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(responseData)
            })
        } catch (err) {
            console.error(`REST: Error sending chat response to ${callbackUrl}:`, err)
        }
    }
}

export function emitChatMessage(message: Pick<ChatMessage, "id" | "sender" | "direction" | "text" | "timestamp" | "metadata">) {
    if (!ioServer) return

    try {
        ioServer.to(AUTH_ROOM).emit("chat_message", message)
    } catch (err) {
        console.error("WebSocket: Error emitting chat_message:", err)
    }
}

// CLOSE

export function stopApiListener(specificId = "") {
    if (specificId) {
        if (specificId === "WebSocket") closeIoServer()
        stop(specificId)
    } else {
        closeIoServer()
        Object.keys(servers).forEach(stop)
    }

    function stop(id: string) {
        console.info(`${id}: Stopping server.`)

        try {
            if (servers[id]) {
                servers[id].close()
                delete servers[id]
            }
        } catch (err) {
            console.error(`${id}: Error closing server:`, err)
        }
    }

    function closeIoServer() {
        if (!ioServer) return

        try {
            ioServer.close()
        } catch {}
        ioServer = null
    }
}
