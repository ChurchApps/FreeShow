// Parsing & matching helpers for the catalogues of Chinese worship publishers.
// Kept free of Electron imports so they can be unit tested.

import { decodeEntities, splitLongSection } from "./chineseLyrics"

export type PublisherSong = {
    key: string // unique within the source
    title: string
    artist: string
    info?: string // album, language, ...
    lyrics?: string // missing if it has to be loaded from the song page
}

type Metadata = {
    author?: string
    composer?: string
    key?: string
    copyright?: string
    publisher?: string
}

// ---- SHARED ----

// zero width & text direction characters
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g

/** line breaks in the HTML source are only whitespace, <br> & block elements are the real ones */
function htmlToText(html: string) {
    const text = html
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, "")
        .replace(/\s+/g, " ")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/?(p|div|h\d|li)\b[^>]*>/gi, "\n\n")
        .replace(/<[^>]+>/g, "")
    return cleanText(decodeEntities(text))
}

function cleanText(text: string) {
    return text
        .replace(/\r/g, "")
        .replace(INVISIBLE, "")
        .split("\n")
        .map((line) => line.replace(/[\s\u3000]+/g, " ").trim())
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
}

const oneLine = (html: string) => htmlToText(html).replace(/\s+/g, " ")

/** add metadata and split sections that are too long for a slide */
function formatLyrics(text: string, metadata: Metadata = {}) {
    const sections = text
        .replace(/^\[([^\]\n]+)\]$/gm, (_full, label: string) => toHeader(label, `(${label})`)) // only known labels, as the rest are usually backing vocals
        .replace(/\n(?=\[[^\]\n]+\](?:\n|$))/g, "\n\n") // labels start a new section
        .replace(/^(\[[^\]\n]+\])\n{2,}(?!\[)/gm, "$1\n") // and belong to the lines below
        .split(/\n{2,}/)
        .map((section) => section.split("\n").filter(Boolean))
        .filter((section) => section.length)
        .flatMap((section) => {
            const header = /^\[[^\]]+\]$/.test(section[0]) ? section.slice(0, 1) : []
            const lines = section.slice(header.length)
            if (!lines.length) return []
            return splitLongSection(lines).map((part, i) => (i === 0 ? [...header, ...part] : part))
        })
    if (!sections.length) return ""

    const meta: string[] = []
    if (metadata.author) meta.push(`Author=${metadata.author}`)
    if (metadata.composer) meta.push(`Composer=${metadata.composer}`)
    if (metadata.key) meta.push(`Key=${metadata.key}`)
    if (metadata.copyright) meta.push(`Copyright=${metadata.copyright}`)
    if (metadata.publisher) meta.push(`Publisher=${metadata.publisher}`)

    return [meta.join("\n"), ...sections.map((section) => section.join("\n"))].filter(Boolean).join("\n\n")
}

// ---- STREAM OF PRAISE (讚美之泉) ----

/** some songs have lost (some of) their line breaks: one space is a new line, two are a new section (spaces within a line are full-width) */
function restoreLineBreaks(html: string) {
    const parts = html.trim().split(/<br\s*\/?>/i)
    const isBroken = (part: string) => part.length >= 45 && /[\u3400-\u9fff]/.test(part)
    if (!parts.some(isBroken)) return html

    return parts
        .map((part) => {
            if (!isBroken(part)) return part
            const text = part
                .replace(/&nbsp;/g, "\u00a0")
                // some use non-breaking spaces: a single one is a space within the line, more are just trailing
                .replace(/ \u00a0 |(?<!\u00a0)\u00a0 (?=[^\s])/g, "\u3000")
                .replace(/\u00a0+/g, "")
                .trim()
                .replace(/ {2,}/g, "<br><br>")
                .replace(/([\u3400-\u9fff，。！？、）」]) (?=\S)|(\S) (?=[\u3400-\u9fff「（])/g, "$1$2<br>")
            return `<br>${text}<br>` // this was a full section
        })
        .join("<br>")
}

