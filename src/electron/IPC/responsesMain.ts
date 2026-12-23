import * as Sentry from "@sentry/electron/main"
import type { BrowserWindow, DesktopCapturerSource } from "electron"
import { app, desktopCapturer, screen, shell, systemPreferences } from "electron"
import fs from "fs"
import os from "os"
import path from "path"
import { getMainWindow, isProd, mainWindow, maximizeMain, setGlobalMenu } from ".."
import type { MainResponses } from "../../types/IPC/Main"
import { Main } from "../../types/IPC/Main"
import { ToMain } from "../../types/IPC/ToMain"
import type { ErrorLog, LyricSearchResult, OS } from "../../types/Main"
import { completeLLM, fetchProviderModels } from "../ai/llm/llmProviders"
import { setAiKey } from "../ai/setup/aiKeys"
import { aiHandleLocalSetup, LocalModelManager } from "../ai/setup/LocalModelManager"
import { isNativeWayland } from "../utils/gpu"
import { aiGetModelStatus } from "../ai/setup/status"
import { SpeechToText } from "../ai/stt/SpeechToTextManager"
import { getAudioMetadata } from "../audio/audio"
import { openNowPlaying, setPlayingState, unsetPlayingAudio } from "../audio/nowPlaying"
import { CaptureHelper } from "../capture/CaptureHelper"
import { getS3PublicConfig, setS3Config } from "../cloud/S3SyncManager"
import { canSync, getSyncTeams, hasTeamData, markAsNewSync, restoreCloudBackup, syncData } from "../cloud/syncManager"
import { ChurchAppsChat } from "../contentProviders/churchApps/ChurchAppsChat"
import { ContentProviderRegistry } from "../contentProviders/ContentProviderRegistry"
import { deleteBackup, getBackups, restoreFiles } from "../data/backup"
import { getLocalIPs } from "../data/bonjour"
import { checkIfMediaDownloaded, downloadLessonsMedia, downloadMedia } from "../data/downloadMedia"
import { save } from "../data/save"
import { getImageColor, getStarterBackgrounds } from "../data/starterBackgrounds"
import { _store, appDataPath, config, createStores, getStore, getStoreValue, setStoreValue } from "../data/store"
import { captureSlide, doesMediaExist, getThumbnail, getThumbnailFolderPath, pdfToImage, saveImage } from "../data/thumbnails"
import { OutputHelper } from "../output/OutputHelper"
import { pptToPdf } from "../output/ppt/pptToPdf"
import { setWebsiteCapture } from "../output/websiteCapture"
import { detectEncoders, setRtmpEncoderSetting } from "../streaming/encoderDetection"
import { downloadFfmpeg, resolveFfmpegPath } from "../streaming/ffmpegManager"
import { apiReturnData, emitChatMessage, emitChatResponse, emitOSC, startWebSocketAndRest, stopApiListener } from "../utils/api"
import { closeMain } from "../utils/close"
import { addToMediaFolder, bundleMediaFiles, createFolder, getDataFolderPath, getDataFolderRoot, getFileInfo, getMediaCodec, getMediaSyncFolderPath, getMediaTracks, getPaths, getSimularPaths, loadFile, loadShowsAsync, locateMediaFile, openInSystem, readExifData, readFile, readFolder, readFolderContent, selectFiles, selectFilesDialog, selectFolder, setMediaSyncFolderPath, writeFile } from "../utils/files"
import { listGraphicsDevices } from "../utils/gpu"
import { getPerformanceMetrics } from "../utils/performance"
import { getMachineId } from "../utils/helpers"
import { LyricSearch } from "../utils/LyricSearch"
import { convertChinese } from "../utils/chineseConvert"
import { deleteShows, deleteShowsNotIndexed, getAllShows, getEmptyShows, refreshAllShows } from "../utils/shows"
import { correctSpelling } from "../utils/spellcheck"
import checkForUpdates from "../utils/updater"
import { sendToMain } from "./main"

