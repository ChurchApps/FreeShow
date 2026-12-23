import { get } from "svelte/store"
import { uid } from "uid"
import type { Chords, Item, Show, Slide, SlideData } from "../../types/Show"
import { ShowObj } from "../classes/Show"
import { getItemText, getSlideText } from "../components/edit/scripts/textStyle"
import { clone } from "../components/helpers/array"
import { history } from "../components/helpers/history"
import { getFileName, removeExtension } from "../components/helpers/media"
import { setQuickAccessMetadata } from "../components/helpers/setShow"
import { checkName, getCustomMetadata, getLabelId } from "../components/helpers/show"
import { _show } from "../components/helpers/shows"
import { linesToTextboxes } from "../components/show/formatTextEditor"
import { VIRTUAL_BREAK_CHAR } from "../show/slides"
import { activePopup, activeProject, activeShow, alertMessage, categories, dictionary, drawerTabsData, formatNewShow, groups, showsCache, special, splitLines, templates } from "../stores"
import { translateText } from "../utils/language"
import { setTempShows } from "./importHelpers"
import { setTextPlacement, type TextPlacement } from "./textPlacement"
import { createTitleSlide, getCredits, TITLE_TEMPLATE_ID } from "./titleSlide"
import { applySongOrder, getAvailableCodes, SONG_ORDER_CODES } from "./songOrder"
import { findPatterns } from "./txtAutoSections"

export function getQuickExample() {
    const tip = translateText("create_show.quick_lyrics_example_tip")
    const line = translateText("create_show.quick_lyrics_example_text")
    const verse = translateText("groups.verse")
    const chorus = translateText("groups.chorus")

    // [Verse]\nLine 1\nLine 2\n\nLine 3\nLine 4\n\n[Chorus]\nLine 1\nLine 2\nx2
    return `${tip}...\n\n[${verse}]\n${line} 1\n${line} 2\n\n${line} 3\n${line} 4\n\n[${chorus}]\n${line} 1\n${line} 2\nx2`
}

// convert .txt files to shows
export function convertTexts(files: { content: string; name?: string; extension?: string }[]) {
    if (files.length > 1) {
        alertMessage.set("popup.importing")
        activePopup.set("alert")
    }

    let activeCategory = get(drawerTabsData).shows?.activeSubTab
    if (activeCategory === "all" || activeCategory === "unlabeled") activeCategory = null
    const tempShows: { id: string; show: Show }[] = []

    setTimeout(() => {
        files?.forEach(({ content, name }) => {
            const showData = convertText({ name, category: activeCategory, text: content, noFormatting: true, returnData: true })
            tempShows.push(showData)
        })

        setTempShows(tempShows)
    }, 50)
}

/** look of a new show, "template", "background" & "textPlacement" are optional (the template decides if not set) */
export type NewShowLook = { template?: string; background?: string; titleSlide?: boolean; license?: string; textPlacement?: TextPlacement | "" }

