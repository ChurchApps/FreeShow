/**
 * Shared types for the ChurchTools integration.
 */
// import type { ContentFile, ContentLibraryCategory } from "../base/types"

/**
 * ChurchTools API Scopes
 * Based on ChurchTools REST API permissions
 */
export type ChurchToolsScopes = "calendar" | "services" | "songs" | "events" | "persons" | "files" | "pat"

/**
 * ChurchTools Authentication Data
 */
export interface ChurchToolsAuthData {
    access_token: string
    refresh_token: string
    token_type: "Bearer"
    created_at: number
    expires_in: number
    scope: ChurchToolsScopes
}

/**
 * ChurchTools API Request Data
 */
export interface ChurchToolsRequestData {
    endpoint: string
    authenticated: boolean
    params?: Record<string, string>
    method?: "GET" | "POST" | "PUT" | "DELETE"
    data?: unknown
}

/** A ChurchTools attachment after download/conversion. */
export interface ChurchToolsDownloadedFile {
    id: string
    title: string
    originalUrl: string
    localPath: string
    type: string
    originalType?: string
    error?: string
}

/** Options accepted when downloading and converting ChurchTools event attachments. */
export interface ChurchToolsDownloadOptions {
    convertPptxToPdf?: boolean
    maxAttachmentSizeMB?: number
    selectedFiles?: Record<string, boolean>
}

/** Attachment settings chosen in the ChurchTools import preview. */
export interface ChurchToolsAttachmentOptions {
    importAttachments: boolean
    convertPptxToSlides: boolean
    convertPdfToSlides: boolean
    importImagesAsSlides: boolean
    maxAttachmentSizeMB: number
}

/** Payload returned to the renderer after loading a ChurchTools event for import. */
export interface ChurchToolsImportProjectData {
    type: "churchtools_project"
    event: ChurchToolsEventFull
    agenda: ChurchToolsAgenda
    songs: ChurchToolsSong[]
    services: ChurchToolsService[]
    serviceLeads: ChurchToolsServiceLead[]
    eventFiles: ChurchToolsEventFile[]
    attachmentOptions: ChurchToolsAttachmentOptions
    timestamp: number
}

/**
 * ChurchTools Event (from API)
 */
export interface ChurchToolsEvent {
    id: number
    name: string
    startDate: string
    endDate: string
    calendar?: {
        domainIdentifier: string
        title: string
    }
}

/** Event list entry enriched with agenda counts (only when agendaOnly was requested). */
export type ChurchToolsEventSummary = ChurchToolsEvent & {
    agendaItemCount?: number
    songCount?: number
    /** The agenda request failed (permission, network, ...), so the agenda is unknown. */
    agendaError?: boolean
}

/**
 * ChurchTools Full Event with agenda and files
 */
export interface ChurchToolsEventFull extends ChurchToolsEvent {
    eventFiles: ChurchToolsEventFile[]
    eventServices: ChurchToolsEventService[]
}

/**
 * ChurchTools Event File
 */
export interface ChurchToolsEventFile {
    id?: string
    title: string
    domainType: "file" | "link"
    domainIdentifier: string
    frontendUrl: string
    apiUrl?: string
    imageUrl?: string
}

/**
 * ChurchTools Event Service (team member assignment)
 */
export interface ChurchToolsEventService {
    person?: {
        domainIdentifier: string
    }
    name?: string
    serviceId: number
}

/**
 * ChurchTools Service Definition
 */
export interface ChurchToolsService {
    id: number
    name: string | null
}

/**
 * ChurchTools Person
 */
export interface ChurchToolsPerson {
    id: number
    firstName: string
    lastName: string
    nickname?: string | null
    image?: {
        name: string | null
        imageUrl: string | null
    } | null
}

/**
 * ChurchTools Agenda Item
 */
export interface ChurchToolsAgendaItem {
    title: string
    type: "header" | "text" | "song"
    meta: {
        modifiedDate: string
    }
    song?: {
        songId: number
        arrangementId: number
        title: string
        arrangement: string
        key: string | null
        isDefault: boolean
    }
}

/**
 * ChurchTools Agenda
 */
export interface ChurchToolsAgenda {
    id: number
    items: ChurchToolsAgendaItem[]
}

/**
 * ChurchTools Song
 */
export interface ChurchToolsSong {
    id: number
    name: string
    author: string | null
    ccli: string | null
    arrangements: ChurchToolsArrangement[]
    tags: ChurchToolsTag[]
    /** Lyrics discovered in the user's local song folder. */
    localLyrics?: string[]
    /** Lyrics downloaded from a ChurchTools arrangement file. */
    sngLyrics?: string[]
    selectedArrangementId?: number | null
    /** Agenda item index for songs resolved from plain-text agenda entries. */
    agendaItemIndex?: number
}

