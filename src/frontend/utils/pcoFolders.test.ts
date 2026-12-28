import { writable, get } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"

const { requestMain, contentProviderSync } = vi.hoisted(() => ({ requestMain: vi.fn(), contentProviderSync: vi.fn() }))
vi.mock("../IPC/main", () => ({ requestMain }))
vi.mock("./startup", () => ({ contentProviderSync }))
vi.mock("../stores", () => ({ activePopup: writable(null), contentProviderData: writable({}), popupData: writable({}), saved: writable(true) }))

import { activePopup, contentProviderData, popupData } from "../stores"
import { choosePcoFolders } from "./pcoFolders"

const folder = (id: string, children: any[] = []) => ({ id, name: id, type: "folder", children })
const service = (id: string) => ({ id, name: id, type: "service_type", children: [] })

describe("choosePcoFolders", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        activePopup.set(null)
        contentProviderData.set({ planningcenter: { chooseFolders: true } })
    })

    it.each([
        ["no folders", [service("1")]],
        ["one folder", [folder("1", [service("2")]), service("3")]]
    ])("syncs right away with %s", async (_name, tree) => {
        requestMain.mockResolvedValue(tree)
        await choosePcoFolders()
        expect(contentProviderSync).toHaveBeenCalledOnce()
        expect(get(contentProviderData).planningcenter.chooseFolders).toBe(false)
        expect(get(activePopup)).toBe(null)
    })

    it.each([
        ["multiple folders", [folder("1"), folder("2")]],
        ["nested folders", [folder("1", [folder("2")])]],
        ["no response", undefined]
    ])("asks before syncing with %s", async (_name, tree) => {
        requestMain.mockResolvedValue(tree)
        await choosePcoFolders()
        expect(contentProviderSync).not.toHaveBeenCalled()
        expect(get(activePopup)).toBe("sync_folders")
        expect(get(popupData).folderTree).toEqual(tree)
    })
})
