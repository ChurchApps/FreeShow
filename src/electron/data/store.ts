// ----- FreeShow -----
// Get all user configs
// https://www.npmjs.com/package/electron-store

import Store from "electron-store"
import { mkdirSync, statSync } from "fs"
import { readdir, unlink } from "fs/promises"
import path from "path"
import type { Event } from "../../types/Calendar"
import type { History } from "../../types/History"
import { Main } from "../../types/IPC/Main"
import { ToMain } from "../../types/IPC/ToMain"
import type { Config, ErrorLog, Media } from "../../types/Main"
import type { Themes } from "../../types/Settings"
import type { Overlays, Templates, TrimmedShows } from "../../types/Show"
import type { StageLayouts } from "../../types/Stage"
import type { ContentProviderId } from "../contentProviders/base/types"
import { sendMain, sendToMain } from "../IPC/main"
import { dataFolderNames, deleteFile, doesPathExist, getDataFolderPath, getDataFolderRoot, getDefaultDataFolderRoot, getMediaFolderPath, isWritable, moveFileAsync, readFile, readFolder, specialCaseFixer } from "../utils/files"
import { clone, wait } from "../utils/helpers"
import "./contentProviders"
import { defaultConfig, defaultSettings, defaultSyncedSettings } from "./defaults"

// NOTE: defaults will always replace the keys with any in the default when they are removed

// throwaway test path for Playwright tests
const mockStorePath = process.env.FS_MOCK_STORE_PATH

export const config = new Store<Config>({ defaults: defaultConfig, cwd: mockStorePath })

export const storeFilesData = {
    SHOWS: { fileName: "shows", portable: false, defaults: {} as TrimmedShows, minify: true }, // cache
    SETTINGS: { fileName: "settings", portable: false, defaults: clone(defaultSettings) },

    // PORTABLE
    SYNCED_SETTINGS: { fileName: "settings_synced", portable: true, defaults: clone(defaultSyncedSettings) },
    THEMES: { fileName: "themes", portable: true, defaults: {} as { [key: string]: Themes } },
    PROJECTS: { fileName: "projects", portable: true, defaults: { projects: {}, folders: {}, projectTemplates: {} } },
    STAGE: { fileName: "stage", portable: true, defaults: {} as StageLayouts },
    OVERLAYS: { fileName: "overlays", portable: true, defaults: {} as Overlays },
    TEMPLATES: { fileName: "templates", portable: true, defaults: {} as Templates },
    EVENTS: { fileName: "events", portable: true, defaults: {} as { [key: string]: Event } },

    HISTORY: { fileName: "history", portable: false, defaults: {} as { undo: History[]; redo: History[] }, minify: true },
    MEDIA: { fileName: "media", portable: false, defaults: {} as Media, minify: true },

    CACHE: { fileName: "cache", portable: false, defaults: {} as any, minify: true },
    CACHE_SYNC: { fileName: "cache_sync", portable: false, defaults: {} as any, minify: true },
    USAGE: { fileName: "usage", portable: false, defaults: {} as { all: any[] }, minify: true },
    ERROR_LOG: { fileName: "error_log", portable: false, defaults: {} as { renderer?: ErrorLog[]; main?: ErrorLog[]; request?: ErrorLog[] } },

    DRIVE_API_KEY: { fileName: "DRIVE_API_KEY", portable: false, defaults: {} as any },
    ACCESS: { fileName: "ACCESS", portable: false, defaults: { contentProviders: {} as { [key in ContentProviderId]?: any }, secrets: {} as { [key: string]: any } } }
}

export const appDataPath = path.dirname(config.path)

export async function setupStores() {
    const oldLocation = await migrateConfig()

    pruneLargeHistory(appDataPath)

    createStores(oldLocation, true)

    cleanupStaleTempFiles(appDataPath)
    cleanupStaleTempFiles(getDataFolderPath("userData"))

    specialCaseFixer()
}

// delete history file if it exceeds 30 MB
function pruneLargeHistory(dataPath: string) {
    const filePath = path.join(dataPath, "history.json")
    if (!doesPathExist(filePath)) return
    try {
        const MAX_BYTES = 30 * 1024 * 1024 // 30 MB
        if (statSync(filePath).size > MAX_BYTES) {
            if (deleteFile(filePath)) console.info("DELETED history.json file as it exceeded 30 MB!")
        }
    } catch (err) {
        console.error("Failed to check history.json size:", err)
    }
}

