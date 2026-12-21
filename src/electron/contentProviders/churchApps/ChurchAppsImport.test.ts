import { beforeEach, describe, expect, it, vi } from "vitest"
import { ToMain } from "../../../types/IPC/ToMain"
import { ChurchAppsImport } from "./ChurchAppsImport"

const { apiRequest, sendToMain } = vi.hoisted(() => ({ apiRequest: vi.fn(), sendToMain: vi.fn() }))
vi.mock("./ChurchAppsConnect", () => ({ ChurchAppsConnect: { apiRequest } }))
vi.mock("../../IPC/main", () => ({ sendToMain }))
vi.mock("./types", () => ({ getLessonsApiUrl: () => "https://lessons.example" }))

const plan = { id: "sunday", churchId: "church", ministryId: "ministry", providerId: "custom", providerPlanId: "/slides" }
const cover = { id: "row", itemType: "providerPresentation", label: "01 – Cover", description: "show", relatedId: "cover", providerContentPath: "0", thumbnailUrl: "https://example.org/thumb.png", seconds: 10 }
const image = { id: "image", itemType: "file", downloadUrl: "https://example.org/full.png", mediaType: "image" }

async function load(items: object[], instructions: object | null) {
    apiRequest.mockResolvedValueOnce([plan]).mockResolvedValueOnce(items).mockResolvedValueOnce(instructions)
    await ChurchAppsImport.loadServices()
    return sendToMain.mock.calls.find(([event]) => event === ToMain.PROVIDER_PROJECTS)![1]
}

describe("ChurchApps provider schedule import", () => {
    beforeEach(() => vi.resetAllMocks())

    it("imports the full cover as a background even after the provider changes slide order", async () => {
        const { projects, shows } = await load([cover], {
            items: [
                { id: "other", downloadUrl: "https://example.org/other.png" },
                { id: "cover", children: [image] }
            ]
        })
        expect(apiRequest).toHaveBeenLastCalledWith({
            api: "doing",
            scope: "plans",
            authenticated: true,
            method: "POST",
            endpoint: "/providerProxy/getInstructions",
            data: { providerId: "custom", path: "/slides", ministryId: "ministry" }
        })
        const show = shows[0]
        expect(projects[0].items).toEqual([{ type: "show", id: show.id, scheduleLength: 10 }])
        const layout = show.layouts[show.settings.activeLayout]
        expect(layout.notes).toBe("show")
        expect(show.media[layout.slides[0].background]).toMatchObject({ type: "image", path: image.downloadUrl })
    })

    it("resolves nested sections and files by path in order with a single request", async () => {
        const source = { providerId: "external", providerPath: "/series" }
        const children = [
            { ...source, id: "section", itemType: "providerSection", providerContentPath: "0.0" },
            { ...source, id: "file", itemType: "providerFile", providerContentPath: "0.1" }
        ]
        const video = { downloadUrl: "https://example.org/stream?token=1", mediaType: "video" }
        const { projects, shows } = await load([{ itemType: "header", label: "Sunday", children }], { items: [{ children: [{ children: [image, video] }, image] }] })
        expect(apiRequest).toHaveBeenCalledTimes(3)
        expect(apiRequest.mock.calls[2][0].data).toMatchObject({ providerId: "external", path: "/series" })
        expect(projects[0].items.map((item: any) => item.type)).toEqual(["section", "show", "show"])
        expect(Object.values(shows[0].media)).toMatchObject([
            { path: image.downloadUrl, type: "image" },
            { path: video.downloadUrl, type: "video" }
        ])
        expect(Object.values(shows[1].media)).toMatchObject([{ path: image.downloadUrl }])
    })

    it("uses a saved link on proxy failure and keeps unresolved top-level notes", async () => {
        const { projects, shows } = await load([cover, { ...cover, id: "direct", link: image.downloadUrl }], null)
        expect(apiRequest).toHaveBeenCalledTimes(3)
        expect(projects[0].items[0]).toMatchObject({ type: "section", name: cover.label, notes: "show" })
        expect(shows).toHaveLength(1)
        expect(Object.values(shows[0].media)).toMatchObject([{ path: image.downloadUrl }])
    })
})
