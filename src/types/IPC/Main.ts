import type { Display } from "electron"
import type { ChatMessage, ChatResponse } from "../Chat"
import type { ChurchToolsErrorCode } from "../../shared/churchtoolsErrors"
import type { ExifData } from "exif"
import type { Stats } from "fs"
import type { Bible } from "json-bible/lib/Bible"
import type { S3Config } from "../../electron/cloud/s3/S3Client"
import type { S3PublicConfig } from "../../electron/cloud/S3SyncManager"
import type { SyncProviderId } from "../../electron/cloud/syncManager"
import type { ContentFile, ContentLibraryCategory, ContentProviderId, MediaLicense } from "../../electron/contentProviders/base/types"
import type { ChurchToolsAttachmentOptions, ChurchToolsDownloadOptions, ChurchToolsDownloadedFile, ChurchToolsEvent, ChurchToolsEventFile, ChurchToolsImportProjectData } from "../../electron/contentProviders/churchtools/types"
import type { PCOFolderTreeNode } from "../../electron/contentProviders/planningCenter/request"
import type { _store } from "../../electron/data/store"
import type { EncoderDetection } from "../../electron/streaming/encoderDetection"
import type { TimecodeMode } from "../../electron/timecode/timecode"
import type { PerformanceMetrics } from "../../electron/utils/performance"
import type { AIProviderId, AiSetupOptions, EngineStatus } from "../ai/Ai"
import type { SttEngineOptions } from "../ai/AiSettings"
import type { ErrorLog, FileFolder, LessonsData, LyricSearchResult, MainFilePaths, Media, MediaCodecInfo, OS, SpotifyState, Subtitle } from "../Main"
import type { Output } from "../Output"
import type { Folders, Projects } from "../Projects"
import type { Dictionary, Resolution, Themes } from "../Settings"
import type { Overlays, Show, Shows, Templates, TrimmedShows } from "../Show"
import type { ServerData } from "../Socket"
import type { StageLayouts } from "../Stage"
import type { Event } from "./../Calendar"
import type { History } from "./../History"
import type { SaveData, SaveListSyncedSettings } from "./../Save"

export const MAIN = "MAIN"