/** sop.org/songs: a single table with every song and its lyrics */
export function parseSopSongs(html: string): PublisherSong[] {
    const artist = "讚美之泉"
    const songs: PublisherSong[] = []
    const seen = new Map<string, string[]>()

    const rows = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []
    rows.forEach((row) => {
        const cell = (column: number) => row.match(new RegExp(`<td\\b[^>]*class="column-${column}"[^>]*>([\\s\\S]*?)</td>`, "i"))?.[1] || ""
        const title = oneLine(cell(1))
        const text = htmlToText(restoreLineBreaks(cell(7)))
        if (!title || !text) return

        // the same recording is often listed on several albums
        const previous = seen.get(title) || []
        if (previous.includes(text)) return
        seen.set(title, [...previous, text])

        const lyrics = formatLyrics(text, { composer: oneLine(cell(2)), author: oneLine(cell(3)), key: oneLine(cell(6)), publisher: artist })
        songs.push({
            key: `${title}#${previous.length}`,
            title,
            artist,
            info: oneLine(cell(4)),
            lyrics
        })
    })
    return songs
}

// ---- JOSHUA BAND (約書亞樂團) ----

export function parseJoshuaAlbumIds(html: string) {
    const ids = [...html.matchAll(/[?&](?:amp;)?album_id=(\d+)/g)].map((a) => a[1])
    return [...new Set(ids)]
}

// credits are written in many ways: "詞曲 Lyricist & Composer：Name", "詞 / Name", "詞、曲 Name", "中譯詞 Name / 演唱 Name", "Written by Name", ...
const JOSHUA_ROLE = "(?:作?詞|作?曲|中譯英|英譯中|[中英台粵日]?譯[詞祠]?|編曲|主領|演唱者?|主唱|製作人?|rap)"
const JOSHUA_ROLES = `${JOSHUA_ROLE}(?:\\s*[/／、&]?\\s*${JOSHUA_ROLE})*(?:創作)?`
const JOSHUA_LABEL = "(?:(?:lyricist|composer|lyrics|music|words|translat(?:or|ed by)|worship leader|arranger|vocals?|singers?|producer|written)[a-z\\s&/,]*?)"
const JOSHUA_CREDIT = new RegExp(`^(${JOSHUA_ROLES})?\\s*(${JOSHUA_LABEL})?\\s*[:：/／]\\s*(?!${JOSHUA_ROLES}\\s)(\\S.*)$`, "i")
// without a separator, so only used above the lyrics
const JOSHUA_HEADER_CREDIT = new RegExp(`^(${JOSHUA_ROLES})(?:\\s+|(?<=詞、?曲))()(\\S.*)$`, "i")
const WRITTEN_BY = /^()((?:written|words|music|lyrics)(?:\s*(?:and|&)\s*(?:words|music|lyrics))?\s+by)\b\s*(.*)$/i
const NEXT_CREDIT = new RegExp(`\\s*[/／]?\\s+(?=${JOSHUA_ROLES}\\s+\\S)`, "i")

