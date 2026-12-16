import { get } from "svelte/store"
import { CONTROLLER, REMOTE, STAGE } from "../../types/Channels"
import type { ClientMessage, Clients } from "../../types/Socket"
import { API_ACTIONS } from "../components/actions/api"
import { checkWindowCapture } from "../components/helpers/output"
import { connections, serverData, shows } from "../stores"
import { isMainWindow } from "./common"
import { receiveCONTROLLER } from "./controllerTalk"
import { receiveREMOTE } from "./remoteTalk"
import { receiveSTAGE } from "./stageTalk"

export function filterObjectArray(object: any, keys: string[], filter: null | string = null) {
    return (
        Object.entries(object)
            // sometimes object value can be undefined
            .filter(([_id, a]: any) => a)
            .map(([id, a]: any) => ({ id, ...keys.reduce((o, key) => ({ ...o, [key]: a[key] }), {}) }))
            .filter((a: any) => (filter ? a[filter] : true))
    )
}
export function arrayToObject(array: any[], key = "id") {
    return array.reduce((o, a) => ({ ...o, [a[key]]: a }), {})
}

// FUNCTIONS

// get data from client
export function client(id: Clients, msg: ClientMessage) {
    const msgId = msg.id || ""
    if (msg.channel === "CONNECTION") {
        connections.update((c: any) => {
            if (!c[id]) c[id] = {}
            c[id][msgId] = { entered: false, ...msg.data }
            return c
        })
        console.info("SERVER: " + msgId + " connected")

        if (id === "STAGE") checkWindowCapture()
    } else if (msg.channel === "DISCONNECT") {
        connections.update((c: any) => {
            if (c[id]) delete c[id][msgId]
            return c
        })
        console.info("SERVER: " + msgId + " disconnected")

        // stop output capture when the last mirror viewer disconnects
        if (id === "STAGE") checkWindowCapture()
    } else sendData(id, msg)
}

export function setConnectedState(type: string, connectionId: string, key = "active", value: string | boolean) {
    connections.update((a) => {
        if (!a[type]) a[type] = {}
        if (!a[type][connectionId]) a[type][connectionId] = {}
        a[type][connectionId][key] = value
        return a
    })
}

// send data to client
export async function sendData(id: Clients, msg: ClientMessage, check = false) {
    // console.log(id, msg)
    if (!isMainWindow()) return

    let channel = msg.channel
    if (channel.includes("API:")) {
        msg.api = channel.split(":")[1]
        channel = "API"
    }

    let connectionId = msg.id || ""

    // when a REMOTE password is set, only honor control/API messages from connections that have authenticated
    if (id === REMOTE && get(serverData)?.remote?.password) {
        const PRE_AUTH_CHANNELS = ["PASSWORD", "ACCESS"]
        if (!PRE_AUTH_CHANNELS.includes(channel)) {
            const entered = connectionId ? get(connections).REMOTE?.[connectionId]?.entered : false
            if (connectionId && !entered) return
            if (channel === "API" && !entered) return
        }
    }

    if (channel === "API") {
        if (id !== REMOTE && id !== STAGE) return

        const apiId = msg.api || ""

        // don't allow certain API commands from RemoteShow
        if (id === REMOTE) {
            if (get(serverData)?.remote?.password && !get(connections).REMOTE?.[connectionId]?.entered) return
            const REMOTE_BLOCKED_API = ["send_rest_command", "close"]
            if (REMOTE_BLOCKED_API.includes(apiId) || (apiId.startsWith("delete_") && apiId !== "delete_project")) return
        }

        // only allow certain API commands from StageShow
        const STAGE_ALLOWED_API = ["get_dynamic_value"]
        if (id === STAGE && !STAGE_ALLOWED_API.includes(apiId)) return

        if (!msg.data) msg.data = {}
        const data = await API_ACTIONS[apiId]?.(msg.data)

        if (apiId === "get_thumbnail") msg.data.thumbnail = data
        else msg.data = data

        if (id === "REMOTE" && apiId === "create_show") {
            // update remote shows data, so the new show is properly added
            setTimeout(() => window.api.send(id, { channel: "SHOWS", data: get(shows) }))
        }

        msg.send = true
        if (data === undefined) msg.data = null
    } else if (id === REMOTE) {
        if (!receiveREMOTE[channel]) return console.info("UNKNOWN CHANNEL:", channel)
        msg = await receiveREMOTE[channel](msg)
    } else if (id === STAGE) {
        if (!receiveSTAGE[channel]) return console.info("UNKNOWN CHANNEL:", channel)
        msg.data = receiveSTAGE[channel](msg.data, connectionId)

        if (msg.data === undefined) msg.data = null
        if (msg.data?.channel === "ERROR") msg = { ...msg, channel: "ERROR", data: msg.data?.data }
    } else if (id === CONTROLLER) {
        if (!receiveCONTROLLER[channel]) return console.info("UNKNOWN CHANNEL:", channel)
        msg = receiveCONTROLLER[channel](msg)
    }

    // let ids: string[] = []
    // if (msg.id) ids = [msg.id]
    // else ids = Object.keys(get(connections).REMOTE || {})
    if (msg && (msg.data !== null || msg.send) && (!check || !checkSent(id, msg))) {
        window.api.send(id, msg)
        // ids.forEach((id) => {
        // window.api.send(id, { id, ...msg })
        // })
    }
}

// limit data sent per second
const timeouts: any = {}
const time = 1000
export function timedout(id: Clients, msg: ClientMessage, run: () => void) {
    const timeID = id + (msg.id || "") + msg.channel
    if (!timeouts[timeID]) {
        timeouts[timeID] = true
        let first: string | undefined
        try {
            first = JSON.stringify(msg.data)
        } catch {
            first = undefined
        }
        run()
        // TODO: msg does not change!!!
        setTimeout(() => {
            let changed = false
            try {
                changed = JSON.stringify(msg.data) !== first
            } catch {
                changed = true
            }

            if (changed) run()
            delete timeouts[timeID]
        }, time)
    }
}

// check previous
const sent: any = { REMOTE: {}, STAGE: {} }
function checkSent(id: Clients, msg: any): boolean {
    let serialized: string | undefined
    try {
        serialized = JSON.stringify(msg.data)
    } catch {
        return false
    }

    if (sent[id][msg.channel] !== serialized) {
        sent[id][msg.channel] = serialized
        return false
    }
    return true
}

// send data per connection to all
export function eachConnection(id: Clients, channel: any, callback: any) {
    Object.entries(get(connections)[id] || {}).forEach(async ([clientID, value]: any) => {
        const data = await callback({ id: clientID, ...value })
        if (data) window.api.send(id, { id: clientID, channel, data })
    })
}
