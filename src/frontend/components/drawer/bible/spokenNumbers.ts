// Spoken numbers to digits for Bible references (Ukrainian and Russian), e.g. from voice recognition:
// "Иоанна третья глава с шестнадцатого по восемнадцатый стих" -> "Иоанна 3 16-18"
// "перше послання до коринтян тринадцятий розділ" -> "1 послання до коринтян 13"

type NumberWord = { regex: RegExp; value: number }

// endings of ordinals and cardinals in all genders and cases
const ENDING = "ь?(?:ый|ий|ій|ой|ая|яя|ое|ее|ого|его|ому|ему|ым|им|ім|ом|ем|ую|юю|ей|ые|ие|ых|их|ыми|ими|ої|ою|а|я|е|є|ю|у|и|і|ь)"

function stem(stems: string, value: number, ending = ENDING): NumberWord {
    return { regex: new RegExp(`^(?:${stems})${ending}$`, "u"), value }
}
function words(list: string, value: number): NumberWord {
    return { regex: new RegExp(`^(?:${list})$`, "u"), value }
}

// order matters: teens and tens are checked before units ("одиннадцать" starts with "один")
const NUMBER_WORDS: NumberWord[] = [
    stem("сот", 100),
    words("сто|ста", 100),
    // teens and tens (speech recognition mixes Russian and Ukrainian spellings: "шестнадцять", "шіснадцять")
    stem("один+адцат", 11, "\\p{L}{0,5}"),
    stem("дв[еіа]надцат", 12, "\\p{L}{0,5}"),
    stem("тринадцат", 13, "\\p{L}{0,5}"),
    stem("ч[еоа]т[ыи]рнадцат", 14, "\\p{L}{0,5}"),
    stem("пят?надцат", 15, "\\p{L}{0,5}"),
    stem("ш[еі]ст?надцат", 16, "\\p{L}{0,5}"),
    stem("с[еі]мнадцат", 17, "\\p{L}{0,5}"),
    stem("в[оі]с[еі]мнадцат", 18, "\\p{L}{0,5}"),
    stem("дев[яе]тнадцат", 19, "\\p{L}{0,5}"),
    stem("двадцат", 20, "\\p{L}{0,5}"),
    stem("тридцат", 30, "\\p{L}{0,5}"),
    stem("сорок", 40, "\\p{L}{0,5}"),
    stem("пят[ьи]?д[еи]сят", 50, "\\p{L}{0,5}"),
    stem("ш[еі]ст[ьи]?д[еи]сят", 60, "\\p{L}{0,5}"),
    stem("с[еі]м[ьи]?д[еи]сят", 70, "\\p{L}{0,5}"),
    stem("в[оі]с[еі]м[ьи]?д[еи]сят|восьмидесят", 80, "\\p{L}{0,5}"),
    stem("дев[яе]ност", 90, "\\p{L}{0,5}"),
    stem("десят", 10),
    words("один|одна|одно|одне|одного|одной|одному|одним|одною|одній|одну", 1),
    stem("перв|перш", 1),
    words("два|две|двух|двум|двумя|дві|двох|двом|двома", 2),
    stem("втор|друг", 2),
    words("три|трех|трем|тремя|трьох|трьом|трьома", 3),
    stem("трет|трит", 3),
    words("четыре|четырех|четырем|четырьмя|чотири|чотирьох|чотирьом|чотирма", 4),
    stem("четверт", 4),
    words("пять|пяти|пятью|пятьох|пятьма", 5),
    stem("пят", 5),
    words("шесть|шести|шестью|шість|шістьох|шістьма", 6),
    stem("шест|шост", 6),
    words("семь|семи|семью|сім|сімох|сьома", 7),
    stem("седьм|сьом", 7),
    words("восемь|восьми|восемью|вісім|вісьмох|вісьма", 8),
    stem("восьм", 8),
    words("девять|девяти|девятью|девятьох|девятьма", 9),
    stem("девят", 9)
]