// clean up stale .json.tmp-* files, potential leftovers from force closes, which can cause permission hiccups
async function cleanupStaleTempFiles(dataPath: string) {
    if (!doesPathExist(dataPath)) return
    try {
        const files = await readdir(dataPath)
        await Promise.all(files.filter((file) => file.includes(".json.tmp-")).map((file) => unlink(path.join(dataPath, file)).catch(() => {})))
    } catch (err) {
        console.error("Failed to clean up stale temp files in: " + dataPath, err)
    }
}

function safeCreateStore(storeConfig: { name: string; defaults: any; cwd?: string; serialize?: (v: any) => string; accessPropertiesByDotNotation: boolean }): Store<any> {
    try {
        return new Store(storeConfig)
    } catch (err) {
        if (err instanceof SyntaxError) {
            const targetDir = storeConfig.cwd || appDataPath
            const filePath = path.join(targetDir, storeConfig.name + ".json")
            console.error("Could not read the " + storeConfig.name + ".json settings file, probably wrong JSON format!", err)
            deleteFile(filePath)
            return new Store(storeConfig)
        }
        throw err
    }
}

export const _store: { [key in keyof typeof storeFilesData]?: Store<any> } = {}

export function createStores(previousLocation?: string | null, setup = false) {
    const configFolderPath = getWritableConfigPath(previousLocation)
    if (!configFolderPath) return
    if (previousLocation === configFolderPath) previousLocation = ""

    Object.entries(storeFilesData).forEach(([key, data]) => {
        const createStoreConfig = (useCwd: boolean) => ({
            name: data.fileName,
            defaults: data.defaults,
            cwd: mockStorePath ?? (useCwd && data.portable ? configFolderPath : undefined),
            serialize: (data as any).minify ? (v: any) => JSON.stringify(v) : undefined,
            accessPropertiesByDotNotation: key === "MEDIA" ? false : true
        })

        try {
            _store[key as keyof typeof storeFilesData] = safeCreateStore(createStoreConfig(true))

            // move user data files to data/Config folder if not already
            if (previousLocation && data.portable) moveStore(key as keyof typeof storeFilesData, previousLocation, setup)
        } catch (err) {
            console.error(`Failed to create store for ${key} with cwd:`, err)

            // try again at app data location
            try {
                _store[key as keyof typeof storeFilesData] = safeCreateStore(createStoreConfig(false))
                console.log(`Created store for ${key} without custom cwd`)
            } catch (fallbackErr) {
                console.error(`Failed to create store for ${key} even without cwd:`, fallbackErr)
            }
        }
    })
}

function getWritableConfigPath(previousLocation?: string | null): string | null {
    const downloadsPath = getMediaFolderPath("downloads")
    const downloadsDataPath = downloadsPath ? path.join(downloadsPath, "FreeShow") : ""

    const candidates = [getDataFolderRoot(), previousLocation || getDefaultDataFolderRoot(), downloadsDataPath, appDataPath].filter((p): p is string => !!p)
    const uniqueCandidates = [...new Set(candidates)]

    for (let i = 0; i < uniqueCandidates.length; i++) {
        const targetDataPath = uniqueCandidates[i]
        const configFolderPath = path.join(targetDataPath, dataFolderNames.userData)

        if (ensureWritableFolder(configFolderPath)) {
            if (i > 0) {
                config.set("dataPath", targetDataPath)
                sendMain(Main.DATA_PATH, targetDataPath)
                sendToMain(ToMain.ALERT, `Could not access data folder. Data location changed to: ${targetDataPath}`)
            }
            return configFolderPath
        }
    }

    console.error("Could not get a writable data folder")
    sendToMain(ToMain.ALERT, "Error: No permission to create data folder! Check permissions or try installing as administrator.")
    return null
}

function ensureWritableFolder(folderPath: string): boolean {
    if (!folderPath) return false
    try {
        if (!doesPathExist(folderPath)) {
            mkdirSync(folderPath, { recursive: true })
        }
        return isWritable(folderPath)
    } catch (err) {
        return false
    }
}

// ----- SET STORE -----

// store file, retry if failed
export async function safeStoreSet(store: any, newData: any, key: string): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            store.store = newData
            await wait(100)
            return
        } catch (err: any) {
            const isLastAttempt = attempt === 2
            // Windows permission error, likely due to permission set to read-only
            if ((err?.code === "EPERM" || err?.message?.includes("EPERM")) && !isLastAttempt) {
                await wait(200 * Math.pow(2, attempt))
            } else {
                console.error(`Failed to save ${key}:`, err)
                sendToMain(ToMain.ALERT, `Failed to save ${key}. Please check file permissions or try running as administrator.`)
                return
            }
        }
    }
}