const lazy = {
    presentation: () => require("../output/ppt/presentation") as typeof import("../output/ppt/presentation"),
    servers: () => require("../servers") as typeof import("../servers"),
    midi: () => require("../utils/midi") as typeof import("../utils/midi"),
    hid: () => require("../utils/hid") as typeof import("../utils/hid"),
    timecode: () => require("../timecode/timecode") as typeof import("../timecode/timecode"),
    spotify: () => require("../utils/spotify") as typeof import("../utils/spotify"),
    importer: () => require("../data/import") as typeof import("../data/import")
}

// no need to await Promise returns here
export const mainResponses: MainResponses = {
    // DEV
    [Main.LOG]: (data) => console.info(data),
    [Main.IS_DEV]: () => !isProd,
    [Main.GET_CACHE_PATH]: () => getThumbnailFolderPath(),
    // APP
    [Main.VERSION]: () => getVersion(),
    [Main.GET_OS]: () => getOS(),
    [Main.DEVICE_ID]: () => getMachineId(),
    [Main.GET_DEVICE_NAME]: () => getDeviceName(),
    [Main.IP]: () => getLocalIPs(),
    [Main.CHECK_RAM_USAGE]: () => checkRamUsage(),
    // STORES
    [Main.SETTINGS]: () => getStore("SETTINGS"),
    [Main.SYNCED_SETTINGS]: () => getStore("SYNCED_SETTINGS"),
    [Main.STAGE]: () => getStore("STAGE"),
    [Main.PROJECTS]: () => getStore("PROJECTS"),
    [Main.OVERLAYS]: () => getStore("OVERLAYS"),
    [Main.TEMPLATES]: () => getStore("TEMPLATES"),
    [Main.EVENTS]: () => getStore("EVENTS"),
    [Main.MEDIA]: () => getStore("MEDIA"),
    [Main.THEMES]: () => getStore("THEMES"),
    [Main.DRIVE_API_KEY]: () => getStore("DRIVE_API_KEY"),
    [Main.HISTORY]: () => getStore("HISTORY"),
    [Main.USAGE]: () => getStore("USAGE"),
    [Main.CACHE]: () => getStore("CACHE"),
    // WINDOW
    [Main.CLOSE]: () => closeMain(),
    [Main.MAXIMIZE]: () => maximizeMain(),
    [Main.MAXIMIZED]: () => !!getMainWindow()?.isMaximized(),
    [Main.MINIMIZE]: () => getMainWindow()?.minimize(),
    [Main.FULLSCREEN]: () => getMainWindow()?.setFullScreen(!getMainWindow()?.isFullScreen()),
    [Main.SPELLCHECK]: (a) => correctSpelling(a),
    /// //////////////////////
    [Main.GET_CONFIG_DATA]: (data) => config.get(data.key) ?? "",
    [Main.SAVE]: (a) => save(a),
    [Main.BACKUPS]: () => getBackups(),
    [Main.DELETE_BACKUP]: (data) => deleteBackup(data),
    [Main.IMPORT]: (data) => startImport(data),
    [Main.IMPORT_FILES]: (data) => importFiles(data),
    [Main.BIBLE]: (data) => loadScripture(data),
    [Main.SHOW]: (data) => loadShow(data),
    // MAIN
    [Main.SHOWS]: (() => loadShowsAsync()) as any,
    [Main.AUTO_UPDATE]: () => checkForUpdates(),
    [Main.URL]: (data) => openURL(data),
    [Main.LANGUAGE]: (data) => setGlobalMenu(data.strings),
    [Main.GET_PATHS]: () => getPaths(),
    [Main.DATA_PATH]: () => getDataFolderRoot(),
    [Main.UPDATE_DATA_PATH]: (data) => {
        config.set("dataPath", data.newPath)
        createStores(data.oldPath)
    },
    [Main.LOG_ERROR]: (data) => logError(data),
    [Main.OPEN_LOG]: () => openInSystem(_store.ERROR_LOG?.path || ""),
    [Main.OPEN_CACHE]: () => openInSystem(getThumbnailFolderPath(), true),
    [Main.OPEN_APPDATA]: () => openInSystem(appDataPath, true),
    [Main.OPEN_FOLDER_PATH]: (folderPath) => openInSystem(folderPath, true),
    [Main.OPEN_NOW_PLAYING]: () => openNowPlaying(),
    [Main.GET_STORE_VALUE]: (data) => getStoreValue(data),
    [Main.SET_STORE_VALUE]: (data) => setStoreValue(data),
    // SHOWS
    [Main.DELETE_SHOWS]: (data) => deleteShows(data),
    [Main.DELETE_SHOWS_NI]: (data) => deleteShowsNotIndexed(data),
    [Main.REFRESH_SHOWS]: () => refreshAllShows(),
    [Main.GET_EMPTY_SHOWS]: (data) => getEmptyShows(data),
    [Main.FULL_SHOWS_LIST]: () => getAllShows(),
    // OUTPUT
    [Main.GET_SCREENS]: () => getScreens(),
    [Main.GET_WINDOWS]: () => getScreens("window"),
    [Main.GET_DISPLAYS]: () => screen.getAllDisplays(),
    [Main.GET_GRAPHICS_DEVICES]: async () => await listGraphicsDevices(),
    [Main.GET_PERFORMANCE_METRICS]: () => getPerformanceMetrics(),
    [Main.OUTPUT]: (_, e) => (e.sender.id === getMainWindow()?.webContents.id ? "false" : "true"),
    // MEDIA
    [Main.DOES_MEDIA_EXIST]: (data) => doesMediaExist(data),
    [Main.GET_THUMBNAIL]: async (data) => await getThumbnail(data),
    [Main.SAVE_IMAGE]: (data) => saveImage(data),
    [Main.PDF_TO_IMAGE]: (data) => pdfToImage(data),
    [Main.READ_EXIF]: (data) => readExifData(data),
    [Main.MEDIA_CODEC]: (data) => getMediaCodec(data),
    [Main.MEDIA_TRACKS]: (data) => getMediaTracks(data),
    [Main.WEBSITE_CAPTURE]: (data) => setWebsiteCapture(data),
    [Main.DOWNLOAD_LESSONS_MEDIA]: (data) => downloadLessonsMedia(data),
    [Main.MEDIA_DOWNLOAD]: (data) => downloadMedia(data),
    [Main.MEDIA_IS_DOWNLOADED]: async (data) => await checkIfMediaDownloaded(data),
    [Main.NOW_PLAYING]: (data) => setPlayingState(data),
    [Main.NOW_PLAYING_UNSET]: () => unsetPlayingAudio(),
    // [Main.MEDIA_BASE64]: (data) => storeMedia(data),
    [Main.READ_AUDIO_METADATA]: async (data) => await getAudioMetadata(data.filePath),
    [Main.CAPTURE_SLIDE]: (data) => captureSlide(data),
    [Main.ACCESS_CAMERA_PERMISSION]: () => getPermission("camera"),
    [Main.ACCESS_MICROPHONE_PERMISSION]: () => getPermission("microphone"),
    [Main.ACCESS_SCREEN_PERMISSION]: () => getPermission("screen"),
    // PPT
    [Main.PPT_TO_PDF]: () => pptToPdf(),
    [Main.SLIDESHOW_GET_APPS]: () => lazy.presentation().getPresentationApplications(),
    [Main.START_SLIDESHOW]: (data) => lazy.presentation().startSlideshow(data),
    [Main.PRESENTATION_CONTROL]: (data) => lazy.presentation().presentationControl(data),
    // SERVERS
    [Main.START]: (data) => lazy.servers().startServers(data),
    [Main.STOP]: () => lazy.servers().closeServers(),
    [Main.SERVER_DATA]: (data) => lazy.servers().updateServerData(data),
    // WebSocket / REST / OSC
    [Main.WEBSOCKET_START]: (data) => startWebSocketAndRest(data),
    [Main.WEBSOCKET_STOP]: () => stopApiListener(),
    [Main.API_TRIGGER]: (data) => apiReturnData(data),
    [Main.EMIT_OSC]: (data) => emitOSC(data),
    // CHAT
    [Main.CHAT_RESPONSE]: (data) => emitChatResponse(data),
    [Main.CHAT_MESSAGE]: (data) => emitChatMessage(data),
    // MIDI
    [Main.GET_MIDI_OUTPUTS]: () => lazy.midi().getMidiOutputs(),
    [Main.GET_MIDI_INPUTS]: () => lazy.midi().getMidiInputs(),
    [Main.SEND_MIDI]: (data) => lazy.midi().sendMidi(data),
    [Main.RECEIVE_MIDI]: (data) => lazy.midi().receiveMidi(data),
    [Main.CLOSE_MIDI]: (data) => lazy.midi().closeMidiInPorts(data.id),
    // HID
    [Main.GET_HID_DEVICES]: () => lazy.hid().getHidDevices(true),
    [Main.RECEIVE_HID]: (data) => lazy.hid().hidAwaitInput(data),
    [Main.CLOSE_HID]: (data) => lazy.hid().hidClose(data),
    // LYRICS
    [Main.GET_LYRICS]: (data) => getLyrics(data),
    [Main.SEARCH_LYRICS]: (data) => searchLyrics(data),
    [Main.CONVERT_CHINESE]: ({ text, conversion }) => convertChinese(text, conversion),
    [Main.STARTER_BACKGROUNDS]: (data) => getStarterBackgrounds(data),
    [Main.IMAGE_COLOR]: (data) => getImageColor(data.path),
    // FILES
    [Main.RESTORE]: (data) => restoreFiles(data),
    [Main.RECORDER]: (data) => saveRecording(data),
    [Main.SYSTEM_OPEN]: (data) => openInSystem(data),
    [Main.LOCATE_MEDIA_FILE]: (data) => locateMediaFile(data),
    [Main.GET_MEDIA_FOLDER_PATH]: () => getMediaSyncFolderPath(),
    [Main.SET_MEDIA_FOLDER_PATH]: (data) => setMediaSyncFolderPath(data),
    [Main.GET_SIMILAR]: (data) => getSimularPaths(data),
    [Main.BUNDLE_MEDIA_FILES]: (data) => bundleMediaFiles(data),
    [Main.MEDIA_FOLDER_COPY]: (data) => addToMediaFolder(data.paths),
    [Main.READ_BIBLES_FOLDER]: () => readBiblesFolder(),
    [Main.FILE_INFO]: (data) => getFileInfo(data),
    [Main.READ_FOLDER]: (data) => readFolderContent(data),
    [Main.READ_FILE]: (data) => ({ content: readFile(data.path) }),
    [Main.OPEN_FOLDER]: (data) => selectFolder(data),
    [Main.OPEN_FILE]: (data) => selectFiles(data),
    // SYNC
    [Main.CAN_SYNC]: (data) => canSync(data),
    [Main.GET_TEAMS]: (data) => getSyncTeams(data),
    [Main.CLOUD_DATA]: (data) => hasTeamData(data),
    [Main.CLOUD_SYNC]: (data) => syncData(data),
    [Main.RESTORE_CLOUD_BACKUP]: (data) => restoreCloudBackup(data),
    [Main.GET_CONVERSATION_ID]: (data) => getConversationId(data.teamId),
    [Main.SEND_SOCKET_MESSAGE]: (data) => sendSocketMessage(data),
    [Main.S3_SYNC_GET_CONFIG]: () => getS3PublicConfig(),
    [Main.S3_SYNC_SET_CONFIG]: (data) => setS3Config(data),
    // Provider-based routing
    [Main.PROVIDER_LOAD_SERVICES]: async (data) => {
        if (data.cloudOnly) markAsNewSync()
        await ContentProviderRegistry.loadServices(data.providerId, data.cloudOnly || false, data.data)
    },
    [Main.PROVIDER_CONNECTIONS]: () => ContentProviderRegistry.getConnectedProviders(),
    [Main.PROVIDER_DISCONNECT]: (data) => {
        ContentProviderRegistry.disconnect(data.providerId, data.scope)
        return { success: true }
    },
    [Main.PROVIDER_STARTUP_LOAD]: (data) => ContentProviderRegistry.startupLoad(data.providerId, data.scope || "", data.data, data.cloudOnly),
    [Main.PROVIDER_FETCH_FOLDERS]: (data) => ContentProviderRegistry.fetchFolderTree(data.providerId),
    [Main.PCO_FETCH_SERVICE_TREE]: () => ContentProviderRegistry.fetchServiceTree("planningcenter"),
    [Main.PCO_LOAD_PLAN]: (data) => ContentProviderRegistry.loadSinglePlan(data.serviceTypeId, data.planId),
    [Main.PCO_CHECK_PLANS]: (data) => ContentProviderRegistry.checkPcoPlans(data.plans).catch(() => []),
    [Main.PCO_LIVE_GET]: (data) => ContentProviderRegistry.getPcoLiveData(data.serviceTypeId, data.planId).catch(() => null),
    [Main.PCO_PUSHER_AUTH]: (data) => ContentProviderRegistry.getPcoPusherAuth(data.socketId, data.channelName, data.serviceTypeId),
    [Main.ONSTAGE_GET_TEAMS]: () => ContentProviderRegistry.getOnStageTeams().catch(() => []),
    [Main.ONSTAGE_SWITCH_TEAM]: (data) => ContentProviderRegistry.switchOnStageTeam(data.teamId).catch(() => ({ success: false })),
    [Main.ONSTAGE_LOAD_SERVICE]: (data) => ContentProviderRegistry.loadOnStageService(data.serviceId, data.data),
    // Content Library
    [Main.GET_CONTENT_PROVIDERS]: () => {
        const providers = ContentProviderRegistry.getAvailableProviders()
        return providers.map((providerId) => {
            const provider = ContentProviderRegistry.getProvider(providerId)
            return {
                providerId,
                displayName: provider?.displayName || providerId,
                hasContentLibrary: provider?.hasContentLibrary || false
            }
        })
    },
    [Main.GET_CONTENT_LIBRARY]: async (data) => {
        const provider = ContentProviderRegistry.getProvider(data.providerId)
        if (!provider?.getContentLibrary) {
            console.error(`Provider ${data.providerId} does not support content library`)
            return []
        }
        return await provider.getContentLibrary()
    },
    [Main.GET_PROVIDER_CONTENT]: async (data) => {
        const provider = ContentProviderRegistry.getProvider(data.providerId)
        if (!provider?.getContent) {
            console.error(`Provider ${data.providerId} does not support getContent`)
            return []
        }
        return await provider.getContent(data.key)
    },
    [Main.CHECK_MEDIA_LICENSE]: async (data) => {
        const provider = ContentProviderRegistry.getProvider(data.providerId)
        if (!provider?.checkMediaLicense) {
            console.error(`Provider ${data.providerId} does not support checkMediaLicense`)
            return null
        }
        return await provider.checkMediaLicense(data.mediaId)
    },
    // Timecode
    [Main.TIMECODE_START]: (data) => lazy.timecode().timecodeStart(data),
    [Main.TIMECODE_STOP]: () => lazy.timecode().timecodeStop(),
    [Main.TIMECODE_VALUE]: (data) => lazy.timecode().updateTimecodeValue(data),
    [Main.TIMECODE_STATUS]: (data) => console.log(data),
    [Main.TIMECODE_AUDIO_DATA]: (data) => lazy.timecode().processAudioData(data),
    // Spotify
    [Main.SPOTIFY_GET_STATE]: () => lazy.spotify().getSpotifyState(),
    [Main.SPOTIFY_COMMAND]: async (data) => {
        await lazy.spotify().executeSpotifyCommand(data.command, data.value)
        return true
    },
    // FFmpeg
    [Main.FFMPEG_CHECK]: async () => {
        const path = await resolveFfmpegPath()
        return { installed: !!path, path: path || undefined }
    },
    [Main.ENCODER_DETECT]: (data) => detectEncoders(data?.force),
    [Main.SET_RTMP_ENCODER]: (data) => {
        setRtmpEncoderSetting(data.outputId, data.encoder)
        // apply now rather than lying dormant until some unrelated capture event restarts the encode
        CaptureHelper.Lifecycle.updateEncoderState()
    },
    [Main.FFMPEG_DOWNLOAD]: async () => {
        try {
            await downloadFfmpeg((progress) => {
                sendToMain(ToMain.MEDIA_DOWNLOAD_PROGRESS, { url: "ffmpeg", name: "FFmpeg", progress, total: 100, status: "downloading" })
            })
            sendToMain(ToMain.MEDIA_DOWNLOAD_PROGRESS, { url: "ffmpeg", name: "FFmpeg", progress: 100, total: 100, status: "complete" })
            return { success: true }
        } catch (error: any) {
            console.error("FFmpeg download error:", error)
            sendToMain(ToMain.MEDIA_DOWNLOAD_PROGRESS, { url: "ffmpeg", name: "FFmpeg", progress: 0, total: 0, status: "error" })
            return { success: false, error: error?.message || "Unknown download error" }
        }
    },
    // AI
    [Main.AI_GET_MODELS]: (data) => fetchProviderModels(data.providerId),
    [Main.AI_GET_BIN]: () => LocalModelManager.getDownloadedBinFiles(),
    [Main.AI_LISTEN_START]: (data) => SpeechToText.listen(data.engine, data.engineOptions),
    [Main.AI_LISTEN_STOP]: () => SpeechToText.stop(),
    [Main.AI_AUDIO_DATA]: (data) => SpeechToText.pushAudio(data.buffer),
    [Main.AI_GET_STATUS]: (data) => aiGetModelStatus(data),
    [Main.AI_SETUP]: (data) => aiHandleLocalSetup(data),
    [Main.AI_SET_KEY]: (data) => setAiKey(data),
    [Main.AI_LLM_COMPLETE]: (data) => completeLLM(data)
}

