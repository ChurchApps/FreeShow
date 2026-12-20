import { describe, expect, it } from "vitest"
import fs from "fs"
import path from "path"
import { buildReferenceText, findBookMatches, getSpokenBookAliases, parseChapterAndVerses, smartReferenceSearch, type SearchableBook } from "./bibleReferenceSearch"

const toBooks = (names: string[]): SearchableBook[] => names.map((name, i) => ({ number: i + 1, names: [name] }))

// Огієнко
const UK = toBooks([
    "Буття",
    "Вихід",
    "Левит",
    "Числа",
    "Повторення Закону",
    "Ісус Навин",
    "Суддів",
    "Рут",
    "1 Самуїлова",
    "2 Самуїлова",
    "1 Царів",
    "2 Царів",
    "1 Хронік",
    "2 Хронік",
    "Ездра",
    "Неемія",
    "Естер",
    "Йов",
    "Псалми",
    "Приповісті",
    "Екклезіяст",
    "Пісня над піснями",
    "Ісая",
    "Єремія",
    "Плач Єремії",
    "Єзекіїль",
    "Даниїл",
    "Осія",
    "Йоіл",
    "Амос",
    "Овдій",
    "Йона",
    "Михей",
    "Наум",
    "Авакум",
    "Софонія",
    "Огій",
    "Захарія",
    "Малахія",
    "Матвія",
    "Марка",
    "Луки",
    "Івана",
    "Дії",
    "Римлян",
    "1 Коринтян",
    "2 Коринтян",
    "Галатів",
    "Ефесян",
    "Филип'ян",
    "Колосян",
    "1 Солунян",
    "2 Солунян",
    "1 Тимофія",
    "2 Тимофія",
    "Тита",
    "Филимона",
    "Євреїв",
    "Якова",
    "1 Петра",
    "2 Петра",
    "1 Івана",
    "2 Івана",
    "3 Івана",
    "Юди",
    "Об'явлення"
])

// Синодальный
const RU = toBooks([
    "Бытие",
    "Исход",
    "Левит",
    "Числа",
    "Второзаконие",
    "Иисус Навин",
    "Судьи",
    "Руфь",
    "1 Царств",
    "2 Царств",
    "3 Царств",
    "4 Царств",
    "1 Паралипоменон",
    "2 Паралипоменон",
    "Ездра",
    "Неемия",
    "Есфирь",
    "Иов",
    "Псалтирь",
    "Притчи",
    "Екклесиаст",
    "Песнь песней",
    "Исаия",
    "Иеремия",
    "Плач Иеремии",
    "Иезекииль",
    "Даниил",
    "Осия",
    "Иоиль",
    "Амос",
    "Авдий",
    "Иона",
    "Михей",
    "Наум",
    "Аввакум",
    "Софония",
    "Аггей",
    "Захария",
    "Малахия",
    "От Матфея",
    "От Марка",
    "От Луки",
    "От Иоанна",
    "Деяния",
    "Римлянам",
    "1 Коринфянам",
    "2 Коринфянам",
    "Галатам",
    "Ефесянам",
    "Филиппийцам",
    "Колоссянам",
    "1 Фессалоникийцам",
    "2 Фессалоникийцам",
    "1 Тимофею",
    "2 Тимофею",
    "Титу",
    "Филимону",
    "Евреям",
    "Иакова",
    "1 Петра",
    "2 Петра",
    "1 Иоанна",
    "2 Иоанна",
    "3 Иоанна",
    "Иуды",
    "Откровение"
])