export enum Main {
    // DEV
    LOG = "LOG",
    IS_DEV = "IS_DEV",
    GET_CACHE_PATH = "GET_CACHE_PATH",
    // APP
    VERSION = "VERSION",
    GET_OS = "GET_OS",
    DEVICE_ID = "DEVICE_ID",
    GET_DEVICE_NAME = "GET_DEVICE_NAME",
    IP = "IP",
    CHECK_RAM_USAGE = "CHECK_RAM_USAGE",
    // STORES
    SETTINGS = "SETTINGS",
    SYNCED_SETTINGS = "SYNCED_SETTINGS",
    STAGE = "STAGE",
    PROJECTS = "PROJECTS",
    OVERLAYS = "OVERLAYS",
    TEMPLATES = "TEMPLATES",
    EVENTS = "EVENTS",
    MEDIA = "MEDIA",
    THEMES = "THEMES",
    DRIVE_API_KEY = "DRIVE_API_KEY",
    HISTORY = "HISTORY",
    USAGE = "USAGE",
    CACHE = "CACHE",
    // WINDOW
    CLOSE = "CLOSE",
    MAXIMIZE = "MAXIMIZE",
    MAXIMIZED = "MAXIMIZED",
    MINIMIZE = "MINIMIZE",
    FULLSCREEN = "FULLSCREEN",
    /////
    GET_CONFIG_DATA = "GET_CONFIG_DATA",
    IMPORT = "IMPORT",
    IMPORT_FILES = "IMPORT_FILES",
    BIBLE = "BIBLE",
    SHOW = "SHOW",
    SAVE = "SAVE",
    BACKUPS = "BACKUPS",
    DELETE_BACKUP = "DELETE_BACKUP",
    ///////////////////
    SPELLCHECK = "SPELLCHECK",
    ////
    SHOWS = "SHOWS",
    AUTO_UPDATE = "AUTO_UPDATE",
    URL = "URL",
    LANGUAGE = "LANGUAGE",
    GET_PATHS = "GET_PATHS",
    DATA_PATH = "DATA_PATH",
    UPDATE_DATA_PATH = "UPDATE_DATA_PATH",
    LOG_ERROR = "LOG_ERROR",
    GET_ERROR_LOG = "GET_ERROR_LOG",
    CLEAR_ERROR_LOG = "CLEAR_ERROR_LOG",
    OPEN_LOG = "OPEN_LOG",
    OPEN_CACHE = "OPEN_CACHE",
    OPEN_APPDATA = "OPEN_APPDATA",
    OPEN_FOLDER_PATH = "OPEN_FOLDER_PATH",
    OPEN_NOW_PLAYING = "OPEN_NOW_PLAYING",
    GET_STORE_VALUE = "GET_STORE_VALUE",
    SET_STORE_VALUE = "SET_STORE_VALUE",
    DELETE_SHOWS = "DELETE_SHOWS",
    DELETE_SHOWS_NI = "DELETE_SHOWS_NI",
    REFRESH_SHOWS = "REFRESH_SHOWS",
    GET_EMPTY_SHOWS = "GET_EMPTY_SHOWS",
    FULL_SHOWS_LIST = "FULL_SHOWS_LIST",
    GET_SCREENS = "GET_SCREENS",
    GET_WINDOWS = "GET_WINDOWS",
    GET_DISPLAYS = "GET_DISPLAYS",
    GET_GRAPHICS_DEVICES = "GET_GRAPHICS_DEVICES",
    GET_PERFORMANCE_METRICS = "GET_PERFORMANCE_METRICS",
    OUTPUT = "OUTPUT",
    DOES_MEDIA_EXIST = "DOES_MEDIA_EXIST",
    GET_THUMBNAIL = "GET_THUMBNAIL",
    SAVE_IMAGE = "SAVE_IMAGE",
    PDF_TO_IMAGE = "PDF_TO_IMAGE",
    READ_EXIF = "READ_EXIF",
    MEDIA_CODEC = "MEDIA_CODEC",
    MEDIA_TRACKS = "MEDIA_TRACKS",
    WEBSITE_CAPTURE = "WEBSITE_CAPTURE",
    DOWNLOAD_LESSONS_MEDIA = "DOWNLOAD_LESSONS_MEDIA",
    MEDIA_DOWNLOAD = "MEDIA_DOWNLOAD",
    MEDIA_IS_DOWNLOADED = "MEDIA_IS_DOWNLOADED",
    NOW_PLAYING = "NOW_PLAYING",
    NOW_PLAYING_UNSET = "NOW_PLAYING_UNSET",
    // MEDIA_BASE64 = "MEDIA_BASE64",
    READ_AUDIO_METADATA = "READ_AUDIO_METADATA",
    CAPTURE_SLIDE = "CAPTURE_SLIDE",
    ACCESS_CAMERA_PERMISSION = "ACCESS_CAMERA_PERMISSION",
    ACCESS_MICROPHONE_PERMISSION = "ACCESS_MICROPHONE_PERMISSION",
    ACCESS_SCREEN_PERMISSION = "ACCESS_SCREEN_PERMISSION",
    PPT_TO_PDF = "PPT_TO_PDF",
    SLIDESHOW_GET_APPS = "SLIDESHOW_GET_APPS",
    START_SLIDESHOW = "START_SLIDESHOW",
    PRESENTATION_CONTROL = "PRESENTATION_CONTROL",
    START = "START",
    STOP = "STOP",
    SERVER_DATA = "SERVER_DATA",
    WEBSOCKET_START = "WEBSOCKET_START",
    WEBSOCKET_STOP = "WEBSOCKET_STOP",
    API_TRIGGER = "API_TRIGGER",
    EMIT_OSC = "EMIT_OSC",
    CHAT_RESPONSE = "CHAT_RESPONSE",
    CHAT_MESSAGE = "CHAT_MESSAGE",
    GET_MIDI_OUTPUTS = "GET_MIDI_OUTPUTS",
    GET_MIDI_INPUTS = "GET_MIDI_INPUTS",
    SEND_MIDI = "SEND_MIDI",
    RECEIVE_MIDI = "RECEIVE_MIDI",
    CLOSE_MIDI = "CLOSE_MIDI",
    GET_HID_DEVICES = "GET_HID_DEVICES",
    RECEIVE_HID = "RECEIVE_HID",
    CLOSE_HID = "CLOSE_HID",
    GET_LYRICS = "GET_LYRICS",
    SEARCH_LYRICS = "SEARCH_LYRICS",
    RECORDER = "RECORDER",
    RESTORE = "RESTORE",
    SYSTEM_OPEN = "SYSTEM_OPEN",
    LOCATE_MEDIA_FILE = "LOCATE_MEDIA_FILE",
    GET_MEDIA_FOLDER_PATH = "GET_MEDIA_FOLDER_PATH",
    SET_MEDIA_FOLDER_PATH = "SET_MEDIA_FOLDER_PATH",
    GET_SIMILAR = "GET_SIMILAR",
    BUNDLE_MEDIA_FILES = "BUNDLE_MEDIA_FILES",
    MEDIA_FOLDER_COPY = "MEDIA_FOLDER_COPY",
    READ_BIBLES_FOLDER = "READ_BIBLES_FOLDER",
    FILE_INFO = "FILE_INFO",
    READ_FOLDER = "READ_FOLDER",
    READ_FILE = "READ_FILE",
    OPEN_FOLDER = "OPEN_FOLDER",
    OPEN_FILE = "OPEN_FILE",
    // SYNC
    CAN_SYNC = "CAN_SYNC",
    GET_TEAMS = "GET_TEAMS",
    CLOUD_DATA = "CLOUD_DATA",
    CLOUD_SYNC = "CLOUD_SYNC",
    RESTORE_CLOUD_BACKUP = "RESTORE_CLOUD_BACKUP",
    GET_CONVERSATION_ID = "GET_CONVERSATION_ID",
    SEND_SOCKET_MESSAGE = "SEND_SOCKET_MESSAGE",
    S3_SYNC_GET_CONFIG = "S3_SYNC_GET_CONFIG",
    S3_SYNC_SET_CONFIG = "S3_SYNC_SET_CONFIG",
    // Provider-based routing
    PROVIDER_LOAD_SERVICES = "PROVIDER_LOAD_SERVICES",
    PROVIDER_CONNECTIONS = "PROVIDER_CONNECTIONS",
    PROVIDER_DISCONNECT = "PROVIDER_DISCONNECT",
    PROVIDER_STARTUP_LOAD = "PROVIDER_STARTUP_LOAD",
    PROVIDER_FETCH_FOLDERS = "PROVIDER_FETCH_FOLDERS",
    PCO_LIVE_GET = "PCO_LIVE_GET",
    PCO_PUSHER_AUTH = "PCO_PUSHER_AUTH",
    PCO_FETCH_SERVICE_TREE = "PCO_FETCH_SERVICE_TREE",
    PCO_LOAD_PLAN = "PCO_LOAD_PLAN",
    PCO_CHECK_PLANS = "PCO_CHECK_PLANS",
    ONSTAGE_LOAD_SERVICE = "ONSTAGE_LOAD_SERVICE",
    ONSTAGE_GET_TEAMS = "ONSTAGE_GET_TEAMS",
    ONSTAGE_SWITCH_TEAM = "ONSTAGE_SWITCH_TEAM",
    // Content Library
    GET_CONTENT_PROVIDERS = "GET_CONTENT_PROVIDERS",
    GET_CONTENT_LIBRARY = "GET_CONTENT_LIBRARY",
    GET_PROVIDER_CONTENT = "GET_PROVIDER_CONTENT",
    CHECK_MEDIA_LICENSE = "CHECK_MEDIA_LICENSE",
    // Timecode
    TIMECODE_START = "TIMECODE_START",
    TIMECODE_STOP = "TIMECODE_STOP",
    TIMECODE_VALUE = "TIMECODE_VALUE",
    TIMECODE_AUDIO_DATA = "TIMECODE_AUDIO_DATA",
    TIMECODE_STATUS = "TIMECODE_STATUS",
    // Spotify
    SPOTIFY_GET_STATE = "SPOTIFY_GET_STATE",
    SPOTIFY_COMMAND = "SPOTIFY_COMMAND",
    // FFmpeg Download
    FFMPEG_CHECK = "FFMPEG_CHECK",
    FFMPEG_DOWNLOAD = "FFMPEG_DOWNLOAD",
    // Streaming encoder
    ENCODER_DETECT = "ENCODER_DETECT",
    SET_RTMP_ENCODER = "SET_RTMP_ENCODER",
    // AI
    AI_GET_MODELS = "AI_GET_MODELS",
    AI_GET_BIN = "AI_GET_BIN",
    AI_LISTEN_START = "AI_LISTEN_START",
    AI_LISTEN_STOP = "AI_LISTEN_STOP",
    AI_AUDIO_DATA = "AI_AUDIO_DATA",
    AI_GET_STATUS = "AI_GET_STATUS",
    AI_SETUP = "AI_SETUP",
    AI_SET_KEY = "AI_SET_KEY",
    AI_LLM_COMPLETE = "AI_LLM_COMPLETE",
    // ChurchTools
    CHURCHTOOLS_TEST_CONNECTION = "CHURCHTOOLS_TEST_CONNECTION",
    CHURCHTOOLS_SAVE_CREDENTIALS = "CHURCHTOOLS_SAVE_CREDENTIALS",
    CHURCHTOOLS_GET_STATUS = "CHURCHTOOLS_GET_STATUS",
    CHURCHTOOLS_GET_EVENTS = "CHURCHTOOLS_GET_EVENTS",
    CHURCHTOOLS_DOWNLOAD_FILES = "CHURCHTOOLS_DOWNLOAD_FILES",
    CHURCHTOOLS_IMPORT_EVENT = "CHURCHTOOLS_IMPORT_EVENT",
    CHURCHTOOLS_CHECK_PERMISSIONS = "CHURCHTOOLS_CHECK_PERMISSIONS"
}

