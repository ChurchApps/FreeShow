import type { Bible, Book, Chapter, Verse } from "json-bible/lib/Bible"

// USFX (https://ebible.org/usfx/) is the XML form of USFM.
// Unlike OSIS/Zefania, chapters & verses are milestones (<c id="1"/>, <v id="1"/> ... <ve/>),
// and verse text can span several paragraph/poetry elements, so it's parsed as a token stream.

// Paratext book codes in canonical order (1-66), followed by deuterocanonical books
const BOOKS: [string, string][] = [
    ["GEN", "Genesis"],
    ["EXO", "Exodus"],
    ["LEV", "Leviticus"],
    ["NUM", "Numbers"],
    ["DEU", "Deuteronomy"],
    ["JOS", "Joshua"],
    ["JDG", "Judges"],
    ["RUT", "Ruth"],
    ["1SA", "1 Samuel"],
    ["2SA", "2 Samuel"],
    ["1KI", "1 Kings"],
    ["2KI", "2 Kings"],
    ["1CH", "1 Chronicles"],
    ["2CH", "2 Chronicles"],
    ["EZR", "Ezra"],
    ["NEH", "Nehemiah"],
    ["EST", "Esther"],
    ["JOB", "Job"],
    ["PSA", "Psalms"],
    ["PRO", "Proverbs"],
    ["ECC", "Ecclesiastes"],
    ["SNG", "Song of Solomon"],
    ["ISA", "Isaiah"],
    ["JER", "Jeremiah"],
    ["LAM", "Lamentations"],
    ["EZK", "Ezekiel"],
    ["DAN", "Daniel"],
    ["HOS", "Hosea"],
    ["JOL", "Joel"],
    ["AMO", "Amos"],
    ["OBA", "Obadiah"],
    ["JON", "Jonah"],
    ["MIC", "Micah"],
    ["NAM", "Nahum"],
    ["HAB", "Habakkuk"],
    ["ZEP", "Zephaniah"],
    ["HAG", "Haggai"],
    ["ZEC", "Zechariah"],
    ["MAL", "Malachi"],
    ["MAT", "Matthew"],
    ["MRK", "Mark"],
    ["LUK", "Luke"],
    ["JHN", "John"],
    ["ACT", "Acts"],
    ["ROM", "Romans"],
    ["1CO", "1 Corinthians"],
    ["2CO", "2 Corinthians"],
    ["GAL", "Galatians"],
    ["EPH", "Ephesians"],
    ["PHP", "Philippians"],
    ["COL", "Colossians"],
    ["1TH", "1 Thessalonians"],
    ["2TH", "2 Thessalonians"],
    ["1TI", "1 Timothy"],
    ["2TI", "2 Timothy"],
    ["TIT", "Titus"],
    ["PHM", "Philemon"],
    ["HEB", "Hebrews"],
    ["JAS", "James"],
    ["1PE", "1 Peter"],
    ["2PE", "2 Peter"],
    ["1JN", "1 John"],
    ["2JN", "2 John"],
    ["3JN", "3 John"],
    ["JUD", "Jude"],
    ["REV", "Revelation"],
    ["TOB", "Tobit"],
    ["JDT", "Judith"],
    ["ESG", "Esther (Greek)"],
    ["WIS", "Wisdom of Solomon"],
    ["SIR", "Sirach"],
    ["BAR", "Baruch"],
    ["LJE", "Letter of Jeremiah"],
    ["S3Y", "Song of the Three Young Men"],
    ["SUS", "Susanna"],
    ["BEL", "Bel and the Dragon"],
    ["1MA", "1 Maccabees"],
    ["2MA", "2 Maccabees"],
    ["3MA", "3 Maccabees"],
    ["4MA", "4 Maccabees"],
    ["1ES", "1 Esdras"],
    ["2ES", "2 Esdras"],
    ["MAN", "Prayer of Manasseh"],
    ["PS2", "Psalm 151"]
]

// elements whose whole content is not part of the verse text (notes, headings, metadata)
const SKIPPED_ELEMENTS = ["f", "fe", "x", "ef", "ex", "s", "d", "r", "rem", "h", "toc", "mt", "ms", "mr", "sr", "cl", "cp", "ca", "va", "vp", "id", "ide", "languageCode", "periph", "fig", "rq", "sts", "restore"]

