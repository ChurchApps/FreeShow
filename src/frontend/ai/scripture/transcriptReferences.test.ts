import { describe, expect, it } from "vitest"
import fs from "fs"
import path from "path"
import type { SearchableBook } from "../../components/drawer/bible/bibleReferenceSearch"
import { findReferenceInTranscript } from "./transcriptReferences"

const fixtures: { [name: string]: [number, string][] } = JSON.parse(fs.readFileSync(path.join(__dirname, "../../components/drawer/bible/bibleReferenceSearch.fixtures.json"), "utf8"))

describe("references in running speech", () => {
    const RU: SearchableBook[] = [
        { number: 1, names: ["Бытие"] },
        { number: 19, names: ["Псалтирь"] },
        { number: 40, names: ["От Матфея"] },
        { number: 43, names: ["От Иоанна"] },
        { number: 45, names: ["К Римлянам"] },
        { number: 46, names: ["1-е Коринфянам"] },
        { number: 62, names: ["1-е Иоанна"] }
    ]
    const UK: SearchableBook[] = [
        { number: 1, names: ["Буття"] },
        { number: 43, names: ["Івана"] },
        { number: 46, names: ["1-е до Коринтян"] }
    ]

    it("finds the reference inside a sentence", () => {
        expect(findReferenceInTranscript("давайте откроем Евангелие от Иоанна три шестнадцать так возлюбил Бог мир", RU)).toMatchObject({ book: 43, chapter: 3, verses: [16] })
        expect(findReferenceInTranscript("прочитаем первое послание Иоанна первая глава девятый стих", RU)).toMatchObject({ book: 62, chapter: 1, verses: [9] })
        expect(findReferenceInTranscript("Иоанна двадцать двадцать", RU)).toMatchObject({ book: 43, chapter: 20, verses: [20] })
        expect(findReferenceInTranscript("відкриємо Івана розділ третій вірш шістнадцятий", UK)).toMatchObject({ book: 43, chapter: 3, verses: [16] })
        expect(findReferenceInTranscript("перше послання до коринтян тринадцятий розділ з четвертого по сьомий вірш", UK)).toMatchObject({ book: 46, chapter: 13, verses: [4, 5, 6, 7] })
        expect(findReferenceInTranscript("сегодня мы читаем Римлянам восемь двадцать восемь", RU)).toMatchObject({ book: 45, chapter: 8, verses: [28] })
        expect(findReferenceInTranscript("псалом двадцать второй", RU)).toMatchObject({ book: 19, chapter: 22, verses: [] })
    })

    it("reads chapter and verse in every spoken order", () => {
        expect(findReferenceInTranscript("Бытие пять-десять", UK)).toMatchObject({ book: 1, chapter: 5, verses: [10] })
        expect(findReferenceInTranscript("Бытие 5-10.", UK)).toMatchObject({ book: 1, chapter: 5, verses: [10] })
        expect(findReferenceInTranscript("Бытие, 5 глава, 10 стих.", UK)).toMatchObject({ book: 1, chapter: 5, verses: [10] })
        expect(findReferenceInTranscript("Бытие пятая глава десятый стих", UK)).toMatchObject({ book: 1, chapter: 5, verses: [10] })
        // the chapter before the book
        expect(findReferenceInTranscript("Пятая глава бытия десятый стих.", UK)).toMatchObject({ book: 1, chapter: 5, verses: [10] })
        expect(findReferenceInTranscript("розділ третій Івана шістнадцятий вірш", UK)).toMatchObject({ book: 43, chapter: 3, verses: [16] })
    })

    it("does not take numbers or the sentence before into the book name", () => {
        expect(findReferenceInTranscript("Бытие пять-десять. Гатиле пятая глава десятый стих.", UK)).toMatchObject({ book: 1, chapter: 5, verses: [10] })
        expect(findReferenceInTranscript("Бытие 5-10. Гатиле пятая", UK)).toMatchObject({ book: 1, chapter: 5, verses: [10] })
    })

    it("reads a clipped пять", () => {
        expect(findReferenceInTranscript("Галатам пет два", [{ number: 48, names: ["Галатам"] }])).toMatchObject({ book: 48, chapter: 5, verses: [2] })
    })

    it("waits for the verse while the phrase is still being spoken", () => {
        expect(findReferenceInTranscript("откроем Бытие пять", UK, undefined, { textMayContinue: true })).toBe(null)
        expect(findReferenceInTranscript("откроем Бытие пять десять", UK, undefined, { textMayContinue: true })).toMatchObject({ book: 1, chapter: 5, verses: [10] })
        expect(findReferenceInTranscript("откроем Бытие пять.", UK)).toMatchObject({ book: 1, chapter: 5, verses: [] })
        // an earlier finished reference is still found
        expect(findReferenceInTranscript("Иоанна три шестнадцать, а теперь Бытие пять", [...UK, { number: 43, names: ["От Иоанна"] }], undefined, { textMayContinue: true })).toMatchObject({ book: 43, chapter: 3, verses: [16] })
    })

    it("takes a book name of up to four words", () => {
        expect(findReferenceInTranscript("первое послание к Коринфянам тринадцать четыре", RU)).toMatchObject({ book: 46, chapter: 13, verses: [4] })
        expect(findReferenceInTranscript("Евангелие от Матфея пять три", RU)).toMatchObject({ book: 40, chapter: 5, verses: [3] })
    })

    it("finds the last reference, and only near the end", () => {
        expect(findReferenceInTranscript("Иоанна три шестнадцать, а потом Римлянам восемь двадцать восемь", RU)).toMatchObject({ book: 45, chapter: 8, verses: [28] })
        const longSpeech = Array.from({ length: 30 }, () => "слово").join(" ")
        expect(findReferenceInTranscript(`Иоанна три шестнадцать ${longSpeech}`, RU)).toBe(null)
    })

    it("looks further back when the reference does not exist", () => {
        const isValid = (book: number, chapter: number) => book === 43 && chapter <= 21
        expect(findReferenceInTranscript("Иоанна три шестнадцать и Римлянам восемь", RU, isValid)).toMatchObject({ book: 43, chapter: 3, verses: [16] })
    })

    it("tries the usual mishearings only when the chapter does not exist", () => {
        const fiftyChapters = (_book: number, chapter: number) => chapter <= 50
        const fewChapters = (_book: number, chapter: number) => chapter <= 13
        expect(findReferenceInTranscript("Бытие пятьдесят", RU, fiftyChapters)).toMatchObject({ chapter: 50, verses: [] })
        expect(findReferenceInTranscript("Бытие тридцать", RU, fewChapters)).toMatchObject({ chapter: 3, verses: [10] })
        expect(findReferenceInTranscript("Бытие двадцать один", RU, fewChapters)).toMatchObject({ chapter: 2, verses: [1] })
        // a verse was said, so the chapter is not read another way
        expect(findReferenceInTranscript("Бытие двадцать один пять", RU, fewChapters)).toBe(null)
    })

    it("ignores normal speech with numbers", () => {
        expect(findReferenceInTranscript("у нас было три человека и двадцать стульев", RU)).toBe(null)
        expect(findReferenceInTranscript("прочитаем три стиха", RU)).toBe(null)
        expect(findReferenceInTranscript("в две тысячи двадцать шестом году", UK)).toBe(null)
    })
})

