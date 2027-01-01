import { parseChapterAndVerses, smartReferenceSearch, type SearchableBook, type SearchOptions } from "../../components/drawer/bible/bibleReferenceSearch"
import { CHAPTER_WORD_PATTERN, spokenNumbersToDigits } from "../../components/drawer/bible/spokenNumbers"

export type TranscriptReference = { book: number; chapter: number; verses: number[]; score: number }

export type TranscriptSearchOptions = {
    /** The end of the text is still being spoken (a preview of the open phrase): "Бытие пять" may yet become "Бытие пять десять" */
    textMayContinue?: boolean
}

type ChapterAndVerses = { chapter: number; verses: number[] }
type Word = { token: string; endsSentence: boolean }

// only the last words are searched, an older reference has already been suggested
const MAX_DISTANCE_FROM_END = 25 // words
// a book name is at most this many words before the chapter ("первое послание к Коринфянам")
const MAX_BOOK_WORDS = 4
// misheard book names shorter than this are too often normal words
const MIN_MISHEARD_LETTERS = 4
const CLEAR_NAME_SCORE = 700
// people often speak another language than the translation they show (Russian speech, Ukrainian Bible)
const SEARCH_OPTIONS: SearchOptions = { otherLanguagePenalty: 60 }

// common words that come before numbers in normal speech and look like short book names ("есть 3" -> "Ест")
const SPEECH_STOP_WORDS = new Set([
    ...["есть", "єсть", "есте", "как", "так", "это", "вот", "там", "тут", "все", "всё", "всего", "еще", "ещё", "уже", "раз", "раза", "около", "примерно", "является"],
    ...["лет", "год", "года", "году", "годы", "минут", "минуты", "минуту", "часов", "часа", "час", "хвилин", "годин"],
    ...["человек", "человека", "людей", "страниц", "страница", "странице", "сторінка", "сторінці", "стр", "номер", "дом", "дома"],
    ...["тысяча", "тысячи", "тысяч", "тисяча", "тисячі", "тисяч"],
    ...["мне", "меня", "тебя", "нам", "вам", "нас", "вас"],
    ...["был", "была", "было", "были", "будет", "буде", "було", "були", "був", "має", "мають", "маємо"]
])

// "5 глава, 10 стих" -> "5:10 стих" (the chapter word with punctuation is kept by spokenNumbersToDigits)
const CHAPTER_THEN_VERSE = new RegExp(`(?<![\\d:.,–—-])(\\d{1,3})[,.]?\\s+(?:${CHAPTER_WORD_PATTERN})[,.]?\\s+(\\d{1,3})(?![\\d:.-]\\d)`, "giu")
// "пет" is a clipped "пять" in quick speech (only here: in the search box "1 пет" is Peter)
const CLIPPED_FIVE = /(?<![\p{L}'’])пет(?![\p{L}'’])/giu

const isNumber = (token: string | undefined) => !!token && /^\d{1,3}(?:[:.,-]\d{1,3})*$/.test(token)

/**
 * Find the last Bible reference in running speech (voice transcription), in any language the book names are in:
 * "...давайте прочитаем Иоанна три шестнадцать..." -> { book: 43, chapter: 3, verses: [16] }
 * Misheard book names are accepted ("Изход", "Причи", "Второ законе"), but only when the word is long enough and one book clearly wins,
 * as normal speech has many words that look a bit like books.
 * isValid: whether the chapter/verse exists in the translation; when not, the usual mishearings are tried, then the words further back.
 */
export function findReferenceInTranscript(text: string, books: SearchableBook[], isValid?: (book: number, chapter: number, verses: number[]) => boolean, { textMayContinue = false }: TranscriptSearchOptions = {}): TranscriptReference | null {
    const words = toWords(text)
    const tokens = words.map((word) => word.token)

    for (let i = tokens.length - 1; i >= 1 && i >= tokens.length - MAX_DISTANCE_FROM_END; i--) {
        // the chapter number comes right after the book name (spoken book names are whole words, not "и"/"в"/"до")
        if (!isNumber(tokens[i]) || !/\p{L}{3,}/u.test(tokens[i - 1]) || SPEECH_STOP_WORDS.has(tokens[i - 1].toLowerCase())) continue

        const tailTokens = isNumber(tokens[i + 1]) ? [tokens[i], tokens[i + 1]] : [tokens[i]]
        // "5-10" right after the book means chapter 5 verse 10
        const tail = tailTokens.length === 1 ? tailTokens[0].replace(/^(\d+)-(\d+)$/, "$1:$2") : tailTokens.join(" ")

        const found = findBookBefore(words, i, tail, books)
        if (!found) continue

        const reference = parseChapterAndVerses(found.tail)
        if (!reference) continue
        // wait for the verse while the phrase is still being spoken
        if (textMayContinue && !reference.verses.length && i + tailTokens.length >= tokens.length) continue

        const readings = [reference, ...misheardReadings(reference)]
        const valid = isValid ? readings.find((reading) => isValid(found.book, reading.chapter, reading.verses)) : reference
        // keep looking further back, the words before may hold the real reference
        if (!valid) continue

        return { book: found.book, chapter: valid.chapter, verses: valid.verses, score: found.score }
    }

    return null
}

function toWords(text: string): Word[] {
    return spokenNumbersToDigits((text || "").replace(CLIPPED_FIVE, "пять"), true)
        .replace(CHAPTER_THEN_VERSE, "$1:$2")
        .split(/\s+/)
        .map((word) => ({ token: word.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ""), endsSentence: /[.!?…]["»”)]*$/u.test(word) }))
        .filter((word) => word.token)
}

// the best book name of 1 to MAX_BOOK_WORDS words right before the chapter number at "index"
function findBookBefore(words: Word[], index: number, tail: string, books: SearchableBook[]): { book: number; tail: string; score: number } | null {
    let best: { book: number; tail: string; score: number } | null = null

    for (let wordCount = 1; wordCount <= MAX_BOOK_WORDS && index - wordCount >= 0; wordCount++) {
        const bookWords = words.slice(index - wordCount, index)
        // a book name has no numbers (but "1 Коринфянам", "4 Царств") and does not reach into the sentence before
        if (bookWords.some((word, k) => isNumber(word.token) && !(k === 0 && wordCount > 1 && /^[1-4]$/.test(word.token)))) break
        if (bookWords.slice(0, -1).some((word) => word.endsSentence)) break

        const bookText = bookWords.map((word) => word.token).join(" ")
        const result = smartReferenceSearch(`${bookText} ${tail}`, books, SEARCH_OPTIONS)
        if (!result.book) continue

        const score = result.matches[0].score
        const letters = bookText.replace(/[^\p{L}]/gu, "").length
        if (score < CLEAR_NAME_SCORE && letters < MIN_MISHEARD_LETTERS) continue

        if (!best || score > best.score) best = { book: result.book, tail: result.tail, score }
    }

    return best
}

// other readings of a chapter without verse, for when that chapter does not exist
function misheardReadings({ chapter, verses }: ChapterAndVerses): ChapterAndVerses[] {
    if (verses.length || chapter <= 10 || chapter >= 100) return []
    // "пятьдесят" is often "пять десять" (5:10) said quickly
    if (chapter % 10 === 0) return [{ chapter: chapter / 10, verses: [10] }]
    // "двадцать один" heard for "два один" (2:1)
    return [{ chapter: Math.floor(chapter / 10), verses: [chapter % 10] }]
}