function normalizeWord(word: string) {
    return (
        word
            .toLowerCase()
            .replace(/ё/g, "е")
            .replace(/[’'ʼ`]/g, "")
            .replace(/i/g, "і")
            // "шестнадцять" / "двадцять" are spelled like "шестнадцать" / "двадцать"
            .replace(/дцят/g, "дцат")
    )
}

function getNumberValue(word: string): number | null {
    const normalized = normalizeWord(word)
    const match = NUMBER_WORDS.find(({ regex }) => regex.test(normalized))
    return match ? match.value : null
}

// hundreds, tens and units can be combined once each, from big to small: "сто девятнадцатый" = 119
function getPlaces(value: number) {
    if (value >= 100) return [2]
    if (value >= 10 && value < 20) return [1, 0]
    if (value >= 20) return [1]
    return [0]
}

// words around the numbers that are not needed for the reference
export const CHAPTER_WORD_PATTERN = "глава|главы|главе|главу|глав|главой|главою|гл|розділ|розділу|розділі|розділом|розд|роздел|раздел|раздела|разделе|chapter"
const VERSE_WORD_PATTERN = "стих|стиха|стихи|стихов|стихе|стиху|стихом|ст|вірш|вірша|вірші|віршів|віршу|віршем|верш|верша|вершин|сте|verse|verses"
const CHAPTER_WORDS = new RegExp(`^(?:${CHAPTER_WORD_PATTERN})$`, "u")
const VERSE_WORDS = new RegExp(`^(?:${VERSE_WORD_PATTERN})$`, "u")

/**
 * Replace spoken numbers ("двадцать третий") with digits and remove words like "глава"/"стих". Returns the text unchanged if it has none.
 * isTranscript: the text is running speech, so a number followed by other words is still a number
 */
export function spokenNumbersToDigits(text: string, isTranscript = false): string {
    if (!text || !/\p{L}{2,}/u.test(text)) return text

    // "пятьдесять" (with "ь") is "пять десять" said quickly, not 50 ("пятьдесят")
    text = text.replace(/(?<![\p{L}'’ʼ])([\p{L}'’ʼ]+?)(десять)(?=[\s.,:;!?]|$)/giu, (match, first, second) => {
        const unit = getNumberValue(first)
        return unit !== null && unit < 10 ? `${first} ${second}` : match
    })

    // "один-два" -> "один - два"
    text = text.replace(/(\p{L}+)-(\p{L}+)/gu, (match, first, second) => (getNumberValue(first) !== null && getNumberValue(second) !== null ? `${first} - ${second}` : match))

    const tokens = text.split(/(\s+)/)
    const result: string[] = []
    let changed = false

    let i = 0
    while (i < tokens.length) {
        const token = tokens[i]
        const value = /\S/.test(token) ? getNumberValue(token.replace(/[.,:;!?]+$/, "")) : null

        if (value === null) {
            result.push(token)
            i++
            continue
        }

        // combine the following number words ("сто" "девятнадцатый")
        let total = value
        let usedPlaces = getPlaces(value)
        let end = i
        let next = i + 2
        while (next < tokens.length) {
            const nextToken = tokens[next].replace(/[.,:;!?]+$/, "")
            // speech recognition sometimes mixes words and digits: "сто 7" = 107
            const isHundredsOnly = usedPlaces.length === 1 && usedPlaces[0] === 2
            const nextValue = getNumberValue(nextToken) ?? (isHundredsOnly && /^\d{1,2}$/.test(nextToken) ? Number(nextToken) : null)
            if (nextValue === null) break
            const places = getPlaces(nextValue)
            if (places.some((place) => usedPlaces.includes(place) || place > Math.min(...usedPlaces))) break
            total += nextValue
            usedPlaces = [...usedPlaces, ...places]
            end = next
            next += 2
        }

        // a number word inside a book name ("До Коринтян перве Посланнє") stays a word
        const nextWord = tokens.slice(end + 1).find((t) => /\S/.test(t))
        const isInsideName = !isTranscript && i > 0 && !!nextWord && /\p{L}/u.test(nextWord) && !isReferenceWord(nextWord)
        if (isInsideName) {
            result.push(...tokens.slice(i, end + 1))
            i = end + 1
            continue
        }

        const trailing = tokens[end].match(/[.,:;!?]+$/)?.[0] || ""
        result.push(total.toString() + trailing)
        changed = true
        i = end + 1
    }

    if (!changed && !tokens.some((token) => CHAPTER_WORDS.test(normalizeWord(token)) || VERSE_WORDS.test(normalizeWord(token)))) return text

    return cleanReferenceWords(result.join(""))
}

const CONNECTOR_WORDS = /^(?:с|со|з|із|від|от|по|до|и|і|й|та)$/u
function isReferenceWord(word: string) {
    const normalized = normalizeWord(word.replace(/[.,:;!?]+$/, ""))
    return getNumberValue(normalized) !== null || CHAPTER_WORDS.test(normalized) || VERSE_WORDS.test(normalized) || CONNECTOR_WORDS.test(normalized)
}

// "пятая глава Бытия десятый стих" / "розділ третій Івана шістнадцятий вірш" -> "Бытия 5 10" / "Івана 3 16"
const CHAPTER_BEFORE_BOOK = new RegExp(`(?<![\\p{L}\\d])(?:(\\d+)[,.]?\\s+(?:${CHAPTER_WORD_PATTERN})|(?:${CHAPTER_WORD_PATTERN})[,.]?\\s+(\\d+))[,.]?\\s+((?:[\\p{L}'’ʼ-]+\\s+){0,2}[\\p{L}'’ʼ-]{3,})[,.]?\\s+(\\d+)[,.]?\\s+(?:${VERSE_WORD_PATTERN})(?![\\p{L}])`, "giu")

function cleanReferenceWords(text: string) {
    let value = text.replace(CHAPTER_BEFORE_BOOK, (_match, chapterBefore, chapterAfter, book, verse) => `${book} ${chapterBefore || chapterAfter} ${verse}`)
    value = value
        .split(/\s+/)
        .filter((word) => !CHAPTER_WORDS.test(normalizeWord(word)) && !VERSE_WORDS.test(normalizeWord(word)))
        .join(" ")

    // "с 16 по 18" / "з 16 до 18" / "16 по 18" -> "16-18"
    value = value.replace(/(?:^|\s)(?:с|со|з|із|від|от)\s+(?=\d)/giu, " ")
    value = value.replace(/(\d+)\s+(?:по|до|-)\s+(\d+)/giu, "$1-$2")
    // "седьмая глава в пятого стиха" -> "7 5"
    value = value.replace(/(\d+)\s+(?:в|во|у)\s+(?=\d)/giu, "$1 ")
    // "16 и 18" -> "16,18"
    value = value.replace(/(\d+)\s+(?:и|і|й|та)\s+(\d+)/giu, "$1,$2")

    return value.replace(/\s+/g, " ").trim()
}