/**
 * ChurchTools Arrangement
 */
export interface ChurchToolsArrangement {
    id: number
    arrangementId?: number
    name: string
    isDefault: boolean
    source?: {
        name: string | null
        shorty: string | null
    }
    sourceReference: string | null
    key: string | null
    beat: string | null
    tempo: number | null
    duration: number | null
    files: ChurchToolsFile[]
    /** Links attached to this song arrangement (for example YouTube references). */
    links?: ChurchToolsArrangementLink[]
    // Internal: parsed .sng header
    _sng_header?: string[]
}

/**
 * Link attached to a ChurchTools song arrangement.
 * Field names are based on the arrangement.links API response shape.
 */
export interface ChurchToolsArrangementLink {
    name?: string | null
    filename?: string | null
    fileUrl?: string | null
    domainType?: string
    domainId?: string | number | null
}

/**
 * ChurchTools File
 */
export interface ChurchToolsFile {
    name: string
    fileUrl?: string
    url?: string
    frontendUrl?: string
    apiUrl?: string
}

/**
 * ChurchTools Tag
 */
export interface ChurchToolsTag {
    id: number
    name: string
}

/**
 * ChurchTools Calendar
 */
export interface ChurchToolsCalendar {
    id: number
    name: string
}

/**
 * ChurchTools Calendar Appointment
 */
export interface ChurchToolsCalendarAppointment {
    title: string
    subtitle: string | null
    description: string | null
    image: {
        name: string | null
        imageUrl: string | null
    } | null
    link: string | null
    isInternal: boolean
    startDate: string
    endDate: string
    allDay: boolean
    repeatId: number | null
    repeatFrequency: number | null
    address: {
        name: string | null
        street: string | null
        zip: string | null
        city: string | null
    } | null
}

/**
 * ChurchTools API Permissions
 */
export interface ChurchToolsPermissions {
    churchdb: {
        view: boolean
        "view alldata": number[]
        "security level person": number[]
    }
    churchcal: {
        view: boolean
        "view category": number[]
    }
    churchservice: {
        "edit events": number[]
        view: boolean
        "view servicegroup": number[]
        "view history": boolean
        "view events": number[]
        "view agenda": number[]
        "view songcategory": number[]
    }
}

/**
 * ChurchTools API Info
 */
export interface ChurchToolsInfo {
    version: string
}

/**
 * ChurchTools Song Statistics Result
 */
export interface ChurchToolsServiceLead {
    serviceName: string
    persons: {
        fullname: string
        shortname: string
        imageUrl?: string | null
        imageName?: string | null
    }[]
}

/**
 * ChurchTools Configuration for FreeShow
 * ChurchTools Configuration for FreeShow
 */
export interface ChurchToolsConfig {
    baseUrl: string
    pat?: string
    // Common fields
    replacements?: Record<string, string>
    autoImport?: boolean
    importOptions?: {
        downloadFiles?: boolean
        downloadSongs?: boolean
        uploadSongSheets?: boolean
        createServiceSlides?: boolean
        createAppointmentSlides?: boolean
        assignBackgrounds?: boolean
        convertPptxToPdf?: boolean
    }
    attachmentOptions?: Partial<ChurchToolsAttachmentOptions> & {
        allowedAttachmentTypes?: string[]
    }
    songOrigin?: string
    projectTemplate?: string
    songbeamer?: {
        outputDir: string
        powerpoint?: {
            services?: {
                templatePptx?: string
                portraitsDir?: string
            }
            appointments?: {
                templatePptx?: string
                lookAheadWeeks?: number
                weekly?: {
                    regularDatetimeFormat?: string
                    alldayDatetimeFormat?: string
                    multidayDatetimeFormat?: string
                    subtitlePriority?: string[]
                }
                irregular?: {
                    regularDatetimeFormat?: string
                    alldayDatetimeFormat?: string
                    multidayDatetimeFormat?: string
                    subtitlePriority?: string[]
                }
            }
        }
        slides?: {
            datetimeFormat?: string
            opening?: { content: string }
            closing?: { content: string }
            insert?: {
                keywords: string[]
                content: string
            }[]
        }
        color?: Record<string, { color: string; bgcolor?: string }>
    }
    immich?: {
        baseUrl: string
        loginToken: string
        includeGlobbings?: string[]
        excludeGlobbings?: string[]
        uploadTags?: string[]
        backgroundsAlbum?: string
    }
}
