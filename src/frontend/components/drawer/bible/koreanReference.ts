// Korean scripture reference input support.
//
// Korean users usually type references with the standard Korean book abbreviations and no space
// between book and chapter, e.g. "요3:16" (John 3:16), "고전13:4-7" (1 Corinthians 13:4-7),
// "창 1장 1절" (Genesis 1:1) or the initial consonants of a book name ("ㅊㅅㄱ" = 창세기).
// The generic reference search can't resolve these, so this rewrites Korean input into
// "<book name of the active Bible> <chapter>:<verses>" before the normal search runs.
//
// It only does anything when the input contains Hangul and FreeShow is set to Korean (see isKoreanLanguage), so all other languages are unaffected.

export type KoreanReferenceBook = { number: number | string; name: string; abbreviation?: string }
export type KoreanReferenceResult = {
    // what the search input should show
    value: string
    // what should be passed to the reference search (may differ by a trailing ":")
    query: string
    book: number
}

// standard Korean book names (개역개정) with their abbreviations, and the common translation (공동번역) / Catholic names and abbreviations
// [book number, full name, ...alternative names / abbreviations]
const KOREAN_BOOKS: [number, ...string[]][] = [
    [1, "창세기", "창", "창세"],
    [2, "출애굽기", "출", "탈출기", "탈", "출애"],
    [3, "레위기", "레", "레위"],
    [4, "민수기", "민", "민수"],
    [5, "신명기", "신", "신명"],
    [6, "여호수아", "수", "여호수아기", "여호"],
    [7, "사사기", "삿", "판관기", "판관"],
    [8, "룻기", "룻"],
    [9, "사무엘상", "삼상", "사무엘기상권", "1사무"],
    [10, "사무엘하", "삼하", "사무엘기하권", "2사무"],
    [11, "열왕기상", "왕상", "열왕기상권", "1열왕"],
    [12, "열왕기하", "왕하", "열왕기하권", "2열왕"],
    [13, "역대상", "대상", "역대기상", "역대기상권", "1역대"],
    [14, "역대하", "대하", "역대기하", "역대기하권", "2역대"],
    [15, "에스라", "스", "에즈라기", "에즈"],
    [16, "느헤미야", "느", "느헤미야기", "느헤"],
    [17, "에스더", "에", "에스테르기", "에스"],
    [18, "욥기", "욥"],
    [19, "시편", "시"],
    [20, "잠언", "잠"],
    [21, "전도서", "전", "코헬렛", "전도"],
    [22, "아가", "아"],
    [23, "이사야", "사", "이사야서", "이사"],
    [24, "예레미야", "렘", "예레미야서", "예레"],
    [25, "예레미야애가", "애", "애가"],
    [26, "에스겔", "겔", "에제키엘서", "에제"],
    [27, "다니엘", "단", "다니엘서", "다니"],
    [28, "호세아", "호", "호세아서", "호세"],
    [29, "요엘", "욜", "요엘서"],
    [30, "아모스", "암", "아모스서", "아모"],
    [31, "오바댜", "옵", "오바드야서", "오바"],
    [32, "요나", "욘", "요나서"],
    [33, "미가", "미", "미카서"],
    [34, "나훔", "나", "나훔서"],
    [35, "하박국", "합", "하바쿡서", "하바"],
    [36, "스바냐", "습", "스바니야서", "스바"],
    [37, "학개", "학", "하까이서", "하깨"],
    [38, "스가랴", "슥", "즈카르야서", "즈가"],
    [39, "말라기", "말", "말라키서", "말라"],
    [40, "마태복음", "마", "마태오복음서", "마태오의복음서", "마태"],
    [41, "마가복음", "막", "마르코복음서", "마르코의복음서", "마르"],
    [42, "누가복음", "눅", "루카복음서", "루가복음서", "루가의복음서", "루가"],
    [43, "요한복음", "요", "요한복음서", "요한의복음서", "요한"],
    [44, "사도행전", "행", "사도"],
    [45, "로마서", "롬", "로마인들에게보낸서간", "로마"],
    [46, "고린도전서", "고전", "코린토1서", "1고린"],
    [47, "고린도후서", "고후", "코린토2서", "2고린"],
    [48, "갈라디아서", "갈", "갈라티아서", "갈라"],
    [49, "에베소서", "엡", "에페소서", "에페"],
    [50, "빌립보서", "빌", "필리피서", "필립"],
    [51, "골로새서", "골", "콜로새서", "골로"],
    [52, "데살로니가전서", "살전", "테살로니카1서", "1데살"],
    [53, "데살로니가후서", "살후", "테살로니카2서", "2데살"],
    [54, "디모데전서", "딤전", "티모테오1서", "1디모"],
    [55, "디모데후서", "딤후", "티모테오2서", "2디모"],
    [56, "디도서", "딛", "티토서", "디도"],
    [57, "빌레몬서", "몬", "필레몬서", "필레"],
    [58, "히브리서", "히", "히브"],
    [59, "야고보서", "약", "야고보서간", "야고"],
    [60, "베드로전서", "벧전", "베드로1서", "1베드"],
    [61, "베드로후서", "벧후", "베드로2서", "2베드"],
    [62, "요한일서", "요일", "요한1서", "요1", "1요한"],
    [63, "요한이서", "요이", "요한2서", "요2", "2요한"],
    [64, "요한삼서", "요삼", "요한3서", "요3", "3요한"],
    [65, "유다서", "유", "유다"],
    [66, "요한계시록", "계", "계시록", "요한묵시록", "묵시록", "묵시"]
]

