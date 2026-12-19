// Parsing helpers for Chinese worship lyric sources (izanmei.cc & hymnal.net).
// Kept free of Electron imports so they can be unit tested.

export type ChineseSongResult = {
    key: string
    title: string
    artist: string
    info?: string
}

const CJK_REGEX = /[㐀-鿿豈-﫿]/
export function hasCJK(text: string) {
    return CJK_REGEX.test(text || "")
}

const NAMED_ENTITIES: Record<string, string> = {
    amp: "&",
    apos: "'",
    nbsp: " ",
    quot: '"',
    lt: "<",
    gt: ">",
    middot: "·",
    hellip: "…",
    ldquo: "“",
    rdquo: "”",
    lsquo: "‘",
    rsquo: "’",
    ndash: "–",
    mdash: "—"
}
export function decodeEntities(text: string) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, entity: string) => {
        if (entity[0] === "#") {
            const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
            return Number.isFinite(code) ? String.fromCodePoint(code) : full
        }
        return NAMED_ENTITIES[entity.toLowerCase()] ?? full
    })
}

const stripTags = (html: string) => decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim()
const getAttr = (tag: string, name: string) => decodeEntities(tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, "i"))?.[1] || "")

// ---- IZANMEI ----

// accompaniment/instrumental tracks have no lyrics
const NO_LYRICS_TITLE = /伴奏|纯音乐|純音樂|instrumental|karaoke|\bmr\b/i