/// ///////

// IMPORT
export async function startImport(data: { channel: string; format: { name: string; extensions: string[] } }) {
    const files: string[] = await selectFilesDialog("", data.format)

    const needsFileAndNoFileSelected = data.format.extensions && !files.length
    if (needsFileAndNoFileSelected) return

    lazy.importer().importShow(data.channel, files || null)
}

function importFiles(data: { id: string; paths: string[] }) {
    lazy.importer().importShow(data.id, data.paths)
}

// BIBLE
export function loadScripture(msg: { id: string; name: string }) {
    const bibleFolder: string = getDataFolderPath("scriptures")
    let filePath: string = path.join(bibleFolder, msg.name + ".fsb")

    let bible = loadFile(filePath, msg.id)

    // pre v0.5.6
    if (bible.error) filePath = path.join(app.getPath("documents"), "Bibles", msg.name + ".fsb")
    bible = loadFile(filePath, msg.id)

    // convert "value" keys to correct "text" key, pre v1.3.0
    if (bible.content?.[1]?.books?.[0]?.chapters?.[0]?.verses?.[0]?.value) {
        bible.content[1].books.forEach((book: any) => {
            book.chapters.forEach((chapter: any) => {
                chapter.verses.forEach((verse: any) => {
                    if (!verse.text) {
                        verse.text = verse.value || ""
                        delete verse.value
                    }
                })
            })
        })
    }

    return bible
}

