import { spokenNumbersToDigits } from "./spokenNumbers"

// Smart Bible reference search: forgiving book name matching for Ukrainian, Russian and English input.
// Scores every book of the active translation by its own names (and common uk/ru/en aliases)
// and handles typos, wrong keyboard layout, latin transliteration, ordinals and roman numerals.

export type SearchableBook = {
    number: number
    // the translation's own names for this book (name, abbreviation, custom name...)
    names: (string | undefined | null)[]
}

export type BookMatch = { number: number; score: number; numbered: boolean }

export type SmartReferenceResult = {
    // most similar books, best first (max 4)
    matches: BookMatch[]
    // book number when the match is certain enough to jump to it
    book: number | null
    // normalized chapter/verse part, e.g. "3:16"
    tail: string
}

const MAX_SUGGESTIONS = 4
const SUGGESTION_RANGE = 150
export const MIN_SCORE = 300
// aliases in the translation's own language are almost as good as its own names
const NATIVE_ALIAS_PENALTY = 50
const ALIAS_PENALTY = 200
const VARIANT_PENALTY = 100
const DEUTERO_PENALTY = 100

// ALIASES (book number 1-66: uk, ru and en names/abbreviations) //

const BOOK_ALIASES: string[] = [
    "буття,бут,бт|бытие,быт|genesis,gen,gn",
    "вихід,вих|исход,исх|exodus,exod,exo,ex",
    "левит,лев|левит,лев|leviticus,lev,lv",
    "числа,чис,чс|числа,чис|numbers,num,nm",
    "повторення закону,повторення,повт,пз,второзаконня|второзаконие,втор,вт|deuteronomy,deut,deu,dt",
    "ісус навин,ісуса навина,існав,нав|иисус навин,иисуса навина,нав|joshua,josh,jos",
    "судді,суддів,суд|судьи,судей,суд|judges,judg,jdg",
    "рут,рути|руфь,руф|ruth,rut",
    "1 самуїлова,1 самуїла,1 сам|1 царств|1 samuel,1 sam,1 sa",
    "2 самуїлова,2 самуїла,2 сам|2 царств|2 samuel,2 sam,2 sa",
    "1 царів,1 цар|3 царств,3 цар|1 kings,1 kgs,1 ki",
    "2 царів,2 цар|4 царств,4 цар|2 kings,2 kgs,2 ki",
    "1 хронік,1 хр,1 літопис|1 паралипоменон,1 пар,1 летопись|1 chronicles,1 chron,1 chr,1 ch",
    "2 хронік,2 хр,2 літопис|2 паралипоменон,2 пар,2 летопись|2 chronicles,2 chron,2 chr,2 ch",
    "ездра,ездри,езд|ездра,ездры,езд|ezra,ezr",
    "неемія,неемії,неем|неемия,неем|nehemiah,neh",
    "естер,есфір,ест|есфирь,есф|esther,esth,est",
    "йов,йова,іов|иов,иова|job,jb",
    "псалми,псалом,псалтир,пс|псалтирь,псалом,псалмы,пс|psalms,psalm,psa,ps",
    "приповісті,приповістей,прип,притчі|притчи,прит,притч|proverbs,prov,pro,pr",
    "екклезіяст,еклезіяст,проповідник,екл,еккл|екклесиаст,еккл,екк|ecclesiastes,eccl,ecc,qoheleth",
    "пісня над піснями,пісня пісень,пісн|песнь песней,песн|song of songs,song of solomon,song,sos,sng",
    "ісая,ісаї,іс|исаия,ис|isaiah,isa",
    "єремія,єремії,єр|иеремия,иер|jeremiah,jer",
    "плач єремії,плач,пл|плач иеремии,плач|lamentations,lam",
    "єзекіїль,єзекіїля,єз|иезекииль,иез|ezekiel,ezek,eze",
    "даниїл,даниїла,дан|даниил,дан|daniel,dan",
    "осія,осії,ос|осия,ос|hosea,hos",
    "йоіл,йоіла,йоїл,йоїла|иоиль,иоил|joel,jl",
    "амос,ам|амос,ам|amos,am",
    "овдій,овдія,овд|авдий,авд|obadiah,obad,oba",
    "йона,йони,йон|иона,ион|jonah,jon",
    "михей,михея,мих|михей,мих|micah,mic",
    "наум,наума|наум|nahum,nah",
    "авакум,авакума,ав|аввакум,авв|habakkuk,hab",
    "софонія,софонії,соф|софония,соф|zephaniah,zeph,zep",
    "огій,огія,ог|аггей,агг|haggai,hag",
    "захарія,захарії,зах|захария,зах|zechariah,zech,zec",
    "малахія,малахії,мал|малахия,мал|malachi,mal",
    "матвій,матвія,мт,мтв,мат|матфей,матфея,мф,мат|matthew,matt,mat,mt",
    "марко,марка,мк,мр,мар|марк,марка,мк,мр|mark,mrk,mk,mr",
    "лука,луки,лк|лука,луки,лк|luke,luk,lk",
    "іван,івана,ів,йоан,йоана,ін|иоанн,иоанна,ин,иоан|john,jhn,jn,joh",
    "дії,діяння,дії апостолів,дн|деяния,деяния апостолов,деян,дея|acts,act",
    "римлян,римлянам,рим|римлянам,рим|romans,rom,rm",
    "1 коринтян,1 коринтянам,1 кор|1 коринфянам,1 кор|1 corinthians,1 cor,1 co",
    "2 коринтян,2 коринтянам,2 кор|2 коринфянам,2 кор|2 corinthians,2 cor,2 co",
    "галатів,галатам,гал|галатам,гал|galatians,gal",
    "ефесян,ефесянам,еф|ефесянам,еф|ephesians,eph",
    "филип'ян,филип'янам,фил,флп|филиппийцам,флп,фил|philippians,phil,php",
    "колосян,колосянам,кол|колоссянам,кол|colossians,col",
    "1 солунян,1 солунянам,1 сол|1 фессалоникийцам,1 фес|1 thessalonians,1 thess,1 th",
    "2 солунян,2 солунянам,2 сол|2 фессалоникийцам,2 фес|2 thessalonians,2 thess,2 th",
    "1 тимофія,1 тимофію,1 тим|1 тимофею,1 тим|1 timothy,1 tim,1 ti",
    "2 тимофія,2 тимофію,2 тим|2 тимофею,2 тим|2 timothy,2 tim,2 ti",
    "тита,титу,тит|титу,тит|titus,tit",
    "филимона,филимону,флм|филимону,флм|philemon,phlm,phm",
    "євреїв,євреям,євр|евреям,евр|hebrews,heb",
    "якова,яків,як|иакова,иак|james,jas,jam",
    "1 петра,1 пет,1 пт|1 петра,1 пет|1 peter,1 pet,1 pe",
    "2 петра,2 пет,2 пт|2 петра,2 пет|2 peter,2 pet,2 pe",
    "1 івана,1 ів,1 йоана,1 ін|1 иоанна,1 ин,1 иоан|1 john,1 jn,1 jhn",
    "2 івана,2 ів,2 йоана,2 ін|2 иоанна,2 ин,2 иоан|2 john,2 jn,2 jhn",
    "3 івана,3 ів,3 йоана,3 ін|3 иоанна,3 ин,3 иоан|3 john,3 jn,3 jhn",
    "юди,юда,юд|иуды,иуда,иуд|jude,jud",
    "об'явлення,одкровення,апокаліпсис,об,одкр|откровение,откр,апокалипсис|revelation,rev,rv,apocalypse"
]

