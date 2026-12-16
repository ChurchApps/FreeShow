import { get } from "svelte/store"
import { translateText } from "../../../../utils/language"
import { shows } from "../../../../stores"
import { getSelectedChurchToolsArrangement } from "../../../../converters/churchtoolsSongMatching"
import type { ChurchToolsArrangement, ChurchToolsSong } from "../../../../../electron/contentProviders/churchtools/types"
import type { ConvertedFile, EventFile, SongStatusInfo, StatusChipInfo } from "./previewTypes"

type SongLike = {
    churchToolsSong?: ChurchToolsSong
    freeShowShowId?: string
    matchType?: string
    confidence?: number
    matched?: { freeShowShowId?: string; matchType?: string; confidence?: number; churchToolsSong?: ChurchToolsSong }
    lyrics?: string[] | null
    error?: string
}

function getMatchInfo(song: SongLike) {
    const nested = song.matched
    return {
        freeShowShowId: song.freeShowShowId || nested?.freeShowShowId,
        matchType: song.matchType || nested?.matchType || "none",
        confidence: song.confidence ?? nested?.confidence
    }
}

function getChurchToolsSong(song: SongLike): ChurchToolsSong | undefined {
    return song.churchToolsSong || song.matched?.churchToolsSong
}

export function hasSongLyrics(song: SongLike): boolean {
    const churchToolsSong = getChurchToolsSong(song)
    return !!(song.lyrics?.length || churchToolsSong?.localLyrics?.length || churchToolsSong?.sngLyrics?.length)
}

export function getSelectedArrangement(song: SongLike): ChurchToolsArrangement | undefined {
    const churchToolsSong = getChurchToolsSong(song)
    if (!churchToolsSong) return undefined
    return getSelectedChurchToolsArrangement(churchToolsSong)
}

function getFoundTooltip(matchType: string): string {
    if (matchType === "ccli") return translateText("churchtools.match_ccli")
    if (matchType === "title_artist" || matchType === "exact") return translateText("churchtools.match_title_artist")
    if (matchType === "manual") return translateText("churchtools.manual_match")
    return translateText("churchtools.chip_found_tooltip")
}

/** Returns the display status for a song (agenda row or songs tab). */
export function getSongStatus(song: SongLike): SongStatusInfo {
    const match = getMatchInfo(song)
    const lyrics = hasSongLyrics(song)

    if (song.error) {
        return {
            text: translateText("churchtools.chip_failed"),
            tone: "error",
            icon: "warning",
            title: song.error,
            secure: false,
            isNew: false,
            skipped: false,
            needsReview: true
        }
    }

    if (match.freeShowShowId) {
        const secure = match.matchType !== "title_only"
        if (secure) {
            return {
                text: translateText("churchtools.chip_found"),
                tone: "success",
                icon: "check",
                title: getFoundTooltip(match.matchType),
                secure: true,
                isNew: false,
                skipped: false,
                needsReview: false
            }
        }

        return {
            text: translateText("churchtools.chip_check_title"),
            tone: "warning",
            icon: "tip",
            title: translateText("churchtools.match_title_only"),
            secure: false,
            isNew: false,
            skipped: false,
            needsReview: true
        }
    }

    if (!lyrics) {
        return {
            text: translateText("churchtools.chip_no_lyrics_skipped"),
            tone: "warning",
            icon: "warning",
            title: translateText("churchtools.chip_no_lyrics_skipped_tooltip"),
            secure: false,
            isNew: true,
            skipped: true,
            needsReview: true
        }
    }

    return {
        text: translateText("churchtools.chip_new"),
        tone: "neutral",
        icon: "add",
        title: translateText("churchtools.chip_new_tooltip"),
        secure: false,
        isNew: true,
        skipped: false,
        needsReview: true
    }
}

/** Detail facts for a song card: key, arrangement and lyrics availability. */
export function getSongDetailParts(song: SongLike): string[] {
    const arrangement = getSelectedArrangement(song)
    const parts: string[] = []

    if (arrangement?.key) parts.push(`${translateText("churchtools.key")}: ${arrangement.key}`)
    if (arrangement?.name) parts.push(arrangement.name)
    if (hasSongLyrics(song)) parts.push(translateText("churchtools.lyrics_available"))

    return parts
}

