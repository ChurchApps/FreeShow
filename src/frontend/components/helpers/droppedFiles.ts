import { get } from "svelte/store"
import { Main } from "../../../types/IPC/Main"
import { requestMain } from "../../IPC/main"
import { special } from "../../stores"
import { newToast } from "../../utils/common"
import { audioExtensions, imageExtensions, videoExtensions } from "../../values/extensions"
import { getExtension } from "./media"

// used when no file types are set
export const DEFAULT_COPY_DROPPED_EXTENSIONS = [...videoExtensions, ...audioExtensions, ...imageExtensions, "pdf"]

// copying a large video from a slow drive can take a while
const COPY_TIMEOUT = 10 * 60 * 1000
// show a message while copying if the files are larger than this
const LARGE_COPY_SIZE = 50 * 1024 * 1024

// get the local path of a dropped file (or the path of the copy, if one was made)
export function getDroppedFilePath(file: any): string {
    if (!file) return ""
    if (typeof file === "string") return file
    if (file.path) return file.path

    try {
        return window.api.showFilePath(file) || ""
    } catch (err) {
        console.error("Error getting file path:", err)
        return ""
    }
}

export function getCopyDroppedExtensions(value: string | undefined = get(special).copyDroppedFilesTypes): string[] {
    const extensions = (value || "")
        .split(/[\s,;]+/)
        .map((ext) => ext.trim().replace(/^\*?\./, "").toLowerCase())
        .filter(Boolean)

    return extensions.length ? extensions : DEFAULT_COPY_DROPPED_EXTENSIONS
}

// if enabled in settings, store a copy of dropped files in the FreeShow media folder,
// so media keeps working if the original is removed (e.g. an USB drive is unplugged)
// the copied path is set as "path" on each File, read it with getDroppedFilePath()
export async function copyDroppedFiles(files: File[]) {
    if (!get(special).copyDroppedFiles || !files?.length) return

    const extensions = getCopyDroppedExtensions()
    const toCopy = files.map((file) => ({ file, path: getDroppedFilePath(file) })).filter(({ file, path }) => path && extensions.includes(getExtension(file.name || path)))
    if (!toCopy.length) return

    const totalSize = toCopy.reduce((size, { file }) => size + (file.size || 0), 0)
    if (totalSize > LARGE_COPY_SIZE) newToast("toast.copying_dropped_files")

    const copied = await requestMain(Main.COPY_DROPPED_FILES, { paths: toCopy.map(({ path }) => path) }, undefined, COPY_TIMEOUT)

    let failed = false
    toCopy.forEach(({ file, path }) => {
        const newPath = copied?.[path]
        if (!newPath) {
            failed = true
            return
        }

        Object.defineProperty(file, "path", { value: newPath, configurable: true })
    })

    if (failed) newToast("toast.copy_dropped_files_failed")
}