function readBiblesFolder() {
    const bibleFolder: string = getDataFolderPath("scriptures")
    const names = readFolder(bibleFolder)
    return names.map((name) => {
        const filePath = path.join(bibleFolder, name)
        return { path: filePath, name: name.replace(/\.fsb$/i, "") }
    })
}

// SHOW
export function loadShow(msg: { id: string; name: string }) {
    const showsFolder = getDataFolderPath("shows")
    const filePath = path.join(showsFolder, (msg.name || msg.id) + ".show")
    const show = loadFile(filePath, msg.id)

    return show
}

function getVersion() {
    try {
        return app.getVersion()
    } catch (err) {
        console.error("Could not get version:", err)
        return "0.0.0"
    }
}

async function getConversationId(teamId: string): Promise<string | null> {
    return ChurchAppsChat.getOrCreateConversation(teamId)
}

async function sendSocketMessage(data: { churchId: string; teamId: string; displayName: string; content: string }): Promise<boolean> {
    const conversationId = await ChurchAppsChat.getOrCreateConversation(data.teamId)
    if (!conversationId) return false
    return ChurchAppsChat.sendMessage({ churchId: data.churchId, conversationId, displayName: data.displayName, content: data.content })
}

function getOS() {
    let locale = ""
    try {
        // get the OS Regional Format
        locale = app.getSystemLocale() || ""
    } catch {}

    return { platform: os.platform(), name: os.hostname(), arch: os.arch(), wayland: isNativeWayland(), locale } as OS
}

