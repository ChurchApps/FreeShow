import { fetchRequest } from "./requests"
import { net } from "electron"
import type { LyricSearchResult } from "../../types/Main"

const lyricsSearchCache: Map<string, LyricSearchResult[]> = new Map()
export class LyricSearch {
    static search = async (artist: string, title: string): Promise<LyricSearchResult[]> => {
        const cacheKey = artist + title
        if (lyricsSearchCache.has(cacheKey)) return lyricsSearchCache.get(cacheKey)!

        const results = await Promise.all([LyricSearch.searchGenius(artist, title), LyricSearch.searchUltimateGuitar(artist, title), LyricSearch.searchLetras(title), LyricSearch.searchHymnary(title)])
        const joinedResults: LyricSearchResult[] = results.flat()

        lyricsSearchCache.set(cacheKey, joinedResults)
        return joinedResults
    }

    static get(song: LyricSearchResult) {
        if (song.source === "Genius") return LyricSearch.getGenius(song)
        else if (song.source === "Hymnary") return LyricSearch.getHymnary(song)
        else if (song.source === "Letras") return LyricSearch.getLetras(song)
        else if (song.source === "Ultimate Guitar") return LyricSearch.getUltimateGuitar(song)
        return Promise.resolve("")
    }

    // GENIUS
    private static geniusUrls = new Map<string, string>()

    private static fetchGenius = async (url: string) => {
        const res = await net.fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" }, signal: AbortSignal.timeout(15_000) })
        return res.text()
    }

    private static searchGenius = async (artist: string, title: string) => {
        try {
            const query = artist ? `${title} ${artist}` : title
            const text = await this.fetchGenius(`https://genius.com/api/search/multi?per_page=5&q=${encodeURIComponent(query)}`)
            const json = JSON.parse(text)
            const section = json?.response?.sections?.find((s: any) => s.type === "song")
            const hits = (section?.hits || []).slice(0, 3)
            return hits.map((hit: any) => {
                const song = hit.result
                const key = String(song.id)
                if (song.url) this.geniusUrls.set(key, song.url)
                return { source: "Genius", key, artist: song.primary_artist?.name || "", title: song.title || "", originalQuery: query } as LyricSearchResult
            })
        } catch (err) {
            console.error(err)
            return []
        }
    }

