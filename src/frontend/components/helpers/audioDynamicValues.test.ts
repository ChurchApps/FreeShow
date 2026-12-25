import { beforeEach, describe, expect, it, vi } from "vitest"
import { get } from "svelte/store"

const mocks = vi.hoisted(() => ({
    getAllPlaying: vi.fn(),
    getPath: vi.fn((id: string) => {
        const indexSep = id.lastIndexOf("::")
        return indexSep === -1 ? id : id.slice(0, indexSep)
    })
}))

vi.mock("pdfjs-dist", () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }))
vi.mock("../../audio/audioFading", () => ({ clearAudio: vi.fn() }))
vi.mock("../../audio/audioMicrophone", () => ({ AudioMicrophone: {} }))
vi.mock("../../audio/audioPlayer", () => ({ AudioPlayer: { getAllPlaying: mocks.getAllPlaying, getPath: mocks.getPath } }))
vi.mock("../../IPC/main", () => ({ requestMain: vi.fn(), sendMain: vi.fn() }))
vi.mock("../../utils/common", () => ({ isMainWindow: () => false, isOutputWindow: () => false }))
vi.mock("../../utils/dynamicTXT", () => ({ convertTXTToString: vi.fn(), getTXT: vi.fn() }))
vi.mock("../../utils/request", () => ({ send: vi.fn() }))
vi.mock("../../utils/rss", () => ({ convertRSSToString: vi.fn(), getRSS: vi.fn() }))
vi.mock("../actions/actions", () => ({ runAction: vi.fn(), slideHasAction: vi.fn() }))
vi.mock("../drawer/pages/interactions", () => ({ getInteraction: vi.fn() }))
vi.mock("../drawer/timers/timers", () => ({ getCurrentTimerValue: vi.fn(), getTimeUntilClock: vi.fn(), playPauseGlobal: vi.fn() }))
vi.mock("../edit/scripts/itemHelpers", () => ({ getDynamicValue: vi.fn() }))
vi.mock("../edit/scripts/textStyle", () => ({ getTextLines: vi.fn() }))
vi.mock("../output/clear", () => ({ clearBackground: vi.fn(), clearOverlays: vi.fn(), clearTimers: vi.fn() }))
vi.mock("./array", () => ({
    clone: (a: any) => a,
    keysToID: (a: any) => Object.keys(a || {}).map((id) => ({ id, ...a[id] })),
    sortByName: (a: any[]) => a
}))
vi.mock("./media", () => ({
    downloadOnlineMedia: vi.fn(),
    encodeFilePath: (a: string) => a,
    getExtension: () => "",
    getFileName: (path: string) => (path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path),
    getMedia: vi.fn(),
    getMediaStyle: vi.fn(),
    getMediaType: vi.fn(),
    locateMediaFile: vi.fn(),
    removeExtension: (name: string) => (name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name)
}))
vi.mock("./output", () => ({
    defaultLayers: vi.fn(),
    getActiveOutputs: () => [],
    getAllActiveOutputIds: () => [],
    getAllNormalOutputs: () => [],
    getAllStageOutputs: () => [],
    getFirstActiveOutput: vi.fn(),
    getFirstOutput: vi.fn(),
    getWindowOutputId: () => "",
    isOutCleared: () => false,
    refreshOut: vi.fn(),
    resolveOutputId: vi.fn(),
    resolveOutputIds: vi.fn(),
    setOutput: vi.fn(),
    startFolderTimer: vi.fn()
}))
vi.mock("./OutputHelper", () => ({ OutputHelper: {} }))
vi.mock("./randomValue", () => ({ getSetChars: vi.fn() }))
vi.mock("./setShow", () => ({ loadShows: vi.fn() }))
vi.mock("./show", () => ({ getCustomMetadata: () => [], getGroupName: vi.fn(), getLayoutRef: vi.fn() }))
vi.mock("./shows", () => ({
    _show: () => ({ get: () => null, layouts: () => ({ ref: () => [], get: () => [{}] }) })
}))
vi.mock("./time", () => ({
    addZero: (n: any) => String(n),
    getMonthName: () => "",
    getWeekday: () => "",
    joinTime: () => "",
    joinTimeBig: () => "",
    secondsToTime: () => [0, 0, 0]
}))
vi.mock("./timerTick", () => ({ stopTimers: vi.fn() }))

import { audioData, playingAudio } from "../../stores"
import { replaceDynamicValues } from "./showActions"

describe("audio metadata dynamic values", () => {
    const path = "/music/sample.mp3"

    beforeEach(() => {
        audioData.set({ [path]: { metadata: { title: "Sample Song", artist: "Sample Artist", album: "Sample Album", genres: ["Rock"], date: "2026", subtitles: ["Sub"] } as any } })
        playingAudio.set({})
        mocks.getAllPlaying.mockImplementation(() => Object.keys(get(playingAudio)))
    })

    it("reads metadata for audio playing directly from a folder", () => {
        playingAudio.set({ [path]: { audio: {} } as any })
        expect(replaceDynamicValues("{audio_title}", { type: "default" })).toBe("Sample Song")
        expect(replaceDynamicValues("{audio_artist}", { type: "default" })).toBe("Sample Artist")
        expect(replaceDynamicValues("{audio_album}", { type: "default" })).toBe("Sample Album")
    })

    it("reads metadata when the playing audio comes from a playlist", () => {
        playingAudio.set({ [`${path}::0`]: { audio: {} } as any })
        expect(replaceDynamicValues("{audio_title}", { type: "default" })).toBe("Sample Song")
        expect(replaceDynamicValues("{audio_artist}", { type: "default" })).toBe("Sample Artist")
        expect(replaceDynamicValues("{audio_album}", { type: "default" })).toBe("Sample Album")
        expect(replaceDynamicValues("{audio_genre}", { type: "default" })).toBe("Rock")
        expect(replaceDynamicValues("{audio_year}", { type: "default" })).toBe("2026")
    })
})