function getDeviceName() {
    return (os.hostname() || "").replace(".local", "")
}

function checkRamUsage() {
    const total = os.totalmem()
    const free = os.freemem()

    return { total, free, performanceMode: shouldEnablePerformanceMode() }

    function shouldEnablePerformanceMode() {
        const totalGB = total / 1024 / 1024 / 1024
        const lowTotalRAM = totalGB <= 8

        const usedPercent = (total - free) / total
        const highUsage = usedPercent > 0.98

        return lowTotalRAM || highUsage
    }
}

// URL: open url in default web browser
const ALLOWED_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:", "spotify:", "x-apple.systempreferences:"])
export const openURL = (url: string) => {
    try {
        const parsed = new URL(url)
        if (!ALLOWED_URL_PROTOCOLS.has(parsed.protocol)) return
        shell.openExternal(parsed.toString())
    } catch {
        // invalid URL
    }
    return
}

async function searchLyrics({ artist, title }: { artist: string; title: string }) {
    const songs = await LyricSearch.search(artist, title)
    return songs
}

async function getLyrics({ song }: { song: LyricSearchResult }) {
    const lyrics = await LyricSearch.get(song)
    return { lyrics, source: song.source, title: song.title, artist: song.artist }
}

// GET DEVICE MEDIA PERMISSION
function getPermission(id: "camera" | "microphone" | "screen") {
    if (process.platform !== "darwin") return

    if (id === "screen") systemPreferences.getMediaAccessStatus(id)
    else systemPreferences.askForMediaAccess(id)
}

