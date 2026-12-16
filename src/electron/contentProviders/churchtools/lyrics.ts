/**
 * ChurchTools lyric loading.
 *
 * Lyrics come either from the user's local song folder or from the .sng/.txt
 * files attached to a ChurchTools arrangement.
 */
import { decodeTextBuffer } from "../../utils/textEncoding"
import type { ChurchToolsSong } from "./types"

async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length)
    let nextIndex = 0

    const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
        while (true) {
            const index = nextIndex++
            if (index >= items.length) return
            results[index] = await mapper(items[index], index)
        }
    })

    await Promise.all(workers)
    return results
}

/** ChurchTools sometimes returns an HTML login page instead of a lyric file. */
function isHtmlDocument(text: string): boolean {
    const sample = String(text || "")
        .replace(/^\uFEFF/, "")
        .trimStart()
        .slice(0, 8192)
    return /^<!doctype\s+html\b/i.test(sample) || /^<html(?:\s|>)/i.test(sample) || /<head(?:\s|>)[\s\S]*<body(?:\s|>)/i.test(sample)
}

export class ChurchToolsLyrics {
    private download: { downloadBuffer(url: string, maxBytes?: number): Promise<Buffer> }

    constructor(download: { downloadBuffer(url: string, maxBytes?: number): Promise<Buffer> }) {
        this.download = download
    }

    /**
     * Attaches lyrics from the user's local song folder to the given ChurchTools songs.
     * Matching is done by normalized file name / song title. Local files may be
     * FreeShow/ChurchTools style JSON (with a "lyrics" field) or plain text.
     */
    async attachLocalLyrics(songs: ChurchToolsSong[], folderPath: string): Promise<void> {
        if (!folderPath || !songs?.length) return

        try {
            const fs = await import("fs")
            const path = await import("path")
            if (!fs.existsSync(folderPath)) return

            const files: string[] = []
            const supportedExtensions = new Set([".txt", ".json", ".sng"])
            const scan = (dir: string) => {
                const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
                for (const entry of entries) {
                    const full = path.join(dir, entry.name)
                    if (entry.isDirectory()) scan(full)
                    else if (entry.isFile() && supportedExtensions.has(path.extname(entry.name).toLowerCase())) files.push(full)
                }
            }
            scan(folderPath)

            const priority = (file: string) => {
                const ext = path.extname(file).toLowerCase()
                if (ext === ".sng") return 0
                if (ext === ".txt") return 1
                if (ext === ".json") return 2
                return 9
            }
            const byName = new Map<string, string>()
            for (const file of files.sort((a, b) => priority(a) - priority(b))) {
                const name = path.basename(file, path.extname(file))
                const normalized = this.normalizeSongName(name)
                // Never map an empty normalization key; otherwise the first arbitrary
                // (e.g. non-latin) file would be attached to every unmatched song.
                if (normalized && !byName.has(normalized)) byName.set(normalized, file)
            }

            for (const song of songs) {
                const normalizedSong = this.normalizeSongName(song.name)
                if (!normalizedSong) continue
                const file = byName.get(normalizedSong)
                if (!file) continue

                try {
                    // local lyric files may be UTF-8, UTF-16 or ANSI - detect encoding instead of forcing UTF-8
                    const raw = decodeTextBuffer(fs.readFileSync(file))
                    let lyricsText = raw
                    if (file.toLowerCase().endsWith(".json")) {
                        const parsed = JSON.parse(raw)
                        lyricsText = parsed.lyrics || parsed.text || ""
                    } else if (file.toLowerCase().endsWith(".sng")) {
                        const sngSections = this.parseSngSections(raw)
                        if (sngSections.length) song.localLyrics = sngSections
                        continue
                    }

                    const sections = lyricsText
                        .split(/\n\s*\n/)
                        .map((section: string) => section.trim())
                        .filter(Boolean)

                    if (sections.length) song.localLyrics = sections
                } catch (err) {
                    console.warn(`ChurchTools: Could not read local lyrics "${file}":`, err)
                }
            }
        } catch (err) {
            console.warn("ChurchTools: Local lyrics matching failed:", err)
        }
    }

