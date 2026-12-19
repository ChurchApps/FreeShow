// Local index of the Chinese publishers' song catalogues, as their websites don't have a usable search.
// Every source is stored in its own file and refreshed in the background when it's older than a week.

import { mkdir, readFile, rename, writeFile } from "fs/promises"
import path from "path"
import type { LyricSearchResult } from "../../types/Main"
import { convertChinese } from "./chineseConvert"
import { getCantonDetailUrl, isExactTitle, matchLyrics, matchTitles, normalizeForSearch, parseCantonSitemap, parseCantonSong, parseJoshuaAlbum, parseJoshuaAlbumIds, parseLambList, parseLambPageCount, parseLambSong, parseSonPages, parseSonSongs, parseSopSongs, type PublisherSong, type SearchableSong } from "./chinesePublishers"

type Source = LyricSearchResult["source"]
type FetchText = (url: string) => Promise<string>
type Publisher = {
    id: string
    source: Source
    load: (fetchText: FetchText) => Promise<PublisherSong[]>
}
type StoredIndex = {
    version: number
    updated: number
    songs: SearchableSong[]
}

// increase when the parsing changes, to rebuild existing files
const INDEX_VERSION = 2
const MAX_AGE = 7 * 24 * 60 * 60 * 1000
const RETRY_DELAY = 10 * 60 * 1000
const PARALLEL_REQUESTS = 4
const SONG_MAX_WAIT = 6000 // one slow song page should not delay all results

const LAMB_URL = "https://w247.net"
const JOSHUA_URL = "https://www.joshua.com.tw/web/index.php?menu=album"
const SON_URL = "https://www.sonmusic.org"

// in the order they are listed in the search results
const PUBLISHERS: Publisher[] = [
    { id: "sop", source: "Stream of Praise", load: async (fetchText) => parseSopSongs(await fetchText("https://sop.org/songs/")) },
    {
        id: "joshua",
        source: "Joshua Band",
        load: async (fetchText) => {
            const ids = parseJoshuaAlbumIds(await fetchText(JOSHUA_URL))
            const albums = await mapLimited(ids, async (id) => parseJoshuaAlbum(await fetchText(`${JOSHUA_URL}&album_id=${id}`), id))
            return albums.flat()
        }
    },
    {
        id: "lamb",
        source: "Lamb Music",
        load: async (fetchText) => {
            const count = parseLambPageCount(await fetchText(`${LAMB_URL}/sitemap-0.xml`))
            const pages = Array.from({ length: count }, (_value, i) => `${LAMB_URL}/songs/${i ? `${i + 1}/` : ""}`)
            return (await mapLimited(pages, async (url) => parseLambList(await fetchText(url)))).flat()
        }
    },
    {
        id: "son",
        source: "Son Music",
        load: async (fetchText) => {
            const pages = parseSonPages(await fetchText(`${SON_URL}/pages/lyrics`))
            return (await mapLimited(pages, async (page) => parseSonSongs(await fetchText(SON_URL + page), page))).flat()
        }
    }
]
const CANTON_HYMN: Publisher = {
    id: "cantonhymn",
    source: "CantonHymn",
    load: async (fetchText) => parseCantonSitemap(await fetchText("https://cantonhymn.net/sitemap.xml"))
}

export class ChineseSongIndex {
    private indexes = new Map<string, StoredIndex>()
    private updates = new Map<string, Promise<void>>()
    private failed = new Map<string, number>()
    private lyrics = new Map<string, string>()

    constructor(
        private folder: string,
        private fetchText: FetchText
    ) {}

    static hasSource(source: Source) {
        return [...PUBLISHERS, CANTON_HYMN].some((a) => a.source === source)
    }

    /** "complete" is false if some indexes were not ready in time */
    async search(
        title: string,
        artist = "",
        maxWait = 30_000
    ): Promise<{
        official: LyricSearchResult[]
        community: LyricSearchResult[]
        complete: boolean
    }> {
        const query = await convertChinese(`${title} ${artist}`.trim(), "simplified")

        const all = [...PUBLISHERS, CANTON_HYMN]
        const indexes = await Promise.all(all.map((publisher) => this.getSongs(publisher, maxWait)))

        let matches = all.map((publisher, i) => matchTitles(indexes[i] || [], query, publisher === CANTON_HYMN ? 8 : 4))
        // it might be a line from the song if no titles match
        if (!matches.flat().length) matches = indexes.map((songs) => matchLyrics(songs || [], query, 3))

        const results = await Promise.all(all.map((publisher, i) => this.loadResults(publisher, matches[i], title)))
        // exact titles first, regardless of the publisher
        const exactTitles = matches.flat().filter((song) => isExactTitle(song, query))
        const isExact = (result: LyricSearchResult) => Number(exactTitles.some((song) => song.title === result.title))
        const official = results.slice(0, -1).flat()
        official.sort((a, b) => isExact(b) - isExact(a))

        return { official, community: results[results.length - 1], complete: indexes.every(Boolean) }
    }

