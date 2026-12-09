import { isTypingTarget } from "../../utils/shortcutsHelper"

// Most clickers are keyboards, so while FreeShow is focused one press arrives twice:
// as HID data (running the action) and as a normal key event (running the default shortcut, e.g. PageDown = next slide).
// Key events for keys used by a HID action are held back for a moment, and dropped if the HID data for the same press arrives.

const PAIR_TIME_MS = 120

// HID keyboard usage IDs (macOS/Linux reports)
const USAGE_CODES: Record<number, string> = {
    0x28: "Enter",
    0x29: "Escape",
    0x2a: "Backspace",
    0x2b: "Tab",
    0x2c: "Space",
    0x2d: "Minus",
    0x2e: "Equal",
    0x36: "Comma",
    0x37: "Period",
    0x4a: "Home",
    0x4b: "PageUp",
    0x4c: "Delete",
    0x4d: "End",
    0x4e: "PageDown",
    0x4f: "ArrowRight",
    0x50: "ArrowLeft",
    0x51: "ArrowDown",
    0x52: "ArrowUp"
}
for (let i = 0; i < 26; i++) USAGE_CODES[0x04 + i] = "Key" + String.fromCharCode(65 + i)
for (let i = 0; i < 9; i++) USAGE_CODES[0x1e + i] = "Digit" + (i + 1)
USAGE_CODES[0x27] = "Digit0"
for (let i = 0; i < 12; i++) USAGE_CODES[0x3a + i] = "F" + (i + 1)

// Windows virtual key codes (Raw Input helper)
const VKEY_CODES: Record<number, string> = {
    0x08: "Backspace",
    0x09: "Tab",
    0x0d: "Enter",
    0x1b: "Escape",
    0x20: "Space",
    0x21: "PageUp",
    0x22: "PageDown",
    0x23: "End",
    0x24: "Home",
    0x25: "ArrowLeft",
    0x26: "ArrowUp",
    0x27: "ArrowRight",
    0x28: "ArrowDown",
    0x2e: "Delete",
    0xbc: "Comma",
    0xbd: "Minus",
    0xbe: "Period",
    0xbb: "Equal"
}
for (let i = 0; i < 26; i++) VKEY_CODES[0x41 + i] = "Key" + String.fromCharCode(65 + i)
for (let i = 0; i < 10; i++) VKEY_CODES[0x30 + i] = "Digit" + i
for (let i = 0; i < 12; i++) VKEY_CODES[0x70 + i] = "F" + (i + 1)

// keyboard codes (KeyboardEvent.code) pressed in HID data
export function getHidKeyCodes(data: number[]): string[] {
    // Windows Raw Input: [VKey, MakeCode, flags]
    if (data.length === 3) {
        const code = VKEY_CODES[data[0]]
        return code ? [code] : []
    }

    // keyboard report: [modifiers, reserved, ...keys], with or without a report ID first
    let keys: number[] = []
    if (data.length === 8 && data[1] === 0) keys = data.slice(2)
    else if (data.length === 9 && data[2] === 0) keys = data.slice(3)

    return keys.map((usage) => USAGE_CODES[usage]).filter(Boolean)
}

let usedCodes = new Set<string>()
// codes pressed by HID that have not been matched with a key event yet
const hidPressed: Record<string, number> = {}
// key events waiting for HID data
const waiting: Record<string, { timeout: ReturnType<typeof setTimeout>; replay: () => void }> = {}
// held down keys that were pressed by HID
const heldByHid = new Set<string>()
const replayed = new WeakSet<Event>()

export function setHidKeyActions(hidData: number[][]) {
    usedCodes = new Set(hidData.flatMap(getHidKeyCodes))
}

// HID data that triggered an action
export function hidKeysPressed(data: number[]) {
    getHidKeyCodes(data).forEach((code) => {
        if (!usedCodes.has(code)) return

        const keyEvent = waiting[code]
        if (keyEvent) {
            // the key event came first, drop it
            clearTimeout(keyEvent.timeout)
            delete waiting[code]
            heldByHid.add(code)
            return
        }

        hidPressed[code] = Date.now()
    })
}

function stop(e: KeyboardEvent) {
    e.preventDefault()
    e.stopImmediatePropagation()
}

function flushWaiting(code: string) {
    const keyEvent = waiting[code]
    if (!keyEvent) return

    clearTimeout(keyEvent.timeout)
    delete waiting[code]
    keyEvent.replay()
}

// window keydown/keyup listener in capture phase, so it runs before any other shortcut
export function hidKeyFilter(e: KeyboardEvent) {
    if (replayed.has(e)) return

    const code = e.code
    if (!code || !usedCodes.has(code)) return

    if (e.type === "keyup") {
        // short press from a normal keyboard: run the key down first
        flushWaiting(code)

        if (heldByHid.delete(code)) stop(e)
        return
    }

    // typing should never be delayed
    if (isTypingTarget(document.activeElement)) return

    // OS key repeat while a HID key is held down (the HID listener handles repeats itself)
    if (e.repeat) {
        if (heldByHid.has(code) || waiting[code]) stop(e)
        return
    }

    // the HID data came first, drop this key event
    const hidTime = hidPressed[code]
    delete hidPressed[code]
    if (hidTime && Date.now() - hidTime < PAIR_TIME_MS) {
        heldByHid.add(code)
        stop(e)
        return
    }

    flushWaiting(code)
    heldByHid.delete(code)

    // wait for HID data from the same press, or run as a normal key event
    stop(e)
    const target = e.target || window
    const init: KeyboardEventInit = { key: e.key, code: e.code, location: e.location, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, repeat: e.repeat, bubbles: true, cancelable: true, composed: true }
    const replay = () => {
        const event = new KeyboardEvent("keydown", init)
        replayed.add(event)
        target.dispatchEvent(event)
    }

    waiting[code] = {
        timeout: setTimeout(() => {
            delete waiting[code]
            replay()
        }, PAIR_TIME_MS),
        replay
    }
}