function getScreens(type: "window" | "screen" = "screen"): Promise<{ name: string; id: string }[]> {
    return new Promise((resolve) => {
        desktopCapturer
            .getSources({ types: [type] })
            .then((sources) => {
                let screens: { name: string; id: string }[] = []
                sources.map((source) => screens.push({ name: source.name, id: source.id }))
                if (type === "window") screens = addFreeShowWindows(screens, sources)

                resolve(screens)
            })
            .catch((err) => {
                console.error("Could not get screens:", err)
                resolve([])
            })
    })

    function addFreeShowWindows(screens: { name: string; id: string }[], sources: DesktopCapturerSource[]) {
        const windows: BrowserWindow[] = []
        OutputHelper.getAllOutputs().forEach((output) => {
            if (output.window) windows.push(output.window)
        })
        ;[mainWindow!, ...windows].forEach((window) => {
            const mediaId = window?.getMediaSourceId()
            const windowsAlreadyExists = sources.find((a) => a.id === mediaId)
            if (windowsAlreadyExists) return

            screens.push({ name: window?.getTitle(), id: mediaId })
        })

        return screens
    }
}

// RECORDER
// only open once per session
let systemOpened = false
export function saveRecording(data: { blob: ArrayBuffer; name: string; path?: string }) {
    const folder = data.path ? createFolder(data.path) : getDataFolderPath("recordings")
    const safeName = path.basename(data.name || "recording")
    const filePath = path.join(folder, safeName)

    const buffer = Buffer.from(data.blob)
    writeFile(filePath, buffer)

    if (!systemOpened) {
        openInSystem(folder)
        systemOpened = true
    }
}

