import { uid } from "uid"
import type { ToMainReceiveValue, ToMainSendPayloads } from "../../types/IPC/ToMain"
import { ToMain } from "../../types/IPC/ToMain"
import type { MainReceiveValue, MainReturnPayloads } from "./../../types/IPC/Main"
import { MAIN, Main, type MainSendValue } from "./../../types/IPC/Main"
import { mainResponses } from "./responsesMain"
import { isDev } from "../stores"
import { get } from "svelte/store"

// @ts-ignore // T extends keyof typeof Main
export function requestMainMultiple<T extends Main>(object: { [K in T]: (data: MainReturnPayloads[K] | undefined) => void }) {
    Object.keys(object).forEach((id) => {
        requestMain(id as T, undefined, object[id])
    })
}

// @ts-ignore
export async function requestMain<ID extends Main, R = Awaited<MainReturnPayloads[ID]>>(id: ID, value?: MainSendValue<ID>, callback?: (data: R | undefined) => void, waitingTimeout = 15000) {
    const listenerId = id + uid(5)

    // Register the reply listener before sending the request. Fast main-process
    // handlers could otherwise reply before the listener existed, causing a
    // false timeout and lost IPC acknowledgements.
    let timeout: NodeJS.Timeout | null = null
    let settled = false
    const cleanup = () => {
        if (timeout) clearTimeout(timeout)
        window.api.removeListener(MAIN, listenerId)
    }

    const returnData: R | undefined = await new Promise((resolve) => {
        timeout = setTimeout(() => {
            if (settled) return
            settled = true

            if (get(isDev)) console.error(`IPC Message Timed Out: ${id}`)
            cleanup()
            resolve(undefined)
        }, waitingTimeout)

        window.api.receive(
            MAIN,
            (msg: MainReceiveValue, listenId: string) => {
                if (settled) return
                if (msg.channel !== id || listenId !== listenerId) return

                settled = true
                cleanup()
                resolve(msg.data as R)
            },
            listenerId
        )

        try {
            sendMain(id, value, listenerId)
        } catch (error) {
            settled = true
            cleanup()
            throw error
        }
    })

    if (callback) callback(returnData)
    return returnData
}

export function sendMainMultiple<T extends Main>(keys: T[]) {
    keys.forEach((id) => sendMain(id))
}

export function sendMain<ID extends Main>(id: ID, value?: MainSendValue<ID>, listenerId?: string) {
    if (!Object.values(Main).includes(id)) throw new Error(`Invalid channel: ${id}`)
    if (!window.api) return

    window.api.send(MAIN, { channel: id, data: value }, listenerId)
}

let mainGlobalReceiverRegistered = false
export function receiveMainGlobal() {
    if (mainGlobalReceiverRegistered) return
    mainGlobalReceiverRegistered = true

    window.api.receive(MAIN, async (msg: MainReceiveValue | ToMainReceiveValue, listenerId?: string) => {
        const id = msg.channel
        if (!Object.values({ ...Main, ...ToMain }).includes(id)) throw new Error(`Invalid channel: ${id}`)
        if (!mainResponses[id]) return // console.error(`No response for channel: ${id}`)

        const data = msg.data // MainReturnPayloads[Main]
        const response = await (mainResponses[id] as any)(data)
        if (!response) return

        window.api.send(MAIN, { channel: id, data: response }, listenerId)
    })
}

// @ts-ignore works as it should
export function receiveMain<ID extends Main, R = Awaited<MainReturnPayloads[ID]>>(id: ID, callback: (data: R) => void) {
    if (!Object.values(Main).includes(id)) throw new Error(`Invalid channel: ${id}`)
    const listenerId = uid()

    window.api.receive(
        MAIN,
        (msg: MainReceiveValue) => {
            if (msg.channel === id) callback(msg.data as R)
        },
        listenerId
    )

    return listenerId
}

export function receiveToMain<ID extends ToMain, R = Awaited<ToMainSendPayloads[ID]>>(id: ID, callback: (data: R) => void) {
    if (!Object.values(ToMain).includes(id)) throw new Error(`Invalid channel: ${id}`)
    const listenerId = uid()

    window.api.receive(
        MAIN,
        (msg: ToMainReceiveValue) => {
            if (msg.channel === id) callback(msg.data as R)
        },
        listenerId
    )

    return listenerId
}

export function destroyMain(listenerId: string) {
    window.api.removeListener(MAIN, listenerId)
}
