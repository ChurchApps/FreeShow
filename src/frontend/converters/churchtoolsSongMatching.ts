import type { Show } from "../../types/Show"
import type { ChurchToolsArrangement, ChurchToolsSong } from "../../electron/contentProviders/churchtools/types"

/** Remove the legacy marker previously appended to imported ChurchTools songs. */
export function stripChurchToolsImportedSuffix(name: string): string {
    return String(name || "")
        .replace(/\s*\((?:importiert|imported)\)\s*$/i, "")
        .trim()
}

export interface FreeShowSongCandidate {
    id: string
    name: string
    artist?: string
    ccli?: string
}

export interface ChurchToolsSongMatch {
    candidate?: FreeShowSongCandidate
    confidence: number
    matchType: "ccli" | "title_artist" | "title_only" | "none"
    ambiguous: boolean
}

interface ChurchToolsSongForMatching {
    name?: string | null
    author?: string | null
    ccli?: string | null
}

function normalizeText(value: unknown): string {
    return String(value || "")
        .normalize("NFKD")
        .replace(/[\p{M}]/gu, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
}

function normalizeCcli(value: unknown): string {
    return String(value || "").replace(/\D/g, "")
}

/** Title without descriptive additions like "(Live)" or "(So groß ist der Herr)". */
function normalizeBaseTitle(value: unknown): string {
    return normalizeText(String(value || "").replace(/\([^)]*\)/g, " "))
}

function isSafeTitleVariant(first: string, second: string): boolean {
    const shorter = first.length < second.length ? first : second
    const longer = first.length < second.length ? second : first

    // Allow a descriptive suffix such as "(Live)", but never match short words
    // or arbitrary substrings that could point to an unrelated song.
    return shorter.length >= 9 && longer.startsWith(`${shorter} `)
}

/**
 * Resolves the arrangement selected in the ChurchTools agenda. Some API responses
 * expose the same relation as `id`, others as `arrangementId`; the UI and lyric
 * importer must use the same fallback order.
 */
export function getSelectedChurchToolsArrangement(song: Pick<ChurchToolsSong, "arrangements" | "selectedArrangementId">): ChurchToolsArrangement | undefined {
    const arrangements = song.arrangements || []
    const selectedId = song.selectedArrangementId
    return (selectedId != null ? arrangements.find((arrangement) => arrangement.id === selectedId || arrangement.arrangementId === selectedId) : undefined) || arrangements.find((arrangement) => arrangement.isDefault) || arrangements[0]
}

/**
 * Finds one unambiguous FreeShow library match for a ChurchTools song.
 * CCLI is strongest, followed by title + artist, exact title, then a safe
 * title suffix. CCLI duplicates (the same song stored multiple times) are
 * resolved by the base title before a tie is reported as ambiguous.
 */
export function matchChurchToolsSong(song: ChurchToolsSongForMatching, candidates: FreeShowSongCandidate[]): ChurchToolsSongMatch {
    const rawTitle = stripChurchToolsImportedSuffix(song.name || "")
    const title = normalizeText(rawTitle)
    const titleBase = normalizeBaseTitle(rawTitle)
    const artist = normalizeText(song.author)
    const ccli = normalizeCcli(song.ccli)

    if (!title) return { confidence: 0, matchType: "none", ambiguous: false }

    let bestScore = 0
    let bestCandidates: FreeShowSongCandidate[] = []
    let bestType: ChurchToolsSongMatch["matchType"] = "none"

    for (const candidate of candidates) {
        const candidateTitle = normalizeText(candidate.name)
        if (!candidateTitle) continue

        const exactTitle = candidateTitle === title
        const baseTitleMatch = !!titleBase && normalizeBaseTitle(candidate.name) === titleBase
        const candidateArtist = normalizeText(candidate.artist)
        const candidateCcli = normalizeCcli(candidate.ccli)
        const exactArtist = !!artist && !!candidateArtist && candidateArtist === artist
        const ccliMatch = !!ccli && !!candidateCcli && candidateCcli === ccli

        let score = 0
        let matchType: ChurchToolsSongMatch["matchType"] = "none"

        if (ccliMatch) {
            score = 300 + (baseTitleMatch ? 10 : 0) + (exactTitle ? 20 : 0) + (exactArtist ? 5 : 0)
            matchType = "ccli"
        } else if (exactTitle) {
            score = 200 + (exactArtist ? 30 : 0)
            matchType = exactArtist ? "title_artist" : "title_only"
        } else if (isSafeTitleVariant(candidateTitle, title)) {
            score = 100 + (exactArtist ? 30 : 0)
            matchType = "title_only"
        }

        if (score > bestScore) {
            bestScore = score
            bestCandidates = [candidate]
            bestType = matchType
        } else if (score > 0 && score === bestScore) {
            bestCandidates.push(candidate)
        }
    }

    if (!bestCandidates.length) {
        return { confidence: 0, matchType: "none", ambiguous: false }
    }

    if (bestCandidates.length > 1) {
        return { confidence: 0, matchType: "none", ambiguous: true }
    }

    const confidence = bestType === "ccli" ? 100 : bestType === "title_artist" ? 95 : bestScore >= 200 ? 85 : 75
    return { candidate: bestCandidates[0], confidence, matchType: bestType, ambiguous: false }
}

/**
 * Returns true when a stored FreeShow song has text beyond its title.
 * Image values and title-only placeholder slides do not count as lyrics.
 */
export function hasSongLyrics(show: Show | undefined, fallbackTitle: string): boolean {
    if (!show?.slides) return false

    const title = normalizeText(show.meta?.title || show.name || fallbackTitle)
    const textLines = Object.values(show.slides).flatMap((slide) =>
        (slide?.items || []).flatMap((item) =>
            (item?.lines || []).map((line) =>
                (line.text || [])
                    .filter((part) => part.style !== "image")
                    .map((part) => part.value || "")
                    .join("")
                    .trim()
            )
        )
    )

    return textLines.some((line) => {
        const normalizedLine = normalizeText(line)
        if (!normalizedLine || normalizedLine === title) return false
        return !/^(verse|chorus|refrain|bridge|intro|outro|pre chorus|tag)(\s+\d+)?$/.test(normalizedLine)
    })
}