export interface MainSendPayloads {
    // DEV
    [Main.LOG]: any
    /////
    [Main.GET_CONFIG_DATA]: { key: string }
    [Main.IMPORT]: { channel: string; format: { name: string; extensions: string[] } }
    [Main.IMPORT_FILES]: { id: string; paths: string[] }
    [Main.BIBLE]: { id: string; name: string }
    [Main.SHOW]: { id: string; name: string }
    [Main.SAVE]: SaveData
    ////////////
    [Main.DELETE_BACKUP]: { path: string }
    [Main.SPELLCHECK]: { addToDictionary?: string; fixSpelling?: string }
    [Main.URL]: string
    [Main.LANGUAGE]: { lang: string; strings: Dictionary }
    [Main.UPDATE_DATA_PATH]: { newPath: string; oldPath: string }
    [Main.LOG_ERROR]: ErrorLog
    [Main.GET_ERROR_LOG]: { logs: ErrorLog[] }
    [Main.CLEAR_ERROR_LOG]: void
    [Main.OPEN_FOLDER_PATH]: string
    [Main.GET_STORE_VALUE]: { file: "config" | keyof typeof _store; key: string }
    [Main.SET_STORE_VALUE]: { file: "config" | keyof typeof _store; key: string; value: any }
    [Main.DELETE_SHOWS]: { shows: { id: string; name: string }[] }
    [Main.DELETE_SHOWS_NI]: { shows: TrimmedShows }
    [Main.GET_EMPTY_SHOWS]: { cached: Shows }
    [Main.OUTPUT]: "true" | "false"
    [Main.DOES_MEDIA_EXIST]: { path: string; creationTime?: number; noCache?: boolean }
    [Main.GET_THUMBNAIL]: { input: string; size: number }
    [Main.SAVE_IMAGE]: { id?: string; path?: string; base64?: string; buffer?: ArrayBuffer; filePath?: string[]; format?: "png" | "jpg"; openFolder?: boolean }
    [Main.PDF_TO_IMAGE]: { filePath: string; returnImagesOnly?: boolean }
    [Main.READ_EXIF]: { id: string }
    [Main.MEDIA_CODEC]: { path: string }
    [Main.MEDIA_TRACKS]: { path: string }
    [Main.WEBSITE_CAPTURE]: { id: string; action: "start" | "stop" | "input" | "nav" | "zoom" | "thumbnail" | "sync"; url?: string; width?: number; height?: number; input?: any; nav?: "back" | "forward" | "reload" | "home"; zoom?: number }
    [Main.DOWNLOAD_LESSONS_MEDIA]: LessonsData[]
    [Main.MEDIA_DOWNLOAD]: { url: string; contentFile?: any }
    [Main.MEDIA_IS_DOWNLOADED]: { url: string; contentFile?: any }
    [Main.NOW_PLAYING]: { filePath: string; name: string; unknownLang: string[]; format: string; duration: number }
    // [Main.MEDIA_BASE64]: { id: string; path: string }[]
    [Main.READ_AUDIO_METADATA]: { filePath: string }
    [Main.CAPTURE_SLIDE]: { output: { [key: string]: Output }; resolution: Resolution }
    [Main.START_SLIDESHOW]: { path: string; program: string }
    [Main.PRESENTATION_CONTROL]: { action: string }
    [Main.START]: { ports: { [key: string]: number }; max: number; disabled: { [key: string]: boolean }; data: { [key: string]: ServerData } }
    [Main.SERVER_DATA]: { [key: string]: any }
    [Main.WEBSOCKET_START]: { port?: number; password?: string }
    [Main.API_TRIGGER]: { action: string; returnId: string; data: any }
    [Main.EMIT_OSC]: { signal: any; data: any }
    [Main.CHAT_RESPONSE]: ChatResponse
    [Main.CHAT_MESSAGE]: Pick<ChatMessage, "id" | "sender" | "direction" | "text" | "timestamp" | "metadata">
    [Main.GET_MIDI_OUTPUTS]: string[]
    [Main.GET_MIDI_INPUTS]: string[]
    [Main.SEND_MIDI]: any
    [Main.RECEIVE_MIDI]: any
    [Main.CLOSE_MIDI]: { id: string }
    [Main.GET_HID_DEVICES]: undefined
    [Main.RECEIVE_HID]: { path: string }
    [Main.CLOSE_HID]: { path: string }
    [Main.GET_LYRICS]: { song: LyricSearchResult }
    [Main.SEARCH_LYRICS]: { artist: string; title: string }
    [Main.RESTORE]?: { path: string }
    [Main.RECORDER]: { blob: ArrayBuffer; name: string; path?: string }
    [Main.SYSTEM_OPEN]: string