    private static getGenius = async (song: LyricSearchResult) => {
        try {
            let url = this.geniusUrls.get(song.key)
            if (!url) {
                await this.searchGenius("", song.originalQuery || `${song.title} ${song.artist}`.trim())
                url = this.geniusUrls.get(song.key)
            }
            if (!url) return ""

            const html = await this.fetchGenius(url)
            const raw = this.matchBalancedDivs(html, 'data-lyrics-container="true"')
                .map(({ inner }) => this.matchBalancedDivs(inner, 'data-exclude-from-selection="true"').reduce((s, m) => s.replace(m.full, ""), inner))
                .join("\n")
            return raw
                .replace(/<br\s*\/?>/gi, "\n")
                .replace(/<[^>]+>/g, "")
                .replace(/&amp;/g, "&")
                .replace(/&lt;/g, "<")
                .replace(/&gt;/g, ">")
                .replace(/&quot;/g, '"')
                .replace(/&#x27;|&#39;/g, "'")
                .replace(/^[\s\S]*(?:\d*\s*Contributors?|Read More|Lyrics)\s*/i, "")
                .trim()
        } catch (err) {
            console.error(err)
            return ""
        }
    }

    private static matchBalancedDivs(html: string, attr: string): { full: string; inner: string }[] {
        const results: { full: string; inner: string }[] = []
        const openRe = new RegExp(`<div\\b[^>]*${attr}[^>]*>`, "gi")
        const tagRe = /<\/?div\b[^>]*>/gi
        let m: RegExpExecArray | null
        while ((m = openRe.exec(html))) {
            const innerStart = m.index + m[0].length
            tagRe.lastIndex = innerStart
            let depth = 1
            let tag: RegExpExecArray | null
            while ((tag = tagRe.exec(html))) {
                depth += tag[0].startsWith("</") ? -1 : 1
                if (depth === 0) {
                    results.push({ full: html.slice(m.index, tag.index + 6), inner: html.slice(innerStart, tag.index) })
                    break
                }
            }
        }
        return results
    }

    // HYMNARY
    private static searchHymnary = async (title: string) => {
        try {
            const url = `https://hymnary.org/search?qu=%20tuneTitle%3A${encodeURIComponent(title)}%20media%3Atext%20in%3Atexts&export=csv`
            const response = await fetchRequest(url, { timeout: 10000 })
            const csv = await response.data
            if (typeof csv !== "string") return []
            const songs = LyricSearch.csvToArray(csv, ",")
            if (songs.length > 0) songs.splice(0, 1)
            for (let i = songs.length - 1; i >= 0; i--) if (songs[i].length < 7) songs.splice(i, 1)
            if (songs.length > 3) songs.splice(3, songs.length - 3)
            return songs.map((song: any) => LyricSearch.convertHymnaryToResult(song, title))
        } catch (err) {
            console.error(err)
            return []
        }
    }

    private static getHymnary = async (song: LyricSearchResult) => {
        try {
            const url = `https://hymnary.org/text/${song.key}`
            const response = await fetchRequest(url, { timeout: 10000 })
            const html = await response.data
            if (typeof html !== "string") return ""
            return this.getLyricFromHtml(html, /<div property=['"]text['"]>([\s\S]*?)<\/div>/g)
        } catch (err) {
            console.error(err)
            return ""
        }
    }

    private static convertHymnaryToResult = (hymnaryResult: any, originalQuery: string) => {
        return {
            source: "Hymnary",
            key: hymnaryResult[4],
            artist: hymnaryResult[6],
            title: hymnaryResult[0],
            originalQuery
        } as LyricSearchResult
    }

    // Letras
    private static searchLetras = async (title: string) => {
        try {
            const url = `https://solr.sscdn.co/letras/m1/?q=${encodeURIComponent(title)}`
            const response = await fetchRequest(url, { timeout: 10000 })
            const data = response.data
            if (typeof data !== "string") return []
            const json = JSON.parse(data.replace("LetrasSug(", "").slice(0, -2))
            const songs = json.response.docs.filter((a: any) => a.id.startsWith("mus"))
            return songs.map((song: any) => LyricSearch.convertLetrasToResult(song, title))
        } catch (err) {
            console.error(err)
            return []
        }
    }

    private static convertLetrasToResult = (letrasResult: any, originalQuery: string) => {
        return {
            source: "Letras",
            key: `${letrasResult.dns}/${letrasResult.url}`,
            artist: letrasResult.art,
            title: letrasResult.txt,
            originalQuery
        } as LyricSearchResult
    }

    private static getLetras = async (song: LyricSearchResult) => {
        try {
            const url = `https://www.letras.mus.br/${song.key}`
            const html = await LyricSearch.ugFetch(url)
            if (typeof html !== "string") return ""
            return this.getLyricFromHtml(html, /<div class=\"lyric-original\">([\s\S]*?)<\/div>/g)
        } catch (err) {
            console.error(err)
            return ""
        }
    }

    private static getLyricFromHtml = (songHtml: string, regex: RegExp) => {
        let result = ""
        const match = regex.exec(songHtml)
        if (match) {
            result = match[0]
            result = result.replace(/<br\s*\/?>/gi, "\n")
            result = result.replaceAll("\n\n", "\n").replaceAll("\n\r\n", "\n")
            result = result.replaceAll("</p>", "\n\n")
            result = result.replaceAll("\n\n\n", "\n\n").replaceAll("\n\r\n\n", "\n\n")
            result = result.replace(/<[^>]*>?/gm, "")
            result = result.replaceAll("&#39;", "'")

            const lines = result.split("\n")
            const newLines: string[] = []
            lines.pop() // remove source
            lines.forEach((line) => {
                const contents = line.replace(/^\d+\s+/gm, "").trim() // remove leading numbers
                newLines.push(contents)
            })
            result = newLines.join("\n").trim()
        }
        return result
    }

    // ULTIMATE GUITAR
    private static ugHeaders = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    }

    private static parseUGStore = (html: string) => {
        const match = html.match(/class=['"]js-store['"][^>]*data-content=['"]([^'"]+)['"]/)
        if (!match) return null
        try {
            return JSON.parse(
                match[1]
                    .replace(/&quot;/g, '"')
                    .replace(/&#039;/g, "'")
                    .replace(/&amp;/g, "&")
            )
        } catch {
            return null
        }
    }

    private static ugFetch = async (url: string) => {
        const response = await net.fetch(url, { headers: LyricSearch.ugHeaders, signal: AbortSignal.timeout(15_000) })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
    }

    private static searchUltimateGuitar = async (artist: string, title: string) => {
        try {
            const query = artist ? `${title} ${artist}` : title
            const url = `https://www.ultimate-guitar.com/search.php?title=${encodeURIComponent(title)}&type=300`
            const html = await LyricSearch.ugFetch(url)
            const store = LyricSearch.parseUGStore(html)
            let results: any[] = store?.store?.page?.data?.results
            if (!Array.isArray(results)) return []

            results = results.filter((r: any) => r.type?.toLowerCase() !== "pro" && r.marketing_type === undefined)
            if (artist) {
                const artistRegex = new RegExp(artist, "gi")
                results = results.filter((r: any) => r.artist_name && artistRegex.test(r.artist_name))
            }

            return results.slice(0, 3).map((song: any) => LyricSearch.convertUltimateGuitarToResult(song, query))
        } catch (err) {
            console.error("Ultimate Guitar search error:", err)
            return []
        }
    }

    private static getUltimateGuitar = async (song: LyricSearchResult) => {
        try {
            const html = await LyricSearch.ugFetch(song.key)
            const store = LyricSearch.parseUGStore(html)
            const content: string = store?.store?.page?.data?.tab_view?.wiki_tab?.content
            if (content) return LyricSearch.decodeHtmlEntities(content.replace(/(\[\/ch\]|\[\/tab\]|\[tab\]|\[ch\])/gi, "").replace(/^[ \t]+/gm, ""))
            return ""
        } catch (err) {
            console.error(err)
            return ""
        }
    }

    private static convertUltimateGuitarToResult = (ultimateGuitarResult: any, originalQuery: string) => {
        return {
            source: "Ultimate Guitar",
            key: ultimateGuitarResult.tab_url || ultimateGuitarResult.url || "",
            artist: ultimateGuitarResult.artist_name || ultimateGuitarResult.artist || "",
            title: ultimateGuitarResult.song_name || ultimateGuitarResult.title || "",
            originalQuery
        } as LyricSearchResult
    }

    private static decodeHtmlEntities(text: string) {
        const namedEntities: Record<string, string> = {
            amp: "&",
            apos: "'",
            nbsp: " ",
            quot: '"',
            lt: "<",
            gt: ">",
            lsquo: "'",
            rsquo: "'",
            ldquo: '"',
            rdquo: '"',
            hellip: "...",
            ndash: "-",
            mdash: "-"
        }

        return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (_, entity: string) => {
            if (entity[0] === "#") {
                const codePoint = entity[1].toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10)
                return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : _
            }

            return namedEntities[entity.toLowerCase()] || _
        })
    }

    // ref: http://stackoverflow.com/a/1293163/2343
    // This will parse a delimited string into an array of
    // arrays. The default delimiter is the comma, but this
    // can be overriden in the second argument.
    static csvToArray(strData: string, strDelimiter: string) {
        strDelimiter = strDelimiter || ","

        const objPattern = new RegExp("(\\" + strDelimiter + "|\\r?\\n|\\r|^)" + '(?:"([^"]*(?:""[^"]*)*)"|' + '([^"\\' + strDelimiter + "\\r\\n]*))", "gi")

        const arrData: string[][] = [[]]
        let arrMatches: RegExpExecArray | null = null
        while ((arrMatches = objPattern.exec(strData))) {
            const strMatchedDelimiter = arrMatches[1]
            if (strMatchedDelimiter.length && strMatchedDelimiter !== strDelimiter) {
                arrData.push([])
            }

            let strMatchedValue: string
            if (arrMatches[2]) strMatchedValue = arrMatches[2].replace(new RegExp('""', "g"), '"')
            else strMatchedValue = arrMatches[3]

            arrData[arrData.length - 1].push(strMatchedValue)
        }
        return arrData
    }
}
