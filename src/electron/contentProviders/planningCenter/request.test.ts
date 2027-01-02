import fs from "fs"
import os from "os"
import path from "path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ToMain } from "../../../types/IPC/ToMain"
import { downloadLessonsMedia } from "../../data/downloadMedia"
import { pcoLoadServices, pcoLoadSinglePlan } from "./request"

const { dataFolder, httpsRequest, sendToMain } = vi.hoisted(() => ({ dataFolder: { path: "" }, httpsRequest: vi.fn(), sendToMain: vi.fn() }))

// keep the real folder functions, only mock what they import
vi.mock("electron", () => ({ app: {}, dialog: {}, shell: {} }))
vi.mock("exif", () => ({ ExifImage: vi.fn() }))
vi.mock("../../index", () => ({ mainWindow: null, setAutoProfile: vi.fn() }))
vi.mock("../../IPC/main", () => ({ sendMain: vi.fn(), sendToMain }))
vi.mock("../../data/store", () => ({ _store: {}, appDataPath: "", config: { get: () => dataFolder.path }, getStore: vi.fn(), setStore: vi.fn(), setStoreValue: vi.fn() }))
vi.mock("../../data/thumbnails", () => ({ createThumbnail: vi.fn(), doesMediaExist: vi.fn(), filePathHashCode: vi.fn() }))
vi.mock("../../data/protected", () => ({ encryptFile: vi.fn(), getProtectedPath: vi.fn(), registerProtectedMediaFile: vi.fn() }))
vi.mock("../base/ContentProvider", () => ({ ContentProviderFactory: { getProvider: vi.fn() } }))
vi.mock("../../utils/shows", () => ({ getAllShows: vi.fn(), trimShow: vi.fn() }))
vi.mock("../../utils/requests", () => ({ httpsRequest }))
vi.mock("./connect", () => ({ PCO_API_URL: "api.example", pcoConnect: async () => ({ access_token: "token" }) }))

const sortDate = new Date(Date.now() + 86400000).toISOString()
const plan = { id: "plan", attributes: { title: "Sunday", sort_date: sortDate, created_at: sortDate, updated_at: sortDate, items_count: 1 } }

function mockPlanningCenter(serviceName: string) {
    const serviceType = { id: "service", attributes: { name: serviceName } }
    const types = "/services/v2/service_types"
    const responses: { [endpoint: string]: any } = {
        [types]: [serviceType],
        [`${types}/service`]: serviceType,
        [`${types}/service/plans`]: [plan],
        [`${types}/service/plans/plan`]: plan,
        [`${types}/service/plans/plan/items`]: [{ id: "item", attributes: { item_type: "item", title: "Announcements" } }],
        [`${types}/service/plans/plan/items/item/attachments`]: [{ id: "video", attributes: { filename: "announcements.mp4" } }],
        "/services/v2/attachments/video/open": { attributes: { attachment_url: "https://files.example/announcements.mp4" } }
    }

    httpsRequest.mockImplementation((_host, endpoint, _method, _headers, _content, callback) => callback(null, { data: responses[endpoint.split("?")[0]] ?? [] }))
}

function getImportedMediaPath(): string {
    const imported = sendToMain.mock.calls.find(([id]) => id === ToMain.PROVIDER_PROJECTS)![1]
    return imported.projects[0].items.find((item: any) => item.type === "video").id
}

describe("Downloaded media folder", () => {
    beforeEach(() => {
        vi.resetAllMocks()
        dataFolder.path = fs.mkdtempSync(path.join(os.tmpdir(), "freeshow-media-"))
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("video"))
        )
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        fs.rmSync(dataFolder.path, { recursive: true, force: true })
    })

    it.each(["Sunday Service", "Sunday 9:00 / 11:00"])("downloads synced media to the path used in the project (%s)", async (serviceName) => {
        mockPlanningCenter(serviceName)
        await pcoLoadServices()

        const mediaPath = getImportedMediaPath()
        expect(path.relative(dataFolder.path, mediaPath).split(path.sep)[0]).toBe("Planning Center")
        await vi.waitFor(() => expect(fs.existsSync(mediaPath) && fs.readFileSync(mediaPath, "utf8")).toBe("video"))
    })

    it("downloads media when loading a single plan", async () => {
        mockPlanningCenter("Sunday Service")
        await pcoLoadSinglePlan("service", "plan")

        const mediaPath = getImportedMediaPath()
        await vi.waitFor(() => expect(fs.existsSync(mediaPath) && fs.readFileSync(mediaPath, "utf8")).toBe("video"))
    })

    it("keeps lessons in the lessons folder", async () => {
        downloadLessonsMedia([{ showId: "show", name: "Lesson", files: [{ name: "Intro", url: "https://files.example/intro.mp4", type: "video", fileType: "video/mp4" }] }])

        const mediaPath = path.join(dataFolder.path, "Lessons", "Lesson", "Intro.mp4")
        await vi.waitFor(() => expect(fs.existsSync(mediaPath) && fs.readFileSync(mediaPath, "utf8")).toBe("video"))
    })
})
