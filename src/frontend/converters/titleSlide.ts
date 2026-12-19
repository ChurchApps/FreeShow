// Title slide with credits for new songs. Kept free of store imports so it can be unit tested.

import type { Item, Slide } from "../../types/Show"

// the look of all title slides can be changed by editing this template
export const TITLE_TEMPLATE_ID = "song_title"

type Meta = { [key: string]: any }
type Labels = { words: string; music: string; both: string }

const TITLE_STYLE = "top:270px;left:110px;height:330px;width:1700px;"
const CREDITS_STYLE = "top:640px;left:110px;height:330px;width:1700px;"

export function getTitleTemplateItems(title: string, credits: string): Item[] {
    return [
        { type: "text", style: TITLE_STYLE, align: "align-items:flex-end;", textFit: "shrinkToFit", lines: [{ align: "", text: [{ value: title, style: "font-size: 140px;font-weight: bold;" }] }] },
        { type: "text", style: CREDITS_STYLE, align: "align-items:flex-start;", textFit: "shrinkToFit", lines: [{ align: "", text: [{ value: credits, style: "font-size: 44px;" }] }] }
    ]
}

const hasCJK = (text: string) => /[\u3400-\u9fff]/.test(text)
const hasKana = (text: string) => /[\u3040-\u30ff]/.test(text)
// common characters that only exist in Simplified
const SIMPLIFIED = /[们这爱圣灵赞荣赐进来时对无从会说与为国]/g
const TRADITIONAL = /[們這愛聖靈讚榮賜進來時對無從會說與為國]/g

/** Chinese songs get Chinese labels, regardless of the app language */
function getLabels(sample: string, defaultLabels: Labels): Labels {
    if (!hasCJK(sample) || hasKana(sample)) return defaultLabels
    const isSimplified = (sample.match(SIMPLIFIED)?.length || 0) > (sample.match(TRADITIONAL)?.length || 0)
    return isSimplified ? { words: "词", music: "曲", both: "词曲" } : { words: "詞", music: "曲", both: "詞曲" }
}

/** "sample" is any text from the song, used to find its language */
export function getCredits(meta: Meta, { license = "", labels, sample = "" }: { license?: string; labels: Labels; sample?: string }): string[] {
    const get = (key: string) => String(meta[key] ?? "").trim()
    const artist = get("artist")
    const author = get("author")
    const composer = get("composer")
    const copyright = get("copyright")
    const year = get("year")
    // the source URL is stored as publisher if there is none
    const publisher = /^https?:/.test(get("publisher")) ? "" : get("publisher")

    const song = `${get("title")}${sample}`
    const { words, music, both } = getLabels(song, labels)
    const isChinese = hasCJK(song) && !hasKana(song)
    const colon = isChinese ? "：" : ": "

    const lines: string[] = []
    if (artist && ![author, composer, publisher].includes(artist)) lines.push(artist)

    if (author && author === composer) lines.push(`${both}${colon}${author}`)
    // "author" is often just all of the songwriters (e.g. from SongSelect)
    else if (author && !composer && !isChinese) lines.push(author)
    else lines.push([author && `${words}${colon}${author}`, composer && `${music}${colon}${composer}`].filter(Boolean).join("  |  "))

    if (copyright) lines.push(/^(©|\(c\)|copyright)/i.test(copyright) ? copyright : `© ${copyright}`)
    if (publisher && !copyright.includes(publisher)) lines.push(copyright ? publisher : [publisher, year].filter(Boolean).join(", "))
    else if (year && !publisher && !copyright) lines.push(year)

    // the license covers songs registered with CCLI, so it's not displayed if there's no song number
    const songNumber = get("CCLI")
    const licenseNumber = license.trim() || get("license")
    if (songNumber) lines.push([`CCLI Song # ${songNumber}`, licenseNumber && `CCLI License # ${licenseNumber}`].filter(Boolean).join("  |  "))

    return lines.filter(Boolean)
}

export function createTitleSlide(title: string, credits: string[], templateId: string): Slide {
    const items = getTitleTemplateItems(title, "")
    items[1].lines = credits.map((value) => ({ align: "", text: [{ value, style: "font-size: 44px;" }] }))
    if (!credits.length) items.pop()

    return { group: "intro", globalGroup: "intro", color: null, settings: templateId ? { template: templateId } : {}, notes: "", items }
}

// METADATA IN TEXT ("Key=value" lines)

const META_LINE = /^[^\d\s=]+=.*$/

export function getMetaValue(text: string, key: string) {
    const line = text.split("\n").find((a) => a.toLowerCase().startsWith(`${key.toLowerCase()}=`))
    return line ? line.slice(key.length + 1).trim() : ""
}

/** change, add or remove (if empty) a metadata line */
export function setMetaValue(text: string, key: string, value: string) {
    const lines = text.split("\n")
    const newLine = value.trim() ? [`${key}=${value.trim()}`] : []

    const index = lines.findIndex((a) => a.toLowerCase().startsWith(`${key.toLowerCase()}=`))
    if (index > -1) {
        lines.splice(index, 1, ...newLine)
        return lines.join("\n").replace(/^\n+/, "")
    }
    if (!newLine.length) return text

    // add to existing metadata at the top
    const count = lines.findIndex((a) => !META_LINE.test(a))
    if (count !== 0) lines.splice(count < 0 ? lines.length : count, 0, ...newLine)
    else lines.unshift(...newLine, "")
    return lines.join("\n")
}

/** lyrics copied from SongSelect end with the song number */
export const hasCCLIBlock = (text: string) => /\bccli\b(?!\s*=)|songselect/i.test(text)

export function hasSongMetadata(text: string) {
    return hasCCLIBlock(text) || ["title", "artist", "author", "composer", "CCLI"].some((key) => getMetaValue(text, key))
}

// CCLI NUMBER

/** accepts a number, "CCLI Song # 123" or a link to the song on SongSelect */
export function parseCCLINumber(input: string) {
    return input.match(/\/songs\/(\d+)/i)?.[1] || input.match(/\d{2,}/)?.[0] || ""
}

const normalizeTitle = (title: string) => title.toLowerCase().replace(/[\p{P}\p{S}\s]/gu, "")

/** number from existing shows with the same title, empty if they don't agree (different songs) */
export function findKnownCCLI(title: string, shows: { name?: string; quickAccess?: any }[]) {
    const key = normalizeTitle(title)
    if (!key) return ""

    const matches = shows.filter((a) => normalizeTitle(a?.name || "") === key).map((a) => parseCCLINumber(String(a.quickAccess?.metadata?.CCLI || "")))
    const found = [...new Set(matches.filter(Boolean))]
    return found.length === 1 ? found[0] : ""
}

export const getSongSelectUrl = (title: string) => `https://songselect.ccli.com/search/results?search=${encodeURIComponent(title)}`