export function parseIzanmeiSearch(html: string): ChineseSongResult[] {
    const results: ChineseSongResult[] = []
    const titleRegex = /<a\b[^>]*class=["'][^"']*\bsf-title\b[^"']*["'][^>]*>/gi
    let match: RegExpExecArray | null
    while ((match = titleRegex.exec(html))) {
        const tag = match[0]
        const id = getAttr(tag, "href").match(/\/song\/(\d+)\.html/)?.[1]
        if (!id) continue

        const title = getAttr(tag, "title") || stripTags(html.slice(match.index + tag.length, html.indexOf("</a>", match.index)))
        // the artist(s) follow in the next "sf-meta" element
        const rest = html.slice(match.index + tag.length, match.index + tag.length + 3000)
        const meta = rest.match(/class=["'][^"']*\bsf-meta\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || ""
        const artist = meta
            ? [...meta.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)]
                  .map((a) => stripTags(a[1]))
                  .filter(Boolean)
                  .join(", ") || stripTags(meta)
            : ""

        if (!title || NO_LYRICS_TITLE.test(title)) continue
        if (results.find((a) => a.key === id)) continue
        results.push({ key: id, title, artist })
    }
    return results
}

/** returns the raw (LRC or plain) lyrics of an izanmei song page, or "" if the song has none */
export function parseIzanmeiSong(html: string) {
    const pre = html.match(/id=["']lyricshow["'][^>]*>\s*<pre[^>]*>([\s\S]*?)<\/pre>/i)?.[1]
    if (pre) return decodeEntities(pre.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim()
    return ""
}

// ---- LRC CLEANUP ----

// credit lines ("key: value") at the start/end of LRC files
const PERFORMER_KEYS = ["演唱者", "演唱", "原唱", "歌手", "主唱", "领唱", "領唱", "vocals", "vocal", "singer"]
const AUTHOR_KEYS = ["作词", "作詞", "填词", "填詞", "词", "詞", "lyricist", "lyrics", "words"]
const COMPOSER_KEYS = ["作曲", "曲", "composer", "music"]
const BOTH_KEYS = ["作词作曲", "作詞作曲", "词曲", "詞曲"]
const SCRIPTURE_KEYS = ["经文", "經文"]
const PRODUCTION_KEYS = ["编曲", "編曲", "编", "編", "制作人", "製作人", "制作", "製作", "监制", "監製", "录音", "錄音", "混音", "母带", "母帶", "后期", "後期", "出品", "发行", "發行", "专辑", "專輯", "翻译", "翻譯", "译词", "譯詞", "原曲", "版权", "版權", "op", "sp", "arranger", "arrangement", "producer", "mixing", "mastering", "recording"]
const BAND_KEYS = ["和声", "和聲", "合唱", "吉他", "贝斯", "貝斯", "鼓", "键盘", "鍵盤", "钢琴", "鋼琴", "弦乐", "弦樂", "乐手", "樂手"]
const LRC_KEYS = ["lrc制作", "lrc製作", "lrc编辑", "lrc編輯", "歌词制作", "歌詞製作", "lrc"]

// longest first, so e.g. "作词作曲" is matched before "作词"
const CREDIT_KEYS = [...PERFORMER_KEYS, ...AUTHOR_KEYS, ...COMPOSER_KEYS, ...BOTH_KEYS, ...SCRIPTURE_KEYS, ...PRODUCTION_KEYS, ...BAND_KEYS, ...LRC_KEYS].sort((a, b) => b.length - a.length)

const KEY = `(?:${CREDIT_KEYS.join("|")})`
const KEYS = `${KEY}(?:\\s*[/／&、,，]\\s*${KEY})*`
const CREDIT_LINE = new RegExp(`^\\s*${KEYS}\\s*[:：]`, "i")
const CREDIT_PAIR = new RegExp(`(${KEYS})\\s*[:：]\\s*(.*?)\\s*(?=\\s${KEYS}\\s*[:：]|$)`, "gi")

const HEADER_CREDIT = /^\s*(?:作?[词詞]|作?曲|[词詞]曲|[编編]曲|演唱|原唱)\s+\S/

type Credits = { author?: string; composer?: string; scripture?: string }

export function isCreditLine(line: string) {
    return CREDIT_LINE.test(line)
}

function addCredits(line: string, credits: Credits) {
    for (const [, rawKeys, value] of line.matchAll(CREDIT_PAIR)) {
        if (!value) continue
        const keys = rawKeys.toLowerCase().split(/\s*[/／&、,，]\s*/)
        keys.forEach((key) => {
            if (BOTH_KEYS.includes(key)) {
                credits.author ||= value
                credits.composer ||= value
            } else if (AUTHOR_KEYS.includes(key)) credits.author ||= value
            else if (COMPOSER_KEYS.includes(key)) credits.composer ||= value
            else if (SCRIPTURE_KEYS.includes(key)) credits.scripture ||= value
        })
    }
}

const TIME_TAG = /^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/
const ID_TAG = /^\[([a-z]+):([^\]]*)\]$/i
type LrcEntry = { time: number; text: string }

/** parse LRC into sorted entries (lines with several timestamps are expanded). Returns null if the text has no timestamps. */
export function parseLrc(lrc: string): LrcEntry[] | null {
    const entries: LrcEntry[] = []
    lrc.replace(/\r/g, "")
        .split("\n")
        .forEach((rawLine) => {
            let line = rawLine.trim()
            const times: number[] = []
            let match: RegExpMatchArray | null
            while ((match = line.match(TIME_TAG))) {
                times.push(parseInt(match[1], 10) * 60 + parseFloat(match[2].replace(":", ".")))
                line = line.slice(match[0].length).trim()
            }
            if (!times.length) return // id tags ([by:], [ar:], ...) & untimed lines
            times.forEach((time) => entries.push({ time, text: line }))
        })

    if (!entries.length) return null
    return entries.sort((a, b) => a.time - b.time)
}

const normalize = (line: string) => line.replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase()
const isJunkLine = (line: string) => !normalize(line) || /^[-—–\s]*(end|完|结束|結束|the end)[-—–\s]*$/i.test(line) || /^(?:https?:\/\/|www\.)\S+$/i.test(line)
const isTitleLine = (line: string, title: string) => {
    if (/^《[^》]*》$/.test(line.trim())) return true
    if (!title) return false
    // "Title" or "Title - Artist"
    const [name] = line.split(/\s+[-–—|｜/／]\s+/)
    return normalize(name) === normalize(title)
}

/**
 * Convert LRC (or plain) lyrics to FreeShow quick-text:
 * credits become metadata, timestamps are removed and the lines are split into sections
 * (at instrumental breaks and where repeated parts like the chorus start/end).
 */
export function lyricsToText(raw: string, title = "") {
    const credits: Credits = {}
    const entries = parseLrc(raw)

    // blocks of lines separated by breaks
    let blocks: string[][]
    if (entries) blocks = lrcToBlocks(entries)
    else
        blocks = raw
            .replace(/\r/g, "")
            .split(/\n\s*\n/)
            .map((block) =>
                block
                    .split("\n")
                    .map((a) => a.trim())
                    .filter((line) => !ID_TAG.test(line))
            )

    // remove credits & the title header
    let inHeader = true
    blocks = blocks
        .map((block) =>
            block.filter((line) => {
                if (isCreditLine(line)) {
                    addCredits(line, credits)
                    return false
                }
                // credits above the lyrics might not have a colon
                if (inHeader && HEADER_CREDIT.test(line)) {
                    addCredits(line.trim().replace(/\s+/, "："), credits)
                    return false
                }
                if (isJunkLine(line)) return false
                if (inHeader && isTitleLine(line, title)) return false
                inHeader = false
                return true
            })
        )
        .filter((block) => block.length)

    const sections = segmentBlocks(blocks)

    const metadata: string[] = []
    if (credits.author) metadata.push(`Author=${credits.author}`)
    if (credits.composer) metadata.push(`Composer=${credits.composer}`)
    if (credits.scripture) metadata.push(`Notes=${credits.scripture}`)

    const text = sections.map((section) => section.join("\n")).join("\n\n")
    return metadata.length && text ? `${metadata.join("\n")}\n\n${text}` : text
}

function lrcToBlocks(entries: LrcEntry[]) {
    // durations of sung lines, to detect long instrumental gaps that are not marked with an empty line
    const durations: number[] = []
    entries.forEach((entry, i) => {
        if (entry.text && entries[i + 1]) durations.push(entries[i + 1].time - entry.time)
    })
    const sorted = [...durations].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)] || 0
    const gapLimit = Math.max(10, median * 2.5)

    const blocks: string[][] = [[]]
    entries.forEach((entry, i) => {
        const current = blocks[blocks.length - 1]
        if (!entry.text) {
            if (current.length) blocks.push([])
            return
        }
        current.push(entry.text)
        const next = entries[i + 1]
        if (next && median && next.time - entry.time > gapLimit) blocks.push([])
    })
    return blocks.filter((block) => block.length)
}

const BREAK = "\u0000"
const MAX_SECTION_LINES = 8
const SPLIT_SECTION_LINES = 4

/**
 * Split blocks into sections where repeated parts start or end:
 * a cut is placed between two lines if, somewhere in the song, the first line is followed by something else,
 * or the second line is preceded by something else (e.g. the chorus following different verses).
 */
export function segmentBlocks(blocks: string[][]): string[][] {
    const key = (line: string) => normalize(line) || line
    const successors = new Map<string, Set<string>>()
    const predecessors = new Map<string, Set<string>>()
    const occurrences = new Map<string, number>()
    const add = (map: Map<string, Set<string>>, a: string, b: string) => {
        if (!map.has(a)) map.set(a, new Set())
        map.get(a)!.add(b)
    }

    blocks.forEach((block) =>
        block.forEach((line, i) => {
            add(successors, key(line), i + 1 < block.length ? key(block[i + 1]) : BREAK)
            add(predecessors, key(line), i > 0 ? key(block[i - 1]) : BREAK)
            occurrences.set(key(line), (occurrences.get(key(line)) || 0) + 1)
        })
    )

    const sections: string[][] = []
    blocks.forEach((block) => {
        // a "hard" cut: the context differs on both sides (e.g. the chorus following different verses)
        // a "soft" cut: a repeated line always has the same neighbour on one side (e.g. a line repeated inside the chorus)
        const repeatedWithSame = (line: string, map: Map<string, Set<string>>) => (occurrences.get(line) || 0) > 1 && map.get(line)!.size === 1
        const parts: { lines: string[]; softStart: boolean }[] = []
        block.forEach((line, i) => {
            const previous = i > 0 ? key(block[i - 1]) : ""
            const cut = i > 0 && (successors.get(previous)!.size > 1 || predecessors.get(key(line))!.size > 1)
            if (!parts.length || cut) parts.push({ lines: [], softStart: cut && (repeatedWithSame(previous, successors) || repeatedWithSame(key(line), predecessors)) })
            parts[parts.length - 1].lines.push(line)
        })

        // single lines are usually a line repeated inside a section (or a short tag), so join them across soft cuts
        // (and never leave two single lines after each other)
        const merged: string[][] = []
        parts.forEach((part) => {
            const last = merged[merged.length - 1]
            const single = part.lines.length === 1
            if (last && ((part.softStart && (single || last.length === 1)) || (single && last.length === 1))) last.push(...part.lines)
            else merged.push([...part.lines])
        })

        sections.push(...merged.flatMap(splitLongSection))
    })

    return sections
}

export function splitLongSection(section: string[]) {
    if (section.length <= MAX_SECTION_LINES) return [section]
    const count = Math.ceil(section.length / SPLIT_SECTION_LINES)
    const base = Math.floor(section.length / count)
    let extra = section.length % count

    const result: string[][] = []
    let index = 0
    for (let i = 0; i < count; i++) {
        const size = base + (extra-- > 0 ? 1 : 0)
        result.push(section.slice(index, index + size))
        index += size
    }
    return result
}

// ---- HYMNAL.NET ----

export function parseHymnalSearch(html: string): ChineseSongResult[] {
    const results: ChineseSongResult[] = []
    const itemRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
    let match: RegExpExecArray | null
    while ((match = itemRegex.exec(html))) {
        const attrs = match[1]
        if (!/class=["'][^"']*\bhn-sr__item\b/.test(attrs)) continue
        const href = getAttr(attrs, "href")
        if (!/^\/cn\/hymn\/[a-z]+\/[0-9a-z]+$/i.test(href)) continue

        const inner = match[2]
        const title = stripTags(inner.match(/class=["'][^"']*\bhn-sr__t\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "")
        const info = stripTags(inner.match(/class=["'][^"']*\bhn-sr__meta\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "")
            .split("·")[0]
            .trim()
        if (!title || results.find((a) => a.key === href)) continue
        results.push({ key: href, title, artist: "", info })
    }
    return results
}

/** hymnal.net hymn page to quick-text with [Verse n]/[Chorus] headers */
export function parseHymnalSong(html: string) {
    const stanzas: { type: "verse" | "chorus"; label: string; lines: string[] }[] = []
    const stanzaRegex = /<div\b[^>]*data-type=["'](verse|chorus)["'][^>]*>([\s\S]*?)(?=<div\b[^>]*data-type=["'](?:verse|chorus)["']|<\/article>)/gi
    let match: RegExpExecArray | null
    while ((match = stanzaRegex.exec(html))) {
        const type = match[1].toLowerCase() as "verse" | "chorus"
        const body = match[2]
        const textHtml = body.match(/<div\b[^>]*class=["'][^"']*\btext-container\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]
        if (!textHtml) continue
        const lines = stripTags(textHtml)
            .split("\n")
            .map((a) => a.trim())
            .filter(Boolean)
        if (!lines.length) continue
        const label = stripTags(body.match(/class=["'][^"']*\bverse-num\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "")
        stanzas.push({ type, label, lines })
    }

    // hymnals print a single chorus once after the first verse, but it is sung after every verse
    const choruses = stanzas.filter((a) => a.type === "chorus")
    let ordered = stanzas
    if (choruses.length === 1 && stanzas[0]?.type === "verse" && stanzas[1]?.type === "chorus" && stanzas.filter((a) => a.type === "verse").length > 1) {
        ordered = []
        stanzas.forEach((stanza) => {
            if (stanza.type === "chorus") return
            ordered.push(stanza, choruses[0])
        })
    }

    const titleTag = decodeEntities(html.match(/<title>([^<]*)<\/title>/i)?.[1] || "")
    const hymnNumber = titleTag.match(/\s(\d+[a-z]?)\s*\|/i)?.[1] || ""

    const text = ordered.map((a) => `[${a.type === "chorus" ? "Chorus" : `Verse${a.label ? " " + a.label : ""}`}]\n${a.lines.join("\n")}`).join("\n\n")
    return hymnNumber && text ? `Number=${hymnNumber}\n\n${text}` : text
}