// first syllable shortcuts for books with two volumes, which go to the first volume (e.g. "삼 1:1" => 사무엘상 1:1)
const FIRST_VOLUME_SHORTCUTS: [string, number][] = [
    ["삼", 9],
    ["왕", 11],
    ["역", 13],
    ["대", 13]
]

// numbered short forms: "요3 1:12" => 요한삼서 1:12, "고1 13:4" => 고린도전서 13:4
// (only used when a chapter:verse reference follows after a space, so "요3:16" and "요3 16" stay John 3:16)
const NUMBERED_SHORTCUTS: { [name: string]: number[] } = {
    삼: [9, 10],
    왕: [11, 12],
    대: [13, 14],
    역: [13, 14],
    고: [46, 47],
    살: [52, 53],
    딤: [54, 55],
    벧: [60, 61],
    베: [60, 61],
    요: [62, 63, 64]
}

// books with only one chapter: "요삼 12" => 요한삼서 1:12
const SINGLE_CHAPTER_BOOKS = [31, 57, 63, 64, 65]

const koreanNameToNumber = new Map<string, number>()
KOREAN_BOOKS.forEach(([number, ...names]) => names.forEach((name) => koreanNameToNumber.set(name, number)))
FIRST_VOLUME_SHORTCUTS.forEach(([name, number]) => koreanNameToNumber.set(name, number))

// the Korean search is only active when FreeShow is set to Korean ("ko")
export function isKoreanLanguage(language: string | null | undefined) {
    return typeof language === "string" && /^ko([-_]|$)/i.test(language)
}

// Hangul syllables + Hangul compatibility jamo (what Korean keyboards type, e.g. "ㅊ")
const HANGUL_REGEX = /[\uAC00-\uD7A3\u3131-\u318E]/
export function containsHangul(value: string) {
    return typeof value === "string" && HANGUL_REGEX.test(value)
}

// initial consonants as typed with a Korean keyboard (compatibility jamo)
const CHOSEONG = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"]
const CHOSEONG_ONLY_REGEX = /^[\u3131-\u314E]+$/
export function getChoseong(value: string) {
    let result = ""
    for (const char of value) {
        const code = char.charCodeAt(0) - 0xac00
        if (code >= 0 && code <= 11171) result += CHOSEONG[Math.floor(code / 588)]
        else result += char
    }
    return result
}

function normalizeName(value: string) {
    return value.normalize("NFC").replace(/\s/g, "").toLowerCase()
}