// , onlySlides: boolean = false, { existingSlides } = { existingSlides: {} }
function parseSongText(text: string) {
    // remove empty spaces (as groups [] should be used for empty slides)
    // in "Text edit" spaces can be used to create empty "child" slides
    text = text.replaceAll("\r", "").replaceAll("\n \n", "\n\n")

    // extract any trailing URL
    let source = ""
    const urlMatch = text.match(/\n\s*(https?:\/\/\S+)\s*$/i)
    if (urlMatch) {
        if (!source) source = urlMatch[1].trim()
        text = text.replace(/\n\s*https?:\/\/\S+\s*$/i, "")
    }

    // preprocess chord lines before splitting into sections
    const allLines = text.split("\n")
    const processedLines = preprocessLines(allLines)
    const processedText = processedLines.join("\n")

    let sections = processedText.split("\n\n").filter(Boolean)

    // example: Artist=Casting Crowns, CCLI=123456
    const metadataKeys = getCustomMetadata()
    const plainTextMetadata: { [key: string]: string } = {}
    let plainNotes = ""

    function extractMetaLine(line: string, delimiter: ":" | "=") {
        const idx = line.indexOf(delimiter)
        if (!isMetadataKey(line, delimiter)) return false

        const key = line.slice(0, idx).trim()
        const val = line.slice(idx + 1).trim()
        const cleanKey = key.toLowerCase().replaceAll(" ", "").trim()

        if (cleanKey === "notes") {
            plainNotes = val
            return true
        }

        const matchedKey = Object.keys(metadataKeys).find((k) => k.toLowerCase().replaceAll(" ", "").trim() === cleanKey || translateText("meta." + k).toLowerCase() === cleanKey)
        plainTextMetadata[matchedKey || key] = val
        return true
    }

    // Check first block for colon metadata (e.g., Key: D, CCLI: 12345)
    if (sections[0]) {
        sections[0] = sections[0]
            .split("\n")
            .filter((line) => !extractMetaLine(line, ":"))
            .join("\n")
            .trim()
    }

    // Parse equals metadata across all sections (e.g., Artist=Casting Crowns)
    sections = sections
        .map((sec) =>
            sec
                .split("\n")
                .filter((line) => !extractMetaLine(line, "="))
                .join("\n")
                .trim()
        )
        .filter(Boolean)

    // get ccli
    let ccli = ""
    if (!Object.keys(plainTextMetadata).length && isCCLIBlock(sections[sections.length - 1])) {
        const lastSection = sections[sections.length - 1]
        const lines = lastSection.split("\n")
        const songIdIndex = lines.findIndex((line) => isCCLIBlock(line))
        const linesBefore = lines.slice(0, songIdIndex).filter((line) => line.trim())
        if (linesBefore.length > 1) {
            ccli = lines.slice(songIdIndex).join("\n")
            sections[sections.length - 1] = lines.slice(0, songIdIndex).join("\n")
        } else {
            ccli = sections.pop()!
        }
    }

    let labeled: { type: string; text: string }[] = []

    const autoGroups: boolean = get(special).autoGroups !== false
    // find chorus phrase
    const patterns = findPatterns(sections, autoGroups)
    sections = patterns.sections
    labeled = patterns.indexes.map((a, i) => ({ type: a, text: sections[i] || "" }))
    labeled = checkRepeats(labeled)

    return { labeled, plainTextMetadata, plainNotes, ccli, source, autoGroups }
}

/** letters for the song order, including the shortcuts of global groups */
export function getSongOrderCodes() {
    const codes = { ...SONG_ORDER_CODES }
    Object.entries(get(groups)).forEach(([id, group]: [string, any]) => {
        const shortcut = (group?.shortcut || "").toUpperCase()
        if (/^[A-Z]$/.test(shortcut)) codes[shortcut] = id
    })
    return codes
}

const isSectionHeader = (line: string) => isHeaderLine(line, true)

/** the sections a text would create, with the short codes that can be used in a song order */
export function getSongOrderPreview(text: string, order = "") {
    const { labeled } = parseSongText(text || "")
    const codes = getSongOrderCodes()
    const available = getAvailableCodes(labeled, isSectionHeader, codes)
    const result = order.trim() ? applySongOrder(labeled, order, isSectionHeader, codes) : null
    return { available, missing: result?.missing || [], unknown: result?.unknown || [] }
}

