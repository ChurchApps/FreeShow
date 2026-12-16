/**
 * Parses SongBeamer content into lyric sections.
 *
 * SongBeamer uses markers such as `{verse 1}` or `[Verse 1]`. Some ChurchTools
 * arrangements contain only plain text, in which case blank lines separate
 * sections. Dash lines (`---`) separate slides inside a section. Metadata lines
 * are ignored in both formats.
 */
export function parseSongBeamerLyrics(content: string): string[] {
    const lines = content.replace(/\r/g, "").split("\n")
    const sectionMarker = /^\s*(?:\{[^}]+\}|\[[^\]]+\])\s*$/
    const dashLine = /^\s*-{2,}[a-zA-Z]?\s*$/
    const hasSectionMarkers = lines.some((line) => sectionMarker.test(line))
    const sections: string[] = []
    let currentLines: string[] = []
    let inSong = !hasSectionMarkers

    const finishSection = () => {
        if (!currentLines.length) return
        sections.push(currentLines.join("\n"))
        currentLines = []
    }

    for (const line of lines) {
        const trimmed = line.trim()

        if (sectionMarker.test(trimmed)) {
            finishSection()
            inSong = true
            continue
        }

        // Slide separator inside a verse: "---", "---A", ...
        if (dashLine.test(trimmed)) {
            finishSection()
            continue
        }

        if (!trimmed) {
            if (!hasSectionMarkers) finishSection()
            continue
        }

        if (trimmed.startsWith("#") || trimmed.startsWith("$$")) continue
        if (inSong) currentLines.push(trimmed)
    }

    finishSection()
    return sections
}

export interface LyricSlide {
    /** Section label (e.g. "Verse 1") shown as the slide group. */
    group: string | null
    lines: string[]
}

const sectionLabelRegex = /^\(?\s*(verse|vers|strophe|chorus|refrain|kehrvers|bridge|pre[\s-]?chorus|prechorus|intro|outro|interlude|zwischenspiel|instrumental|tag|ending|ende|coda|solo|vamp|misc|part|teil|section|abschnitt)\s*(\d+)?\s*\)?:?$/i

/**
 * Splits lyric sections into slides with a readable amount of text.
 *
 * ChurchTools arrangements often contain a whole verse on one section (or no
 * section breaks at all), which used to squeeze an entire song onto a handful
 * of slides. A line that is only a section label becomes the slide group
 * instead of a lyric line.
 */
export function splitLyricsIntoSlides(sections: string[], maxLines = 4, maxChars = 200): LyricSlide[] {
    const slides: LyricSlide[] = []
    let group: string | null = null
    let lines: string[] = []
    let chars = 0

    const flush = () => {
        if (!lines.length) return
        slides.push({ group, lines })
        lines = []
        chars = 0
    }

    for (const section of sections) {
        for (const rawLine of String(section || "").split("\n")) {
            const line = rawLine.trim()

            if (!line) {
                flush()
                continue
            }

            if (sectionLabelRegex.test(line)) {
                flush()
                group = line.replace(/[():]/g, "").trim() || null
                continue
            }

            const wouldOverflow = lines.length >= maxLines || (lines.length > 0 && chars + line.length > maxChars)
            if (wouldOverflow) flush()

            lines.push(line)
            chars += line.length
        }

        flush()
        group = null
    }

    return slides
}
