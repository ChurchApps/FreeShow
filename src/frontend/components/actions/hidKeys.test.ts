import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// minimal DOM for the node test environment
class FakeKeyboardEvent extends Event {
    key: string
    code: string
    repeat: boolean
    location = 0
    ctrlKey = false
    shiftKey = false
    altKey = false
    metaKey = false
    constructor(type: string, init: KeyboardEventInit = {}) {
        super(type, init)
        this.key = init.key || ""
        this.code = init.code || ""
        this.repeat = !!init.repeat
    }
}
class FakeInput {
    type = "text"
}

const R400_PAGE_DOWN = [0, 0, 0x4e, 0, 0, 0, 0, 0] // macOS/Linux keyboard report
const WINDOWS_PAGE_DOWN = [0x22, 0x51, 2] // Raw Input helper: VKey, MakeCode, flags

let hidKeys: typeof import("./hidKeys")
let win: EventTarget
let shortcuts: string[]

function key(type: "keydown" | "keyup", code: string, repeat = false) {
    win.dispatchEvent(new FakeKeyboardEvent(type, { code, key: code, repeat, cancelable: true }))
}

beforeEach(async () => {
    vi.useFakeTimers()
    vi.stubGlobal("KeyboardEvent", FakeKeyboardEvent)
    vi.stubGlobal("HTMLInputElement", FakeInput)
    vi.stubGlobal("HTMLTextAreaElement", class {})
    vi.stubGlobal("document", { activeElement: null })
    vi.resetModules()
    hidKeys = await import("./hidKeys")

    // same order as App.svelte: capture filter first, then the shortcuts
    win = new EventTarget()
    shortcuts = []
    win.addEventListener("keydown", (e) => hidKeys.hidKeyFilter(e as KeyboardEvent), { capture: true })
    win.addEventListener("keyup", (e) => hidKeys.hidKeyFilter(e as KeyboardEvent), { capture: true })
    win.addEventListener("keydown", (e) => shortcuts.push((e as KeyboardEvent).code))

    hidKeys.setHidKeyActions([R400_PAGE_DOWN])
})

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe("getHidKeyCodes", () => {
    it("reads keyboard reports and Windows virtual keys", () => {
        expect(hidKeys.getHidKeyCodes(R400_PAGE_DOWN)).toEqual(["PageDown"])
        expect(hidKeys.getHidKeyCodes([1, 0, 0, 0x4b, 0, 0, 0, 0, 0])).toEqual(["PageUp"]) // with report ID
        expect(hidKeys.getHidKeyCodes(WINDOWS_PAGE_DOWN)).toEqual(["PageDown"])
        expect(hidKeys.getHidKeyCodes([3, 0xe9, 0])).toEqual([]) // not a known key
        expect(hidKeys.getHidKeyCodes([2, 1, 0, 5])).toEqual([]) // not a keyboard report
    })
})

describe("hidKeyFilter", () => {
    it("drops the key event when the HID data came first", () => {
        hidKeys.hidKeysPressed(R400_PAGE_DOWN)
        vi.advanceTimersByTime(5)
        key("keydown", "PageDown")
        key("keyup", "PageDown")
        vi.advanceTimersByTime(500)
        expect(shortcuts).toEqual([])
    })

    it("drops the key event when the HID data came after it", () => {
        key("keydown", "PageDown")
        vi.advanceTimersByTime(10)
        hidKeys.hidKeysPressed(R400_PAGE_DOWN)
        vi.advanceTimersByTime(80)
        key("keyup", "PageDown")
        vi.advanceTimersByTime(500)
        expect(shortcuts).toEqual([])
    })

    it("pairs Windows Raw Input data too", () => {
        hidKeys.setHidKeyActions([WINDOWS_PAGE_DOWN])
        key("keydown", "PageDown")
        hidKeys.hidKeysPressed(WINDOWS_PAGE_DOWN)
        vi.advanceTimersByTime(500)
        expect(shortcuts).toEqual([])
    })

    it("drops OS key repeats while the clicker is held", () => {
        hidKeys.hidKeysPressed(R400_PAGE_DOWN)
        key("keydown", "PageDown")
        vi.advanceTimersByTime(500)
        for (let i = 0; i < 20; i++) {
            key("keydown", "PageDown", true)
            vi.advanceTimersByTime(40)
        }
        hidKeys.hidKeysPressed(R400_PAGE_DOWN) // HID re-trigger while held
        key("keyup", "PageDown")
        vi.advanceTimersByTime(500)
        expect(shortcuts).toEqual([])
    })

    it("still runs the shortcut for a normal keyboard press", () => {
        key("keydown", "PageDown")
        expect(shortcuts).toEqual([]) // waiting for HID data
        vi.advanceTimersByTime(200)
        expect(shortcuts).toEqual(["PageDown"])
    })

    it("runs a short normal keyboard press before its key up", () => {
        key("keydown", "PageDown")
        vi.advanceTimersByTime(30)
        key("keyup", "PageDown")
        expect(shortcuts).toEqual(["PageDown"])
    })

    it("does not drop a later keyboard press after an unfocused HID press", () => {
        hidKeys.hidKeysPressed(R400_PAGE_DOWN) // FreeShow not focused, no key event
        vi.advanceTimersByTime(2000)
        key("keydown", "PageDown")
        vi.advanceTimersByTime(200)
        expect(shortcuts).toEqual(["PageDown"])
    })

    it("does not touch keys no HID action uses", () => {
        key("keydown", "ArrowRight")
        expect(shortcuts).toEqual(["ArrowRight"])
    })

    it("does not delay typing", () => {
        vi.stubGlobal("document", { activeElement: new FakeInput() })
        key("keydown", "PageDown")
        expect(shortcuts).toEqual(["PageDown"])
    })
})
