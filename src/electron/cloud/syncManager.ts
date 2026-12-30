import { app } from "electron"
import fs from "fs"
import path from "path"
import { isProd } from ".."
import { Main } from "../../types/IPC/Main"
import type { Folders, Projects } from "../../types/Projects"
import type { Show } from "../../types/Show"
import { restoreFiles, startBackup } from "../data/backup"
import { _store, getStore, safeStoreSet, storeFilesData } from "../data/store"
import { compressToZip, decompressZipStream, getZipModifiedDates, verifyZip } from "../data/zip"
import { sendMain } from "../IPC/main"
import { asyncPool, createFolder, deleteFile, deleteFolderAsync, doesPathExistAsync, getDataFolderPath, getFileStatsAsync, getTimePointString, loadShows, moveFileAsync, readFileAsync, readFolderAsync, writeFileAsync } from "../utils/files"
import { clone, getMachineId } from "../utils/helpers"
import { getChurchAppsSyncManager } from "./ChurchAppsSyncManager"
import { getS3SyncManager } from "./S3SyncManager"
import { SyncLedger, type Changes } from "./syncLedger"

export type SyncProviderId = "churchApps" | "s3"
const getManager = {
    churchApps: getChurchAppsSyncManager,
    s3: getS3SyncManager
}

export async function canSync({ id }: { id: SyncProviderId } = { id: "churchApps" }): Promise<boolean> {
    const provider = getManager[id]()
    if (!provider) return false

    return await provider.hasValidConnection()
}

export async function getSyncTeams({ id }: { id: SyncProviderId } = { id: "churchApps" }): Promise<{ id: string; churchId: string; name: string }[]> {
    const provider = getManager[id]()
    if (!provider) return []

    return provider.getTeams()
}

export async function hasTeamData({ id, churchId, teamId }: { id: SyncProviderId; churchId: string; teamId: string }) {
    const provider = getManager[id]()
    if (!provider) return false

    return await provider.existingData(churchId, teamId)
}

async function deleteLocalFiles() {
    // reset syncable (portable) Config files
    // no need, these will get auto replaced by the downloaded files
    // Object.entries(storeFilesData).forEach(([id, data]) => {
    //     if (!data.portable && id !== "MEDIA") return
    //     // reset
    // })

    // delete all show files
    const showsPath = getDataFolderPath("shows")
    await deleteFolderAsync(showsPath)
}

const DEBUG_MODE = false && !isProd

const EXTRACT_LOCATION = path.join(app.getPath("temp"), "freeshow-cloud")
const MERGE_INDIVIDUAL = ["OVERLAYS", "PROJECTS", "STAGE", "TEMPLATES", "SYNCED_SETTINGS"] // "EVENTS", "THEMES"

// SYNCED_SETTINGS item-collections merged per-item via ledger.
// Atomic settings (e.g. drawSettings) keep newest-file-wins behavior.
const SYNCED_SETTINGS_COLLECTIONS = ["categories", "overlayCategories", "templateCategories", "styles", "profiles", "timers", "variables", "audioStreams", "audioPlaylists", "scriptures", "groups", "midiIn", "emitters", "playerVideos", "videoMarkers", "mediaTags", "playerTags", "actionTags", "variableTags", "timerTags", "customizedIcons", "globalTags", "globalRegexes", "customMetadata", "effects", "syncedOutputs", "providerItemLinks"]

const STALE_MERGE_GUARD_MS = 1000 * 60 * 60 * 24 * 30 // 30 days
function getMergeGuardKey(data: { id: SyncProviderId; churchId: string; teamId: string }) {
    return `${data.id}:${data.churchId}:${data.teamId}`
}

