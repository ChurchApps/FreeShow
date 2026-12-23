import { get } from "svelte/store"
import { Main } from "../../types/IPC/Main"
import { requestMain } from "../IPC/main"
import { media, mediaFolders } from "../stores"
import { translateText } from "./language"

const FOLDER_ID = "backgrounds"
const DOWNLOAD_TIMEOUT = 15 * 60 * 1000

/** download the free background pictures (or only the missing ones), and add them as a media folder */
export async function downloadBackgrounds() {
    const { path } = (await requestMain(Main.STARTER_BACKGROUNDS, {})) || {}
    if (!path) return null

    // add it first, so the download will continue the next time if it gets interrupted
    if (!Object.values(get(mediaFolders)).find((a) => a.path === path)) {
        mediaFolders.update((a) => {
            a[FOLDER_ID] = { name: translateText("media.backgrounds"), icon: "folder", mediaType: "background", path }
            return a
        })
    }

    const result = await requestMain(Main.STARTER_BACKGROUNDS, { download: true }, undefined, DOWNLOAD_TIMEOUT)
    result?.files.forEach(setBackgroundStyle)
    // refresh the number of files
    mediaFolders.update((a) => a)
    return result || null
}

/** fill the whole slide, and dim the picture so the text is easy to read (can be changed by editing the media) */
export function setBackgroundStyle(path: string) {
    // already set, or changed by the user
    if (get(media)[path]?.fit) return

    // the drawn ones (SVG) are already made for text
    const filter = path.toLowerCase().endsWith(".svg") ? {} : { filter: "brightness(0.7)" }
    media.update((a) => {
        a[path] = { ...filter, ...(a[path] || {}), fit: "cover" }
        return a
    })
}

/** continue if the app was offline or closed before all of the pictures were downloaded */
export async function resumeBackgroundsDownload() {
    const folderPath = get(mediaFolders)[FOLDER_ID]?.path
    if (!folderPath) return

    const current = await requestMain(Main.STARTER_BACKGROUNDS, {})
    if (current?.path === folderPath && !current.complete) downloadBackgrounds()
}
