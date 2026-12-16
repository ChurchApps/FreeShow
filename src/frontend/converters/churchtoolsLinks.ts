import type { ChurchToolsEventFile, ChurchToolsSong } from "../../electron/contentProviders/churchtools/types"

export interface ChurchToolsYouTubeLink {
    type: "youtube"
    id: string
    name: string
    startAt: number
    sourceUrl: string
}

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"])

export function getSafeChurchToolsLinkUrl(input: string): string | null {
    try {
        const url = new URL(String(input || "").trim())
        if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null
        return url.toString()
    } catch {
        return null
    }
}

function parseVideoStartTime(url: URL): number {
    const hashTime = url.hash.match(/(?:^#|[&#])t=([^&#]+)/i)?.[1]
    const value = url.searchParams.get("t") || url.searchParams.get("start") || hashTime || ""
    const text = value.trim().toLowerCase()
    if (/^\d+(?:\.\d+)?s?$/.test(text)) return Math.max(0, Math.floor(Number.parseFloat(text)))
    const clock = text.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/)
    if (clock) return Number(clock[1]) * (clock[3] === undefined ? 60 : 3600) + Number(clock[2]) * (clock[3] === undefined ? 1 : 60) + Number(clock[3] || 0)
    const parts = text.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/)
    if (!parts || !parts[0]) return 0
    return Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0)
}

/** Parses only known YouTube URL shapes. Other ChurchTools links remain visible but are not treated as media. */
export function parseChurchToolsYouTubeLink(input: string, title = ""): ChurchToolsYouTubeLink | null {
    const safeUrl = getSafeChurchToolsLinkUrl(input)
    if (!safeUrl) return null

    const url = new URL(safeUrl)
    const host = url.hostname.toLowerCase()
    if (!YOUTUBE_HOSTS.has(host)) return null

    const segments = url.pathname.split("/").filter(Boolean)
    let id = ""
    if (host === "youtu.be") id = segments[0] || ""
    else if (url.pathname === "/watch") id = url.searchParams.get("v") || ""
    else {
        const route = segments.findIndex((part) => ["embed", "shorts", "live", "v"].includes(part.toLowerCase()))
        if (route >= 0) id = segments[route + 1] || ""
    }

    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null
    return {
        type: "youtube",
        id,
        name: String(title || "").trim() || `YouTube video (${id})`,
        startAt: parseVideoStartTime(url),
        sourceUrl: safeUrl
    }
}

type ChurchToolsPlayerProjectItem = {
    id: string
    type: "player"
    name: string
    data: { type: "youtube"; id: string; name: string; startAt: number; sourceUrl: string }
    providerItemId: string
}

function createPlayerProjectItem(eventId: string | number, sourceId: string, title: string, url: string): ChurchToolsPlayerProjectItem | null {
    const video = parseChurchToolsYouTubeLink(url, title)
    if (!video) return null

    const providerItemId = `churchtools:${eventId}:link:${sourceId}`
    const id = `ct-player-${Array.from(`${providerItemId}:${video.id}:${video.startAt}`)
        .reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261)
        .toString(36)}`
    return {
        id,
        type: "player",
        name: video.name,
        data: { type: "youtube", id: video.id, name: video.name, startAt: video.startAt, sourceUrl: video.sourceUrl },
        providerItemId
    }
}

/** Creates native FreeShow Player items for event links and links on the selected song arrangements. */
export function createChurchToolsPlayerProjectItems(eventId: string | number, files: ChurchToolsEventFile[] = [], songs: ChurchToolsSong[] = []): ChurchToolsPlayerProjectItem[] {
    const items = new Map<string, ChurchToolsPlayerProjectItem>()

    for (const [index, file] of files.entries()) {
        if (file.domainType !== "link" || !file.frontendUrl) continue
        const sourceId = `event-${file.domainIdentifier || file.id || index}`
        const item = createPlayerProjectItem(eventId, sourceId, file.title, file.frontendUrl)
        if (!item) continue
        const videoKey = `${item.data.id}:${item.data.startAt}`
        if (!items.has(videoKey)) items.set(videoKey, item)
    }

    for (const song of songs) {
        const arrangements = Array.isArray(song.arrangements) ? song.arrangements : []
        const selectedId = song.selectedArrangementId
        const arrangement = (selectedId != null ? arrangements.find((a) => a.id === selectedId || a.arrangementId === selectedId) : undefined) || arrangements.find((a) => a.isDefault) || arrangements[0]
        for (const [index, link] of (arrangement?.links || []).entries()) {
            const url = link.fileUrl || link.filename || ""
            const sourceId = `song-${song.id}-arrangement-${arrangement?.arrangementId || arrangement?.id}-link-${link.domainId ?? index}`
            const item = createPlayerProjectItem(eventId, sourceId, link.name || song.name, url)
            if (!item) continue
            const videoKey = `${item.data.id}:${item.data.startAt}`
            if (!items.has(videoKey)) items.set(videoKey, item)
        }
    }

    return [...items.values()]
}
