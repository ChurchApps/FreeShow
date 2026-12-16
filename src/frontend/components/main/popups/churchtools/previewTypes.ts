import type { ChurchToolsEventFull, ChurchToolsAgendaItem, ChurchToolsSong } from "../../../../../electron/contentProviders/churchtools/types"

export type SongMatchType = "exact" | "title_artist" | "title_only" | "ccli" | "manual" | "none"

/** A song from the ChurchTools event, together with its FreeShow library match. */
export type SongMatch = {
    churchToolsSong: ChurchToolsSong
    freeShowShowId?: string
    freeShowShowName?: string
    confidence?: number
    matchType?: SongMatchType
    import?: boolean
    matched?: { freeShowShowId?: string; freeShowShowName?: string; matchType?: string; confidence?: number; churchToolsSong?: ChurchToolsSong }
    lyrics?: string[] | null
    /** Set when importing this song failed (for example a broken download). */
    error?: string
}

/** A single agenda row as produced by `showImportPreview`. */
export type AgendaRow = Omit<ChurchToolsAgendaItem, "song"> & {
    index?: number
    bibleVerses?: string[]
    hasAttachment?: boolean
    song?: (NonNullable<ChurchToolsAgendaItem["song"]> & { matched?: SongMatch; lyrics?: string[] | null }) | null
}

export type ServiceLead = {
    serviceName: string
    persons: { fullname: string; shortname: string; imageUrl?: string; imageName?: string }[]
}

export type EventFile = {
    id: string
    title: string
    domainType: "file" | "link"
    domainIdentifier: string
    frontendUrl: string
    localPath?: string
    type?: string
    size?: number
}

export type ConvertedFile = {
    id: string
    title: string
    originalUrl: string
    localPath: string
    type: "pdf" | "pptx" | "ppt" | "sng" | "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "mp4" | "mov" | "webm" | "m4v" | "error"
    originalType?: string
    error?: string
}

export type PreviewData = {
    event?: ChurchToolsEventFull
    agendaItems?: AgendaRow[]
    songs?: SongMatch[]
    bibleVerses?: string[]
    bibleVersesSelected?: Record<string, boolean>
    serviceLeads?: ServiceLead[]
    serviceSlidesSelected?: Record<string, boolean>
    eventFiles?: EventFile[]
    selectedFiles?: Record<string, boolean>
    convertedFiles?: ConvertedFile[]
    attachmentOptions?: {
        importAttachments?: boolean
        convertPptxToSlides?: boolean
        convertPdfToSlides?: boolean
        importImagesAsSlides?: boolean
        maxAttachmentSizeMB?: number
    }
}

export type TabId = "agenda" | "songs" | "bible" | "files" | "team" | "options"

export type TabItem = {
    id: TabId
    label: string
    count?: number
    tone?: "" | "warning" | "error"
    title?: string
}

export type ImportOptions = {
    createServiceSlides: boolean
    showTeamImages: boolean
    showTeamNicknames: boolean
    importFiles: boolean
    importSongs: boolean
    /** Only link songs that already exist in FreeShow; never create new ones. */
    linkSongsOnly: boolean
    convertPptxToPdf: boolean
    convertPdfToSlides: boolean
    importImagesAsSlides: boolean
    /** Also create a slide for every agenda heading (off by default). */
    importHeadersAsSlides: boolean
    maxAttachmentSizeMB: number
}

export type StatusTone = "success" | "warning" | "neutral" | "error"

export type StatusChipInfo = {
    text: string
    tone: StatusTone
    icon: string
    title?: string
}

export type SongStatusInfo = StatusChipInfo & {
    /** True when the song has a confident FreeShow match (nothing to review). */
    secure: boolean
    /** True when importing will create a new FreeShow song. */
    isNew: boolean
    /** True when the song has no ChurchTools lyrics and will be skipped. */
    skipped: boolean
    needsReview: boolean
}