// "요" / "고전" / "요한복음" / "ㅊㅅㄱ" => book number (only books that exist in the given Bible)
export function findKoreanBook(bookText: string, books: KoreanReferenceBook[]): number | null {
    const name = normalizeName(bookText)
    if (!name || !books?.length) return null

    const bookNumbers = books.map((book) => Number(book.number))
    const exists = (number: number | undefined | null) => (number && bookNumbers.includes(number) ? number : null)

    // 1. the Bible's own book names / abbreviations
    const ownName = books.find((book) => normalizeName(book.name || "") === name)
    if (ownName) return Number(ownName.number)
    const ownAbbreviation = books.find((book) => book.abbreviation && normalizeName(book.abbreviation) === name)
    if (ownAbbreviation) return Number(ownAbbreviation.number)

    // 2. standard Korean names & abbreviations
    const standard = exists(koreanNameToNumber.get(name))
    if (standard) return standard

    // 3. initial consonants (ㅊㅅㄱ => 창세기)
    if (CHOSEONG_ONLY_REGEX.test(name)) {
        const matches = new Set<number>()
        books.forEach((book) => {
            if (getChoseong(normalizeName(book.name || "")) === name) matches.add(Number(book.number))
        })
        KOREAN_BOOKS.forEach(([number, fullName]) => {
            if (getChoseong(fullName) === name && exists(number)) matches.add(number)
        })
        return matches.size === 1 ? [...matches][0] : null
    }

    // 4. unique start of a book name, compared by whole syllables (so "요" does not match "욥기")
    const prefixMatches = new Set<number>()
    books.forEach((book) => {
        if (normalizeName(book.name || "").startsWith(name)) prefixMatches.add(Number(book.number))
    })
    KOREAN_BOOKS.forEach(([number, fullName]) => {
        if (fullName.startsWith(name) && exists(number)) prefixMatches.add(number)
    })
    if (prefixMatches.size === 1) return [...prefixMatches][0]

    // a name shared by the two volumes of a book goes to the first one (e.g. "고린도" => 고린도전서, "사무엘" => 사무엘상)
    if (prefixMatches.size === 2) {
        const [first, second] = [...prefixMatches].sort((a, b) => a - b)
        const firstName = KOREAN_BOOKS.find(([number]) => number === first)?.[1] || ""
        const secondName = KOREAN_BOOKS.find(([number]) => number === second)?.[1] || ""
        const isVolumePair = second === first + 1 && /(상|전서)$/.test(firstName) && /(하|후서)$/.test(secondName)
        if (isVolumePair) return first
    }

    return null
}

// "3장 16절" / "3 : 16" / "3:16~18" / "23편" => "3:16" / "3:16" / "3:16-18" / "23"
function normalizeChapterVerses(value: string) {
    let result = value
        .replace(/[~∼〜～–—]/g, "-")
        .replace(/\s*(장|편)\s*/g, ":")
        .replace(/\s*절\s*/g, " ")
        .replace(/\s*([:\-,+.])\s*/g, "$1")
        .replace(/\s+$/, (spaces) => (spaces.length ? " " : ""))

    // "3 16" => "3:16"
    if (!result.includes(":")) result = result.replace(/^(\d+)\s+(\d)/, "$1:$2")
    // "3. 16" / "3.16" => "3:16"
    result = result.replace(/^(\d+)\.(\d)/, "$1:$2")

    // "8:28,31" => "8:28+31" (json-bible uses "+" between verses)
    result = result.replace(/^(\d+:)(.*)$/, (_, chapter: string, verses: string) => chapter + verses.replace(/,/g, "+"))

    const trailingSpace = result.endsWith(" ")
    result = result.trim()

    // chapter followed by a space => ready for the verse
    if (trailingSpace && /^\d+$/.test(result)) result += ":"

    return result
}