export async function syncData(data: { id: SyncProviderId; churchId: string; teamId: string; method: "merge" | "read_only" | "upload" | "replace" }) {
    let readOnly = data.method === "read_only" || data.method === "replace" // never write to cloud
    let localMergedIn = false
    const changedFiles: string[] = [] // WIP write changes
    const replacedShows: string[] = []
    const downloadedShowIds: string[] = []
    let guardCloudModifiedAt = 0

    const provider = getManager[data.id]()
    if (!provider) return { success: false, error: "Sync provider not available. Try connecting again." }

    if (data.method === "replace") await deleteLocalFiles()

    console.log("Syncing to cloud")

    if (data.method === "upload") {
        const uploadResult = await uploadLocalData()
        return await finish(uploadResult.success, uploadResult.error)
    }

    // clear any uncleared previous data
    if (!DEBUG_MODE && (await doesPathExistAsync(EXTRACT_LOCATION))) await deleteFolderAsync(EXTRACT_LOCATION)

    const cloudDataPath = await provider.getData(data.churchId, data.teamId, EXTRACT_LOCATION)
    if (!cloudDataPath) {
        if (readOnly) return await finish(false, "No cloud data found.")
        const uploadResult = await uploadLocalData()
        return await finish(uploadResult.success, uploadResult.error)
    }

    // extract cloud data
    createFolder(EXTRACT_LOCATION) // should already be created

    let extractedFiles: Awaited<ReturnType<typeof decompressZipStream>> = []
    let modifiedDates: Awaited<ReturnType<typeof getZipModifiedDates>> = {}

    try {
        extractedFiles = await decompressZipStream(cloudDataPath, true, {
            getOutputPath: (fileName: string) => path.join(EXTRACT_LOCATION, fileName)
        })
        modifiedDates = await getZipModifiedDates(cloudDataPath)
    } catch (err) {
        console.error("Could not decompress cloud sync zip:", cloudDataPath, err)
        return await finish(false, "Could not read the downloaded cloud data. Please try again.")
    }

    console.log("Files:", extractedFiles.length)

    // add any missing files in cloud as empty objects so they are properly merged
    const expectedStores = Object.entries(storeFilesData)
        .filter(([id, data]) => data.portable || id === "MEDIA")
        .map(([id]) => `${id}.json`)
    for (const name of expectedStores) {
        if (!extractedFiles.some((f) => f.name === name)) {
            extractedFiles.push({ name, content: "{}", extension: ".json", isTemp: true } as any)
        }
    }

    const showsFolder = getDataFolderPath("shows")
    const biblesFolder = getDataFolderPath("scriptures")
    let showsFound = false
    const changesFile = extractedFiles.find((file) => file.name === changes_name)
    if (typeof changesFile?.content === "string") {
        const changesContent = await readFileAsync(changesFile.content)
        const parsedChanges = safeParseJSON(changesContent)
        const deviceId = getDeviceId()

        if (parsedChanges && data.method !== "replace") {
            showsFound = true
            CHANGES = parsedChanges
            if (CHANGES.version !== version) CHANGES = clone(DEFAULT_CHANGES)
            cloudChanges = clone(CHANGES)

            const deviceExists = CHANGES.devices.find((id) => id === deviceId)
            if (!deviceExists) {
                markAsNewSync()
                CHANGES.devices.push(deviceId)
                localMergedIn = true
            } else if (isNewDevice) {
                removeDeviceRecords()
            }
        }

        // Stale merge guard: force read-only if not synced for 30+ days to prevent cloud overwrite.
        if (data.method === "merge" && !isNewDevice && CHANGES.devices.length > 1) {
            const latestCloudModifiedAt = Math.max(0, ...Object.values(CHANGES.modified || {}).map((value) => Number(value) || 0))
            const guardKey = getMergeGuardKey(data)
            const localCloudModifiedAt = Number(CHANGES.modified?.[deviceId] || 0)
            const acknowledgedCloudModifiedAt = Number(getStore("CACHE_SYNC")?.cloudMergeGuard?.[guardKey] || 0)
            const shouldGuard = latestCloudModifiedAt > localCloudModifiedAt + STALE_MERGE_GUARD_MS && acknowledgedCloudModifiedAt < latestCloudModifiedAt

            if (shouldGuard) {
                readOnly = true
                guardCloudModifiedAt = latestCloudModifiedAt
                console.warn("Stale merge guard enabled: running this sync in read-only mode to prevent cloud overwrite.")
            }
        }
    }
    // console.log("Devices:", CHANGES.devices)

    // Ledger for created/deleted reconciliation.
    ledger = new SyncLedger({ changes: CHANGES, cloudChanges, deviceId: getDeviceId(), isNewDevice })

    // MERGE
    const cloudBibleNames: string[] = []
    const cloudShowNames: string[] = []
    const downloadedBibleFiles = new Set<string>()
    const downloadedShowFiles = new Set<string>()

    await asyncPool(50, extractedFiles, async (file) => {
        if (!file) return
        if (file.name === changes_name) return
        if (typeof file.content !== "string") return
        const cloudPath = file.content

        // download new/modified Bibles
        if (file.name.startsWith("BIBLE_")) {
            try {
                const bibleName = file.name.replace("BIBLE_", "")
                const localBiblePath = path.join(biblesFolder, bibleName)
                cloudBibleNames.push(bibleName)

                if (data.method === "replace") {
                    downloadedBibleFiles.add(bibleName)
                    await moveFileAsync(cloudPath, localBiblePath)
                    return
                }

                const getLocalData = async () => await doesPathExistAsync(localBiblePath)
                const isCloudNewer = async () => await isCloudNewerThanFile(localBiblePath, modifiedDates[file.name])

                const result = await checkCloudEntry("BIBLES", bibleName, null, getLocalData, isCloudNewer)

                if (result.action === "delete") deleteFile(localBiblePath)
                else if (result.action === "create" || result.action === "download") {
                    downloadedBibleFiles.add(bibleName)
                    await moveFileAsync(cloudPath, localBiblePath)
                }
            } catch (err) {
                console.error("Failed to write bible:", file?.name, err)
            }
            return
        }

        const normalizedName = file.name.replace(/\\/g, "/")
        if (normalizedName.startsWith("SHOWS/") && normalizedName.endsWith(".show")) {
            showsFound = true
            try {
                const cloudFile = await readFileAsync(cloudPath)
                const parsed = safeParseJSON(cloudFile)
                if (!parsed || !Array.isArray(parsed)) return
                const [_id, show] = parsed as [string, Show]

                const fileName = path.basename(file.name)
                const localShowPath = path.join(showsFolder, fileName)
                cloudShowNames.push(fileName)

                if (data.method === "replace") {
                    await download(true)
                    return
                }

                const getLocalData = async () => {
                    const localFile = await readFileAsync(localShowPath)
                    const localParsed = safeParseJSON(localFile)
                    return localParsed ? (localParsed[1] as Show) : null
                }

                const result = await checkCloudEntry("SHOWS_CONTENT", fileName, show, getLocalData)

                if (result.action === "delete") deleteFile(localShowPath)
                else if (result.action === "create") await download(true)
                else if (result.action === "download") await download(false)

                async function download(isNew: boolean) {
                    if (!isNew) replacedShows.push(show.name)
                    if (_id) downloadedShowIds.push(_id)
                    downloadedShowFiles.add(fileName)
                    await writeFileAsync(localShowPath, cloudFile)
                }
            } catch (err) {
                console.error("Failed to write show:", file?.name, err)
            }
            return
        }

        const cloudFile = (file as any).isTemp ? file.content : await readFileAsync(cloudPath)
        const cloudFileData = safeParseJSON(cloudFile)
        if (!cloudFileData) return

        const id = path.basename(file.name, path.extname(file.name)) as keyof typeof _store

        // download new/modified shows (old format)
        if (file.name === "SHOWS_CONTENT.json") {
            showsFound = true
            await asyncPool(50, Object.entries<Show>(cloudFileData), async ([id, show]) => {
                try {
                    const fileName = (show.name || id) + ".show"
                    const localShowPath = path.join(showsFolder, fileName)
                    cloudShowNames.push(fileName)

                    if (data.method === "replace") {
                        await download(true)
                        return
                    }

                    const getLocalData = async () => {
                        const localFile = await readFileAsync(localShowPath)
                        const localParsed = safeParseJSON(localFile)
                        return localParsed ? (localParsed[1] as Show) : null
                    }

                    const result = await checkCloudEntry("SHOWS_CONTENT", fileName, show, getLocalData)

                    if (result.action === "delete") deleteFile(localShowPath)
                    else if (result.action === "create") await download(true)
                    else if (result.action === "download") await download(false)

                    async function download(isNew: boolean) {
                        if (!isNew) replacedShows.push(show.name)
                        if (id) downloadedShowIds.push(id)
                        downloadedShowFiles.add(fileName)
                        await writeFileAsync(localShowPath, JSON.stringify([id, show]))
                    }
                } catch (err) {
                    console.error("Failed to write show:", show?.name, err)
                }
            })
            return
        }

        if (id === "ACCESS" || id === "ERROR_LOG" || id === "CACHE_SYNC") return // type safety

        const localStore = _store[id]
        if (!localStore) {
            console.warn("No local store for cloud data:", id)
            return
        }

        // replace full files
        if (data.method === "replace" || !MERGE_INDIVIDUAL.includes(id)) {
            const localPath = localStore.path

            // Prefer real edit time (fileModified) over file mtime.
            // mtime bumps on sync writes, which can falsely flag devices as newer.
            const cloudFileModified = CHANGES.fileModified?.[id]
            const localFileModified = getStore("CACHE_SYNC")?.fileModified?.[id]
            const cloudIsNewer = data.method === "replace" || isNewDevice || (cloudFileModified || localFileModified ? (cloudFileModified || 0) > (localFileModified || 0) : await isCloudNewerThanFile(localPath, modifiedDates[file.name]))

            // replace local file if cloud is newer or new device
            if (cloudIsNewer) {
                // try to set store directly first, otherwise move the file
                if (cloudFileData) {
                    await safeStoreSet(localStore, cloudFileData, id)
                } else if (!(file as any).isTemp) {
                    await moveFileAsync(cloudPath, localPath)
                }

                // Record true edit time. Clear local if cloud is untracked to prevent stale survival.
                if (cloudFileModified) await setLocalFileModified(id, cloudFileModified)
                else await clearLocalFileModified(id)

                // send to frontend
                const localData = localStore.store
                sendMain(Main[id], localData)
            } else {
                // Local wins: carry real edit time into ledger for other devices (if tracked),
                // and mark local as merged in so changes are uploaded to cloud.
                localMergedIn = true
                if (localFileModified) {
                    if (!CHANGES.fileModified) CHANGES.fileModified = {}
                    CHANGES.fileModified[id] = Math.max(CHANGES.fileModified[id] || 0, localFileModified)
                }
            }
            return
        }

        // replace objets within files
        const localData = clone(localStore.store)

        if (id === "PROJECTS") {
            const fileData = cloudFileData as { projects: Projects; folders: Folders; projectTemplates?: Projects }
            // promises not needed here, but keeps the code consistent
            await Promise.all(
                (["projects", "folders", "projectTemplates"] as const).map(async (type) => {
                    const object = fileData[type] || {}
                    if (!localData[type]) localData[type] = {}

                    await Promise.all(
                        Object.entries(object).map(async ([key, value]) => {
                            if (value.deleted) {
                                // from old cloud sync
                                delete localData[type][key]
                                return
                            }

                            const getLocalData = () => localData[type][key]

                            const result = await checkCloudEntry(id, type + "." + key, value, getLocalData)

                            const mergeProjectShows = (winner: any, loser: any) => {
                                if (type !== "projects" || !Array.isArray(winner?.shows) || !Array.isArray(loser?.shows)) return
                                const existingIds = new Set(winner.shows.map((s: any) => s?.id).filter(Boolean))
                                for (const s of loser.shows) {
                                    if (s?.id && !existingIds.has(s.id)) winner.shows.push(s)
                                }
                            }

                            if (result.action === "delete") delete localData[type][key]
                            else if (result.action === "create" || result.action === "download") {
                                const merged = clone(value)
                                mergeProjectShows(merged, localData[type][key])
                                localData[type][key] = merged
                            } else if (result.action === "upload" && localData[type][key]) {
                                mergeProjectShows(localData[type][key], value)
                                if ((value.modified || 0) === (localData[type][key].modified || 0) && JSON.stringify(localData[type][key]) !== JSON.stringify(value)) {
                                    // Bump modified timestamp on a tie so the other device downloads this change instead of reverting it
                                    localData[type][key].modified = Math.max(Date.now(), (value.modified || 0) + 1)
                                }
                            }
                        })
                    )

                    // check any local instance not in cloud
                    const localKeys = getLocalOnlyKeys(object, localData[type])
                    for (const key of localKeys) {
                        const result = checkLocalEntry(id, type + "." + key)

                        if (result.action === "delete") delete localData[type][key]
                    }
                })
            )
        } else if (id === "SYNCED_SETTINGS") {
            // Merge item-collections per-item via ledger: additions/deletions never overwrite the other
            // device's items (see #3335). Items present on both sides have no per-item "modified" to compare,
            // so conflicts fall back to whichever whole settings file is newer (see #3772).
            const cloudFileIsNewer = isNewDevice || (await isCloudNewerThanFile(localStore.path, modifiedDates[file.name]))
            for (const type of new Set([...Object.keys(cloudFileData), ...Object.keys(localData)])) {
                const object = cloudFileData[type]
                const isCollection = SYNCED_SETTINGS_COLLECTIONS.includes(type)
                if (!isCollection) {
                    // atomic setting (e.g. drawSettings): keep newest-file-wins
                    if (cloudFileIsNewer && type in cloudFileData) localData[type] = object
                    else if (!cloudFileIsNewer && JSON.stringify(localData[type]) !== JSON.stringify(object)) localMergedIn = true
                    continue
                }

                if (!localData[type] || typeof localData[type] !== "object") localData[type] = {}
                localData[type] = ledger.mergeCollection(id, type, object || {}, localData[type], cloudFileIsNewer)
            }
        } else {
            // merge individual objects
            await asyncPool(50, Object.entries<{ [key: string]: any; modified?: number }>(cloudFileData), async ([key, value]) => {
                const getLocalData = () => localData[key]

                const result = await checkCloudEntry(id, key, value, getLocalData)

                if (result.action === "delete") delete localData[key]
                else if (result.action === "create" || result.action === "download") localData[key] = value
            })

            // check any local instance not in cloud
            const localKeys = getLocalOnlyKeys(cloudFileData, localData)
            for (const key of localKeys) {
                const result = checkLocalEntry(id, key)

                if (result.action === "delete") delete localData[key]
            }
        }

        // any local changes
        const hasNoChange = JSON.stringify(localData) === JSON.stringify(localStore.store) // checkIfMatching()
        if (hasNoChange) return

        // changedFiles.push(id)
        await safeStoreSet(localStore, localData, id)
        sendMain(Main[id], localData) // send to frontend
    })

    // check any local instance not in cloud
    async function reconcileLocalFiles(folder: string, cloudNames: string[], downloadedFiles: Set<string>, changeId: ChangeId) {
        const localNames = await readFolderAsync(folder)
        const localNamesSet = new Set(localNames)
        const cloudNamesLower = new Map(cloudNames.map((n) => [n.toLowerCase(), n]))

        for (const fileName of getLocalOnlyKeys(cloudNames, localNames)) {
            const localPath = path.join(folder, fileName)

            const cloudName = cloudNamesLower.get(fileName.toLowerCase())
            if (cloudName && !localNamesSet.has(cloudName)) {
                // Case-only rename on a case-insensitive filesystem: match cloud casing if downloaded, otherwise keep local
                if (downloadedFiles.has(cloudName)) await fs.promises.rename(localPath, path.join(folder, cloudName))
                continue
            }

            const result = checkLocalEntry(changeId, fileName)
            if (result.action === "delete") deleteFile(localPath)
        }
    }

    if (showsFound) {
        // Remove local-only show files whose ID duplicates a newly downloaded show (e.g. rename in read_only mode)
        if (downloadedShowIds.length) {
            const downloadedIdSet = new Set(downloadedShowIds)
            const cloudNameLowerSet = new Set(cloudShowNames.map((n) => n.toLowerCase()))
            const localShowNames = await readFolderAsync(showsFolder)
            for (const fileName of localShowNames) {
                if (cloudNameLowerSet.has(fileName.toLowerCase()) || !fileName.toLowerCase().endsWith(".show")) continue
                const localPath = path.join(showsFolder, fileName)
                const localParsed = safeParseJSON(await readFileAsync(localPath))
                if (Array.isArray(localParsed) && downloadedIdSet.has(localParsed[0])) {
                    deleteFile(localPath)
                }
            }
        }

        await reconcileLocalFiles(showsFolder, cloudShowNames, downloadedShowFiles, "SHOWS_CONTENT")

        // send to frontend
        loadShows(false, replacedShows)
        if (_store.SHOWS) sendMain(Main.SHOWS, _store.SHOWS.store)
    }

    await reconcileLocalFiles(biblesFolder, cloudBibleNames, downloadedBibleFiles, "BIBLES")

    if (readOnly || (!localMergedIn && !ledger.localMergedIn)) {
        // store the last modified cloud time, to prevent overwriting cloud data with old local data
        if (guardCloudModifiedAt > 0) {
            const syncCache = getStore("CACHE_SYNC") || {}
            if (!syncCache.cloudMergeGuard) syncCache.cloudMergeGuard = {}
            const guardKey = getMergeGuardKey(data)
            syncCache.cloudMergeGuard[guardKey] = guardCloudModifiedAt
            if (_store.CACHE_SYNC) await safeStoreSet(_store.CACHE_SYNC, syncCache, "CACHE_SYNC")
        }

        return await finish()
    }

    const uploadResult = await uploadLocalData()

    const willRunBackup = !DEBUG_MODE && !process.env.VITEST
    if (willRunBackup) {
        // silently backup in the background, this is skipped when the program is being closed
        setTimeout(async () => {
            try {
                await uploadBackupData()
            } catch (err) {
                console.error("Backup sync error:", err)
            } finally {
                await deleteFolderAsync(EXTRACT_LOCATION)
                console.log("Backup sync completed!")
            }
        }, 1000)
    }

    return await finish(uploadResult.success, uploadResult.error, willRunBackup)

    async function uploadLocalData(): Promise<{ success: boolean; error?: string }> {
        let success = false
        let reason = ""
        try {
            const zipPath = await compressUserData()
            if (!zipPath) {
                reason = "Failed to compress data"
            } else {
                success = await provider!.uploadData(data.teamId, zipPath)
                if (!success && "lastUploadError" in provider! && provider.lastUploadError) reason = provider.lastUploadError
            }
        } catch (err: any) {
            console.error("Could not upload data to cloud:", err)
            reason = err?.message || ""
        }

        if (!success) {
            const detail = reason ? ` (${reason})` : ""
            return { success, error: `Could not upload your data to the cloud${detail}. Please try again.` }
        }
        return { success }
    }

    // if cloud backup is non existent or older than a week
    async function uploadBackupData() {
        try {
            console.log("Syncing backup data")
            // only check the date (0 if no cloud backup exists), no need to download it
            const backupModified = await provider!.getBackupModified(data.churchId, data.teamId)

            const oneWeek = ONE_HOUR * 24 * 7
            const now = Date.now()

            // return if cloud backup is less than a week old
            if (now - backupModified < oneWeek) return false

            return await upload()

            async function upload() {
                const cloudZipsPath = getDataFolderPath("cloud")
                const zipFiles = await getFilesSortedByDate(cloudZipsPath)

                // find the newest local zip that is at least a week old
                const newestWeekOldZip = zipFiles.find((file) => now - file.ctime >= oneWeek)

                // upload the newest week old zip, or the second newest zip, or the current zip
                const backupZipPath = newestWeekOldZip?.path || zipFiles[1]?.path || zipFiles[0]?.path
                if (!backupZipPath) return false

                return await provider!.uploadBackup(data.teamId, backupZipPath)
            }
        } catch (err) {
            console.error("Error in uploadBackupData:", err)
            return false
        }
    }

    async function finish(success = true, error?: string, skipCleanup = false) {
        if (!DEBUG_MODE && !skipCleanup) await deleteFolderAsync(EXTRACT_LOCATION)
        console.log("Sync completed!")
        isNewDevice = false
        return { success, error, changedFiles, downloadedShowIds, replacedShows }
    }
}