const CJK = "\\u2e80-\\u2fff\\u3000-\\u303f\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef"
// only collapse source formatting whitespace: full-width spaces (U+3000) are meaningful (e.g. the reverence space before 神 in the CUV)
const CJK_GAP = new RegExp(`(?<=[${CJK}])[ \\t\\r\\n]+|[ \\t\\r\\n]+(?=[${CJK}])`, "g")

export function isUSFX(content: string) {
    return /<usfx[\s>]/.test(content)
}

export function usfxToBible(xml: string): Bible {
    const books: Book[] = []

    const bookRegex = /<book\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/book>/g
    let match: RegExpExecArray | null
    while ((match = bookRegex.exec(xml))) {
        const code = match[1].toUpperCase()
        const index = BOOKS.findIndex(([id]) => id === code)
        if (index < 0) continue // front/back matter, glossary, etc.

        const book = parseBook(match[2], index + 1, BOOKS[index][1])
        if (book.chapters.length) books.push(book)
    }

    books.sort((a, b) => a.number - b.number)

    const name = getElementText(xml.replace(bookRegex, ""), "title") || ""
    const language = getElementText(xml, "languageCode")
    const metadata: any = {}
    if (language) metadata.language = language

    return { name, metadata, books } as Bible
}

function parseBook(content: string, number: number, defaultName: string): Book {
    // prefer the running header (short name), then the table of contents entries
    const name = getElementText(content, "h") || getToc(content, 2) || getToc(content, 1) || getElementText(content, "mt") || defaultName
    const abbreviation = getToc(content, 3)

    const chapters: Chapter[] = []
    let chapter: Chapter | null = null
    let verse: Verse | null = null
    let text = ""
    let skipDepth = 0

    const flushVerse = () => {
        if (verse && chapter) {
            verse.text = cleanText(text)
            if (verse.text) chapter.verses.push(verse)
        }
        verse = null
        text = ""
    }

    const tokenRegex = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|([^<]+)/g
    let token: RegExpExecArray | null
    while ((token = tokenRegex.exec(content))) {
        const [, closing, tag, attributes, selfClosing, textNode] = token

        if (textNode !== undefined) {
            if (!skipDepth && verse) text += decodeEntities(textNode)
            continue
        }
        if (!tag) continue // comment / processing instruction

        if (SKIPPED_ELEMENTS.includes(tag)) {
            if (selfClosing) continue
            skipDepth += closing ? -1 : 1
            if (skipDepth < 0) skipDepth = 0
            continue
        }
        if (skipDepth) continue

        if (tag === "c" && !closing) {
            flushVerse()
            const chapterNumber = parseInt(getAttribute(attributes, "id"))
            if (isNaN(chapterNumber)) continue
            chapter = { number: chapterNumber, verses: [] }
            chapters.push(chapter)
        } else if (tag === "v" && !closing) {
            flushVerse()
            if (!chapter) continue
            const [start, end] = getAttribute(attributes, "id")
                .split(/[-,–]/)
                .map((a) => parseInt(a))
            if (isNaN(start)) continue
            verse = { number: start, text: "" }
            if (end && end !== start) verse.endNumber = end
        } else if (tag === "ve") {
            flushVerse()
        } else if (tag === "wj" && verse) {
            text += closing ? "</span>" : '<span class="wj">'
        } else if (verse && !closing && ["p", "q", "b", "li", "pi", "m", "nb", "qc", "qr", "pc"].includes(tag)) {
            // a new paragraph/poetry line inside a verse
            text += " "
        }
    }
    flushVerse()

    const book: Book = { number, name, chapters: chapters.filter((a) => a.verses.length) }
    if (abbreviation) book.abbreviation = abbreviation
    return book
}

function cleanText(text: string) {
    return text
        .replace(/[ \t\r\n]+/g, " ")
        .replace(CJK_GAP, "")
        .replace(/<span class="wj">\s*<\/span>/g, "")
        .trim()
}

function getAttribute(attributes: string, name: string) {
    const match = attributes.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))
    return match ? (match[1] ?? match[2] ?? "") : ""
}

function getElementText(content: string, tag: string) {
    const match = content.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`))
    if (!match) return ""
    return cleanText(decodeEntities(match[1].replace(/<[^>]+>/g, "")))
}

function getToc(content: string, level: number) {
    const match = content.match(new RegExp(`<toc\\b[^>]*\\blevel="${level}"[^>]*>([\\s\\S]*?)</toc>`))
    return match ? cleanText(decodeEntities(match[1].replace(/<[^>]+>/g, ""))) : ""
}

function decodeEntities(text: string) {
    return text
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&")
}
