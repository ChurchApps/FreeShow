import { get } from "svelte/store"
import type { PCOFolderTreeNode } from "../../electron/contentProviders/planningCenter/request"
import { Main } from "../../types/IPC/Main"
import { requestMain } from "../IPC/main"
import { activePopup, contentProviderData, popupData, saved } from "../stores"
import { contentProviderSync } from "./startup"

export function countPcoFolders(nodes: PCOFolderTreeNode[]): number {
    return nodes.reduce((count, node) => (node.type === "folder" ? count + 1 + countPcoFolders(node.children || []) : count), 0)
}

// after connecting, only ask what folders to sync if there is more than one
export async function choosePcoFolders() {
    const tree = await requestMain(Main.PROVIDER_FETCH_FOLDERS, { providerId: "planningcenter" })
    if (!get(contentProviderData).planningcenter?.chooseFolders) return

    if (!tree?.length || countPcoFolders(tree) > 1) {
        popupData.set(tree?.length ? { folderTree: tree } : {})
        activePopup.set("sync_folders")
        return
    }

    contentProviderData.update((a) => ({ ...a, planningcenter: { ...a.planningcenter, chooseFolders: false } }))
    saved.set(false)
    contentProviderSync()
}