export async function restoreCloudBackup(data: { id: SyncProviderId; churchId: string; teamId: string }) {
    const provider = getManager[data.id]()
    if (!provider) return { success: false, error: "Sync provider not available" }

    const restorePath = path.join(EXTRACT_LOCATION, "restore")
    const extractPath = path.join(restorePath, "extracted")

    // clear any uncleared previous data
    if (await doesPathExistAsync(restorePath)) await deleteFolderAsync(restorePath)

    try {
        createFolder(restorePath)

        const backupPath = await provider.getBackup(data.churchId, data.teamId, restorePath)
        if (!backupPath) return { success: false, error: "No cloud backup found" }

        createFolder(extractPath)
        await decompressZipStream(backupPath, true, {
            getOutputPath: (fileName: string) => path.join(extractPath, fileName)
        })

        await restoreFiles({ path: extractPath })
        return { success: true }
    } catch (err) {
        console.error("Could not restore cloud backup:", err)
        return { success: false, error: "Failed to restore cloud backup" }
    } finally {
        if (await doesPathExistAsync(restorePath)) await deleteFolderAsync(restorePath)
    }
}

async function isCloudNewerThanFile(localFilePath: string, cloudDate: Date): Promise<boolean> {
    const localStats = await getFileStatsAsync(localFilePath)
    if (!cloudDate) return false
    if (!localStats) return true

    return cloudDate.getTime() > localStats.mtime.getTime()
}