    /**
     * Attaches lyrics parsed from the ChurchTools arrangement's .sng file.
     * ChurchTools does not expose `_sng_header` for most songs, but every
     * arrangement can have a `.sng` file attached - download it, decode it
     * (UTF-8/UTF-16/ANSI auto-detect) and split it into lyric sections.
     * Local folder lyrics (attachLocalLyrics) take precedence and are kept.
     */
    async attachSngLyrics(songs: ChurchToolsSong[]): Promise<void> {
        if (!songs?.length) return

        await mapWithConcurrency(songs, 4, async (song) => {
            try {
                if (Array.isArray(song.localLyrics) && song.localLyrics.length) return
                if (Array.isArray(song.sngLyrics) && song.sngLyrics.length) return

                const arrangements = song.arrangements || []
                const selectedId = song.selectedArrangementId
                const arrangement = (selectedId != null ? arrangements.find((a) => a.id === selectedId || a.arrangementId === selectedId) : null) || arrangements.find((a) => a.isDefault) || arrangements[0]
                const files = arrangement?.files || []

                // Prefer SongBeamer .sng, then try the plain .txt counterpart.
                // A failed or inaccessible .sng must not prevent a valid .txt import.
                const lyricFiles = files.filter((file) => /\.(?:sng|txt)$/i.test(file.name || "")).sort((a, b) => (/\.sng$/i.test(a.name || "") ? 0 : 1) - (/\.sng$/i.test(b.name || "") ? 0 : 1))
                for (const lyricFile of lyricFiles) {
                    const url = lyricFile.fileUrl || lyricFile.url || lyricFile.frontendUrl || lyricFile.apiUrl
                    if (!url) continue
                    try {
                        const buffer = await this.download.downloadBuffer(url, 10 * 1024 * 1024)
                        const text = decodeTextBuffer(buffer)
                        if (isHtmlDocument(text)) continue
                        const isSng = /\.sng$/i.test(lyricFile.name || "")
                        const sections = isSng ? this.parseSngSections(text) : this.parsePlainLyrics(text, song.name)
                        if (sections.length) {
                            song.sngLyrics = sections
                            return
                        }
                    } catch (error) {
                        console.warn(`ChurchTools: Could not read arrangement file "${lyricFile.name}" for song "${song?.name}":`, error)
                    }
                }
            } catch (err) {
                console.warn(`ChurchTools: Could not read lyrics for song "${song?.name}":`, err)
            }
        })
    }

    /**
     * Splits a plain .txt lyric file into sections. Accepts SongBeamer section
     * markers ("{verse}", "[Verse 1]") and blank-line separated blocks.
     */
    private parsePlainLyrics(text: string, songTitle?: string): string[] {
        if (isHtmlDocument(text)) return []
        const lines = text.replace(/\r/g, "").split("\n")
        const sections: string[] = []
        let current: string[] = []

        const flush = () => {
            const value = current.join("\n").trim()
            if (value) sections.push(value)
            current = []
        }

        for (const rawLine of lines) {
            const line = rawLine.trim()
            if (!line) {
                flush()
                continue
            }
            // drop metadata and chord lines
            if (line.startsWith("#") || line.startsWith("$$") || line.startsWith("---")) continue
            // section marker: {verse}, [Chorus] etc. starts a new section
            const isMarker = (/^\{.+\}$/.test(line) && !line.includes(":")) || /^\[.+\]$/.test(line)
            if (isMarker) {
                flush()
                continue
            }
            current.push(line)
        }
        flush()

        // Some ChurchTools .txt exports start with the song title before the first
        // blank line. It is a file heading, not a lyric stanza or slide.
        const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase()
        if (songTitle && sections.length && normalize(sections[0]) === normalize(songTitle)) sections.shift()

        return sections
    }

    /**
     * Splits SongBeamer .sng text into lyric sections (one string per section,
     * sections separated by blank lines in the result - same shape as localLyrics).
     * Slides are separated by dash lines ("---", "-----", ...); "#..." property
     * lines and "$$..." lines are metadata and get dropped.
     */
    private parseSngSections(text: string): string[] {
        if (isHtmlDocument(text)) return []
        const normalized = text.replace(/\r/g, "")
        const chunks = normalized.split(/(?:^|\n)-{2,}[ \t]*\n/)
        const sections: string[] = []

        for (const chunk of chunks) {
            const lines = chunk
                .split("\n")
                .map((l) => l.trim())
                .filter((l) => l !== "" && !l.startsWith("#") && !l.startsWith("$$"))
            if (lines.length) sections.push(lines.join("\n"))
        }

        return sections
    }

    /**
     * Normalizes a song name for matching (Unicode-aware, punctuation removed).
     */
    private normalizeSongName(name: string): string {
        return (name || "")
            .normalize("NFKD")
            .replace(/\p{M}/gu, "")
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\s]/gu, "") // Remove punctuation, keep all scripts
            .replace(/\s+/g, " ") // Normalize whitespace
            .trim()
    }
}