    [Main.LOCATE_MEDIA_FILE]: { filePath: string; folders: string[] }
    [Main.SET_MEDIA_FOLDER_PATH]: string
    [Main.GET_SIMILAR]: { paths: string[] }
    [Main.BUNDLE_MEDIA_FILES]: { openFolder?: boolean; outputPath?: string }
    [Main.MEDIA_FOLDER_COPY]: { paths: string[] }
    [Main.FILE_INFO]: string
    [Main.READ_FOLDER]: { path: string | string[]; depth?: number; generateThumbnails?: boolean; captureFolderContent?: boolean }
    [Main.READ_FILE]: { path: string; decodeTextBuffer?: boolean }
    [Main.OPEN_FOLDER]: { channel: string; title?: string; path?: string }
    [Main.OPEN_FILE]: { id: string; channel: string; title?: string; filter: any; multiple: boolean; read?: boolean }
    // SYNC
    [Main.CAN_SYNC]?: { id: SyncProviderId }
    [Main.GET_TEAMS]?: { id: SyncProviderId }
    [Main.CLOUD_DATA]: { id: SyncProviderId; churchId: string; teamId: string }
    [Main.CLOUD_SYNC]: { id: SyncProviderId; churchId: string; teamId: string; method: "merge" | "read_only" | "upload" | "replace" }
    [Main.RESTORE_CLOUD_BACKUP]: { id: SyncProviderId; churchId: string; teamId: string }
    [Main.GET_CONVERSATION_ID]: { teamId: string }
    [Main.SEND_SOCKET_MESSAGE]: { churchId: string; teamId: string; displayName: string; content: string }
    [Main.S3_SYNC_GET_CONFIG]: undefined
    [Main.S3_SYNC_SET_CONFIG]: S3Config | null
    // Provider-based routing
    [Main.PROVIDER_LOAD_SERVICES]: { providerId: ContentProviderId; cloudOnly?: boolean; data?: any }
    [Main.PROVIDER_DISCONNECT]: { providerId: ContentProviderId; scope?: string }
    [Main.PROVIDER_STARTUP_LOAD]: { providerId: ContentProviderId; scope?: string; data?: any; cloudOnly?: boolean }
    [Main.PROVIDER_FETCH_FOLDERS]: { providerId: ContentProviderId }
    [Main.PCO_LIVE_GET]: { serviceTypeId: string; planId: string }
    [Main.PCO_PUSHER_AUTH]: { socketId: string; channelName: string; serviceTypeId: string }
    [Main.PCO_FETCH_SERVICE_TREE]: undefined
    [Main.PCO_LOAD_PLAN]: { serviceTypeId: string; planId: string }
    [Main.PCO_CHECK_PLANS]: { plans: { serviceTypeId: string; planId: string }[] }
    [Main.ONSTAGE_LOAD_SERVICE]: { serviceId: string; data?: any }
    [Main.ONSTAGE_GET_TEAMS]: undefined
    [Main.ONSTAGE_SWITCH_TEAM]: { teamId: string }
    // Content Library
    [Main.GET_CONTENT_LIBRARY]: { providerId: ContentProviderId }
    [Main.GET_PROVIDER_CONTENT]: { providerId: ContentProviderId; key: string }
    [Main.CHECK_MEDIA_LICENSE]: { providerId: ContentProviderId; mediaId: string }
    // Timecode
    [Main.TIMECODE_START]: { type: "send" | "receive"; mode: TimecodeMode; framerate?: number; data?: any }
    [Main.TIMECODE_VALUE]: number
    [Main.TIMECODE_STATUS]: "play" | "pause" | "stop"
    [Main.TIMECODE_AUDIO_DATA]: { mode: TimecodeMode; buffer: Uint8Array }
    // Spotify
    [Main.SPOTIFY_GET_STATE]: undefined
    [Main.SPOTIFY_COMMAND]: { command: "playpause" | "next" | "prev" | "seek" | "setVolume" | "pause"; value?: number }
    // FFmpeg
    [Main.FFMPEG_CHECK]: undefined
    [Main.FFMPEG_DOWNLOAD]: undefined
    // Streaming encoder
    [Main.ENCODER_DETECT]: { force?: boolean } | undefined
    [Main.SET_RTMP_ENCODER]: { outputId: string; encoder: string }
    // AI
    [Main.AI_GET_MODELS]: { providerId: AIProviderId }
    [Main.AI_LISTEN_START]: { engine: string; engineOptions: SttEngineOptions }
    [Main.AI_AUDIO_DATA]: { buffer: Uint8Array }
    [Main.AI_GET_STATUS]: { engineId?: string; modelId?: string; customPath?: string } | undefined
    [Main.AI_SETUP]: AiSetupOptions
    [Main.AI_SET_KEY]: { providerId: AIProviderId; key: string }
    [Main.AI_LLM_COMPLETE]: { providerId: AIProviderId; model: string; options: { systemPrompt?: string; prompt: string; jsonSchema?: any; temperature?: number; maxTokens?: number } }
    // ChurchTools
    [Main.CHURCHTOOLS_TEST_CONNECTION]: {
        baseUrl: string
        authMethod?: "oauth" | "pat"
        clientId?: string
        clientSecret?: string
        pat?: string
    }
    [Main.CHURCHTOOLS_CHECK_PERMISSIONS]: {
        baseUrl: string
        authMethod?: "oauth" | "pat"
        clientId?: string
        clientSecret?: string
        pat?: string
    }
    [Main.CHURCHTOOLS_SAVE_CREDENTIALS]: {
        baseUrl?: string
        pat?: string
        /** Explicit confirmation to store the token unencrypted when safeStorage is unavailable. */
        allowPlaintext?: boolean
        /** Remove the stored address and token instead of saving new ones. */
        clear?: boolean
    }
    [Main.CHURCHTOOLS_GET_STATUS]: undefined
    [Main.CHURCHTOOLS_GET_EVENTS]: {
        fromDate?: string
        toDate?: string
        /** Only return events that have an agenda (used by the import preview). */
        agendaOnly?: boolean
    }
    [Main.CHURCHTOOLS_DOWNLOAD_FILES]: {
        eventFiles: ChurchToolsEventFile[]
        options?: ChurchToolsDownloadOptions
    }
    [Main.CHURCHTOOLS_IMPORT_EVENT]: {
        eventId: number
        config?: {
            localSongsFolder?: string
            attachmentOptions?: Partial<ChurchToolsAttachmentOptions> & { allowedAttachmentTypes?: string[] }
        }
    }
}