// ERROR LOGGER
const maxLogLength = 250
export function logError(log: ErrorLog, key: "main" | "renderer" | "request" = "renderer") {
    if (!isProd) log.dev = true

    const storedLog = getStore("ERROR_LOG")

    let previousLog = storedLog[key] || []
    previousLog.push(log)

    if (previousLog.length > maxLogLength) previousLog = previousLog.slice(previousLog.length - maxLogLength)
    if (!previousLog.length) return

    // _store.ERROR_LOG?.clear()
    _store.ERROR_LOG?.set({ [key]: previousLog })
}

const ERROR_FILTER = [
    "ENOENT: no such file or directory", // file/folder does not exist
    "::internal::", // internal errors (v8 / partition_alloc)
    "crash_reporter::DumpWithoutCrashing", // chromium crashes
    "ERR_INTERNET_DISCONNECTED", // internet disconnected
    "First argument to DataView constructor must be an ArrayBuffer", // mp4box issue
    "mtx_do_lock", // missing or incompatible Visual C++ runtime (Spotify)
    "libspotifyctl", // spotify native module crash family
    "EXCEPTION_ACCESS_VIOLATION" // native access violations (non-actionable in JS)
]
export function catchErrors() {
    process.on("uncaughtException", (err) => {
        if (ERROR_FILTER.find((a) => err.message.includes(a))) return
        logError(createLog(err), "main")
    })
}