function normalizeShowName(name: string): string {
    return String(name || "")
        .normalize("NFKC")
        .replace(/\s*\((?:importiert|imported)\)\s*$/i, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
}

/**
 * Finds a library show with the same (normalized) name. Used to warn before a
 * ChurchTools song would be created as a duplicate.
 */
export function findExistingShowByName(name: string): { id: string; name: string } | null {
    const target = normalizeShowName(name)
    if (!target) return null
    for (const [id, show] of Object.entries(get(shows) || {})) {
        if (normalizeShowName(show?.name || "") === target) return { id, name: show?.name || "" }
    }
    return null
}

/**
 * Picks the internal FreeShow icon that matches the agenda row type.
 * Headers and text use neutral icons; only real songs get the music icon.
 */
export function getAgendaItemIcon(item: { type?: string; title?: string | null }): string {
    if (item.type === "song") return "music"
    if (item.type === "header") return "list"

    const name = String(item.title || "").toLowerCase()
    if (/\.pdf\b/.test(name)) return "pdf"
    if (/\.(?:pptx?|odp)\b/.test(name)) return "ppt"
    if (/\.(?:mp4|mov|mkv|webm|avi)\b/.test(name)) return "movie"
    if (/\.(?:mp3|wav|m4a|ogg|flac)\b/.test(name)) return "audio"
    if (/\.(?:jpe?g|png|gif|webp|bmp)\b/.test(name)) return "image"
    if (/\.sng\b/.test(name)) return "music"
    if (/\.(?:docx?|txt)\b/.test(name)) return "document"
    return "text"
}

function getBaseName(name: string): string {
    return name
        .replace(/\.[a-z0-9]{1,6}$/i, "")
        .trim()
        .toLowerCase()
}

/**
 * Type icons for agenda rows whose title has no file extension.
 * ChurchTools often keeps the file in the event files list while the agenda
 * entry only shows a plain title - match both by their base name.
 */
export function getAgendaIconHints(items: { index?: number; title?: string | null; type?: string }[], files: EventFile[]): Record<number, string> {
    const hints: Record<number, string> = {}
    const fileEntries = files
        .filter((file) => file.domainType === "file")
        .map((file) => ({ base: getBaseName(file.title || getFileNameFromUrl(file.frontendUrl)), icon: getFileIcon(file) }))
        .filter((entry) => entry.base)

    items.forEach((item, index) => {
        if (item.type === "header" || item.type === "song") return
        if (getAgendaItemIcon(item) !== "text") return

        const base = getBaseName(String(item.title || ""))
        if (!base) return
        const matches = fileEntries.filter((entry) => entry.base === base)
        if (matches.length === 1) hints[item.index ?? index] = matches[0].icon
    })

    return hints
}

export function formatFileSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return ""
    const mb = bytes / (1024 * 1024)
    if (mb >= 10) return `${Math.round(mb)} MB`
    if (mb >= 1) return `${mb.toFixed(1)} MB`
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function isFileTooLarge(file: EventFile, maxAttachmentSizeMB: number): boolean {
    if (!file.size || file.domainType === "link") return false
    return file.size > maxAttachmentSizeMB * 1024 * 1024
}

function getConvertedFile(file: EventFile, convertedFiles?: ConvertedFile[]): ConvertedFile | undefined {
    return convertedFiles?.find((converted) => converted.id === file.id)
}

export function isFileSelected(file: EventFile, selectedFiles: Record<string, boolean> | undefined, maxAttachmentSizeMB: number): boolean {
    const selected = selectedFiles?.[file.id]
    if (selected !== undefined) return selected
    return !isFileTooLarge(file, maxAttachmentSizeMB)
}

/** Status chip for an attachment row. */
export function getFileStatus(file: EventFile, convertedFiles: ConvertedFile[] | undefined, maxAttachmentSizeMB: number): StatusChipInfo | null {
    const converted = getConvertedFile(file, convertedFiles)

    if (converted?.type === "error" || file.type === "error") {
        return {
            text: translateText("churchtools.chip_failed"),
            tone: "error",
            icon: "warning",
            title: converted?.error
        }
    }

    if (file.domainType === "link") {
        return {
            text: translateText("churchtools.chip_link"),
            tone: "neutral",
            icon: "web"
        }
    }

    if (isFileTooLarge(file, maxAttachmentSizeMB)) {
        return {
            text: translateText("churchtools.chip_too_large", null, [String(maxAttachmentSizeMB)]),
            tone: "warning",
            icon: "warning",
            title: translateText("churchtools.chip_too_large_tooltip", null, [String(maxAttachmentSizeMB)])
        }
    }

    if (file.localPath || converted?.localPath) {
        return {
            text: translateText("churchtools.chip_ready"),
            tone: "success",
            icon: "check"
        }
    }

    return null
}

/** File name from a ChurchTools URL, used when the title has no extension. */
function getFileNameFromUrl(url?: string): string {
    if (!url) return ""
    try {
        const parsed = new URL(url)
        const fileName = parsed.searchParams.get("filename") || parsed.searchParams.get("fileName")
        if (fileName) return fileName
        return decodeURIComponent(parsed.pathname.split("/").pop() || "")
    } catch {
        return url.split(/[?#]/)[0].split("/").pop() || ""
    }
}

export function getFileIcon(file: EventFile): string {
    if (file.domainType === "link") return "web"

    // ChurchTools often stores a title without an extension, while the download
    // URL still contains the real file name - use it for the type icon.
    const name = `${file.title || ""} ${file.type || ""} ${getFileNameFromUrl(file.frontendUrl)}`.toLowerCase()
    if (/\.(pptx?|odp)\b/.test(name)) return "ppt"
    if (/\.pdf\b/.test(name)) return "pdf"
    if (/\.(jpe?g|png|gif|webp|bmp)\b/.test(name)) return "image"
    if (/\.(mp4|mov|mkv|webm|avi)\b/.test(name)) return "movie"
    if (/\.(mp3|wav|m4a|ogg|flac)\b/.test(name)) return "audio"
    return "document"
}