const COPYRIGHT_LINE = /^[©℗]|^copyright\s*[©\d(]|^admin(?:istered)?\s+by\b|^all rights reserved/i
// musicians & recording, listed below the lyrics
const PRODUCTION_LINE = /^(?:[^\s:：]{0,6}(?:吉他|琵琶|貝斯|鍵盤|鋼琴|鼓|合聲|和聲|弦樂|錄音|混音|後製|拍攝|製作)|(?:editing|mixing|mastering|recording)\b)[^:：]*[:：]/i
// buttons & credits of a second song in a medley
const JOSHUA_IGNORED = /^(?:官方樂譜|歌詞 \| 試聽 \| 樂譜|[-–—]+)$|^.{0,20}詞、曲\s/

/** the lyrics often start with the title & credits, and can end with the copyright & musicians */
function extractJoshuaCredits(text: string, title: string) {
    const normalizedTitle = normalizeForSearch(title)
    let author = ""
    let composer = ""
    const copyright: string[] = []

    const isTitle = (line: string) => {
        const numbered = line.match(/^\d+\s*[.、]\s*(.+)$/)?.[1]
        if (numbered) return normalizeForSearch(numbered).startsWith(normalizedTitle)
        return normalizeForSearch(line) === normalizedTitle
    }

    const addCredit = ([, role = "", label = "", value]: string[]): void => {
        const type = `${role} ${label}`.toLowerCase()
        if (/譯|translat/.test(type)) return

        if (role.endsWith("詞")) {
            // "詞/曲Name" & "詞 / Name、曲 / Name"
            const both = value.match(/^曲\s*([^\s:：/／].*)$/)
            if (both) return addCredit(["", "詞曲", "", both[1]])
            const pair = value.match(/^(.+?)[\s、,]+曲\s*[:：/／]\s*(.+)$/)
            if (pair) {
                addCredit(["", role, "", pair[1]])
                return addCredit(["", "曲", "", pair[2]])
            }
        }

        const name = value.replace(/^(?:written(?: by)?|music & lyrics by)\s+/i, "").replace(/[\s/／,、]+$/, "")
        const isBoth = /written/.test(type) && !/詞|曲/.test(type)
        // the writers of the rap are only listed if there's nobody else
        if (!author && (isBoth || /詞|lyric|words/.test(type))) author = name
        if (!composer && (isBoth || /曲|composer|music/.test(type.replace(/編曲/g, "")))) composer = name
    }

    /** empty if the line is not a credit */
    const findCredits = (line: string, aboveLyrics: boolean): RegExpMatchArray[] => {
        const strict = line.match(JOSHUA_CREDIT)
        if (strict && (strict[1] || strict[2])) return [strict]
        if (!aboveLyrics) return []

        const match = (part: string) => part.match(WRITTEN_BY) || part.match(JOSHUA_HEADER_CREDIT)
        const parts = line.split(NEXT_CREDIT).map(match)
        return (parts[0] ? parts : [match(line)]).filter((credit): credit is RegExpMatchArray => !!credit)
    }

    let inHeader = true
    const lines: string[] = []
    const source = text.split("\n").map((line) => line.replace(/^演\s唱/, "演唱"))
    for (let i = 0; i < source.length; i++) {
        let line = source[i]
        if (!line) {
            lines.push("")
            continue
        }

        if ((inHeader || i < 4) && isTitle(line)) continue
        if (PRODUCTION_LINE.test(line)) continue
        if (COPYRIGHT_LINE.test(line)) {
            if (!/^all rights/i.test(line)) copyright.push(line)
            continue
        }

        // the names can continue on the next line
        while (inHeader && /[,、&/]$|\bby$/i.test(line) && findCredits(line, true).length) {
            const next = source[i + 1]
            if (!next || COPYRIGHT_LINE.test(next) || findCredits(next, true).length) break
            line = `${line} ${next}`
            i++
        }

        const credits = findCredits(line, inHeader)
        credits.forEach(addCredit)
        if (credits.length || JOSHUA_IGNORED.test(line)) continue

        inHeader = false
        lines.push(toHeader(line))
    }

    return { lyrics: lines.join("\n"), author, composer, copyright: formatCopyright(copyright.join(" ")) }
}

/** "Copyright ©2014 Name/ admin by Publisher All rights reserved" to "2014 Name / admin by Publisher" */
function formatCopyright(text: string) {
    return text
        .replace(/\s*all rights reserved.*$/i, "")
        .replace(/^(?:copyright|[©℗]|\s)+/i, "")
        .replace(/\s*\([^)\s]+@[^)]+\)/g, "")
        .replace(/^(\d{4})(?=[^\d\s])/, "$1 ")
        .replace(/\s*[/／]?\s*(admin(?:istered)?)\s*by\s*/i, " / $1 by ")
        .trim()
}