// Tracks the real last-edit time per full-file store, bumped only by genuine edits (save.ts).
export async function setLocalFileModified(id: string, timestamp: number) {
    const syncCache = getStore("CACHE_SYNC") || {}
    if (!syncCache.fileModified) syncCache.fileModified = {}
    if ((syncCache.fileModified[id] || 0) >= timestamp) return
    syncCache.fileModified[id] = timestamp
    if (_store.CACHE_SYNC) await safeStoreSet(_store.CACHE_SYNC, syncCache, "CACHE_SYNC")
}

// Clears tracked edit time for stores without tracked timestamps to prevent stale survival.
async function clearLocalFileModified(id: string) {
    const syncCache = getStore("CACHE_SYNC") || {}
    if (!syncCache.fileModified?.[id]) return
    delete syncCache.fileModified[id]
    if (_store.CACHE_SYNC) await safeStoreSet(_store.CACHE_SYNC, syncCache, "CACHE_SYNC")
}

function getLocalOnlyKeys(cloudKeys: any, localKeys: any): string[] {
    const cloud = Array.isArray(cloudKeys) ? cloudKeys : Object.keys(cloudKeys || {})
    const local = Array.isArray(localKeys) ? localKeys : Object.keys(localKeys || {})
    return local.filter((key) => !cloud.includes(key))
}

