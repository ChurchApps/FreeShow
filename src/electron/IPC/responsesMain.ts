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
import type { ChurchToolsProvider } from "../contentProviders/churchtools/ChurchToolsProvider"
import type { ChurchToolsEventSummary } from "../contentProviders/churchtools/types"
import { clearChurchToolsCredentials, getChurchToolsCredentials, getChurchToolsCredentialStatus, saveChurchToolsCredentials } from "../contentProviders/churchtools/ChurchToolsCredentials"
import { decodeTextBuffer } from "../utils/textEncoding"
import { deleteBackup, getBackups, restoreFiles } from "../data/backup"
import { getLocalIPs } from "../data/bonjour"
import { checkIfMediaDownloaded, downloadLessonsMedia, downloadMedia } from "../data/downloadMedia"
import { createFreeShowProjectFromChurchTools } from "../data/import"
import { save } from "../data/save"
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
import { deleteShows, deleteShowsNotIndexed, getAllShows, getEmptyShows, refreshAllShows } from "../utils/shows"
import { correctSpelling } from "../utils/spellcheck"
import checkForUpdates from "../utils/updater"
import { sendToMain } from "./main"
import { isSameChurchToolsBaseUrl, normalizeChurchToolsToken, normalizeChurchToolsUrl } from "../../shared/churchtoolsUrl"
import { CHURCHTOOLS_MAX_EVENT_FILES, normalizeChurchToolsMaxAttachmentSizeMB } from "../../shared/churchtoolsAttachments"
import { redact } from "../../shared/redact"
import type { ChurchToolsErrorCode } from "../../shared/churchtoolsErrors"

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

function getChurchToolsIpcErrorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error || "")
    const cause = error && typeof error === "object" && "cause" in error ? (error as { cause?: unknown }).cause : undefined
    const causeCode = cause && typeof cause === "object" && "code" in cause ? String((cause as { code?: unknown }).code) : ""
    const combined = `${message} ${causeCode}`
    if (/base URL is empty|enter a ChurchTools address/i.test(combined)) return "Enter a ChurchTools address."
    if (/credentials|username and password/i.test(combined)) return "Remove the username and password from the address and enter the token in the token field."
    if (/unsupported_scheme|only http and https|must use http/i.test(combined)) return "Only HTTP and HTTPS addresses are supported."
    if (/invalid URL|invalid ChurchTools address|base URL is invalid/i.test(combined)) return "Invalid ChurchTools address."
    const status = combined.match(/(?:HTTP\s*|error:\s*)(401|403|404|408|429|500|502|503|504)\b/i)?.[1]
    if (status === "401") return "ChurchTools rejected the token (401). Check that the Personal Access Token is correct and active."
    if (status === "403") return "ChurchTools denied access (403). The token is missing required permissions."
    if (status === "404") return "ChurchTools API endpoint not found (404). Check the server address and self-hosted subpath."
    if (/timeout|timed out|aborted/i.test(combined)) return "ChurchTools connection timed out. Check the server and network connection."
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|name not resolved/i.test(combined)) return "ChurchTools host could not be found (DNS). Check the address."
    if (/certificate|ERR_TLS|TLS|SSL/i.test(combined)) return "ChurchTools TLS/certificate error. Check the HTTPS certificate and server address."
    if (/Invalid URL/i.test(combined)) return "Invalid ChurchTools address."
    return "Could not communicate with ChurchTools. Check the address, token and network connection."
}

function getChurchToolsErrorCode(error: unknown): ChurchToolsErrorCode {
    const message = error instanceof Error ? error.message : String(error || "")
    const cause = error && typeof error === "object" && "cause" in error ? (error as { cause?: unknown }).cause : undefined
    const causeCode = cause && typeof cause === "object" && "code" in cause ? String((cause as { code?: unknown }).code) : ""
    const combined = `${message} ${causeCode}`
    if (/base URL is empty|enter a ChurchTools address|no ChurchTools access token/i.test(combined)) return "missing_token"
    if (/credentials|username and password/i.test(combined)) return "invalid_url"
    if (/unsupported_scheme|only http and https|must use http/i.test(combined)) return "insecure_url"
    if (/invalid URL|invalid ChurchTools address|base URL is invalid/i.test(combined)) return "invalid_url"
    const status = combined.match(/(?:HTTP\s*|error:\s*)(\d{3})\b/)?.[1]
    if (status === "401") return "auth"
    if (status === "403") return "permission"
    if (status === "404") return "not_found"
    if (status === "429") return "rate_limit"
    if (status && status.startsWith("5")) return "server"
    if (/timeout|timed out|aborted/i.test(combined)) return "timeout"
    if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|name not resolved|network|fetch failed/i.test(combined)) return "network"
    if (/certificate|ERR_TLS|TLS|SSL/i.test(combined)) return "network"
    if (/invalid JSON|HTML page/i.test(combined)) return "format"
    return "unknown"
}

