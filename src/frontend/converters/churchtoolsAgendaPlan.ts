/**
 * Builds an ordered sequence of ChurchTools agenda sections, non-song content
 * blocks, and song references. Splitting content blocks around songs preserves
 * their exact position in the FreeShow project plan.
 */

export interface ChurchToolsAgendaItemLike {
    type: string
    title?: string | null
    song?: { songId?: number | null } | null
}

export type ChurchToolsAgendaSequenceEntry<T extends ChurchToolsAgendaItemLike> = { type: "section"; title: string; sectionIndex: number } | { type: "agenda"; name: string; items: T[] } | { type: "song"; songId: number }

/**
 * Keeps selected songs that are present in the selected agenda. Songs not
 * referenced by the agenda are retained for compatibility with event-level
 * song lists, but an agenda song removed by the user must not be appended later.
 */
export function filterSongsToSelectedAgenda<T extends { churchToolsSong?: { id: number } }>(songs: T[], allAgendaItems: ChurchToolsAgendaItemLike[], selectedAgendaItems: ChurchToolsAgendaItemLike[]): T[] {
    const allAgendaSongIds = new Set(allAgendaItems.filter((item) => item.type === "song" && item.song?.songId != null).map((item) => item.song!.songId!))
    const selectedAgendaSongIds = new Set(selectedAgendaItems.filter((item) => item.type === "song" && item.song?.songId != null).map((item) => item.song!.songId!))

    return songs.filter((song) => {
        const songId = song.churchToolsSong?.id
        return songId == null || !allAgendaSongIds.has(songId) || selectedAgendaSongIds.has(songId)
    })
}

/**
 * Converts a flat ChurchTools agenda into ordered project-plan entries.
 *
 * A song ends the current text block and is emitted at that exact position.
 * Text after the song starts a new block under the same section. Empty blocks
 * and generic "Lied" placeholders are omitted, matching the previous importer.
 */
export function buildChurchToolsAgendaSequence<T extends ChurchToolsAgendaItemLike>(agendaItems: T[], fallbackName: string): ChurchToolsAgendaSequenceEntry<T>[] {
    const sequence: ChurchToolsAgendaSequenceEntry<T>[] = []
    const segmentCounts = new Map<string, number>()
    let currentHeader: string | null = null
    let currentItems: T[] = []
    let sectionIndex = 0

    const flushContent = () => {
        const contentItems = currentItems.filter((item) => {
            const title = String(item?.title || "")
                .trim()
                .toLowerCase()
            return item.type !== "song" && !/^bitte beachten\b/.test(title) && title !== "lied"
        })
        currentItems = []
        if (!contentItems.length) return

        const baseName = currentHeader || fallbackName
        const occurrence = (segmentCounts.get(baseName) || 0) + 1
        segmentCounts.set(baseName, occurrence)
        sequence.push({
            type: "agenda",
            name: occurrence === 1 ? baseName : `${baseName} (${occurrence})`,
            items: contentItems
        })
    }

    for (const item of agendaItems) {
        if (item.type === "header" && item.title) {
            flushContent()
            currentHeader = item.title
            sequence.push({ type: "section", title: item.title, sectionIndex: sectionIndex++ })
            continue
        }

        if (item.type === "song") {
            flushContent()
            const songId = item.song?.songId
            if (songId != null) sequence.push({ type: "song", songId })
            continue
        }

        currentItems.push(item)
    }

    flushContent()
    return sequence
}