// WRITE USER DATA

async function compressUserData(): Promise<string | null> {
    const backupResult = await startBackup({ isCloudSync: true })
    if (!backupResult?.entries?.length) return null

    const files = backupResult.entries

    // changes.json
    files.push({ name: changes_name, content: JSON.stringify(getLatestChanges()) })

    const outputFolderPath = getDataFolderPath("cloud")
    const zipName = `${getTimePointString()}.zip`
    const zipPath = path.join(outputFolderPath, zipName)

    try {
        await compressToZip(files, zipPath)
    } catch (err) {
        console.error("Could not compress user data for cloud sync:", err)
        return null
    }

    if (!(await verifyZip(zipPath))) {
        console.error("Compressed cloud sync zip failed verification:", zipPath)
        deleteFile(zipPath)
        return null
    }

    await deleteUnusedZips(outputFolderPath, zipPath)

    return zipPath
}

async function getFilesSortedByDate(folderPath: string) {
    const currentFiles = await readFolderAsync(folderPath)

    const zipFiles: { path: string; ctime: number }[] = []
    await asyncPool(50, currentFiles, async (file) => {
        const filePath = path.join(folderPath, file)
        const stats = await getFileStatsAsync(filePath)
        zipFiles.push({ path: filePath, ctime: stats ? stats.ctime.getTime() : 0 })
    })

    // sort by date created
    return zipFiles.sort((a, b) => b.ctime - a.ctime)
}