// phrases as the Smart (Nemotron) speech recognition really wrote them
describe("references in real speech recognition output", () => {
    const expected: [string, number, string][] = [
        ["Ітак, Иоана три шестнадцать", 43, "3:16"],
        ["Изход двадцатая глава двадцатый стих", 2, "20:20"],
        ["Исход двадцать двадцать", 2, "20:20"],
        ["Первая Коринфеном пять десять", 46, "5:10"],
        ["Батье пять десять", 1, "5:10"],
        ["Второ законе пятнадцать шесть", 5, "15:6"],
        ["Второзаконе пятнадцать шесть", 5, "15:6"],
        ["Псалом сто восемнадцать двадцать", 19, "118:20"],
        ["Первое царство два пять", 9, "2:5"],
        ["Иван Ивана три шестнадцать", 43, "3:16"],
        ["салом сто восемнадцать десять", 19, "118:10"],
        ["В салом сто 7", 19, "107:"],
        ["Буття п'ять десять", 1, "5:10"],
        ["Причи четырнадцать четырнадцать", 20, "14:14"],
        ["при повести  14", 20, "14:"],
        ["Другий коронтян 5-10", 47, "5:10"],
        ["Євреїв один-два", 58, "1:2"],
        ["Будтя п'ятьдесять", 1, "5:10"],
        ["Буття п'ятий розділ десятый верш", 1, "5:10"],
        ["Ивана третий роздел шестнадцать вершин", 43, "3:16"],
        ["Друге- до коринтян сім десять", 47, "7:10"],
        ["Тима друга хроник 5", 14, "5:"],
        ["Третье царство пять два", 11, "5:2"],
        ["Івана три шестнадцять", 43, "3:16"],
        ["Івана третий розділ шестнадцяти верш .", 43, "3:16"],
        ["Івана Тритий розділ шестнадцять вірш", 43, "3:16"],
        ["Второй Калинфеном седьмая глава в пятого сте", 47, "7:5"],
        ["Четвертое царство один семь", 12, "1:7"],
        ["Друга хронік один-два", 14, "1:2"],
        ["1 Петра один-два", 60, "1:2"]
    ]
    const normalSpeech = [
        "Неужели я это сделал",
        "Так переключився на українську",
        "у нас было три человека и двадцать стульев",
        "прочитаем три стиха",
        "в две тысячи двадцать шестом году",
        "давайте помолимся пять минут",
        "на странице сорок два",
        "мы встретимся в семь тридцать",
        "братья и сестры десять лет назад",
        "сказал Петр два раза",
        "у меня есть три вопроса",
        "через двадцать минут начнём",
        "кто-то позвонил мне в десять",
        "наш пастор говорил двадцать минут",
        "у нас пятьдесят человек",
        "мама купила хлеба два батона"
    ]

    ;["UA - Огієнко 1962", "RU - Синодальный"].forEach((name) => {
        const books: SearchableBook[] = fixtures[name].map(([number, bookName]) => ({ number, names: [bookName] }))

        it(`finds spoken references: ${name}`, () => {
            expected.forEach(([phrase, book, reference]) => {
                const found = findReferenceInTranscript(phrase, books)
                expect(found ? `${found.book} ${found.chapter}:${found.verses.join(",")}` : null, phrase).toBe(`${book} ${reference}`)
            })
        })

        it(`reads "семьдесят" as 7:10 when there is no chapter 70: ${name}`, () => {
            const isValid = (_book: number, chapter: number) => chapter <= 13
            expect(findReferenceInTranscript("Другой до корентян 70", books, isValid)).toMatchObject({ book: 47, chapter: 7, verses: [10] })
            expect(findReferenceInTranscript("Другой до корентян 70", books, () => false)).toBe(null)
            expect(findReferenceInTranscript("1 коринтяном 21", books, isValid)).toMatchObject({ book: 46, chapter: 2, verses: [1] })
        })

        it(`finds the book by its name in the other language: ${name}`, () => {
            const spoken: [string, number, string][] = [
                ["второе Паралипоменон три пять", 14, "3:5"],
                ["первая Летопись два один", 13, "2:1"],
                ["друга хроніка три п'ять", 14, "3:5"],
                ["третья Царств два один", 11, "2:1"],
                ["первая Царств три десять", 9, "3:10"],
                ["друга царів п'ять один", 12, "5:1"],
                ["друга Самуїлова сім дванадцять", 10, "7:12"],
                ["Песнь песней два один", 22, "2:1"],
                ["Пісня над піснями два один", 22, "2:1"],
                ["Екклесиаст три один", 21, "3:1"],
                ["Об'явлення три двадцять", 66, "3:20"],
                ["Откровение три двадцать", 66, "3:20"],
                ["Деяния два один", 44, "2:1"],
                ["Дії два один", 44, "2:1"],
                ["Иакова один пять", 59, "1:5"],
                ["Якова один п'ять", 59, "1:5"],
                ["Руфь один шестнадцать", 8, "1:16"],
                ["Рут один шістнадцять", 8, "1:16"],
                ["Галатам пять два", 48, "5:2"],
                ["Галатів п'ять два", 48, "5:2"]
            ]
            spoken.forEach(([phrase, book, reference]) => {
                const found = findReferenceInTranscript(phrase, books)
                expect(found ? `${found.book} ${found.chapter}:${found.verses.join(",")}` : null, phrase).toBe(`${book} ${reference}`)
            })
        })

        it(`ignores normal speech: ${name}`, () => {
            normalSpeech.forEach((phrase) => expect(findReferenceInTranscript(phrase, books), phrase).toBe(null))
        })
    })
})
