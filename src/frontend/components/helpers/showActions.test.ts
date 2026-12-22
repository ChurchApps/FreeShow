import { describe, expect, it, vi } from "vitest"

vi.mock("pdfjs-dist", () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }))
vi.mock("../../audio/audioFading", () => ({ clearAudio: vi.fn() }))
vi.mock("../../audio/audioMicrophone", () => ({ AudioMicrophone: {} }))
vi.mock("../../audio/audioPlayer", () => ({ AudioPlayer: { getAllPlaying: () => [] } }))
vi.mock("../../IPC/main", () => ({ requestMain: vi.fn(), sendMain: vi.fn() }))
vi.mock("../../utils/common", () => ({ isMainWindow: () => false, isOutputWindow: () => false }))
vi.mock("../../utils/dynamicTXT", () => ({ convertTXTToString: vi.fn(), getTXT: vi.fn() }))
vi.mock("../../utils/request", () => ({ send: vi.fn() }))
vi.mock("../../utils/rss", () => ({ convertRSSToString: vi.fn(), getRSS: vi.fn() }))
vi.mock("../actions/actions", () => ({ runAction: vi.fn(), slideHasAction: vi.fn() }))
vi.mock("../drawer/pages/interactions", () => ({ getInteraction: vi.fn() }))
vi.mock("../drawer/timers/timers", () => ({ getCurrentTimerValue: vi.fn(), getTimeUntilClock: vi.fn(), playPauseGlobal: vi.fn() }))
vi.mock("../edit/scripts/itemHelpers", () => ({ getDynamicValue: vi.fn() }))
vi.mock("../edit/scripts/textStyle", () => ({
    getTextLines: (slide: any) => slide?.items?.map((item: any) => item.value) || []
}))
vi.mock("../output/clear", () => ({ clearBackground: vi.fn(), clearOverlays: vi.fn(), clearTimers: vi.fn() }))
vi.mock("./media", () => ({
    downloadOnlineMedia: vi.fn(),
    encodeFilePath: vi.fn(),
    getExtension: vi.fn(),
    getFileName: vi.fn(),
    getMedia: vi.fn(),
    getMediaStyle: vi.fn(),
    getMediaType: vi.fn(),
    locateMediaFile: vi.fn(),
    removeExtension: vi.fn()
}))
vi.mock("./output", () => ({
    defaultLayers: [],
    getActiveOutputs: () => [],
    getAllActiveOutputIds: () => [],
    getAllNormalOutputs: () => [],
    getAllStageOutputs: () => [],
    getFirstActiveOutput: () => "",
    getFirstOutput: () => "",
    getWindowOutputId: () => "out1",
    isOutCleared: () => true,
    refreshOut: vi.fn(),
    resolveOutputId: vi.fn(),
    resolveOutputIds: vi.fn(),
    setOutput: vi.fn(),
    startFolderTimer: vi.fn()
}))
vi.mock("./OutputHelper", () => ({ OutputHelper: {} }))
vi.mock("./randomValue", () => ({ getSetChars: vi.fn() }))
vi.mock("./setShow", () => ({ loadShows: vi.fn() }))
vi.mock("./show", () => ({ getCustomMetadata: () => ({ custom: [] }), getGroupName: vi.fn(), getLayoutRef: vi.fn() }))
vi.mock("./shows", () => {
    const show = {
        slides: {
            s1: { items: [{ value: "One" }], notes: "Note one" },
            s2: { items: [{ value: "Two" }], notes: "Note two" },
            s3: { items: [{ value: "Three" }], notes: "Note three" }
        }
    }
    const ref = [{ id: "s1" }, { id: "s2" }, { id: "s3" }]
    return {
        _show: () => ({ get: () => show, layouts: () => ({ ref: () => [ref], get: () => [{}] }) })
    }
})
vi.mock("./timerTick", () => ({ stopTimers: vi.fn() }))

import { getDynamicIds, replaceDynamicValues } from "./showActions"

const context = { showId: "show1", layoutId: "layout1", slideIndex: 0, type: "show", id: "show1" } as any

describe("replaceDynamicValues slide offsets", () => {
    it("resolves {slide_text+1} to the next slide", () => {
        expect(replaceDynamicValues("{slide_text+1}", context)).toBe("Two")
    })

    it("keeps existing negative and larger positive offsets working", () => {
        expect(replaceDynamicValues("{slide_text+2}", context)).toBe("Three")
        expect(replaceDynamicValues("{slide_text-1}", { ...context, slideIndex: 1 })).toBe("One")
    })

    it("resolves {slide_notes+1} to the next slide's notes", () => {
        expect(replaceDynamicValues("{slide_notes+1}", context)).toBe("Note two")
    })

    it("keeps +1 aliases in the dynamic value list for the UI", () => {
        expect(getDynamicIds(false, null, false)).toContain("slide_text+1")
    })
})