const EN = toBooks([
    "Genesis",
    "Exodus",
    "Leviticus",
    "Numbers",
    "Deuteronomy",
    "Joshua",
    "Judges",
    "Ruth",
    "1 Samuel",
    "2 Samuel",
    "1 Kings",
    "2 Kings",
    "1 Chronicles",
    "2 Chronicles",
    "Ezra",
    "Nehemiah",
    "Esther",
    "Job",
    "Psalms",
    "Proverbs",
    "Ecclesiastes",
    "Song of Solomon",
    "Isaiah",
    "Jeremiah",
    "Lamentations",
    "Ezekiel",
    "Daniel",
    "Hosea",
    "Joel",
    "Amos",
    "Obadiah",
    "Jonah",
    "Micah",
    "Nahum",
    "Habakkuk",
    "Zephaniah",
    "Haggai",
    "Zechariah",
    "Malachi",
    "Matthew",
    "Mark",
    "Luke",
    "John",
    "Acts",
    "Romans",
    "1 Corinthians",
    "2 Corinthians",
    "Galatians",
    "Ephesians",
    "Philippians",
    "Colossians",
    "1 Thessalonians",
    "2 Thessalonians",
    "1 Timothy",
    "2 Timothy",
    "Titus",
    "Philemon",
    "Hebrews",
    "James",
    "1 Peter",
    "2 Peter",
    "1 John",
    "2 John",
    "3 John",
    "Jude",
    "Revelation"
])

const pick = (value: string, books: SearchableBook[]) => smartReferenceSearch(value, books).book

describe("book matching", () => {
    it("matches exact and prefix names", () => {
        expect(pick("Буття 1:1", UK)).toBe(1)
        expect(pick("мат", UK)).toBe(40)
        expect(pick("Иов 1", RU)).toBe(18)
    })

    it("matches abbreviations and other languages in any translation", () => {
        expect(pick("быт 1:1", UK)).toBe(1)
        expect(pick("ин 3:16", UK)).toBe(43)
        expect(pick("ін 3:16", RU)).toBe(43)
        expect(pick("john 3:16", UK)).toBe(43)
        expect(pick("мф 5:3", EN)).toBe(40)
        expect(pick("откровение", UK)).toBe(66)
        expect(pick("бытие", UK)).toBe(1)
    })

    it("matches quick consonant abbreviations", () => {
        for (const books of [UK, RU]) {
            expect(pick("лк 5", books)).toBe(42)
            expect(pick("мт 5", books)).toBe(40)
            expect(pick("мр 5", books)).toBe(41)
            expect(pick("мх 5", books)).toBe(33)
            expect(pick("кл 1", books)).toBe(51)
            expect(pick("рм 8", books)).toBe(45)
            expect(pick("сд 2", books)).toBe(7)
        }
        // no aliases for this numbering: only the translation's own names
        const books: SearchableBook[] = [
            { number: 1, names: ["Genesis"] },
            { number: 70, names: ["Tobit"] },
            { number: 71, names: ["Baruch"] }
        ]
        expect(pick("brc 1", books)).toBe(71)
    })

    it("treats Ukrainian and Russian letters as equal", () => {
        expect(pick("исая 53", UK)).toBe(23)
        expect(pick("ісаія 53", RU)).toBe(23)
        expect(pick("ефесянам 2:8", UK)).toBe(49)
        expect(pick("неемии 1", UK)).toBe(16)
    })

    it("uses the book number", () => {
        expect(pick("1 кор 13:4", UK)).toBe(46)
        expect(pick("2кор 5:17", UK)).toBe(47)
        expect(pick("1 Ин 4:8", RU)).toBe(62)
        expect(pick("3 ів 1", UK)).toBe(64)
        expect(pick("перше коринтян 13", UK)).toBe(46)
        expect(pick("1-е кор 13", RU)).toBe(46)
        expect(pick("II Петра 1", RU)).toBe(61)
        expect(pick("ІІ Тим 3:16", UK)).toBe(55)
        expect(pick("first john 1:9", EN)).toBe(62)
    })

    it("prefers the translation's own meaning of ambiguous names", () => {
        expect(pick("1 цар 3", UK)).toBe(11) // 1 Царів = 1 Kings
        expect(pick("1 цар 3", RU)).toBe(9) // 1 Царств = 1 Samuel
        expect(pick("3 цар 3", UK)).toBe(11)
    })

    it("matches the second word", () => {
        expect(pick("навин 1", UK)).toBe(6)
        expect(pick("Послание к Римлянам 8:28", UK)).toBe(45)
        expect(pick("От Иоанна 3:16", UK)).toBe(43)
    })

    it("matches letters in order", () => {
        expect(pick("пвт 6", UK)).toBe(5)
        expect(pick("1 крт 13", UK)).toBe(46)
    })

    it("fixes typos", () => {
        expect(pick("1 корен 13", UK)).toBe(46)
        expect(pick("левіт 19", RU)).toBe(3)
        expect(pick("матвея 5", UK)).toBe(40)
        expect(pick("галатім 5", UK)).toBe(48)
    })

    it("fixes the English keyboard layout and transliteration", () => {
        expect(pick("1rjh 13:4", UK)).toBe(46)
        expect(pick(",snbt 1:1", UK)).toBe(1)
        expect(pick("ioan 3:16", UK)).toBe(43)
        expect(pick("ioanna 3:16", RU)).toBe(43)
        expect(pick("psalom 23", UK)).toBe(19)
    })

    it("suggests several books when unsure", () => {
        const result = smartReferenceSearch("кор 13", UK)
        expect(result.book).toBe(null)
        expect(result.matches.map((a) => a.number)).toEqual([46, 47])

        const ma = smartReferenceSearch("ма", UK)
        expect(ma.book).toBe(null)
        expect(ma.matches.length).toBeGreaterThan(1)
        expect(ma.matches.length).toBeLessThanOrEqual(4)
        expect(ma.matches.map((a) => a.number)).toContain(40)
    })

    it("prefers a book without number when no number is typed", () => {
        expect(pick("ивана", UK)).toBe(43)
        expect(pick("john", EN)).toBe(43)
    })

    it("returns nothing for numbers only", () => {
        expect(findBookMatches("", UK)).toEqual([])
        expect(smartReferenceSearch("1", UK).book).toBe(null)
        expect(smartReferenceSearch("13:4", UK).matches).toEqual([])
    })

    it("works for non standard numbering without aliases", () => {
        const books: SearchableBook[] = [
            { number: 1, names: ["Genesis"] },
            { number: 70, names: ["Tobit"] }
        ]
        expect(pick("tob 1", books)).toBe(70)
    })
})