export interface MainReturnPayloads {
    // DEV
    [Main.IS_DEV]: boolean
    [Main.GET_CACHE_PATH]: string
    // APP
    [Main.VERSION]: string
    [Main.GET_OS]: OS
    [Main.DEVICE_ID]: string
    [Main.GET_DEVICE_NAME]: string
    [Main.IP]: string[]
    [Main.CHECK_RAM_USAGE]: { total: number; free: number; performanceMode: boolean }
    ///
    // [Main.SAVE]: { closeWhenFinished: boolean; customTriggers: any } | Promise<void>
    [Main.BACKUPS]: { path: string; name: string; date: number; size: number }[]
    [Main.SHOWS]: TrimmedShows
    // STORES
    [Main.SYNCED_SETTINGS]: { [key in SaveListSyncedSettings]: any }
    [Main.STAGE]: StageLayouts
    [Main.PROJECTS]: { projects: Projects; folders: Folders; projectTemplates: Projects }
    [Main.OVERLAYS]: Overlays
    [Main.TEMPLATES]: Templates
    [Main.EVENTS]: { [key: string]: Event }
    [Main.MEDIA]: Media
    [Main.THEMES]: { [key: string]: Themes }
    [Main.DRIVE_API_KEY]: any
    [Main.HISTORY]: { undo: History[]; redo: History[] }
    [Main.USAGE]: any
    [Main.CACHE]: any
    // WINDOW
    [Main.CLOSE]: boolean | void
    [Main.MAXIMIZED]: boolean
    /////////////////////
    [Main.GET_CONFIG_DATA]: string
    [Main.BIBLE]: { id: string; error?: string; content?: [string, Bible] }
    [Main.SHOW]: { id: string; error?: string; content?: [string, Show] }
    ///
    [Main.GET_DISPLAYS]: Display[]
    [Main.GET_PATHS]: MainFilePaths
    [Main.DATA_PATH]: string
    [Main.GET_STORE_VALUE]: any
    [Main.DELETE_SHOWS]: { deleted: string[] }
    [Main.DELETE_SHOWS_NI]: { deleted: string[] } | undefined
    [Main.GET_EMPTY_SHOWS]: Promise<{ id: string; name: string }[] | undefined>
    [Main.FULL_SHOWS_LIST]: string[]
    [Main.GET_SCREENS]: Promise<{ name: string; id: string }[]>
    [Main.GET_GRAPHICS_DEVICES]: Promise<{ value: string; label: string }[]>
    [Main.GET_PERFORMANCE_METRICS]: PerformanceMetrics
    [Main.GET_WINDOWS]: Promise<{ name: string; id: string }[]>
    [Main.DOES_MEDIA_EXIST]: Promise<{ path: string; exists: boolean; creationTime?: number }>
    [Main.GET_THUMBNAIL]: Promise<{ output: string; input: string; size: number }>
    [Main.PDF_TO_IMAGE]: Promise<{ images: string[]; name: string } | undefined>
    [Main.READ_EXIF]: Promise<{ id: string; exif: ExifData | undefined }>
    [Main.MEDIA_CODEC]: Promise<MediaCodecInfo>
    [Main.MEDIA_TRACKS]: Promise<{ path: string; tracks: Subtitle[] }>
    [Main.MEDIA_IS_DOWNLOADED]: Promise<{ path: string; buffer: Buffer | null; protectedUrl?: string | null; isDownloading?: boolean } | null>
    // [Main.MEDIA_BASE64]: { id: string; content: string }[]
    [Main.READ_AUDIO_METADATA]: Promise<any>
    [Main.CAPTURE_SLIDE]: Promise<{ base64: string } | null>
    [Main.SLIDESHOW_GET_APPS]: string[]
    [Main.GET_MIDI_OUTPUTS]: { name: string }[]
    [Main.GET_MIDI_INPUTS]: { name: string }[]
    [Main.GET_HID_DEVICES]: Promise<any[]>
    [Main.GET_LYRICS]: Promise<{ lyrics: string; source: string; title: string; artist: string }>
    [Main.SEARCH_LYRICS]: Promise<LyricSearchResult[]>
    [Main.GET_SIMILAR]: { path: string; name: string }[]
    [Main.RESTORE_CLOUD_BACKUP]: Promise<{ success: boolean; error?: string }>
    [Main.MEDIA_FOLDER_COPY]: Promise<boolean>
    [Main.LOCATE_MEDIA_FILE]: Promise<{ path: string; hasChanged: boolean } | null>
    [Main.GET_MEDIA_FOLDER_PATH]: string
    [Main.READ_BIBLES_FOLDER]: { path: string; name: string }[]
    [Main.FILE_INFO]: { path: string; stat: Stats; extension: string; folder: boolean } | null
    [Main.READ_FOLDER]: Promise<{ [key: string]: FileFolder }>
    [Main.READ_FILE]: { content: string }
    // SYNC
    [Main.CAN_SYNC]: Promise<boolean>
    [Main.GET_TEAMS]: Promise<{ id: string; churchId: string; name: string }[]>
    [Main.CLOUD_DATA]: Promise<boolean>
    [Main.CLOUD_SYNC]: Promise<{ success?: boolean; error?: string; changedFiles?: any[]; downloadedShowIds?: string[]; replacedShows?: string[] }>
    [Main.GET_CONVERSATION_ID]: Promise<string | null>
    [Main.SEND_SOCKET_MESSAGE]: Promise<boolean>
    [Main.S3_SYNC_GET_CONFIG]: S3PublicConfig | null
    [Main.S3_SYNC_SET_CONFIG]: Promise<{ success: boolean; error?: string }>
    // Provider-based routing
    [Main.PROVIDER_CONNECTIONS]: { [key in ContentProviderId]?: boolean }
    [Main.PROVIDER_DISCONNECT]: { success: boolean }
    [Main.PROVIDER_FETCH_FOLDERS]: Promise<PCOFolderTreeNode[]>
    [Main.PCO_FETCH_SERVICE_TREE]: Promise<PCOFolderTreeNode[]>
    [Main.PCO_CHECK_PLANS]: Promise<{ planId: string; updatedAt: string; itemsCount: number; missing?: boolean }[]>
    [Main.PCO_LIVE_GET]: Promise<{ liveId: string | null; liveChannel: string | null; orgId: string | null; liveStartAt: string | null; liveEndAt: string | null; length: number | null; isPreService: boolean; serviceStartAt: string | null; serviceEndAt: string | null } | null>
    [Main.PCO_PUSHER_AUTH]: Promise<{ auth: string; channel_data?: string } | null>
    [Main.ONSTAGE_GET_TEAMS]: Promise<{ id: string; name: string; current: boolean }[]>
    [Main.ONSTAGE_SWITCH_TEAM]: Promise<{ success: boolean }>
    // Content Library
    [Main.GET_CONTENT_PROVIDERS]: { providerId: ContentProviderId; displayName: string; hasContentLibrary: boolean }[]
    [Main.GET_CONTENT_LIBRARY]: Promise<ContentLibraryCategory[]>
    [Main.GET_PROVIDER_CONTENT]: Promise<ContentFile[]>
    [Main.CHECK_MEDIA_LICENSE]: Promise<MediaLicense | null>
    // Timecode
    [Main.TIMECODE_VALUE]: number | void
    [Main.TIMECODE_AUDIO_DATA]: Buffer | void
    [Main.TIMECODE_STATUS]: "play" | "pause" | "stop" | void
    // Spotify
    [Main.SPOTIFY_GET_STATE]: Promise<SpotifyState | null>
    [Main.SPOTIFY_COMMAND]: Promise<boolean>
    // FFmpeg
    [Main.FFMPEG_CHECK]: Promise<{ installed: boolean; path?: string }>
    [Main.FFMPEG_DOWNLOAD]: Promise<{ success: boolean; error?: string }>
    // Streaming encoder
    [Main.ENCODER_DETECT]: Promise<EncoderDetection>
    // AI
    [Main.AI_GET_BIN]: Promise<{ path: string; name: string; size: number }[]>
    [Main.AI_LISTEN_START]: Promise<{ started: boolean; error?: string }>
    [Main.AI_GET_STATUS]: Promise<{ [key: string]: EngineStatus }>
    [Main.AI_SETUP]: Promise<boolean>
    [Main.AI_SET_KEY]: Promise<boolean>
    [Main.AI_LLM_COMPLETE]: Promise<{ text: string; error?: string; code?: string; retryAfter?: number }>
    // PROVIDERS
    [Main.PROVIDER_STARTUP_LOAD]: Promise<boolean>
    // ChurchTools
    [Main.CHURCHTOOLS_TEST_CONNECTION]: Promise<{ success: boolean; message: string; errorCode?: ChurchToolsErrorCode }>
    [Main.CHURCHTOOLS_SAVE_CREDENTIALS]: Promise<{ success: boolean; encrypted: boolean; error?: string }>
    [Main.CHURCHTOOLS_GET_STATUS]: Promise<{ hasStoredPat: boolean; encryptionAvailable: boolean; baseUrl: string }>
    [Main.CHURCHTOOLS_CHECK_PERMISSIONS]: Promise<{ success: boolean; missing: string[]; message?: string; errorCode?: ChurchToolsErrorCode }>
    [Main.CHURCHTOOLS_GET_EVENTS]: Promise<{ success: true; events: ChurchToolsEvent[] } | { success: false; error: string; errorCode?: ChurchToolsErrorCode }>
    [Main.CHURCHTOOLS_DOWNLOAD_FILES]: Promise<{ success: true; files: ChurchToolsDownloadedFile[] } | { success: false; error: string; errorCode?: ChurchToolsErrorCode }>
    [Main.CHURCHTOOLS_IMPORT_EVENT]: Promise<{ success: boolean; message: string; data?: ChurchToolsImportProjectData; errorCode?: ChurchToolsErrorCode }>
}

///////////

export type ToMainSendValue2<ID extends Main> = ID extends keyof MainReturnPayloads ? MainReturnPayloads[ID] : never
export type MainSendValue<ID extends Main> = ID extends keyof MainSendPayloads ? MainSendPayloads[ID] : never

export type MainReceiveData<ID extends Main> = ID extends keyof MainSendPayloads ? MainSendPayloads[ID] : undefined
export type MainReceiveValue<ID extends Main = Main> = {
    channel: ID
    data: MainReceiveData<ID>
}

type MainHandler<ID extends Main> = (data: ID extends keyof MainSendPayloads ? MainSendPayloads[ID] : undefined, e: Electron.IpcMainEvent) => ID extends keyof MainReturnPayloads ? MainReturnPayloads[ID] : void
export type MainResponses = {
    [ID in Main]: MainHandler<ID>
}
