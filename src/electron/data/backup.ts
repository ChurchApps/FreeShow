import fs from "fs"
import path from "path"
import { Main } from "../../types/IPC/Main"
import { ToMain } from "../../types/IPC/ToMain"
import type { SaveActions } from "../../types/Save"
import type { Show, Shows } from "../../types/Show"
import { sendMain, sendToMain } from "../IPC/main"
import { deleteFile, deleteFolder, doesPathExist, getDataFolderPath, getFileStats, getTimePointString, loadShows, makeDir, openInSystem, readFile, readFolder, selectFilesDialog, writeFile } from "../utils/files"
import { _store, setStore, storeFilesData } from "./store"
import { compressToZip, decompressZip } from "./zip"

export async function startBackup({ customTriggers, isCloudSync }: { customTriggers?: SaveActions; isCloudSync?: boolean } = {}): Promise<{ entries?: { name: string; content?: string | Buffer; filePath?: string }[]; path?: string } | void> {
    // no need to backup shows on auto backup (as that just takes a lot of space)
    const isAutoBackup = !!customTriggers?.isAutoBackup

    const folderName = getTimePointString() + (isAutoBackup ? "_auto" : "")
    const backupFolder = path.join(getDataFolderPath("backups"), folderName)
    const entries: { name: string; content?: string | Buffer; filePath?: string }[] = []

    // CONFIGS
    await Promise.all(
        Object.entries(storeFilesData).map(async ([id, data]) => {
            if (!data.portable) return
            await syncStores(id as keyof typeof _store)
        })
    )

    // bibles are not backed up because they are located in the Bibles folder
    if (isCloudSync) {
        await syncStores("MEDIA") // sync media data
        await syncBibles()
    } else {
        // "SYNCED_SETTINGS" and "STAGE" has to be before "SETTINGS" and "SHOWS" (can't remember why)
        await syncStores("SETTINGS")
    }

    // SHOWS
    await syncAllShows()

    if (isCloudSync) return { entries }

    const zipPath = backupFolder + ".zip"
    try {
        await compressToZip(entries, zipPath)
    } catch (err) {
        console.error("Could not create backup:", err)
        sendToMain(ToMain.ALERT, "Could not create the backup file!")
        sendToMain(ToMain.BACKUP, { finished: false, path: zipPath })
        return
    }

    sendToMain(ToMain.BACKUP, { finished: true, path: zipPath })

    if (isAutoBackup) pruneAutoBackups()
    else openInSystem(zipPath, true)

    /// //

    function syncStores(id: keyof typeof _store) {
        const store = _store[id]
        if (store) entries.push({ name: id + ".json", filePath: store.path })
    }

    async function syncBibles() {
        const biblesPath = getDataFolderPath("scriptures")
        if (!fs.existsSync(biblesPath)) return

        const bibleFiles = readFolder(biblesPath)

        bibleFiles.forEach((fileName) => {
            const sourcePath = path.join(biblesPath, fileName)
            const destPath = `BIBLE_${fileName}`
            entries.push({ name: destPath, filePath: sourcePath })
        })
    }

    async function syncAllShows() {
        const showsPath = getDataFolderPath("shows")
        if (!fs.existsSync(showsPath)) return

        const showFilesOnDisk = readFolder(showsPath)

        for (const fileName of showFilesOnDisk) {
            if (fileName.toLowerCase().endsWith(".show")) {
                entries.push({ name: "SHOWS/" + fileName, filePath: path.join(showsPath, fileName) })
            }
        }
    }
}

export function getBackups() {
    const backupsFolder = getDataFolderPath("backups")
    const files = readFolder(backupsFolder)

    const backups: { path: string; name: string; date: number; size: number }[] = []
    files.forEach((name) => {
        const filePath = path.resolve(backupsFolder, name)
        const stat = getFileStats(filePath)
        if (!stat) return

        if (name.endsWith(".zip")) {
            backups.push({ path: filePath, name: name.replace(".zip", ""), date: stat.stat.ctimeMs, size: stat.stat.size })
        } else if (stat.folder) {
            let size = 0
            readFolder(filePath).forEach((fileName) => {
                const fileStat = getFileStats(path.resolve(filePath, fileName))
                if (fileStat) size += fileStat.stat.size
            })
            if (size > 0) backups.push({ path: filePath, name, date: stat.stat.ctimeMs, size })
        }
    })

    return backups
}

export function pruneAutoBackups(ignoreImplementationDate = false) {
    // sort chronologically ascending (oldest first)
    const autoBackups = getBackups()
        .filter((a) => a.name.endsWith("_auto"))
        .sort((a, b) => a.date - b.date)

    // always keep at least 10 auto backups
    const count = autoBackups.length
    if (count <= 10) return

    // timestamp 5 months ago
    const fiveMonthsAgo = new Date()
    fiveMonthsAgo.setMonth(fiveMonthsAgo.getMonth() - 5)
    const cutoffTime = fiveMonthsAgo.getTime()

    // because this system was not implemented to begin with we keep this fixed date to never auto delete anything before this system was implemented (for now)
    const SAFETY_FLOOR_DATE = new Date("2026-03-20T00:00:00Z").getTime()

    const toDelete = autoBackups.filter((backup, index) => {
        // always keep the 3 oldest just in case
        if (index < 3) return false
        // always keep at least 10 auto backups
        if (index >= count - 10) return false
        // always keep files created before this auto delete system started
        if (!ignoreImplementationDate && backup.date < SAFETY_FLOOR_DATE) return false
        // always keep any newer than 5 months, otherwise mark for deletion
        return backup.date < cutoffTime
    })

    if (!toDelete.length) return

    toDelete.forEach((backup) => removeBackup(backup.path))
    console.info(`Removed ${toDelete.length} old auto backups`)
}