export function createLog(err: Error) {
    return {
        time: new Date(),
        os: process.platform || "Unknown",
        version: getVersion(),
        type: "Uncaught Exception",
        source: "See stack",
        message: err.message,
        stack: err.stack
    } as ErrorLog
}

export function autoErrorReport() {
    if (!isProd) return
    if (config.get("autoErrorReporting") === false) return

    // prevent random forks from sending error reports
    try {
        const releasePath = path.join(__dirname, "../../../public/release.json")
        if (!fs.existsSync(releasePath)) return
        const release = JSON.parse(fs.readFileSync(releasePath, "utf8"))
        // dots to prevent auto find/replace
        const officialRepo = "Church.Apps/F.r.e.e.S.h.o.w".replace(/\./g, "")
        if (release?.repo !== officialRepo) return
    } catch {
        return
    }

    console.info("Starting Sentry error reporting...")

    Sentry.init({
        dsn: "https://5d1069c3cb6faaa6e7ad0d9dc0145361@o4510419080445952.ingest.us.sentry.io/4510419082346496",
        beforeSend(event) {
            // filter out known non-critical errors
            const eventStr = JSON.stringify(event)
            return ERROR_FILTER.some((filter) => eventStr.includes(filter)) ? null : event
        }
    })
}

// STORE MEDIA AS BASE64
// function storeMedia(files: { id: string; path: string }[]) {
//     let encodedFiles: { id: string; content: string }[] = []
//     files.forEach(({ id, path }) => {
//         let content = readFile(path, "base64")
//         encodedFiles.push({ id, content })
//     })
//     return encodedFiles
// }