// convert a plain text input into a show
// order: optional song order, e.g. "V1 C V2 C"
export function convertText({ id = "", name = "", origin = "", category = null, text, noFormatting = false, returnData = false, open = true, look = null, order = "" }: any) {
    const parsed = parseSongText(text)
    const { plainTextMetadata, plainNotes, ccli, source, autoGroups } = parsed
    let labeled = parsed.labeled

    if (order?.trim()) labeled = applySongOrder(labeled, order, isSectionHeader, getSongOrderCodes()).labeled

    if (!name) name = plainTextMetadata.title || trimNameFromString(labeled[0]?.text)

    const layoutID: string = uid()
    let show: Show = new ShowObj(false, category, layoutID)
    if (origin) show.origin = origin
    // , existingSlides
    const { slides, layouts } = createSlides(labeled, noFormatting, autoGroups)

    // if (onlySlides) return { slides, layouts }

    show.name = checkName(name, id)
    show.slides = slides
    show.layouts[layoutID].slides = layouts

    if (Object.keys(plainTextMetadata).length) {
        show.meta = { ...show.meta, ...plainTextMetadata }
    }
    if (ccli) {
        show.meta = { ...show.meta, ...extractCCLIMetadata(ccli, name) }
    }
    if (show.meta.CCLI) show = setQuickAccessMetadata(show, "CCLI", show.meta.CCLI)
    if (show.meta.number !== undefined) show.quickAccess = { number: show.meta.number }
    if (source && !show.meta.publisher) show.meta.publisher = source

    // remove first block if it matches the metadata title
    if (show.meta.title && show.layouts[layoutID]?.slides?.length > 0) {
        const firstSlideId = show.layouts[layoutID].slides[0].id
        const firstSlide = show.slides[firstSlideId]
        if (firstSlide) {
            const slideText = getSlideText(firstSlide).trim()
            const slideLines = slideText.split("\n").filter(Boolean)
            if (slideLines.length === 1 && slideLines[0].toLowerCase() === show.meta.title.toLowerCase()) {
                show.layouts[layoutID].slides.shift()
                delete show.slides[firstSlideId]
            }
        }
    }

    if (look) applyLook(show, layoutID, look)

    if (plainNotes) show.layouts[layoutID].notes = plainNotes

    const showId = id || uid()
    if (returnData) return { id: showId, show }

    if (!open) {
        // WIP DON'T OPEN
    }

    const selectedIndex = get(activeShow)?.index === undefined ? undefined : get(activeShow)!.index! + 1
    history({ id: "UPDATE", newData: { data: show, remember: { project: get(activeProject), index: selectedIndex } }, oldData: { id: showId }, location: { page: "show", id: "show" } })

    if (look) applyFullTemplate(showId, layoutID, look)

    return { id: showId, show }
}

function getLookTemplate(show: Show, look: NewShowLook) {
    // the category template is always used if set
    const categoryTemplate = get(categories)[show.category || ""]?.template || ""
    if (get(templates)[categoryTemplate]) return categoryTemplate
    return get(templates)[look.template || ""] ? look.template! : show.settings.template || ""
}

function applyLook(show: Show, layoutId: string, look: NewShowLook) {
    show.settings.template = getLookTemplate(show, look)
    const settings = get(templates)[show.settings.template]?.settings || {}

    // stored on the show, as the template is applied again each time it's opened
    if (look.textPlacement) {
        const placement = look.textPlacement
        show.settings.textPlacement = placement
        Object.values(show.slides).forEach((slide) => (slide.items = setTextPlacement(slide.items, placement)))
    }

    // the template might add its own first slide
    const hasFirstSlide = settings.createFirstSlide && get(templates)[settings.firstSlideTemplate || ""]
    if (look.titleSlide && !hasFirstSlide) {
        const title = show.meta.title || show.name
        const sample = Object.values(show.slides).map(getSlideText).join("")
        const labels = { words: translateText("create_show.words"), music: translateText("create_show.music"), both: translateText("create_show.words_music") }
        const credits = getCredits({ ...show.meta, title }, { license: look.license, labels, sample })

        const id = uid()
        show.slides[id] = createTitleSlide(title, credits, get(templates)[TITLE_TEMPLATE_ID] ? TITLE_TEMPLATE_ID : "")
        show.layouts[layoutId].slides.unshift({ id })
    }

    setBackground(show, layoutId, look.background || settings.backgroundPath || "")
}

/** a background stays active on the following slides, so it's only needed on the first one */
function setBackground(show: Show, layoutId: string, path: string) {
    const slides = show.layouts[layoutId].slides
    if (!path || !slides.length) return

    const id = Object.keys(show.media).find((mediaId) => show.media[mediaId].path === path) || uid()
    show.media[id] = { path, name: removeExtension(getFileName(path)), loop: true, muted: true }
    slides.forEach((slide, i) => {
        if (i === 0) slide.background = id
        else delete slide.background
    })
}

/** add everything from a chosen template (decorations etc.), just like when clicking on it */
function applyFullTemplate(showId: string, layoutId: string, look: NewShowLook) {
    const show = get(showsCache)[showId]
    if (!show || !look.template || show.settings.template !== look.template || get(activeShow)?.id !== showId) return
    // will be applied when the show opens
    if (get(categories)[show.category || ""]?.template === look.template) return

    history({ id: "TEMPLATE", save: false, newData: { id: look.template, data: { createItems: true } }, location: { page: "none", override: "show#" + showId } })

    // the template might have added its own background
    if (!look.background) return
    showsCache.update((a) => {
        if (a[showId]) setBackground(a[showId], layoutId, look.background!)
        return a
    })
}