// delete any existing zips that are less than an hour old
// or any more than two weeks old, but keep the two newest zips
const ONE_HOUR = 1000 * 60 * 60
async function deleteUnusedZips(folderPath: string, excludeZip: string) {
    const zipFiles = (await getFilesSortedByDate(folderPath)).filter((a) => a.path !== excludeZip)

    const now = Date.now()
    for (let i = 0; i < zipFiles.length; i++) {
        const file = zipFiles[i]
        const age = now - file.ctime

        // keep two newest regardless
        if (i < 2) continue

        // delete if more than two weeks old
        if (age > ONE_HOUR * 24 * 14) {
            deleteFile(file.path)
        }
    }
}

async function checkCloudEntry(id: ChangeId, key: string, cloudData: any, getLocalData: () => Promise<any> | any, isCloudNewer?: () => Promise<boolean>) {
    const cloudModTime = getModifiedDate(cloudData)

    const localValue = await getLocalData()

    // exists only in cloud → the ledger decides (create / skip)
    if (!localValue) return ledger.resolveCloudEntry(id, key, false, false, cloudModTime)

    // exists both locally and in cloud → resolve the tie by modified time (newest wins) and let the
    // ledger apply it — it still forces delete/skip first if the item is marked deleted/created.
    const localModTime = getModifiedDate(localValue)

    // new devices will download from cloud if existing
    const cloudIsNewer = isNewDevice || (isCloudNewer ? await isCloudNewer() : cloudModTime > localModTime)
    return ledger.resolveCloudEntry(id, key, true, cloudIsNewer)

    function getModifiedDate(data: any): number {
        if (!data) return 0
        // shows
        if (data.timestamps?.modified) return data.timestamps.modified
        if (data.timestamps?.created) return data.timestamps.created
        // everything else
        return data.modified || 0
    }
}