/** The usual Ukrainian and Russian names of the 66 books (not abbreviations), e.g. for a speech model's vocabulary. */
export function getSpokenBookAliases(): string[] {
    const names = new Set<string>()
    for (let number = 1; number <= BOOK_ALIASES.length; number++) {
        getAliases(number)
            .slice(0, 2)
            .flat()
            .filter((name) => name.replace(/[^\p{L}]/gu, "").length >= 4)
            .forEach((name) => names.add(name))
    }
    return [...names]
}

const ALIAS_LANGUAGES = 3 // uk | ru | en
function getAliases(bookNumber: number): string[][] {
    const entry = BOOK_ALIASES[bookNumber - 1]
    if (!entry) return []
    return entry.split("|").map((list) => list.split(",").filter(Boolean))
}

// NORMALIZATION //

// ordinal endings in all genders and cases ("первое", "першого", "третья", "третє"), but not "Второзаконие" or "второ"
const ORDINAL_ENDING = "ь?(?:ый|ий|ій|ой|ая|яя|ое|ее|ого|его|ому|ему|ым|им|ім|ом|ем|ую|юю|ей|ые|ие|ых|их|ої|а|я|е|є|і|и)"
const ORDINAL_WORDS: [RegExp, number][] = [
    [new RegExp(`^(?:(?:перш|перв)${ORDINAL_ENDING}|first|1st)$`, "u"), 1],
    [new RegExp(`^(?:(?:друг|втор)${ORDINAL_ENDING}|second|2nd)$`, "u"), 2],
    [new RegExp(`^(?:трет${ORDINAL_ENDING}|third|3rd)$`, "u"), 3],
    [new RegExp(`^(?:четверт${ORDINAL_ENDING}|fourth|4th)$`, "u"), 4]
]
const ROMAN: { [key: string]: number } = { i: 1, ii: 2, iii: 3, iv: 4, і: 1, іі: 2, ііі: 3, іv: 4 }