describe("chapter and verse", () => {
    it("normalizes separators", () => {
        expect(smartReferenceSearch("ин 3 16", UK).tail).toBe("3:16")
        expect(smartReferenceSearch("ин 3.16", UK).tail).toBe("3:16")
        expect(smartReferenceSearch("ин 3,16", UK).tail).toBe("3:16")
        expect(smartReferenceSearch("Быт.1.1", UK).tail).toBe("1:1")
        expect(smartReferenceSearch("ин 3:16–18", UK).tail).toBe("3:16-18")
        expect(smartReferenceSearch("ин 3", UK).tail).toBe("3")
        expect(smartReferenceSearch("ин 3 ", UK).tail).toBe("3 ")
        expect(smartReferenceSearch("Римлян 8:28", UK).tail).toBe("8:28")
    })

    it("builds the reference with the translation's book name", () => {
        expect(buildReferenceText("Івана", "3:16", "ин 3 16")).toBe("Івана 3:16")
        expect(buildReferenceText("Матвія", "", "мат")).toBe("Матвія ")
        // stays the same when run again
        const again = smartReferenceSearch("Івана 3:16", UK)
        expect(buildReferenceText(UK[again.book! - 1].names[0]!, again.tail, "Івана 3:16")).toBe("Івана 3:16")
    })
})