// exists only locally → the ledger decides (upload / delete / revive)
function checkLocalEntry(id: ChangeId, key: string) {
    return ledger.resolveLocalEntry(id, key)
}

function safeParseJSON(text: string) {
    try {
        return text ? JSON.parse(text) : null
    } catch {
        return null
    }
}

// SYNC LOGIC
// if not found locally, and marked as "deleted" in cloud: skip
// if not found locally, and marked as "created" in cloud: download
// if not found locally, but not marked in cloud: mark as "deleted"
// if found locally only, and not marked in cloud: mark as "created"
// if found locally, but marked as "deleted" in cloud: delete locally
// if found locally and in cloud: use newest version
// if marked as deleted locally in cloud, but exists locally: unmark as deleted and mark as created

const changes_name = "changes.json"
const version = "0.1.1"
const DEFAULT_CHANGES: Changes = { version, devices: [], modified: {}, deleted: {}, created: {}, fileModified: {} }
let CHANGES: Changes = clone(DEFAULT_CHANGES)
let cloudChanges: Changes | null = null
let isNewDevice = false

// the per-item created/deleted ledger lives in the pure, unit-tested SyncLedger module (syncLedger.ts).
// it's rebuilt once per sync run (see syncData), so checkCloudEntry/checkLocalEntry delegate to it.
let ledger = new SyncLedger({ changes: CHANGES, deviceId: "" })