// words that are not part of the book name itself ("Послання до Римлян", "От Иоанна", "Gospel of John")
const FILLER_WORDS = new Set(
    [
        "послання",
        "посланнє",
        "послание",
        "письмо",
        "лист",
        "до",
        "к",
        "ко",
        "в",
        "по",
        "или",
        "або",
        "книга",
        "книги",
        "кн",
        "від",
        "вiд",
        "от",
        "євангеліє",
        "євангелія",
        "євангелия",
        "евангелие",
        "благовествование",
        "святое",
        "святого",
        "святих",
        "святых",
        "сьвятих",
        "св",
        "сьв",
        "пророка",
        "пророк",
        "апостола",
        "апостолів",
        "апостолов",
        "апостолiв",
        "ап",
        "соборне",
        "соборное",
        "павла",
        "христианам",
        "богослова",
        "неканон",
        "the",
        "book",
        "of",
        "letter",
        "epistle",
        "gospel",
        "according",
        "to",
        "saint",
        "st",
        "paul",
        "pauls"
    ].map((word) => word.replace(/i/g, "і"))
)

function baseNormalize(text: string) {
    return (
        text
            .toLowerCase()
            .replace(/ё/g, "е")
            // latin "i" inside a cyrillic word ("Матвiя") is the Ukrainian "і"
            .replace(/i(?=\p{Script=Cyrillic})|(?<=\p{Script=Cyrillic})i/gu, "і")
            // "(неканон.)", "*Варух"
            .replace(/\([^)]*\)|\*/g, " ")
            .replace(/[’'ʼ`´"«»]/g, "")
            .replace(/[\p{Pd}_]/gu, " ")
            .replace(/[.,:;()…]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
    )
}

type NormalizedName = { digit: number; nameDigit?: number; inferredDigit?: boolean; words: string[]; compact: string; phonetic: string; full: string }

// "1 кор" / "1кор" / "1-е кор" / "1е кор" / "1-я царств" / "1-а самуїлова"
const LEADING_DIGIT = /^([1-4])\s*(?:(?:е|ше|ге|а|я|ое|ая|ий|ой|ого|ої|ее|st|nd|rd|th)(?=\s+\p{L}))?\s*/u

// split the book number (digit, roman numeral or ordinal word, anywhere in the name) from the name
function normalizeName(text: string): NormalizedName {
    let value = baseNormalize(text)
    let digit = 0

    const digitMatch = value.match(LEADING_DIGIT)
    let words: string[]
    if (digitMatch) {
        digit = Number(digitMatch[1])
        words = value.slice(digitMatch[0].length).split(" ").filter(Boolean)
    } else {
        words = value.split(" ").filter(Boolean)
        // "Перше послання до Коринтян", "До Коринтян перве Посланнє", "ІІ Книга Самуїла"
        const index = words.findIndex((word, i) => getOrdinal(word, i === 0))
        if (index > -1 && words.length > 1) {
            digit = getOrdinal(words[index], index === 0)
            words.splice(index, 1)
        }
    }

    // the whole name, so "Лист Єремії" can still be told apart from "Єремії"
    const full = phoneticKey(words.join(""))

    if (words.length > 1) {
        const meaningful = words.filter((word) => !FILLER_WORDS.has(word))
        if (meaningful.length) words = meaningful
    }

    const compact = words.join("")
    return { digit, words, compact, phonetic: phoneticKey(compact), full }
}

function getOrdinal(word: string, isFirst: boolean) {
    const ordinal = ORDINAL_WORDS.find(([regex]) => regex.test(word))
    if (ordinal) return ordinal[1]
    // roman numerals only at the start, so "і" is not mistaken in the middle of a name
    if (isFirst) return ROMAN[word] || 0
    return 0
}

// make Ukrainian and Russian spellings comparable: и/і/ї/ы/й, е/є/э, г/ґ, no soft signs, no double consonants
function phoneticKey(value: string) {
    return value
        .replace(/[іїыйi]/g, "и")
        .replace(/[єэ]/g, "е")
        .replace(/ґ/g, "г")
        .replace(/[ьъ]/g, "")
        .replace(/([бвгджзклмнпрстфхцчшщ])\1+/g, "$1")
}

// KEYBOARD LAYOUT & TRANSLITERATION //

const LAYOUT_FROM = "qwertyuiop[]asdfghjkl;'zxcvbnm`"
const LAYOUT_TO = "йцукенгшщзхъфывапролджэячсмитьё"

function fixKeyboardLayout(text: string) {
    let result = ""
    for (let i = 0; i < text.length; i++) {
        const char = text[i]
        const lower = char.toLowerCase()
        const index = LAYOUT_FROM.indexOf(lower)
        if (index > -1) {
            result += LAYOUT_TO[index]
            continue
        }
        // , . are б ю when typed inside a word
        if ((lower === "," || lower === ".") && /[a-z[\];'`]/i.test(text[i + 1] || "") && !/\d/.test(text[i - 1] || "")) {
            result += lower === "," ? "б" : "ю"
            continue
        }
        result += char
    }
    return result
}

const TRANSLIT: [RegExp, string][] = [
    [/shch/g, "щ"],
    [/sch/g, "щ"],
    [/zh/g, "ж"],
    [/kh/g, "х"],
    [/ch/g, "ч"],
    [/sh/g, "ш"],
    [/ts/g, "ц"],
    [/[yj]u/g, "ю"],
    [/[yj]a/g, "я"],
    [/[yj]e/g, "є"],
    [/yi/g, "ї"],
    [/[yj]o/g, "йо"]
]
const TRANSLIT_SINGLE: { [key: string]: string } = { a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "г", i: "і", j: "й", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "к", r: "р", s: "с", t: "т", u: "у", v: "в", w: "в", x: "кс", y: "и", z: "з" }

function transliterate(text: string) {
    let value = text.toLowerCase()
    TRANSLIT.forEach(([regex, replacement]) => (value = value.replace(regex, replacement)))
    return value.replace(/[a-z]/g, (char) => TRANSLIT_SINGLE[char] || char)
}

// SCORING //

const VOWELS = new Set("аеиоуяюыэєіїё")
const LATIN_VOWELS = new Set("aeiouy")
const isVowel = (letter: string) => VOWELS.has(letter) || LATIN_VOWELS.has(letter)
const isConsonantsOnly = (value: string) => /^\p{L}+$/u.test(value) && ![...value].some(isVowel)
const consonantsOf = (value: string) => [...value].filter((letter) => /\p{L}/u.test(letter) && !isVowel(letter)).join("")
function levenshtein(a: string, b: string) {
    if (a === b) return 0
    if (!a.length) return b.length
    if (!b.length) return a.length

    let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
        const current = [i]
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : VOWELS.has(a[i - 1]) && VOWELS.has(b[j - 1]) ? 0.5 : 1
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
        }
        previous = current
    }
    return previous[b.length]
}

// length of the shortest start of "full" that contains all letters of "sub" in order (0 if none)
function subsequenceSpan(sub: string, full: string) {
    let index = 0
    for (let i = 0; i < full.length; i++) {
        if (full[i] === sub[index]) index++
        if (index === sub.length) return i + 1
    }
    return 0
}

// how similar the typed book (letters only) is to one candidate name
function scoreLetters(query: NormalizedName, candidate: NormalizedName, isOwnName: boolean) {
    const q = query.phonetic
    const c = candidate.phonetic
    if (!q || !c) return 0

    // typed the whole name with its extra words ("Лист Єремії")
    if (isOwnName && query.full !== q && query.full === candidate.full) return 1150
    if (query.compact === candidate.compact) return 1000
    if (q === c) return 980
    if (c.startsWith(q)) return 800 + Math.round(90 * (q.length / c.length))

    // beginning of a later word: "навин" -> "Ісуса Навина"
    if (q.length >= 2 && candidate.words.slice(1).some((word) => phoneticKey(word).startsWith(q))) return 660

    // quick abbreviation from the first consonants: "мх" -> "Михей", "гл" -> "Галатам", "флп" -> "Филиппийцам"
    if (q.length >= 2 && q.length <= 4 && isConsonantsOnly(q)) {
        if (q[0] === c[0] && consonantsOf(c).startsWith(q)) return 790
        if (candidate.words.slice(1).some((word) => word[0] === q[0] && consonantsOf(phoneticKey(word)).startsWith(q))) return 640
    }

    // letters in order: "крт" -> "Коринтян", "пвт" -> "Повторення"
    if (q.length >= 2 && q[0] === c[0]) {
        const span = subsequenceSpan(q, c)
        if (span) return 500 + Math.round(60 * (q.length / span))
    }

    // typos: "корен" -> "Коринтян", "бытиэ" -> "Бытие", "коринфеном" -> "Коринфянам" (mixed up vowels count half)
    if (q.length >= 3) {
        const allowed = q.length >= 8 ? 2.5 : q.length >= 6 ? 2 : q.length >= 5 ? 1.5 : 1
        const distance = Math.min(levenshtein(q, c), levenshtein(q, c.slice(0, q.length)))
        if (distance <= allowed) return Math.round(420 - 35 * distance)
    }

    return 0
}

// book number in the name ("1 Коринтян") must match the typed number
function digitAdjustment(queryDigit: number, candidate: NormalizedName) {
    // the name itself has this number, even if the book normally has none ("Первая книга Ездры")
    if (queryDigit && queryDigit === candidate.nameDigit) return 120
    if (queryDigit && candidate.digit) return queryDigit === candidate.digit ? 120 : -400
    if (queryDigit) return -400
    // the name has no number written, but the book has one ("Солунян" next to "2 Солунян")
    if (candidate.digit) return candidate.inferredDigit ? -10 : -60
    return 0
}

const CANONICAL_DIGITS: { [bookNumber: number]: number } = { 9: 1, 10: 2, 11: 1, 12: 2, 13: 1, 14: 2, 46: 1, 47: 2, 52: 1, 53: 2, 54: 1, 55: 2, 60: 1, 61: 2, 62: 1, 63: 2, 64: 3 }

type PreparedBook = { number: number; own: NormalizedName[]; aliases: NormalizedName[][] }

type PreparedBible = { books: PreparedBook[]; language: number }
const preparedCache = new WeakMap<SearchableBook[], PreparedBible>()
function prepareBooks(books: SearchableBook[]): PreparedBible {
    const cached = preparedCache.get(books)
    if (cached) return cached

    // aliases are only reliable when the translation uses the standard 66 book numbering
    const useAliases = books.some((book) => Number(book.number) <= 66)

    const prepared = books.map((book) => {
        const number = Number(book.number)
        const canonicalDigit = number <= 66 ? CANONICAL_DIGITS[number] || 0 : 0
        // standard numbering knows which books have a number; a name like "1 Ездри" or "І.Навина" must not add one
        // (names may still use another number, like "3 Царств" for 1 Kings)
        const withDigit = (name: NormalizedName) => {
            if (number > 66) return name
            if (!canonicalDigit) return name.digit ? { ...name, digit: 0, nameDigit: name.digit } : name
            return name.digit ? name : { ...name, digit: canonicalDigit, inferredDigit: true }
        }

        const ownNames = removeDuplicateStrings(book.names.filter((name): name is string => typeof name === "string" && !!name.trim()))
        const own = ownNames
            .map(normalizeName)
            .filter((a) => a.compact)
            .map(withDigit)
        const aliases = useAliases && number <= 66 ? getAliases(number).map((list) => list.map(normalizeName).map(withDigit)) : []

        return { number, own, aliases }
    })

    const result = { books: prepared, language: detectLanguage(prepared) }
    preparedCache.set(books, result)
    return result
}

// which alias language (uk/ru/en) the translation's own book names use most
function detectLanguage(books: PreparedBook[]) {
    const counts = Array.from({ length: ALIAS_LANGUAGES }, () => 0)
    books.forEach((book) => {
        const ownKeys = new Set(book.own.map((a) => a.phonetic))
        book.aliases.forEach((list, language) => {
            if (list.some((alias) => ownKeys.has(alias.phonetic))) counts[language]++
        })
    })
    const max = Math.max(...counts)
    return max > 0 ? counts.indexOf(max) : -1
}

function removeDuplicateStrings(list: string[]) {
    return [...new Set(list)]
}

export type SearchOptions = {
    // penalty for aliases in another language than the translation (default 200)
    otherLanguagePenalty?: number
}

function scoreBook(query: NormalizedName, book: PreparedBook, language: number, options: SearchOptions) {
    let best = { score: 0, numbered: false }
    const check = (candidate: NormalizedName, penalty: number) => {
        const letters = scoreLetters(query, candidate, !penalty)
        if (!letters) return
        const score = letters + digitAdjustment(query.digit, candidate) - penalty
        if (score > best.score) best = { score, numbered: candidate.digit > 0 }
    }

    book.own.forEach((name) => check(name, 0))
    book.aliases.forEach((list, i) => list.forEach((name) => check(name, i === language ? NATIVE_ALIAS_PENALTY : (options.otherLanguagePenalty ?? ALIAS_PENALTY))))
    return best
}

// PARSING //

// "1 Кор 13:4" -> { book: "1 Кор", tail: "13:4" }
// the book part is everything before the first number that comes after a letter
function splitQuery(value: string) {
    const match = value.match(/^(\s*(?:[1-4]\s*[-.]?\s*)?[^\d]*?)\s*([.,:]?\s*\d.*)?$/s)
    if (!match) return { book: value, tail: "" }

    const book = match[1].replace(/[\s.,:]+$/, "")
    const tail = (match[2] || "").replace(/^[.,:]\s*/, "")
    return { book, tail }
}

// "13.4" / "13,4" / "13 4" -> "13:4", long dashes -> "-"
function normalizeTail(tail: string) {
    if (!tail) return ""
    return tail.replace(/[‐-―−]/g, "-").replace(/^(\d+)\s*(?:[:.,]\s*|\s+)(?=\d)/, "$1:")
}

function getQueryVariants(bookText: string) {
    const variants = [{ text: bookText, penalty: 0 }]
    if (/[a-z]/i.test(bookText)) {
        variants.push({ text: fixKeyboardLayout(bookText), penalty: VARIANT_PENALTY })
        variants.push({ text: transliterate(bookText), penalty: VARIANT_PENALTY })
    }
    return variants
}

export function findBookMatches(bookText: string, books: SearchableBook[], options: SearchOptions = {}): BookMatch[] {
    if (!books?.length || !/[\p{L}[\];'`]/u.test(bookText)) return []

    const { books: prepared, language } = prepareBooks(books)
    const queries = getQueryVariants(bookText)
        .map(({ text, penalty }) => ({ query: normalizeName(text), penalty }))
        .filter(({ query }) => query.compact)

    const scores: BookMatch[] = []
    prepared.forEach((book) => {
        let best: BookMatch = { number: book.number, score: 0, numbered: false }
        queries.forEach(({ query, penalty }) => {
            const result = scoreBook(query, book, language, options)
            if (result.score && result.score - penalty > best.score) best = { number: book.number, score: result.score - penalty, numbered: result.numbered }
        })
        // books outside the 66 (deuterocanonical) only win when typed clearly
        if (book.number > 66 && language > -1) best.score -= DEUTERO_PENALTY
        if (best.score >= MIN_SCORE) scores.push(best)
    })

    scores.sort((a, b) => b.score - a.score || a.number - b.number)
    if (!scores.length) return []

    const top = scores[0].score
    return scores.filter((a) => a.score >= top - SUGGESTION_RANGE).slice(0, MAX_SUGGESTIONS)
}

export function smartReferenceSearch(value: string, books: SearchableBook[], options: SearchOptions = {}): SmartReferenceResult {
    // voice input: "Иоанна третья глава шестнадцатый стих" -> "Иоанна 3 16"
    const { book: bookText, tail } = splitQuery(spokenNumbersToDigits(value || ""))
    const matches = findBookMatches(bookText, books, options)
    const normalizedTail = normalizeTail(tail)

    return { matches, book: pickBook(matches, !!normalizedTail, bookText), tail: normalizedTail }
}

function pickBook(matches: BookMatch[], hasChapter: boolean, bookText: string): number | null {
    if (!matches.length) return null

    const [top, ...rest] = matches
    // only one book is close
    if (!rest.length) return top.score >= (hasChapter ? MIN_SCORE : 780) ? top.number : null

    // exact names win
    if (top.score >= 950 && rest[0].score < top.score) return top.number

    // numbered books ("1 Иоанна") don't compete with "Иоанна" when no number was typed
    const queryHasDigit = normalizeName(bookText).digit > 0
    const rivals = queryHasDigit || top.numbered ? rest : rest.filter((a) => !a.numbered)

    if (hasChapter) {
        // a chapter was typed, so take the best book if it clearly wins
        return !rivals.length || top.score - rivals[0].score >= 20 ? top.number : null
    }

    // book name only: be stricter, so typing is not interrupted by a wrong guess
    if (top.score < 780) return null
    if (!rivals.length || top.score - rivals[0].score >= SUGGESTION_RANGE) return top.number
    return null
}

// Build the search text with the book name the translation itself uses, e.g. "ин 3 16" -> "Іван 3:16"
export function buildReferenceText(bookName: string, tail: string, originalValue: string) {
    if (!tail) return bookName + " "
    const trailingSpace = /\s$/.test(originalValue) && !/\s$/.test(tail) ? " " : ""
    return `${bookName} ${tail}${trailingSpace}`
}

// "3:16-18,20" -> { chapter: 3, verses: [16, 17, 18, 20] } (only the first reference before ";")
export function parseChapterAndVerses(tail: string): { chapter: number; verses: number[] } | null {
    const match = (tail || "").split(";")[0].match(/^\s*(\d+)(?:\s*:\s*([\d\s,.+-]*))?/)
    if (!match) return null

    const chapter = Number(match[1])
    if (!chapter) return null

    const verses: number[] = []
    ;(match[2] || "").split(/[,.+]/).forEach((part) => {
        const [start, end] = part.split("-").map((a) => parseInt(a.trim()))
        if (!start) return
        const last = end && end >= start ? Math.min(end, start + 200) : start
        for (let verse = start; verse <= last; verse++) if (!verses.includes(verse)) verses.push(verse)
    })

    return { chapter, verses: verses.sort((a, b) => a - b) }
}