export function isMetadataKey(line: string, delimiter: ":" | "=") {
    const idx = line.indexOf(delimiter)
    if (idx <= 0) return false
    if (delimiter === ":" && isHeaderLine(line, true)) return false

    const key = line.slice(0, idx).trim()
    return !!key && !/[\d\s]/.test(key)
}

export function trimNameFromString(text: string) {
    if (!text?.length) return ""

    const txt = text.split("\n")
    let name = txt[0]

    // don't get group if any
    if (txt.length > 1 && (name.includes("[") || name.includes(":"))) name = txt[1]

    name = name
        .replace(/[,.!]/g, "")
        .replace(/<[^>]*>/g, "")
        .trim()

    if (name.length > 30) name = name.slice(0, name.indexOf(" ", 30))
    if (name.length > 38) name = name.slice(0, 30)

    return name
}

function isCCLIBlock(text: string): boolean {
    if (!text) return false
    const lower = text.toLowerCase()
    // Must contain ccli as a distinct word or explicit domains
    return lower.includes("ccli.com") || lower.includes("songselect") || (/\bccli\b/i.test(text) && /\d+/.test(text))
}
function extractCCLIMetadata(ccliText: string, title?: string): Record<string, string> {
    const lines = ccliText
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)

    const meta: Record<string, string> = {}
    if (title) meta.title = title

    const unknownData: string[] = []

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]

        // CCLI License # (any CCLI line mentioning license/licen/lizen/etc.)
        if (/\bccli\b/i.test(line) && /licen|lizen|ライセンス|라이선스/i.test(line)) {
            const numMatch = line.match(/\d+/)
            if (numMatch) {
                meta.license = numMatch[0]
                continue
            }
        }

        // CCLI Song # (any other CCLI line containing digits)
        if (/\bccli\b/i.test(line)) {
            const numMatch = line.match(/\d+/)
            if (numMatch) {
                if (!meta.CCLI) meta.CCLI = numMatch[0]
                else if (!meta.license) meta.license = numMatch[0]
                continue
            }
        }

        // Copyright / Year
        const copyrightMatch = line.match(/^(?:©|\(c\)|copyright)\s*(.+)$/i)
        if (copyrightMatch) {
            meta.copyright = line
            const yearMatch = copyrightMatch[1].match(/\b(19\d{2}|20\d{2})\b/)
            if (yearMatch) meta.year = yearMatch[1]
            continue
        }

        // SongSelect disclaimer / website link
        if (/\bccli\b|songselect|ccli\.com|terms\s+of\s+use|all\s+rights\s+reserved/i.test(line)) continue

        unknownData.push(line)
    }

    // push remaining lines into Author
    if (unknownData.length > 0) meta.author = unknownData.join(", ")

    return meta
}

const CHORD_CORE = "[A-G][#b]?(?:m|M|maj|min|dim|aug|sus|add)?\\d*(?:\\/[A-G][#b]?)?"
const CHORD_EXACT_REGEX = new RegExp(`^${CHORD_CORE}$`)
const CHORD_WORD_REGEX = new RegExp(`(?:^|(?<=[\\s|\\[/]))(${CHORD_CORE})(?=[\\s|\\]/]|$)(?!\\])`, "g")

