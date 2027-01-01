import { describe, expect, it } from "vitest"
import { smartReferenceSearch, type SearchableBook } from "./bibleReferenceSearch"
import { spokenNumbersToDigits } from "./spokenNumbers"

describe("spoken numbers", () => {
    it("converts Russian numbers in any form", () => {
        expect(spokenNumbersToDigits("Иоанна третья глава шестнадцатый стих")).toBe("Иоанна 3 16")
        expect(spokenNumbersToDigits("Иоанна глава третья стих шестнадцать")).toBe("Иоанна 3 16")
        expect(spokenNumbersToDigits("псалом сто девятнадцатый")).toBe("псалом 119")
        expect(spokenNumbersToDigits("псалом двадцать второй")).toBe("псалом 22")
        expect(spokenNumbersToDigits("псалом девяностый")).toBe("псалом 90")
        expect(spokenNumbersToDigits("псалом сто пятидесятый")).toBe("псалом 150")
        expect(spokenNumbersToDigits("Бытие первая глава первый стих")).toBe("Бытие 1 1")
        expect(spokenNumbersToDigits("Исаия пятьдесят третья глава пятый стих")).toBe("Исаия 53 5")
        expect(spokenNumbersToDigits("Матфея пятой главы третий стих")).toBe("Матфея 5 3")
        expect(spokenNumbersToDigits("Римлянам восьмая глава двадцать восьмой стих")).toBe("Римлянам 8 28")
        expect(spokenNumbersToDigits("Евреям одиннадцатая глава")).toBe("Евреям 11")
        expect(spokenNumbersToDigits("Псалом сорок шестой")).toBe("Псалом 46")
        expect(spokenNumbersToDigits("Псалом семьдесят седьмой")).toBe("Псалом 77")
    })

    it("converts Ukrainian numbers in any form", () => {
        expect(spokenNumbersToDigits("Івана третій розділ шістнадцятий вірш")).toBe("Івана 3 16")
        expect(spokenNumbersToDigits("Буття перший розділ перший вірш")).toBe("Буття 1 1")
        expect(spokenNumbersToDigits("псалом двадцять третій")).toBe("псалом 23")
        expect(spokenNumbersToDigits("Псалом сто дев'ятнадцятий")).toBe("Псалом 119")
        expect(spokenNumbersToDigits("Ісаї п'ятдесят третій розділ п'ятий вірш")).toBe("Ісаї 53 5")
        expect(spokenNumbersToDigits("Римлян восьмий розділ двадцять восьмий вірш")).toBe("Римлян 8 28")
        expect(spokenNumbersToDigits("Об'явлення двадцять перший розділ")).toBe("Об'явлення 21")
        expect(spokenNumbersToDigits("Луки сьомого розділу сорокового вірша")).toBe("Луки 7 40")
    })

    it("turns ordinal book numbers into digits", () => {
        expect(spokenNumbersToDigits("первое послание к Коринфянам тринадцатая глава")).toBe("1 послание к Коринфянам 13")
        expect(spokenNumbersToDigits("Перше послання до коринтян тринадцятий розділ четвертий вірш")).toBe("1 послання до коринтян 13 4")
        expect(spokenNumbersToDigits("друге Тимофія третій розділ")).toBe("2 Тимофія 3")
        expect(spokenNumbersToDigits("третье Иоанна первая глава")).toBe("3 Иоанна 1")
    })

    it("reads verse ranges and lists", () => {
        expect(spokenNumbersToDigits("Иоанна третья глава с шестнадцатого по восемнадцатый стих")).toBe("Иоанна 3 16-18")
        expect(spokenNumbersToDigits("Івана третій розділ з шістнадцятого по вісімнадцятий вірш")).toBe("Івана 3 16-18")
        expect(spokenNumbersToDigits("Івана три шістнадцять до вісімнадцяти")).toBe("Івана 3 16-18")
        expect(spokenNumbersToDigits("Иоанна три шестнадцать и восемнадцать")).toBe("Иоанна 3 16,18")
    })

    it("moves the chapter said before the book name after it", () => {
        expect(spokenNumbersToDigits("Пятая глава Бытия десятый стих", true)).toBe("Бытия 5 10")
        expect(spokenNumbersToDigits("розділ третій Івана шістнадцятий вірш", true)).toBe("Івана 3 16")
        expect(spokenNumbersToDigits("первое послание Иоанна первая глава девятый стих", true)).toBe("1 послание Иоанна 1 9")
    })

    it("splits quickly said numbers", () => {
        // "пятьдесять" (with "ь") is "пять десять", not 50
        expect(spokenNumbersToDigits("Буття п'ятьдесять", true)).toBe("Буття 5 10")
        expect(spokenNumbersToDigits("Бытие пятьдесят", true)).toBe("Бытие 50")
        expect(spokenNumbersToDigits("Євреїв один-два", true)).toBe("Євреїв 1-2")
    })

    it("drops chapter and verse words in any form", () => {
        expect(spokenNumbersToDigits("Иоанна третьей главой шестнадцатым стихом", true)).toBe("Иоанна 3 16")
        expect(spokenNumbersToDigits("Ивана третий роздел шестнадцать вершин", true)).toBe("Ивана 3 16")
    })

    it("keeps book names and digits as they are", () => {
        expect(spokenNumbersToDigits("Второзаконие 6:4")).toBe("Второзаконие 6:4")
        expect(spokenNumbersToDigits("Повторення Закону")).toBe("Повторення Закону")
        expect(spokenNumbersToDigits("1 кор 13:4")).toBe("1 кор 13:4")
        expect(spokenNumbersToDigits("Иоанна 3 глава 16 стих")).toBe("Иоанна 3 16")
        expect(spokenNumbersToDigits("")).toBe("")
    })
})

describe("spoken references in the search", () => {
    const UK: SearchableBook[] = ["Буття", "Вихід"].map((name, i) => ({ number: i + 1, names: [name] }))
    UK.push({ number: 19, names: ["Псалмів"] }, { number: 43, names: ["Івана"] }, { number: 46, names: ["1-е до Коринтян"] }, { number: 47, names: ["2-е до Коринтян"] }, { number: 62, names: ["1-е Івана"] })

    it("finds the reference", () => {
        expect(smartReferenceSearch("Івана третій розділ шістнадцятий вірш", UK)).toMatchObject({ book: 43, tail: "3:16" })
        expect(smartReferenceSearch("Иоанна третья глава с шестнадцатого по восемнадцатый стих", UK)).toMatchObject({ book: 43, tail: "3:16-18" })
        expect(smartReferenceSearch("перше послання до коринтян тринадцятий розділ четвертий вірш", UK)).toMatchObject({ book: 46, tail: "13:4" })
        expect(smartReferenceSearch("первое послание Иоанна первая глава девятый стих", UK)).toMatchObject({ book: 62, tail: "1:9" })
        expect(smartReferenceSearch("псалом сто девятнадцатый", UK)).toMatchObject({ book: 19, tail: "119" })
    })
})