/** an album page lists every track with its lyrics */
export function parseJoshuaAlbum(html: string, albumId: string): PublisherSong[] {
    const artist = "約書亞樂團"
    const album = oneLine(html.match(/class="album-title"[^>]*>([\s\S]*?)<\/h\d>/i)?.[1] || "")

    return html
        .split(/<div class="track">/i)
        .slice(1)
        .map((track, i) => {
            const title = oneLine(track.match(/<div class="title[^"]*">([\s\S]*?)<\/div>/i)?.[1] || "").replace(/^\d+\s*[.、]\s*/, "")
            // the lyrics are the paragraph(s) following the audio player
            const body = track.split(/<\/audio>/i).pop() || ""
            const text = (body.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || []).map(htmlToText).join("\n\n")
            const { lyrics, author, composer, copyright } = extractJoshuaCredits(text, title)
            return { key: `${albumId}-${i + 1}`, title, artist, info: album, lyrics: formatLyrics(lyrics, { author, composer, copyright, publisher: artist }) }
        })
        .filter((song) => song.title && song.lyrics)
}

// ---- SON MUSIC (新音樂敬拜創作) ----

export function parseSonPages(html: string) {
    // the links start with the language if the website redirected to a translation, e.g. "/en/pages/..."
    const pages = [...html.matchAll(/href="(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?(\/pages\/[a-z0-9-]+-lyrics)"/gi)].map((a) => a[1])
    return [...new Set(pages)]
}

const SON_CREDIT = /^(?:詞|曲|词)\s*(?:[/／]\s*(?:詞|曲|词))?\s*[:：]/

/** a page has the lyrics of a full album: "1. Title", credits, lyrics, copyright */
export function parseSonSongs(html: string, page: string): PublisherSong[] {
    const main = html.match(/<main\b[\s\S]*<\/main>/i)?.[0] || html
    const lines = htmlToText(main).split("\n")
    const album = lines.map((line) => line.match(/^《(.+)》專輯歌詞$/)?.[1]).find(Boolean) || ""

    // a numbered line is only a song title if the credits follow (lyrics can also have numbers)
    const starts = lines.map((_line, i) => i).filter((i) => /^\d+\.\s*\S/.test(lines[i]) && lines.slice(i + 1, i + 4).some((line) => SON_CREDIT.test(line)))

    return starts
        .map((start, i) => {
            const title = lines[start].replace(/^\d+\.\s*/, "").replace(/\s*\(特別鳴謝.*$/, "")
            const body = lines.slice(start + 1, starts[i + 1] ?? lines.length)
            const creditLines = body.filter((line) => /^(?:詞|曲|词|編曲|主唱|譯詞|粵譯)/.test(line) && /[:：]/.test(line))

            const text = body
                .filter((line) => !creditLines.includes(line))
                .filter((line) => !/^track\s*\d+/i.test(line) && !/[©℗]|^public domain|all rights reserved|版權所有$/i.test(line))
                // scripture references, e.g. "... (詩篇 141:2)"
                .filter((line) => !/[(（][^)）]*\d+\s*[:：]\s*\d+[^)）]*[)）]$/.test(line))
                .filter((line) => !/^repeat\s*[*#]*$/i.test(line))
                // "*" and "#" mark where to repeat from
                .map((line) => line.replace(/^[*#]+\s*|\s*[*#]+$/g, ""))
                .map((line) => toHeader(line))
                .join("\n")

            const credit = creditLines.find((line) => SON_CREDIT.test(line)) || ""
            const getCredit = (role: string) => credit.match(new RegExp(`${role}(?:\\s*[/／]\\s*\\S)?\\s*[:：]\\s*(.+?)(?=\\s+(?:詞|曲|編曲|譯詞|粵譯)\\s*[:：]|$)`))?.[1] || ""
            const both = credit.match(/^\S\s*[/／]\s*\S\s*[:：]\s*(.+?)(?=\s+(?:編曲|譯詞|粵譯)\s*[:：]|$)/)?.[1]
            const metadata = {
                author: both || getCredit("詞"),
                composer: both || getCredit("曲"),
                publisher: "Son Music 新音樂敬拜創作"
            }

            return {
                key: `${page}#${i + 1}`,
                title,
                artist: "Son Music",
                info: album,
                lyrics: formatLyrics(text, metadata)
            }
        })
        .filter((song) => song.title && song.lyrics)
}

// ---- LAMB MUSIC (小羊詩歌) ----

/** one page of the song list (the lyrics are on the song pages) */
export function parseLambList(html: string): PublisherSong[] {
    return [...html.matchAll(/<a href="(\/songs\/[^"/]+\/)" class="text-lg[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)].map((a) => ({ key: a[1], title: oneLine(a[2]), artist: "小羊詩歌" })).filter((a) => a.title)
}

/** amount of pages in the song list, from the sitemap */
export function parseLambPageCount(sitemap: string) {
    return Math.max(1, ...[...sitemap.matchAll(/\/songs\/(\d+)\/?</g)].map((a) => Number(a[1])))
}

export function parseLambSong(html: string) {
    const content = html.match(/<div\b[^>]*class="[^"]*\bmarkdown-content\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || ""
    const text = htmlToText(content.replace(/<a\b[^>]*class="anchor"[\s\S]*?<\/a>/gi, "").replace(/<h\d\b[^>]*>([\s\S]*?)<\/h\d>/gi, (_full, label: string) => `${toHeader(oneLine(label), "")}<br>`))

    const info = htmlToText(html)
    const both = info.match(/(?:詞、曲|曲、詞|詞曲)\s*[:：]\s*([^\n]+)/)?.[1]
    const author = both || info.match(/(?:^|\s)詞\s*[:：]\s*([^\n]+?)(?=\s+曲\s*[:：]|\n|$)/)?.[1]
    const composer = both || info.match(/(?:^|\s)曲\s*[:：]\s*([^\n]+?)(?=\s+詞\s*[:：]|\n|$)/)?.[1]
    return formatLyrics(text, { author, composer, publisher: "小羊詩歌" })
}

// ---- CANTONHYMN ----

/** the sitemap lists all songs ("song" = original, "song-sub" = translation/version), the title is only available as the URL slug */
export function parseCantonSitemap(xml: string): PublisherSong[] {
    const songs: PublisherSong[] = []
    for (const [, type, slug] of xml.matchAll(/<loc>https:\/\/cantonhymn\.net\/(song|song-sub)\/([^<]+?)\/?<\/loc>/g)) {
        let decoded = ""
        try {
            decoded = decodeURIComponent(decodeEntities(slug))
        } catch {
            continue // long titles can be cut in the middle of a character
        }
        const title = decoded
            .replace(/-\d{1,2}$/, "") // version number
            .replace(/-(?:srb|erb|slash)(?=-|$)/g, "")
            .replace(/-/g, " ")
            .trim()
        if (title) songs.push({ key: `${type}/${decoded}`, title, artist: "" })
    }
    return songs
}

export function getCantonDetailUrl(key: string) {
    const index = key.indexOf("/")
    const type = key.slice(0, index) === "song-sub" ? "child" : "parent"
    return `https://cantonhymn.net/api/song-detail.php?slug=${encodeURIComponent(key.slice(index + 1))}&songHierarchyType=${type}`
}

/** song details from the JSON used by the song page */
export function parseCantonSong(json: string, key: string): PublisherSong | null {
    const song = JSON.parse(json)?.data?.currentSong
    if (!song?.title || typeof song.lyrics !== "string") return null

    const labels = (value: any): string => (Array.isArray(value) ? value : value ? [value] : []).map((a: any) => a?.label || "").filter(Boolean).join(", ") // prettier-ignore
    const owner = labels(song.songsinger) || labels(song.owner)
    const translator = labels(song.songtranslate)
    const lyricist = labels(song.songlyricist)

    const text = cleanText(song.lyrics)
        .replace(/\[[A-G][^\]\s]{0,9}\]/g, "") // inline chords
        .split("\n")
        .filter((line) => !isChordLine(line))
        .map((line) => toHeader(line))
        .join("\n")

    const lyrics = formatLyrics(text, {
        author: [lyricist, translator && `譯: ${translator}`].filter(Boolean).join(" / "),
        composer: labels(song.songcomposer),
        key: labels(song.songkey).split("/")[0].trim().replace("♭", "b").replace("♯", "#"),
        publisher: labels(song.owner)
    })
    if (!lyrics) return null

    return {
        key,
        title: cleanText(song.title),
        artist: owner || labels(song.songcomposer),
        info: [labels(song.songlanguage), translator && `譯: ${translator}`].filter(Boolean).join(", "),
        lyrics
    }
}

function isChordLine(line: string) {
    const words = line.split(/[\s.|]+/).filter(Boolean)
    return words.length > 0 && words.every((word) => /^\(?[A-G][#b♯♭]?(?:maj|min|m|M|sus|add|dim|aug|\d|[+°])*(?:\/[A-G][#b♯♭]?)?\)?$/.test(word))
}

const HEADERS: [RegExp, string][] = [
    [/^(?:pre[- ]?chorus|導歌|导歌|前副歌)/i, "Pre-Chorus"],
    [/^(?:verses?|主歌)/i, "Verse"],
    [/^(?:chorus|refrain|副歌)/i, "Chorus"],
    [/^(?:bridge|橋段|桥段|橋|桥|間奏詞)/i, "Bridge"],
    [/^(?:tag)/i, "Tag"],
    [/^(?:ending|outro|coda|尾聲|尾声|結尾|结尾)/i, "Outro"],
    [/^(?:intro|前奏)/i, "Intro"],
    [/^rap/i, "Rap"]
]
const CHINESE_NUMBERS = "一二三四五六七八九"

/** "Verse 1" / "主歌一" to "[Verse 1]" (returns the fallback if it's not a label) */
function toHeader(line: string, fallback = line) {
    const label = line.replace(/^additional\s+/i, "").trim()
    for (const [regex, name] of HEADERS) {
        const rest = label.match(regex) ? label.replace(regex, "").replace(/[\s:：()（）.]/g, "") : null
        if (rest === null || !/^(?:\d{1,2}[a-z]?|[一二三四五六七八九])?$/i.test(rest)) continue
        const index = CHINESE_NUMBERS.includes(rest) && rest ? String(CHINESE_NUMBERS.indexOf(rest) + 1) : rest
        return `[${name}${index ? ` ${index}` : ""}]`
    }
    return fallback
}

// ---- MATCHING ----

const VARIANTS: Record<string, string> = { 祢: "你", 袮: "你", 妳: "你", 祂: "他", 衪: "他", 她: "他", 牠: "他", 它: "他", 着: "著" }

/** comparable text: expects Simplified characters, ignores punctuation, spaces & pronoun variants */
export function normalizeForSearch(simplified: string) {
    return simplified
        .toLowerCase()
        .replace(/[祢袮妳祂衪她牠它着]/g, (a) => VARIANTS[a])
        .replace(/[\s\p{P}\p{S}]/gu, "")
}

export type SearchableSong = PublisherSong & {
    searchTitle: string
    searchInfo: string
    searchLyrics?: string
}

const getWords = (simplifiedQuery: string) => simplifiedQuery.split(/\s+/).map(normalizeForSearch).filter(Boolean)

/** the same title, with or without the English part */
export function isExactTitle(song: SearchableSong, simplifiedQuery: string) {
    const query = getWords(simplifiedQuery).join("")
    return song.searchTitle === query || song.searchTitle.replace(/[a-z0-9]+$/, "") === query
}

/** every word has to match the title or the artist/album (at least one the title), the best matches are first */
export function matchTitles<T extends SearchableSong>(songs: T[], simplifiedQuery: string, limit: number): T[] {
    const words = getWords(simplifiedQuery)
    const full = words.join("")
    if (!full) return []

    const scored: { song: T; score: number }[] = []
    songs.forEach((song) => {
        const title = song.searchTitle
        const inTitle = words.filter((word) => title.includes(word))
        if (title !== full && (!inTitle.length || !words.every((word) => title.includes(word) || song.searchInfo.includes(word)))) return

        const wanted = inTitle.join("")
        // prefer exact titles, then the ones starting with it, then the shortest
        const score = (isExactTitle(song, simplifiedQuery) || title === wanted ? 1000 : title.startsWith(wanted) ? 500 : 0) - title.length
        scored.push({ song, score })
    })

    return scored
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((a) => a.song)
}

/** find songs by a line, the ones starting with it are first */
export function matchLyrics<T extends SearchableSong>(songs: T[], simplifiedQuery: string, limit: number): T[] {
    const line = getWords(simplifiedQuery).join("")
    if (line.length < 4) return []

    return songs
        .filter((song) => song.searchLyrics?.includes(line))
        .sort((a, b) => a.searchLyrics!.indexOf(line) - b.searchLyrics!.indexOf(line))
        .slice(0, limit)
}