function normalizeChurchToolsIpcConfig(config: { baseUrl?: string; pat?: string }) {
    const normalized = normalizeChurchToolsUrl(config.baseUrl || "")
    if (!normalized.ok) {
        const messages = {
            empty: "Enter a ChurchTools address.",
            invalid: "Invalid ChurchTools address.",
            credentials_in_url: "Remove the username and password from the address and enter the token in the token field.",
            unsupported_scheme: "Only HTTP and HTTPS addresses are supported.",
            insecure_http: "Public ChurchTools servers require HTTPS because the Personal Access Token would otherwise be sent unencrypted."
        }
        throw new Error(messages[normalized.error])
    }
    return { baseUrl: normalized.url, pat: normalizeChurchToolsToken(config.pat || "") }
}

/**
 * Combines requested and stored credentials. A stored token is only reused for
 * the address it was saved for, so a renderer cannot redirect it to another server.
 */
function getChurchToolsIpcConfig(requested: { baseUrl?: string; pat?: string }, stored: { baseUrl: string; pat: string }) {
    const baseUrl = requested.baseUrl || stored.baseUrl
    const pat = requested.pat || (isSameChurchToolsBaseUrl(baseUrl, stored.baseUrl) ? stored.pat : "")
    return normalizeChurchToolsIpcConfig({ baseUrl, pat })
}

/** Credentials live in the main process; the renderer never has to send them. */
function getStoredChurchToolsProviderConfig() {
    const credentials = getChurchToolsCredentials()
    if (!credentials.baseUrl) throw new Error("Enter a ChurchTools address.")
    if (!credentials.pat) throw new Error("No ChurchTools access token stored. Enter a token in the settings.")
    return normalizeChurchToolsIpcConfig(credentials)
}

function isValidChurchToolsEventId(value: unknown): value is number | string {
    if (typeof value === "number") return Number.isInteger(value) && value > 0
    if (typeof value === "string") return /^\d+$/.test(value) && Number(value) > 0
    return false
}

function isValidDateValue(value: unknown): boolean {
    return value === undefined || (typeof value === "string" && !Number.isNaN(new Date(value).getTime()))
}

/** Validates the attachment list sent by the (untrusted) renderer. */
function validateChurchToolsEventFiles(eventFiles: unknown): string | null {
    if (eventFiles === undefined) return null
    if (!Array.isArray(eventFiles)) return "Invalid ChurchTools attachments payload."
    if (eventFiles.length > CHURCHTOOLS_MAX_EVENT_FILES) return `Too many ChurchTools attachments (maximum ${CHURCHTOOLS_MAX_EVENT_FILES}).`
    for (const entry of eventFiles) {
        if (!entry || typeof entry !== "object") return "Invalid ChurchTools attachment entry."
        const file = entry as Record<string, unknown>
        if (file.domainType !== "file" && file.domainType !== "link") return "Invalid ChurchTools attachment type."
        if (typeof file.frontendUrl !== "string" || !file.frontendUrl) return "Invalid ChurchTools attachment URL."
        if (file.title !== undefined && typeof file.title !== "string") return "Invalid ChurchTools attachment title."
        if (file.domainIdentifier !== undefined && typeof file.domainIdentifier !== "string") return "Invalid ChurchTools attachment identifier."
    }
    return null
}