    private async loadResults(publisher: Publisher, matches: PublisherSong[], originalQuery: string) {
        // some songs in these sources have no lyrics, so load them now to only list the ones that do
        const songs = (await Promise.all(matches.map((song) => Promise.race([this.loadSong(publisher, song), wait(SONG_MAX_WAIT)])))).filter((song): song is PublisherSong => !!song)
        // a song can have many Cantonese translations, so list the original/Mandarin versions first
        if (publisher === CANTON_HYMN) songs.sort((a, b) => Number(b.info?.startsWith("國語")) - Number(a.info?.startsWith("國語")))
        return songs.map((song): LyricSearchResult => ({ source: publisher.source, key: song.key, artist: song.artist, title: song.title, info: song.info, originalQuery }))
    }

    /** get the lyrics of a search result */
    async get(song: LyricSearchResult) {
        const publisher = [...PUBLISHERS, CANTON_HYMN].find((a) => a.source === song.source)
        if (!publisher) return ""

        const id = `${publisher.id}:${song.key}`
        if (!this.lyrics.has(id)) {
            const indexed = (await this.getSongs(publisher, 30_000))?.find((a) => a.key === song.key)
            if (indexed) await this.loadSong(publisher, indexed)
        }
        return this.lyrics.get(id) || ""
    }

    private async loadSong(publisher: Publisher, song: PublisherSong): Promise<PublisherSong | null> {
        try {
            let loaded: PublisherSong | null = song
            if (publisher.id === "cantonhymn") loaded = parseCantonSong(await this.fetchText(getCantonDetailUrl(song.key)), song.key)
            else if (publisher.id === "lamb")
                loaded = {
                    ...song,
                    lyrics: parseLambSong(await this.fetchText(LAMB_URL + song.key))
                }

            if (!loaded?.lyrics) return null
            this.lyrics.set(`${publisher.id}:${song.key}`, loaded.lyrics)
            return loaded
        } catch (err) {
            console.error(`Could not load song from ${publisher.source}:`, err)
            return null
        }
    }

    // INDEX

    private async getSongs(publisher: Publisher, maxWait: number) {
        if (!this.indexes.has(publisher.id)) {
            const stored = await this.readIndex(publisher.id)
            if (stored) this.indexes.set(publisher.id, stored)
        }

        const index = this.indexes.get(publisher.id)
        const outdated = !index || Date.now() - index.updated > MAX_AGE
        const recentlyFailed = Date.now() - (this.failed.get(publisher.id) || 0) < RETRY_DELAY
        if (outdated && !recentlyFailed) {
            const update = this.updateIndex(publisher)
            // an outdated index can still be used while it's updating
            if (!index) await Promise.race([update, wait(maxWait)])
        }

        return this.indexes.get(publisher.id)?.songs
    }

    private updateIndex(publisher: Publisher) {
        const active = this.updates.get(publisher.id)
        if (active) return active

        const update = this.buildIndex(publisher)
            .catch((err) => {
                this.failed.set(publisher.id, Date.now())
                console.error(`Could not update the song index of ${publisher.source}:`, err)
            })
            .finally(() => this.updates.delete(publisher.id))
        this.updates.set(publisher.id, update)
        return update
    }

    private async buildIndex(publisher: Publisher) {
        // a request that fails twice cancels the update, so a partial list never replaces an existing index
        const songs = await publisher.load((url) => this.fetchText(url).catch(() => this.fetchText(url)))
        if (!songs.length) throw new Error("No songs found, the website might have changed")

        const simplify = async (text: string) => normalizeForSearch(await convertChinese(text, "simplified"))
        const searchable: SearchableSong[] = []
        for (const song of songs) {
            searchable.push({
                ...song,
                searchTitle: await simplify(song.title),
                searchInfo: await simplify(`${song.artist}${song.info || ""}`),
                ...(song.lyrics
                    ? {
                          searchLyrics: await simplify(song.lyrics.replace(/^\w+=.*$/gm, "").replace(/^\[.*\]$/gm, ""))
                      }
                    : {})
            })
        }

        const index: StoredIndex = {
            version: INDEX_VERSION,
            updated: Date.now(),
            songs: searchable
        }
        this.indexes.set(publisher.id, index)
        await this.writeIndex(publisher.id, index)
    }

    private getPath(id: string) {
        return path.join(this.folder, `${id}.json`)
    }

    private async readIndex(id: string): Promise<StoredIndex | null> {
        try {
            const index: StoredIndex = JSON.parse(await readFile(this.getPath(id), "utf8"))
            return index.version === INDEX_VERSION && Array.isArray(index.songs) ? index : null
        } catch {
            return null // not created yet, or corrupted
        }
    }

    private async writeIndex(id: string, index: StoredIndex) {
        try {
            await mkdir(this.folder, { recursive: true })
            const tempPath = `${this.getPath(id)}.tmp`
            await writeFile(tempPath, JSON.stringify(index))
            await rename(tempPath, this.getPath(id))
        } catch (err) {
            console.error("Could not store the song index:", err)
        }
    }
}

const wait = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))

async function mapLimited<T, R>(items: T[], callback: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = []
    let next = 0
    const worker = async () => {
        while (next < items.length) {
            const i = next++
            results[i] = await callback(items[i])
        }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL_REQUESTS, items.length) }, worker))
    return results
}