// returns null when the input is not a Korean reference that should be rewritten
export function normalizeKoreanReference(input: string, books: KoreanReferenceBook[] | null | undefined): KoreanReferenceResult | null {
    if (!containsHangul(input) || !books?.length) return null

    // full width digits and separators (e.g. "３：１６") => "3:16"
    const value = input
        .normalize("NFC")
        .replace(/[\uFF10-\uFF19]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
        .replace(/：/g, ":")
        .replace(/，/g, ",")
    // book: everything before the first number, chapter/verses: the rest
    const match = value.match(/^\s*([^\d]+?)\s*(\d.*)?$/) || ["", "", ""]

    let [, bookText, rest = ""] = match

    // book names that start with a number: "1고린 13:4", "1 요한 1:9", "2사무 7:12"
    const leadingNumberMatch = value.match(/^\s*([1-3])\s*([^\d\s][^\d]*?)\s*(\d.*)?$/)
    if (leadingNumberMatch && containsHangul(leadingNumberMatch[2])) {
        bookText = leadingNumberMatch[1] + leadingNumberMatch[2]
        rest = leadingNumberMatch[3] || ""
    }
    let numberedBook: number | null = null

    // book names with a number inside: "요한1서 1:9", "코린토1서 13:4", "베드로2서 1:3"
    const innerNumberMatch = value.match(/^\s*([^\d\s][^\d]*?[1-3][^\d\s][^\d]*?)\s*(\d.*)?$/)
    if (innerNumberMatch && containsHangul(innerNumberMatch[1]) && findKoreanBook(innerNumberMatch[1], books)) {
        bookText = innerNumberMatch[1]
        rest = innerNumberMatch[2] || ""
    }

    const numberedMatch = value.match(/^\s*([^\d\s]+)([1-3])\s+(\d+\s*(?:[:：.]|장).*)$/)
    const numberedBooks = numberedMatch ? NUMBERED_SHORTCUTS[numberedMatch[1]] : undefined
    if (numberedMatch && numberedBooks?.[Number(numberedMatch[2]) - 1]) {
        numberedBook = numberedBooks[Number(numberedMatch[2]) - 1]
        bookText = numberedMatch[1]
        rest = numberedMatch[3]
    }
    // only rewrite once the book name is finished (a number or a space follows),
    // so the input is never changed while a Hangul syllable is still being composed
    if (!rest && !/\s$/.test(value)) return null
    if (!containsHangul(bookText) && !containsHangul(rest)) return null

    const bookNumber = numberedBook && books.find((a) => Number(a.number) === numberedBook) ? numberedBook : findKoreanBook(bookText, books)
    if (!bookNumber) return null

    const book = books.find((a) => Number(a.number) === bookNumber)
    if (!book?.name) return null

    if (!rest) return { value: `${book.name} `, query: `${book.name} `, book: bookNumber }

    // a Hangul syllable at the end (e.g. "장" in "요 3장") might still be composed by the
    // input method, so the input is left as typed until the next character, only the search runs
    const isComposing = HANGUL_REGEX.test(value.slice(-1))
    // "요3" / "요3 1" could still become a numbered short form ("요3 1:12"), so keep the input as typed
    // "요한1" might become "요한1서" (1 John), so keep the input as typed until the next character
    const mightBeInnerNumbered = /^[1-3]$/.test(rest) && KOREAN_BOOKS.some(([, ...names]) => names.some((name) => name.startsWith(normalizeName(bookText) + rest) && name.length > normalizeName(bookText).length + 1))
    const mightBeNumbered = mightBeInnerNumbered || (!numberedBook && !!NUMBERED_SHORTCUTS[normalizeName(bookText)] && /^\s*[^\d\s]+[1-3](\s+\d*)?\s*$/.test(value))

    // support multiple segments separated by ";"
    let segments = rest.split(/\s*;\s*/).map(normalizeChapterVerses)

    // single chapter books: a lone number is the verse ("유 3" => 유다서 1:3)
    if (SINGLE_CHAPTER_BOOKS.includes(bookNumber)) segments = segments.map((segment) => (/^\d+$/.test(segment) && segment !== "1" ? `1:${segment}` : segment))
    const chapterVerses = segments.join(";")
    if (!chapterVerses || !/^\d/.test(chapterVerses)) return null

    const newValue = `${book.name} ${chapterVerses}`
    // keep separators the user just typed in the input, but search without them
    const query = newValue.replace(/[:+-]+$/, "")
    return { value: isComposing || mightBeNumbered ? input : newValue, query, book: bookNumber }
}