export function isHeaderLine(line: string, isFirstLineOfGroup: boolean = true): boolean {
    if (!line || line.trim() === "") return false
    const trimmed = line.trim()

    // Bracket headers like [Verse] or [Intro]
    if (/^\[[^\]]+\]$/.test(trimmed)) {
        const inner = trimmed.slice(1, -1).trim()
        if (inner === "|" || inner === "/" || inner.includes("|") || CHORD_EXACT_REGEX.test(inner) || /^#\d+/.test(inner)) return false
        return true
    }

    // Match colon headers like "Intro:", "Vers:", "Verse 1:"
    if (/^[\d\s]*[\p{L}\w\s-]+\s*:\s*([xх]\d+)?$/iu.test(trimmed)) {
        const rawName = trimmed.replace(/[\[\]'":]+/g, "").trim()
        if (findGroupMatch(rawName) || findGroupMatch(getLabelId(trimmed))) return true
        if (!isFirstLineOfGroup) return false

        const wordOnly = rawName.replace(/[xх]\d+|\d+|[^\p{L}\w\s-]/giu, "").trim()
        if (wordOnly.split(/\s+/).filter(Boolean).length === 1) return true
    }

    return false
}

function isChordLine(line: string): boolean {
    if (!line || line.trim() === "" || isHeaderLine(line)) return false

    // Allow measure bars, slashes, and brackets
    const nonWhitespace = line.replace(/[\s|/\[\]]/g, "")
    if (!nonWhitespace) return false

    const chords = line.match(CHORD_WORD_REGEX) || []
    if (chords.length === 0) return false

    const chordChars = chords.join("").length
    const nonChordChars = nonWhitespace.length - chordChars

    // If more than 20% of non-whitespace characters are not chords, it's probably not a chord line
    return nonChordChars / nonWhitespace.length <= 0.2
}

function preprocessLines(lines: string[]): string[] {
    const output: string[] = []
    let i = 0

    while (i < lines.length) {
        const currentLine = lines[i]
        const isFirstLineOfGroup = i === 0 || lines[i - 1].trim() === ""

        // Section header
        if (isHeaderLine(currentLine, isFirstLineOfGroup)) {
            if (output.length > 0 && output[output.length - 1] !== "") output.push("")
            const headerText = currentLine.replace(/[\[\]:]/g, "").trim()
            output.push(`[${headerText}]`)
            i++
            continue
        }

        // Chord line
        if (isChordLine(currentLine)) {
            let j = i + 1
            while (j < lines.length && lines[j].trim() === "") j++

            if (!currentLine.includes("|") && j < lines.length && lines[j].trim() !== "" && !isChordLine(lines[j]) && !isHeaderLine(lines[j], j > i + 1)) {
                output.push(insertChordsIntoLyrics(currentLine, lines[j]))
                i = j + 1
            } else {
                const trimmed = currentLine.trim()
                if (trimmed.includes("|")) {
                    output.push(
                        `[${trimmed
                            .replace(/\[([|/])\]/g, "$1")
                            .replace(/\[([^\]]+)\]/g, "$1")
                            .trim()}]`
                    )
                } else {
                    const normalizedLine = currentLine.replace(/\[([|/])\]/g, "$1")
                    output.push(normalizedLine.replace(CHORD_WORD_REGEX, (chord) => `[${chord}]`))
                }
                output.push("")
                i++
            }
        } else {
            output.push(currentLine)
            i++
        }
    }

    return output
}

function insertChordsIntoLyrics(chordLine: string, lyricLine: string): string {
    const chordRegex = new RegExp(CHORD_WORD_REGEX.source, "g")
    const chords: { chord: string; position: number }[] = []
    let match: RegExpExecArray | null

    // Only allow chord positions within the lyric line length
    while ((match = chordRegex.exec(chordLine)) !== null) {
        // Ignore if the chord name is longer than 12 characters or contains spaces
        if (match[0].length > 12 || /\s/.test(match[0])) continue

        let position = match.index
        // If chord position is at a space, move it to the next word
        if (position < lyricLine.length && lyricLine[position] === " ") {
            while (position < lyricLine.length && lyricLine[position] === " ") {
                position++
            }
        }

        chords.push({ chord: match[0], position })
    }

    if (chords.length === 0) return lyricLine

    let result = ""
    let chordIdx = 0

    // Only iterate up to the lyric line length
    for (let pos = 0; pos < lyricLine.length; pos++) {
        // Insert chord if it starts at this position
        while (chordIdx < chords.length && chords[chordIdx].position === pos) {
            result += `[${chords[chordIdx].chord}]`
            chordIdx++
        }
        // Add lyric character at this position
        result += lyricLine[pos]
    }

    // If any chords remain that are positioned at or after the end, append them at the end
    while (chordIdx < chords.length) {
        result += `[${chords[chordIdx].chord}]`
        chordIdx++
    }

    return result
}

// TODO: this sometimes splits all slides up with no children (when adding [group])
// , existingSlides = {}
function createSlides(labeled: { type: string; text: string }[], noFormatting: boolean, autoGroups: boolean) {
    const slides: { [key: string]: Slide } = {}
    const layouts: SlideData[] = []

    let activeGroup: { type: string; id: string } | null = null
    const addedChildren: { [key: string]: string[] } = {}
    labeled.forEach(convertLabeledSlides)

    // add children
    Object.entries(addedChildren).forEach(([parentId, children]) => {
        if (!slides[parentId]) return
        slides[parentId].children = [...(slides[parentId]?.children || []), ...(children || [])]
    })

    return removeSlideDuplicates(slides, layouts)

    function convertLabeledSlides(a: { type: string; text: string }): void {
        const trimmed = a.text.trim().toLowerCase()
        const bracketHeader = `[${a.type.toLowerCase()}]`
        const colonHeader = `${a.type.toLowerCase()}:`
        if (trimmed === bracketHeader || trimmed === colonHeader) {
            const id = uid()
            const slide: Slide = { group: a.type, color: null, settings: {}, notes: "", items: [] }
            slides[id] = slide
            layouts.push({ id })
            activeGroup = null
            return
        }

        let id = ""
        const formatText: boolean = noFormatting ? false : get(formatNewShow)

        const slideText: string = fixText(a.text, formatText)
        // this only accounted for the parent slide, so if the same group was placed multiple times with different children that would be replaced & all "duplicate" children would be removed!
        // if (stored[a.type]) id = stored[a.type].find((b) => b.text === text)?.id

        const firstLine = a.text.trim().split("\n")[0]?.trim() || ""
        const hasTextGroup: boolean = isHeaderLine(firstLine, true)

        if (id) {
            if (activeGroup && !hasTextGroup) return

            layouts.push({ id })
            return
        }

        id = uid()

        if (hasTextGroup) activeGroup = { type: a.type, id }

        // remember this
        // if (!stored[a.type]) stored[a.type] = []
        // stored[a.type].push({ id, text })

        let group = activeGroup && !hasTextGroup ? null : a.type
        if (!autoGroups && !hasTextGroup && group) {
            const matched = findGroupMatch(group)
            if (matched) group = matched
            else group = "verse"
        }
        const color: string | null = null

        // split slide notes from text ("---")
        const slideTextAndNotes = slideText.split("---")

        while (slideTextAndNotes[0] && new Set(slideTextAndNotes[0].split("")).size === 1 && slideTextAndNotes[0][0] === "-") slideTextAndNotes.shift()
        let allLines: string[] = [slideTextAndNotes.length > 0 ? slideTextAndNotes.shift() || "" : ""]
        if (allLines[0] && allLines[0].endsWith("\n")) allLines[0] = allLines[0].slice(0, -1)

        while (slideTextAndNotes[0] === "") slideTextAndNotes.shift()
        const slideNotes = slideTextAndNotes.join("\n").slice(1)

        const slideLines = allLines[0].split("\n").filter(Boolean)

        // split lines into a set amount of lines
        if (Number(get(splitLines)) && slideLines.length > get(splitLines)) {
            allLines = []
            while (slideLines.length) allLines.push(slideLines.splice(0, get(splitLines)).join("\n"))
        }

        const children: string[] = []

        allLines.forEach(createSlide)

        // set as child
        if (group === null) {
            if (!activeGroup) return
            if (!addedChildren[activeGroup.id]) addedChildren[activeGroup.id] = []
            addedChildren[activeGroup.id].push(...[id, ...children])
        } else {
            if (!slides[id]) return
            if (children.length) slides[id].children = children

            layouts.push({ id })
        }

        function createSlide(lines: string, slideIndex: number) {
            let items: Item[] = linesToItems(lines)
            if (!items.length) return

            // get active show
            if (_show().get()) {
                const activeItems = clone(_show().slides().items().get()[0])

                // replace values
                items = items
                    // .filter((a) => !a.type || a.type === "text" || a.lines)
                    .map((item) => {
                        item.lines?.forEach((line) => {
                            if (line.text?.[0]) {
                                line.text[0].style = activeItems?.[0]?.lines?.[0]?.text?.[0]?.style || ""
                            }
                        })
                        return item
                    })
            }

            // remove empty items
            const textLength = items.reduce((value, item) => (value += getItemText(item).length), 0)
            if (!textLength) items = []

            // extract chords (chordpro)
            items = items.map((item) => {
                item.lines?.forEach((line) => {
                    const chords: Chords[] = []
                    let letterIndex = 0
                    let isChord = false

                    line?.text?.forEach((text) => {
                        if (typeof text !== "object" || text === null) return
                        let newValue = ""
                        text.value?.split("").forEach((char) => {
                            if ((char === "[" || char === "]") && !text.value.slice(0, -2).includes(":")) {
                                if (char === "]" && isChord && chords.length > 0) {
                                    const currentKey = chords[chords.length - 1].key
                                    // Check if this is a virtual break marker, not a chord
                                    if (currentKey === "_VB") {
                                        // Remove the virtual break from chords array and add it to text
                                        chords.pop()
                                        newValue += VIRTUAL_BREAK_CHAR
                                        isChord = false
                                        return
                                    }

                                    // Check if this is a measure bar or slash delimiter, not a chord
                                    if (currentKey === "|" || currentKey === "/") {
                                        chords.pop()
                                        newValue += currentKey
                                        letterIndex += currentKey.length
                                        isChord = false
                                        return
                                    }

                                    // Validate that the extracted key is a valid musical chord or measure progression
                                    const isMeasureProgression = currentKey.includes("|") && isChordLine(currentKey)
                                    if (!CHORD_EXACT_REGEX.test(currentKey) && !isMeasureProgression) {
                                        chords.pop()
                                        newValue += `[${currentKey}]`
                                        letterIndex += currentKey.length + 2
                                        isChord = false
                                        return
                                    }
                                }

                                isChord = char === "["
                                if (isChord) chords.push({ id: uid(5), pos: letterIndex, key: "" })
                                return
                            }

                            if (isChord) {
                                chords[chords.length - 1].key += char
                                return
                            }

                            newValue += char
                            letterIndex++
                        })

                        text.value = newValue.replaceAll("\r", "")
                    })

                    if (chords.length) line.chords = chords
                })

                return item
            })

            if (slideIndex > 0) {
                // don't add empty slides as children (but allow e.g. "Break")
                if (!getSlideText({ items } as any).length) return

                const childId: string = uid()
                children.push(childId)
                slides[childId] = { group: null, color: null, settings: {}, notes: "", items }
                return
            }

            // a.text.split("\n").forEach((text: string) => {})
            const slide: Slide = { group, color, settings: {}, notes: slideNotes, items }
            if (group) slide.globalGroup = group
            slides[id] = slide
        }
    }
}

function removeSlideDuplicates(slides: { [key: string]: Slide }, layouts: SlideData[]) {
    const slideTextCache: { [key: string]: string } = {}
    const replaceSlides: { [key: string]: string } = {}

    Object.entries(slides).forEach(([slideId, slide]) => {
        if (slide.group === null) return

        let text = getSlideText(slide)
        // Include Group ID in the cache key to differentiate slides with identical text but different groups (e.g., key changes)
        text += `_GROUPID_${slide.group}`

        // for empty slides, include group label in deduplication key
        if (!text.trim()) text = `EMPTY_${slide.group}`
        text += slide.children?.reduce((value, childId) => (value += getSlideText(slides[childId])), "") || ""

        const exists = Object.keys(slideTextCache).find((id) => slideTextCache[id] === text)
        if (exists) replaceSlides[slideId] = exists
        else slideTextCache[slideId] = text
    })

    if (Object.keys(replaceSlides).length) {
        let layoutString = JSON.stringify(layouts)

        Object.entries(replaceSlides).forEach(([oldId, newId]) => {
            layoutString = layoutString.replaceAll(oldId, newId)
            // the children of the duplicate are not used anymore
            slides[oldId]?.children?.forEach((childId) => delete slides[childId])
            delete slides[oldId]
        })

        layouts = JSON.parse(layoutString)
    }

    return { slides, layouts }
}

function linesToItems(lines: string) {
    let slideLines: string[] = lines.split("\n")

    // remove custom ChordPro styling
    slideLines = slideLines.filter((a) => !a.startsWith("{") && !a.endsWith("}"))

    const items: Item[] = linesToTextboxes(slideLines)

    return items
}

function checkRepeats(labeled: { type: string; text: string }[]) {
    const newLabels: { type: string; text: string }[] = []
    labeled.forEach((a) => {
        // Match repeat markers in text, either newline xN (\nx2) or end of header line (: x2)
        const match = a.text.match(/(?:\n|^[^\n]+?)\s*[xх]([0-9]+)\s*(?:\n|$)/i)
        if (match !== null && match[1]) {
            const repeatNumber = parseInt(match[1])

            if (!isNaN(repeatNumber) && repeatNumber > 0 && repeatNumber < 10) {
                // remove repeat marker from text
                a.text = a.text.replace(/\s*[xх][0-9]+\s*$/m, "").trim()

                for (let i = 0; i < repeatNumber; i++) {
                    newLabels.push({ ...a })
                }
            } else {
                newLabels.push(a)
            }
        } else newLabels.push(a)
    })
    return newLabels
}

function fixText(text: string, formatText: boolean): string {
    if (formatText) {
        // remove strings (1) shorter than 3, not (this)
        // .replaceAll(".", "")
        text = text.replace(/\([^)]{1,2}\) /g, "")
    }

    if (formatText) {
        // repeat text
        let firstRepeater = text.indexOf(":/:")
        let secondRepeater = text.indexOf(":/:", firstRepeater + 1)
        while (firstRepeater >= 0 && secondRepeater >= 0) {
            const repeated = text.slice(firstRepeater + 3, secondRepeater)
            text = text.slice(0, firstRepeater) + repeated + repeated + text.slice(secondRepeater + 3)

            firstRepeater = text.indexOf(":/:")
            secondRepeater = text.indexOf(":/:", firstRepeater + 1)
        }

        let newText = ""
        const commaDividerMinLength = 22 // shouldn't be much less
        text.split("\n").forEach((t: string) => {
            let newLineText = ""

            // commas inside line
            const commas = t.split(",").filter(Boolean)
            commas.forEach((a, i) => {
                newLineText += a

                if (i >= commas.length - 1) newLineText += "\n"
                // else if (!formatText) newLineText += ","
                else if (a.length < commaDividerMinLength || (commas[i + 1] && commas[i + 1].length < commaDividerMinLength)) newLineText += ","
                else newLineText += "\n"
            })

            newText += newLineText
        })

        text = newText
    }

    let lines: string[] = text.split("\n")

    if (formatText) {
        lines = lines.map((line) => {
            line = line.trim()
            // make first char uppercase
            line = (line[0]?.toUpperCase() || "") + line.slice(1, line.length)
            // replace at the end of the line
            line = line.replace(/[.,!]*$/g, "")

            return line.trim()
        })
    }

    const firstLine = lines[0] || ""
    const label: string = getLabelId(firstLine)

    // remove first line if it's a label or header
    if (findGroupMatch(label) || isHeaderLine(firstLine)) lines = lines.slice(1, lines.length)

    text = lines.filter((a) => a).join("\n")

    return text
}

// --- Match Helpers ---

export function similarity(s1: string, s2: string): number {
    if (!s1.length && !s2.length) return 1.0
    const maxLength = Math.max(s1.length, s2.length)
    if (maxLength === 0) return 1.0

    return (maxLength - editDistance(s1, s2)) / maxLength
}

function editDistance(s1: string, s2: string): number {
    const str1 = s1.toLowerCase()
    const str2 = s2.toLowerCase()
    const costs: number[] = Array.from({ length: str2.length + 1 }, (_, i) => i)

    for (let i = 1; i <= str1.length; i++) {
        let lastValue = i
        for (let j = 1; j <= str2.length; j++) {
            const newValue = str1[i - 1] === str2[j - 1] ? costs[j - 1] : Math.min(costs[j - 1], lastValue, costs[j]) + 1
            costs[j - 1] = lastValue
            lastValue = newValue
        }
        costs[str2.length] = lastValue
    }
    return costs[str2.length]
}

export function findGroupMatch(group: string): string {
    if (!group) return ""
    // Normalize label: remove brackets, colons, surrounding numbers, repeat markers (e.g. "x2")
    const searchLabel = group
        .replace(/[\[\]'":]+/g, "")
        .replace(/[xх]\d+/gi, "")
        .replace(/^\d+\s*/, "")
        .replace(/\s*\d+$/, "")
        .toLowerCase()
        .trim()

    if (!searchLabel) return ""

    // Check if the label matches a custom group name defined by the user
    const allGroups = get(groups)
    if (allGroups[searchLabel]) return searchLabel

    const customMatch = Object.entries(allGroups).find(([_, config]: [string, any]) => config.name?.toLowerCase() === searchLabel)
    if (customMatch) return customMatch[0]

    let groupMatch = ""
    Object.entries(get(dictionary).groups || {}).forEach(([id, value]) => {
        if (value.toLowerCase() === searchLabel || value.toLowerCase() === group.toLowerCase().trim()) groupMatch = id
    })
    if (groupMatch) return groupMatch

    return ""
}