function validateChurchToolsBooleanOptions(options: Record<string, unknown>, keys: string[]): string | null {
    for (const key of keys) {
        if (options[key] !== undefined && typeof options[key] !== "boolean") return `Invalid ChurchTools option: ${key}.`
    }
    return null
}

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
    [Main.GET_ERROR_LOG]: () => {
        const storedLog = getStore("ERROR_LOG")
        const allLogs: ErrorLog[] = []
        Object.values(storedLog || {}).forEach((logs: any) => {
            if (Array.isArray(logs)) allLogs.push(...logs)
        })
        // Sort by time, newest first
        allLogs.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
        return { logs: allLogs.slice(0, 500) }
    },
    [Main.CLEAR_ERROR_LOG]: () => {
        _store.ERROR_LOG?.set({ main: [], renderer: [], request: [] })
    },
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
    [Main.READ_FILE]: (data) => ({ content: data.decodeTextBuffer ? decodeTextBuffer(fs.readFileSync(data.path)) : readFile(data.path) }),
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
    [Main.PROVIDER_STARTUP_LOAD]: async (data) => {
        try {
            await ContentProviderRegistry.startupLoad(data.providerId, data.scope || "", data.data, data.cloudOnly)
            // Acknowledge so the renderer can serialize ChurchTools work that must
            // wait for the provider connection (e.g. the calendar sync).
            return true
        } catch (error) {
            console.error("PROVIDER_STARTUP_LOAD error:", error)
            return false
        }
    },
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
    [Main.AI_LLM_COMPLETE]: (data) => completeLLM(data),
    // ChurchTools
    [Main.CHURCHTOOLS_TEST_CONNECTION]: async (data) => {
        try {
            const provider = ContentProviderRegistry.getProvider<ChurchToolsProvider>("churchtools")
            if (!provider) {
                return { success: false, message: "ChurchTools provider not found" }
            }

            const stored = getChurchToolsCredentials()
            const providerConfig = getChurchToolsIpcConfig(data, stored)
            const result = await provider.testConnectionDetailed(providerConfig)
            // Keep the stable error code so the renderer can translate the
            // message instead of falling back to a generic connection error.
            return { success: result.success, message: result.message, errorCode: result.errorCode }
        } catch (error: unknown) {
            return { success: false, message: getChurchToolsIpcErrorMessage(error), errorCode: getChurchToolsErrorCode(error) }
        }
    },
    [Main.CHURCHTOOLS_GET_STATUS]: async () => getChurchToolsCredentialStatus(),
    [Main.CHURCHTOOLS_SAVE_CREDENTIALS]: async (data) => {
        try {
            if (data.clear === true) {
                clearChurchToolsCredentials()
                return { success: true, encrypted: false }
            }
            const stored = getChurchToolsCredentials()
            const providerConfig = normalizeChurchToolsIpcConfig({ baseUrl: data.baseUrl, pat: data.pat })
            // Changing the server address requires the token again - never carry the
            // stored token over to a different origin.
            const baseChanged = !isSameChurchToolsBaseUrl(providerConfig.baseUrl, stored.baseUrl)
            if (!providerConfig.pat && (!stored.pat || baseChanged)) return { success: false, encrypted: false, error: "missing_token" }
            return saveChurchToolsCredentials(providerConfig.baseUrl, providerConfig.pat, data.allowPlaintext === true)
        } catch (error: unknown) {
            return { success: false, encrypted: false, error: getChurchToolsIpcErrorMessage(error) }
        }
    },
    [Main.CHURCHTOOLS_CHECK_PERMISSIONS]: async (data) => {
        try {
            const provider = ContentProviderRegistry.getProvider<ChurchToolsProvider>("churchtools")
            if (!provider) {
                return { success: false, missing: [], message: "ChurchTools provider not found", errorCode: "provider_missing" as ChurchToolsErrorCode }
            }

            const stored = getChurchToolsCredentials()
            const providerConfig = getChurchToolsIpcConfig(data, stored)
            const permissions = await provider.getPermissionsWithConfig(providerConfig)
            const missing: string[] = []

            const churchservice = permissions?.churchservice || {}
            if (!churchservice.view) missing.push("churchservice.view")
            if (!Array.isArray(churchservice["view events"]) || churchservice["view events"].length === 0) {
                missing.push("churchservice.view events")
            }
            if (!Array.isArray(churchservice["view agenda"]) || churchservice["view agenda"].length === 0) {
                missing.push("churchservice.view agenda")
            }
            if (!Array.isArray(churchservice["view songcategory"]) || churchservice["view songcategory"].length === 0) {
                missing.push("churchservice.view songcategory")
            }
            if (!Array.isArray(churchservice["view servicegroup"]) || churchservice["view servicegroup"].length === 0) {
                missing.push("churchservice.view servicegroup")
            }

            const churchcal = permissions?.churchcal || {}
            if (!churchcal.view) missing.push("churchcal.view")

            const churchdb = permissions?.churchdb || {}
            if (!churchdb.view) missing.push("churchdb.view")

            return {
                success: missing.length === 0,
                missing,
                message: missing.length === 0 ? "All required permissions are present." : "Some permissions are missing."
            }
        } catch (error: unknown) {
            return { success: false, missing: [], message: getChurchToolsIpcErrorMessage(error), errorCode: getChurchToolsErrorCode(error) }
        }
    },
    [Main.CHURCHTOOLS_GET_EVENTS]: async (data) => {
        try {
            const provider = ContentProviderRegistry.getProvider<ChurchToolsProvider>("churchtools")
            if (!provider) {
                return { success: false as const, error: "ChurchTools provider not found", errorCode: "provider_missing" as ChurchToolsErrorCode }
            }
            if (!isValidDateValue(data.fromDate) || !isValidDateValue(data.toDate)) {
                return { success: false as const, error: "Invalid ChurchTools date range.", errorCode: "format" as ChurchToolsErrorCode }
            }

            await provider.initialize(getStoredChurchToolsProviderConfig())
            const connected = await provider.connect("events")
            if (!connected) {
                return { success: false as const, error: "Could not connect to ChurchTools", errorCode: "auth" as ChurchToolsErrorCode }
            }

            const fromDate = data.fromDate ? new Date(data.fromDate) : new Date()
            const toDate = data.toDate ? new Date(data.toDate) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)

            let events = await provider.getEvents(fromDate, toDate)

            // Optionally drop events without an agenda. The agenda also tells us
            // how much content each event has, so the list can show badges.
            if (data.agendaOnly) {
                const checkedEvents: ChurchToolsEventSummary[] = []
                const CONCURRENCY = 4
                for (let index = 0; index < events.length; index += CONCURRENCY) {
                    const batch = events.slice(index, index + CONCURRENCY)
                    const checked = await Promise.all(
                        batch.map(async (event): Promise<ChurchToolsEventSummary> => {
                            try {
                                const agenda = await provider.getEventAgenda(event)
                                const items = agenda?.items || []
                                return { ...event, agendaItemCount: items.length, songCount: items.filter((item) => item.type === "song" && item.song?.songId != null).length }
                            } catch (error) {
                                // A missing permission or a network error must not make the
                                // whole event list look empty. Keep the event and let the UI
                                // mark the unknown agenda.
                                console.warn(`ChurchTools: could not load agenda for event ${event.id}:`, error instanceof Error ? error.message : String(error))
                                return { ...event, agendaError: true }
                            }
                        })
                    )
                    checkedEvents.push(...checked)
                }
                // Prefer events with an agenda, but never turn a permission
                // problem into an empty list: when nothing has an agenda, all
                // events are shown so one can still be selected.
                const hasAnyAgenda = checkedEvents.some((event) => (event.agendaItemCount || 0) > 0)
                events = hasAnyAgenda ? checkedEvents.filter((event) => (event.agendaItemCount || 0) > 0 || event.agendaError) : checkedEvents
            }
            provider.endSession()

            return { success: true as const, events }
        } catch (error: unknown) {
            console.error("CHURCHTOOLS_GET_EVENTS error:", error)
            return { success: false as const, error: getChurchToolsIpcErrorMessage(error), errorCode: getChurchToolsErrorCode(error) }
        }
    },
    [Main.CHURCHTOOLS_DOWNLOAD_FILES]: async (data) => {
        try {
            const provider = ContentProviderRegistry.getProvider<ChurchToolsProvider>("churchtools")
            if (!provider) {
                return { success: false as const, error: "ChurchTools provider not found", errorCode: "provider_missing" as ChurchToolsErrorCode }
            }
            const eventFilesError = validateChurchToolsEventFiles(data.eventFiles)
            if (eventFilesError) {
                return { success: false as const, error: eventFilesError, errorCode: "format" as ChurchToolsErrorCode }
            }
            const rawOptions = (data.options || {}) as Record<string, unknown>
            const optionsError = validateChurchToolsBooleanOptions(rawOptions, ["convertPptxToPdf"])
            if (optionsError) {
                return { success: false as const, error: optionsError, errorCode: "format" as ChurchToolsErrorCode }
            }
            const selectedFiles = rawOptions.selectedFiles
            if (selectedFiles !== undefined && (typeof selectedFiles !== "object" || selectedFiles === null || Array.isArray(selectedFiles))) {
                return { success: false as const, error: "Invalid ChurchTools file selection.", errorCode: "format" as ChurchToolsErrorCode }
            }

            await provider.initialize(getStoredChurchToolsProviderConfig())
            const connected = await provider.connect("events")
            if (!connected) {
                return { success: false as const, error: "Could not connect to ChurchTools", errorCode: "auth" as ChurchToolsErrorCode }
            }

            // Attachments are downloaded only after the user confirmed the import,
            // so unselected/oversized files never hit the network or the disk.
            const files = await provider.downloadAndConvertEventFiles(data.eventFiles || [], {
                ...rawOptions,
                maxAttachmentSizeMB: normalizeChurchToolsMaxAttachmentSizeMB(rawOptions.maxAttachmentSizeMB)
            })
            provider.endSession()
            return { success: true as const, files }
        } catch (error: unknown) {
            console.error("CHURCHTOOLS_DOWNLOAD_FILES error:", error)
            return { success: false as const, error: getChurchToolsIpcErrorMessage(error), errorCode: getChurchToolsErrorCode(error) }
        }
    },
    [Main.CHURCHTOOLS_IMPORT_EVENT]: async (data) => {
        try {
            const provider = ContentProviderRegistry.getProvider<ChurchToolsProvider>("churchtools")
            if (!provider) {
                return { success: false, message: "ChurchTools provider not found" }
            }

            if (!isValidChurchToolsEventId(data.eventId)) {
                return { success: false, message: "Invalid ChurchTools event id.", errorCode: "format" as ChurchToolsErrorCode }
            }
            const config = data.config || {}
            if (config.localSongsFolder !== undefined && typeof config.localSongsFolder !== "string") {
                return { success: false, message: "Invalid ChurchTools local songs folder.", errorCode: "format" as ChurchToolsErrorCode }
            }
            const rawAttachmentOptions = (config.attachmentOptions || {}) as Record<string, unknown>
            const attachmentOptionsError = validateChurchToolsBooleanOptions(rawAttachmentOptions, ["importAttachments", "convertPptxToSlides", "convertPdfToSlides", "importImagesAsSlides"])
            if (attachmentOptionsError) {
                return { success: false, message: attachmentOptionsError, errorCode: "format" as ChurchToolsErrorCode }
            }
            const maxAttachmentSizeMB = normalizeChurchToolsMaxAttachmentSizeMB(rawAttachmentOptions.maxAttachmentSizeMB)

            await provider.initialize(getStoredChurchToolsProviderConfig())
            const connected = (await provider.connect("events")) !== null

            if (!connected) {
                // Surface the concrete reason (invalid token, permissions, rate limit, ...)
                // instead of a generic "failed to connect" message.
                try {
                    const detail = await provider.testConnectionDetailed()
                    if (detail?.message) return { success: false, message: detail.message, errorCode: detail.errorCode || ("unknown" as ChurchToolsErrorCode) }
                } catch {
                    /* ignore */
                }
                return { success: false, message: "Failed to connect to ChurchTools", errorCode: "auth" as ChurchToolsErrorCode }
            }

            // Get full event details
            const event = { id: data.eventId }
            const fullEvent = await provider.getFullEvent(event)
            if (!fullEvent) {
                return { success: false, message: "Event not found", errorCode: "event_not_found" as ChurchToolsErrorCode }
            }
            const agenda = await provider.getEventAgenda(event)
            if (!agenda) {
                // Event exists but has no agenda - still allow import with empty agenda
                return { success: false, message: "This event has no agenda. Please choose an event with an agenda.", errorCode: "no_agenda" as ChurchToolsErrorCode }
            }
            // Fetch songs for this event only - do NOT fall back to the whole song DB,
            // otherwise an event without songs would import every song in ChurchTools.
            // BUT: if the event has no linked songs, try to match agenda text items
            // like "Lied: Ewigkeit" against the song database.
            let songs = await provider.getSongs(event)
            // Carry the arrangement chosen in the agenda through to lyrics extraction.
            const arrangementBySong = new Map<number, number>()
            for (const item of agenda?.items || []) {
                if (item?.song?.songId != null && item.song.arrangementId != null) {
                    arrangementBySong.set(Number(item.song.songId), Number(item.song.arrangementId))
                }
            }
            for (const song of songs || []) {
                const selected = arrangementBySong.get(Number(song.id))
                if (selected != null) song.selectedArrangementId = selected
            }
            if ((!songs || songs.length === 0) && agenda?.items?.length) {
                const matchedFromAgenda = await provider.matchSongsFromAgenda(agenda.items)
                if (matchedFromAgenda.length > 0) {
                    songs = matchedFromAgenda
                    // Convert successfully matched text placeholders (e.g. "Lied: ...")
                    // into normal agenda song references. The frontend can then place
                    // them at their original position instead of appending them after
                    // every other agenda item.
                    for (const song of matchedFromAgenda) {
                        const agendaItem = song.agendaItemIndex != null ? agenda.items[song.agendaItemIndex] : undefined
                        if (!agendaItem) continue

                        const arrangement = song.arrangements?.find((item) => item.isDefault) || song.arrangements?.[0]
                        if (arrangement) song.selectedArrangementId = arrangement.id
                        agendaItem.type = "song"
                        agendaItem.title = song.name
                        agendaItem.song = {
                            songId: song.id,
                            arrangementId: arrangement?.id ?? arrangement?.arrangementId ?? 0,
                            title: song.name,
                            arrangement: arrangement?.name || "",
                            key: arrangement?.key ?? null,
                            isDefault: arrangement?.isDefault ?? false
                        }
                    }
                }
            }
            const services = await provider.getServices()
            const serviceLeads = await provider.getServiceLeads(fullEvent)
            const eventFiles = fullEvent.eventFiles || []

            // Enrich songs with lyrics from the user's local song folder (if configured)
            const localSongsFolder = config.localSongsFolder
            if (localSongsFolder) await provider.attachLocalLyrics(songs, localSongsFolder)
            // Fallback: parse lyrics from the arrangement's .sng file attached in ChurchTools
            await provider.attachSngLyrics(songs)

            // Attachments are NOT downloaded here. The preview must open quickly and the
            // actual download happens only after the user confirms the import
            // (CHURCHTOOLS_DOWNLOAD_FILES), honouring the chosen options/size limit.
            provider.endSession()

            // Get attachment options from config
            const importAttachments = rawAttachmentOptions.importAttachments !== false
            const convertPptxToSlides = rawAttachmentOptions.convertPptxToSlides !== false
            const convertPdfToSlides = rawAttachmentOptions.convertPdfToSlides !== false
            const importImagesAsSlides = rawAttachmentOptions.importImagesAsSlides !== false

            // Create FreeShow project from ChurchTools data
            const projectData = await createFreeShowProjectFromChurchTools({
                event: fullEvent,
                agenda,
                songs,
                services,
                serviceLeads,
                eventFiles,
                attachmentOptions: {
                    importAttachments,
                    convertPptxToSlides,
                    convertPdfToSlides,
                    importImagesAsSlides,
                    maxAttachmentSizeMB
                }
            })

            // Return the data directly to the caller. Pushing it via IMPORT2 as well
            // caused a race with the IPC reply: the reply closed the preview popup
            // right after it had been opened, so no project was created.
            return { success: true, message: "Import data loaded", errorCode: undefined, data: projectData }
        } catch (error: unknown) {
            console.error("CHURCHTOOLS_IMPORT_EVENT error:", error)
            return { success: false, message: getChurchToolsIpcErrorMessage(error), errorCode: getChurchToolsErrorCode(error) }
        }
    }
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
    // Never persist tokens, Authorization headers, cookies or query-string secrets.
    const fields = log as unknown as Record<string, unknown>
    for (const field of Object.keys(fields)) {
        if (typeof fields[field] === "string") fields[field] = redact(fields[field] as string)
    }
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