type ChangeId = keyof typeof _store | "SHOWS_CONTENT" | "BIBLES"

// keep track of last changed time so we can know which devices to ignore eventually
function getLatestChanges() {
    const deviceId = getDeviceId()

    if (!CHANGES.devices) CHANGES.devices = []
    if (!CHANGES.devices.includes(deviceId)) CHANGES.devices.push(deviceId)

    if (!CHANGES.modified) CHANGES.modified = {}
    CHANGES.modified[deviceId] = Date.now()
    return CHANGES
}

let _deviceId = ""
function getDeviceId() {
    if (!_deviceId) _deviceId = getMachineId()
    return _deviceId
}

export function markAsNewSync() {
    isNewDevice = true
}

// remove deleted/created when it's connected again after being disconnected
function removeDeviceRecords() {
    const deviceId = getDeviceId()

    Object.values(CHANGES.deleted || {}).forEach((deviceIds) => {
        const index = deviceIds.indexOf(deviceId)
        if (index !== -1) deviceIds.splice(index, 1)
    })

    Object.values(CHANGES.created || {}).forEach((deviceIds) => {
        const index = deviceIds.indexOf(deviceId)
        if (index !== -1) deviceIds.splice(index, 1)
    })
}

// For testing
export function resetSyncManagerModule() {
    _deviceId = ""
    CHANGES = clone(DEFAULT_CHANGES)
    cloudChanges = null
    isNewDevice = false
}