export function deleteBackup(data: { path: string }) {
    if (!data?.path) return

    const backupsFolder = path.resolve(getDataFolderPath("backups"))
    const targetPath = path.resolve(backupsFolder, data.path)
    if (!targetPath.startsWith(backupsFolder + path.sep)) return

    removeBackup(targetPath)
}

// backups can be zip files, or folders (old)
function removeBackup(fullPath: string) {
    const stats = getFileStats(fullPath)
    if (stats?.folder) deleteFolder(fullPath)
    else deleteFile(fullPath)
}

// RESTORE

export async function restoreFiles(data?: { path: string }) {
    const showsPath = getDataFolderPath("shows")
    let files: { name: string; content: string | Buffer }[] = []
    let skippedShowsCount = 0

    // Skip decompressing show files already on disk with matching size & mtime (2s ZIP DOS timestamp tolerance)
    const shouldSkipEntry = async (entry: { name: string; uncompressedSize: number; lastModDate: Date }) => {
        if (!entry.name.startsWith("SHOWS/")) return false

        const stat = await fs.promises.stat(path.resolve(showsPath, path.basename(entry.name))).catch(() => null)
        if (!stat?.isFile() || stat.size !== entry.uncompressedSize || Math.abs(stat.mtimeMs - entry.lastModDate.getTime()) > 2000) return false

        skippedShowsCount++
        return true
    }

    if (data?.path) {
        if (data.path.endsWith(".zip")) {
            const decompressed = await decompressZip([data.path], false, { shouldSkip: shouldSkipEntry })
            files = decompressed.map((d) => ({ name: d.name, content: d.content }))
        } else {
            files = readFolder(data.path).map((name) => ({ name, content: readFile(path.join(data.path, name)) || "" }))
        }
    } else {
        const initialPath = getDataFolderPath("backups")
        const selectedPaths = await selectFilesDialog("", { name: "FreeShow Backup Files", extensions: ["json", "zip"] }, true, initialPath)

        if (selectedPaths?.length) {
            for (const p of selectedPaths) {
                if (p.endsWith(".zip")) {
                    const decompressed = await decompressZip([p], false, { shouldSkip: shouldSkipEntry })
                    files.push(...decompressed.map((d) => ({ name: d.name, content: d.content })))
                } else {
                    files.push({ name: path.basename(p), content: readFile(p) || "" })
                }
            }
        }
    }

    if (!files?.length && !skippedShowsCount) return sendToMain(ToMain.RESTORE2, { finished: false })
    sendToMain(ToMain.RESTORE2, { starting: true })

    const portableStoreFiles = Object.entries(storeFilesData)
        .filter(([_, data]) => data.portable)
        .map(([key, _]) => key)

    let showsDirEnsured = false
    let showsRestored = false
    files.forEach((file: { name: string; content: string | Buffer }) => {
        if (typeof file.content !== "string") return
        const filePath = file.name

        if (filePath.includes("SHOWS_CONTENT")) {
            restoreShows(file.content)
            showsRestored = true
            return
        }

        if (filePath.startsWith("SHOWS/")) {
            if (restoreSingleShow(file.name, file.content)) showsRestored = true
            return
        }

        if (filePath.includes("SETTINGS")) {
            restoreStore(file.content, "SETTINGS")
            return
        }

        const storeId = portableStoreFiles.find((a) => filePath.includes(a))

        if (!storeId) return
        restoreStore(file.content, storeId as keyof typeof _store)
    })

    if (showsRestored) sendMain(Main.SHOWS, loadShows())

    sendToMain(ToMain.RESTORE2, { finished: true })
    return

    /// //

    function restoreStore(file: string, storeId: keyof typeof _store) {
        if (!_store[storeId] || !file || !isValidJSON(file)) return

        const data = JSON.parse(file)

        if (storeId === "SETTINGS") {
            delete data.dataPath
            delete data.showsPath
        }

        setStore(_store[storeId], data)

        sendMain(storeId as Main, data)
    }

    function restoreShows(file: string) {
        if (!file || !isValidJSON(file)) return

        const shows: Shows = JSON.parse(file)

        // create Shows folder if it does not exist
        if (!showsDirEnsured) {
            if (!doesPathExist(showsPath)) makeDir(showsPath)
            showsDirEnsured = true
        }

        const resolvedShowsPath = path.resolve(showsPath)
        Object.entries(shows).forEach(saveShow)
        function saveShow([id, value]: [string, Show]) {
            if (!value) return
            const fileName = path.basename((value.name || id) + ".show")
            const showPath: string = path.resolve(resolvedShowsPath, fileName)
            if (!showPath.startsWith(resolvedShowsPath + path.sep)) return
            writeFile(showPath, JSON.stringify([id, value]), id)
        }
    }

    function restoreSingleShow(name: string, content: string): boolean {
        if (!content || !isValidJSON(content)) return false

        const fileName = path.basename(name)
        const showPath = path.resolve(showsPath, fileName)

        if (!showsDirEnsured) {
            if (!doesPathExist(showsPath)) makeDir(showsPath)
            showsDirEnsured = true
        }

        // If the file already exists with identical content (e.g. mtime differed), avoid rewriting it
        const existingStats = getFileStats(showPath)
        if (existingStats && !existingStats.folder && existingStats.stat.size === Buffer.byteLength(content, "utf8")) {
            if (readFile(showPath) === content) return false
        }

        writeFile(showPath, content)
        return true
    }
}

export function isValidJSON(file: string) {
    try {
        JSON.parse(file)
        return true
    } catch {
        return false
    }
}