// ----- GET STORE -----

export function getStore(id: "config"): Config
export function getStore<T extends keyof typeof storeFilesData>(id: T): (typeof storeFilesData)[T]["defaults"]
export function getStore<T extends keyof typeof storeFilesData | "config">(id: T) {
    if (id === "config") return config.store

    const storeId = id as keyof typeof storeFilesData
    if (!_store[storeId]) {
        console.warn(`Store with key "${id}" does not exist, returning defaults.`)
        return storeFilesData[storeId].defaults
    }

    try {
        return _store[storeId]!.store
    } catch (err) {
        console.error(`Could not get store data for ${id}:`, err)
        return storeFilesData[storeId].defaults
    }
}

// GET STORE VALUE (used in special cases - currently only some "config" keys)
export function getStoreValue(data: { file: "config" | keyof typeof _store; key: string }) {
    const store = data.file === "config" ? config : _store[data.file]
    return (store as any).get(data.key) ?? null
}
// SET STORE VALUE (used in special cases - currently only some "config" keys)
export function setStoreValue(data: { file: "config" | keyof typeof _store; key: string; value: any }) {
    const store = data.file === "config" ? config : _store[data.file]
    store?.set(data.key, data.value)
}

export function setStore(store: Store<any> | undefined, newData: any) {
    try {
        if (store) store.store = newData
    } catch (err) {
        console.warn("Failed to write store:", err)
    }
}

/// MIGRATE

function moveStore(key: keyof typeof storeFilesData, previousLocation: string, setup = false) {
    const store = _store[key]
    if (!store) return

    if (!setup) {
        // don't override if existing
        const filePathNew = path.join(getDataFolderPath("userData"), storeFilesData[key].fileName + ".json")
        if (doesPathExist(filePathNew)) {
            // send new data to main
            sendMain((Main as any)[key], getStore(key))
            return
        }
    }

    const filePathOld = path.join(previousLocation, storeFilesData[key].fileName + ".json")

    if (!doesPathExist(filePathOld)) return

    const fileData = readFile(filePathOld)
    if (!fileData) return

    try {
        store.store = JSON.parse(fileData)
        console.info(`Moved ${storeFilesData[key].fileName}.json to data folder`)
    } catch (err) {
        console.error("Could not read the " + filePathOld + ".json settings file, probably wrong JSON format!", err)
        // auto delete files that can't be parsed!
        deleteFile(filePathOld)
    }

    // deleteFile(filePathOld) // keep old file for now
}

// move pre 1.5.3 data path & config
export async function migrateConfig() {
    const configDataPath = config.get("dataPath")
    if (configDataPath) return null // already set

    // read settings.json at appDataPath
    const settings = JSON.parse(readFile(path.join(appDataPath, "settings.json")) || "{}")
    const dataPath = settings.dataPath || getDefaultDataFolderRoot()
    const showsPath = settings.showsPath

    // setStoreValue({ file: "config", key: "dataPath", value: dataPath })
    config.set("dataPath", dataPath)

    // move shows content to data/Shows if not already
    if (showsPath && (!showsPath.includes(dataPath) || !showsPath.includes("Shows"))) {
        await moveShowsToDataFolder(showsPath)
    }

    const useDataPath = !!settings.special?.customUserDataLocation
    const userDataPath = path.join(dataPath, dataFolderNames.userData, "settings_synced.json")
    const noConfig = !useDataPath || !doesPathExist(userDataPath)

    return noConfig ? appDataPath : null
}

async function moveShowsToDataFolder(oldShowsPath: string) {
    if (!doesPathExist(oldShowsPath)) return

    console.log("Moving shows to data location")

    const files = readFolder(oldShowsPath)
    const showsFolderPath = getDataFolderPath("shows")

    await Promise.all(
        files.map(async (file) => {
            if (!file.endsWith(".show")) return

            const oldPath = path.join(oldShowsPath, file)
            const newPath = path.join(showsFolderPath, file)

            try {
                await moveFileAsync(oldPath, newPath)
            } catch (err) {
                console.error("Could not move show file to new data folder:", err)
            }
        })
    )
}