describe("parse chapter and verses", () => {
    it("reads verse lists and ranges", () => {
        expect(parseChapterAndVerses("3:16")).toEqual({ chapter: 3, verses: [16] })
        expect(parseChapterAndVerses("3:16-18,20")).toEqual({ chapter: 3, verses: [16, 17, 18, 20] })
        expect(parseChapterAndVerses("3:16+18")).toEqual({ chapter: 3, verses: [16, 18] })
        expect(parseChapterAndVerses("3:16-")).toEqual({ chapter: 3, verses: [16] })
        expect(parseChapterAndVerses("13 ")).toEqual({ chapter: 13, verses: [] })
        expect(parseChapterAndVerses("")).toBe(null)
    })
})

// book names of real translations (uk/ru/en), as they are in their XML files
const fixtures: { [name: string]: [number, string][] } = JSON.parse(fs.readFileSync(path.join(__dirname, "bibleReferenceSearch.fixtures.json"), "utf8"))

describe("real translations", () => {
    const queries: [string, number][] = [
        ["1 ин 1:9", 62],
        ["1ин 1", 62],
        ["1 кор 13", 46],
        ["1кор13:4", 46],
        ["мф 5", 40],
        ["мт 5", 40],
        ["ин 3:16", 43],
        ["ін 3:16", 43],
        ["быт 1", 1],
        ["бут 1", 1],
        ["пс 22", 19],
        ["откр 1", 66],
        ["об 1", 66],
        ["рим 8", 45],
        ["1-е иоанна 1", 62],
        ["1-е Івана 1", 62],
        ["перше коринтян 13", 46],
        ["1 Иоанна 1", 62],
        ["2 тим 3:16", 55],
        ["евр 11", 58],
        ["як 1", 59],
        ["иак 1", 59],
        ["деян 2", 44],
        ["дії 2", 44],
        ["ис 53", 23],
        ["іс 53", 23],
        ["иер 29", 24],
        ["єр 29", 24],
        ["дан 3", 27],
        ["лк 2", 42],
        ["мк 1", 41],
        ["1 пет 1", 60],
        ["еф 2:8", 49],
        ["гал 5", 48],
        ["флп 4", 50],
        ["кол 3", 51],
        ["1 фес 4", 52],
        ["1 сол 4", 52],
        ["иоанна 3", 43],
        ["івана 3", 43],
        ["матфея 5", 40],
        ["матвія 5", 40],
        ["прит 3", 20],
        ["прип 3", 20],
        ["еккл 3", 21],
        ["повт 6", 5],
        ["исх 20", 2],
        ["вих 20", 2],
        ["1rjh 13", 46],
        ["ioan 3:16", 43],
        ["john 3:16", 43],
        ["ps 23", 19]
    ]

    Object.entries(fixtures).forEach(([name, list]) => {
        const books: SearchableBook[] = list.map(([number, bookName]) => ({ number, names: [bookName] }))
        const numbers = new Set(list.map(([number]) => number))

        it(`finds every book by its own name: ${name}`, () => {
            list.forEach(([number, bookName]) => {
                const typed = bookName.replace(/^\(.*?\)\s*|^\*/, "")
                expect(smartReferenceSearch(`${typed} 3:1`, books).book, typed).toBe(number)
                expect(smartReferenceSearch(typed, books).book, typed).toBe(number)
            })
        })

        it(`finds common abbreviations: ${name}`, () => {
            queries.forEach(([query, number]) => {
                if (numbers.has(number)) expect(smartReferenceSearch(query, books).book, query).toBe(number)
            })
        })
    })
})

describe("book names for speech recognition", () => {
    const names = getSpokenBookAliases()

    it("has the Ukrainian and Russian names of the 66 books", () => {
        ;["буття", "бытие", "галатів", "галатам", "1 хронік", "1 паралипоменон", "об'явлення", "откровение"].forEach((name) => expect(names, name).toContain(name))
    })

    it("leaves out abbreviations and English names", () => {
        expect(names.every((name) => name.replace(/[^\p{L}]/gu, "").length >= 4)).toBe(true)
        expect(names.some((name) => /[a-z]/i.test(name))).toBe(false)
        expect(new Set(names).size).toBe(names.length)
    })
})
