import JSONBible from "json-bible"
import type { Bible } from "json-bible/lib/Bible"
import { describe, expect, it } from "vitest"
import { containsHangul, findKoreanBook, isKoreanLanguage, getChoseong, normalizeKoreanReference } from "./koreanReference"

// 개역개정 book names (names only, no Bible text)
const KOREAN_NAMES = [
    "창세기", "출애굽기", "레위기", "민수기", "신명기", "여호수아", "사사기", "룻기", "사무엘상", "사무엘하", "열왕기상", "열왕기하", "역대상", "역대하", "에스라", "느헤미야", "에스더", "욥기", "시편", "잠언", "전도서", "아가", "이사야", "예레미야", "예레미야애가", "에스겔", "다니엘", "호세아", "요엘", "아모스", "오바댜", "요나", "미가", "나훔", "하박국", "스바냐", "학개", "스가랴", "말라기",
    "마태복음", "마가복음", "누가복음", "요한복음", "사도행전", "로마서", "고린도전서", "고린도후서", "갈라디아서", "에베소서", "빌립보서", "골로새서", "데살로니가전서", "데살로니가후서", "디모데전서", "디모데후서", "디도서", "빌레몬서", "히브리서", "야고보서", "베드로전서", "베드로후서", "요한일서", "요한이서", "요한삼서", "유다서", "요한계시록"
] // prettier-ignore

const ENGLISH_NAMES = ["Genesis", "Exodus", "Leviticus", "Numbers", "Deuteronomy", "Joshua", "Judges", "Ruth", "1 Samuel", "2 Samuel", "1 Kings", "2 Kings", "1 Chronicles", "2 Chronicles", "Ezra", "Nehemiah", "Esther", "Job", "Psalms", "Proverbs", "Ecclesiastes", "Song of Solomon", "Isaiah", "Jeremiah", "Lamentations", "Ezekiel", "Daniel", "Hosea", "Joel", "Amos", "Obadiah", "Jonah", "Micah", "Nahum", "Habakkuk", "Zephaniah", "Haggai", "Zechariah", "Malachi", "Matthew", "Mark", "Luke", "John", "Acts", "Romans", "1 Corinthians", "2 Corinthians", "Galatians", "Ephesians", "Philippians", "Colossians", "1 Thessalonians", "2 Thessalonians", "1 Timothy", "2 Timothy", "Titus", "Philemon", "Hebrews", "James", "1 Peter", "2 Peter", "1 John", "2 John", "3 John", "Jude", "Revelation"] // prettier-ignore

function createBible(names: string[]): Bible {
    return {
        name: "Test",
        metadata: {},
        books: names.map((name, i) => ({
            number: i + 1,
            name,
            chapters: Array.from({ length: 25 }, (_c, c) => ({
                number: c + 1,
                verses: Array.from({ length: 20 }, (_v, v) => ({ number: v + 1, text: `verse ${v + 1}` }))
            }))
        }))
    }
}

const koreanBooks = KOREAN_NAMES.map((name, i) => ({ number: i + 1, name }))

describe("containsHangul", () => {
    it("detects Korean input only", () => {
        expect(containsHangul("요3:16")).toBe(true)
        expect(containsHangul("ㅊㅅㄱ")).toBe(true)
        expect(containsHangul("John 3:16")).toBe(false)
        expect(containsHangul("Jean 3:16")).toBe(false)
        expect(containsHangul("ヨハネ 3:16")).toBe(false)
        expect(containsHangul("约翰福音 3:16")).toBe(false)
    })
})

describe("getChoseong", () => {
    it("returns initial consonants", () => {
        expect(getChoseong("창세기")).toBe("ㅊㅅㄱ")
        expect(getChoseong("요한복음")).toBe("ㅇㅎㅂㅇ")
    })
})

describe("findKoreanBook", () => {
    it.each([
        ["창", 1], ["출", 2], ["삿", 7], ["삼상", 9], ["삼하", 10], ["왕상", 11], ["대하", 14], ["욥", 18], ["시", 19], ["전", 21], ["아", 22], ["사", 23], ["애", 25], ["말", 39],
        ["마", 40], ["막", 41], ["눅", 42], ["요", 43], ["행", 44], ["롬", 45], ["고전", 46], ["고후", 47], ["살전", 52], ["딤후", 55], ["몬", 57], ["벧전", 60], ["요일", 62], ["요이", 63], ["요삼", 64], ["유", 65], ["계", 66]
    ] as [string, number][])("abbreviation %s => %i", (abbreviation, number) => {
        expect(findKoreanBook(abbreviation, koreanBooks)).toBe(number)
    }) // prettier-ignore

    it("finds every full name", () => {
        KOREAN_NAMES.forEach((name, i) => expect(findKoreanBook(name, koreanBooks)).toBe(i + 1))
    })

    it("finds every book by its initial consonants when unique", () => {
        KOREAN_NAMES.forEach((name, i) => {
            const choseong = getChoseong(name)
            const sameChoseong = KOREAN_NAMES.filter((other) => getChoseong(other) === choseong)
            expect(findKoreanBook(choseong, koreanBooks)).toBe(sameChoseong.length === 1 ? i + 1 : null)
        })
    })

    it("does not mix up books that only share the first letter", () => {
        // "요" is John, never Job (욥기), even though they share the same first jamo
        expect(findKoreanBook("요", koreanBooks)).toBe(43)
        expect(findKoreanBook("욥", koreanBooks)).toBe(18)
        expect(findKoreanBook("마", koreanBooks)).toBe(40)
    })

    it("accepts unique starts of names and rejects ambiguous ones", () => {
        expect(findKoreanBook("고린도전", koreanBooks)).toBe(46)
        expect(findKoreanBook("사도", koreanBooks)).toBe(44)
        expect(findKoreanBook("요한복", koreanBooks)).toBe(43)
        expect(findKoreanBook("데살로니가후", koreanBooks)).toBe(53)
    })

    it("goes to the first volume when only the shared name of two volumes is given", () => {
        expect(findKoreanBook("삼", koreanBooks)).toBe(9)
        expect(findKoreanBook("왕", koreanBooks)).toBe(11)
        expect(findKoreanBook("역", koreanBooks)).toBe(13)
        expect(findKoreanBook("대", koreanBooks)).toBe(13)
        expect(findKoreanBook("사무엘", koreanBooks)).toBe(9)
        expect(findKoreanBook("열왕기", koreanBooks)).toBe(11)
        expect(findKoreanBook("역대", koreanBooks)).toBe(13)
        expect(findKoreanBook("고린도", koreanBooks)).toBe(46)
        expect(findKoreanBook("데살로니가", koreanBooks)).toBe(52)
        expect(findKoreanBook("디모데", koreanBooks)).toBe(54)
        expect(findKoreanBook("베드로", koreanBooks)).toBe(60)
        // the second volume still works
        expect(findKoreanBook("삼하", koreanBooks)).toBe(10)
        expect(findKoreanBook("고린도후서", koreanBooks)).toBe(47)
        // "삼" must never be 3 John (요한삼서), see issue #2693
        expect(findKoreanBook("요삼", koreanBooks)).toBe(64)
    })

    it("uses alternative (Catholic / common translation) names", () => {
        expect(findKoreanBook("마태오복음서", koreanBooks)).toBe(40)
        expect(findKoreanBook("코린토1서", koreanBooks)).toBe(46)
        expect(findKoreanBook("요한묵시록", koreanBooks)).toBe(66)
    })

    it("only returns books that exist in the Bible", () => {
        const newTestament = koreanBooks.slice(39)
        expect(findKoreanBook("창", newTestament)).toBe(null)
        expect(findKoreanBook("요", newTestament)).toBe(43)
    })

    it("prefers the Bible's own book names and abbreviations", () => {
        const custom = [{ number: 43, name: "요한 복음서", abbreviation: "요한" }]
        expect(findKoreanBook("요한", custom)).toBe(43)
        expect(findKoreanBook("요한복음서", custom)).toBe(43)
    })
})

describe("normalizeKoreanReference", () => {
    const cases: [string, string][] = [
        ["요3:16", "요한복음 3:16"],
        ["요 3:16", "요한복음 3:16"],
        ["요3 : 16", "요한복음 3:16"],
        ["요한복음3:16", "요한복음 3:16"],
        ["요 3장 16절", "요한복음 3:16"],
        ["요3장16절", "요한복음 3:16"],
        ["요 3 16", "요한복음 3:16"],
        ["요3.16", "요한복음 3:16"],
        ["요３：１６", "요한복음 3:16"],
        ["고전13:4-7", "고린도전서 13:4-7"],
        ["고전 13:4~7", "고린도전서 13:4-7"],
        ["고전 13장 4-7절", "고린도전서 13:4-7"],
        ["고전 13장 4절~7절", "고린도전서 13:4-7"],
        ["창1:1", "창세기 1:1"],
        ["창 1장 1절", "창세기 1:1"],
        ["시 23편", "시편 23"],
        ["시23편 1절", "시편 23:1"],
        ["롬 8:28,31", "로마서 8:28+31"],
        ["ㅊㅅㄱ 1:1", "창세기 1:1"],
        ["ㅇㅎㅂㅇ 3:16", "요한복음 3:16"],
        ["요일 1:9", "요한일서 1:9"],
        ["계 22:20", "요한계시록 22:20"],
        ["삼 1:1", "사무엘상 1:1"],
        ["요3 1:12", "요한삼서 1:12"],
        ["요1 1:9", "요한일서 1:9"],
        ["요2 1:5", "요한이서 1:5"],
        ["고1 13:4", "고린도전서 13:4"],
        ["고2 5:17", "고린도후서 5:17"],
        ["삼2 7:12", "사무엘하 7:12"],
        ["벧1 2:9", "베드로전서 2:9"],
        ["요3 16", "요한복음 3:16"],
        ["요삼 12", "요한삼서 1:12"],
        ["유 3", "유다서 1:3"],
        ["몬 1", "빌레몬서 1"],
        ["고린도 13:4", "고린도전서 13:4"],
        ["창1:1;2:3", "창세기 1:1;2:3"],
        ["요 3", "요한복음 3"]
    ]

    it.each(cases)("%s => %s", (input, expected) => {
        expect(normalizeKoreanReference(input, koreanBooks)?.query).toBe(expected)
    })

    it("keeps the chapter separator while typing", () => {
        expect(normalizeKoreanReference("요 3장", koreanBooks)).toEqual({ value: "요 3장", query: "요한복음 3", book: 43 })
        expect(normalizeKoreanReference("요 3장1", koreanBooks)).toEqual({ value: "요한복음 3:1", query: "요한복음 3:1", book: 43 })
        expect(normalizeKoreanReference("요 3 ", koreanBooks)).toEqual({ value: "요한복음 3:", query: "요한복음 3", book: 43 })
        expect(normalizeKoreanReference("요3:", koreanBooks)?.value).toBe("요한복음 3:")
        expect(normalizeKoreanReference("고전13:4-", koreanBooks)).toEqual({ value: "고린도전서 13:4-", query: "고린도전서 13:4", book: 46 })
        expect(normalizeKoreanReference("롬8:28,", koreanBooks)).toEqual({ value: "로마서 8:28+", query: "로마서 8:28", book: 45 })
    })

    it("lets the user keep typing after the input was rewritten", () => {
        // simulate typing "요3장16절" one character at a time, with the input being replaced as FreeShow does
        let input = ""
        for (const char of ["요", "3", "장", "1", "6", "절"]) {
            input += char
            input = normalizeKoreanReference(input, koreanBooks)?.value ?? input
        }
        expect(normalizeKoreanReference(input, koreanBooks)?.query).toBe("요한복음 3:16")

        input = ""
        for (const char of ["고", "전", " ", "1", "3", ":", "4", "~", "7"]) {
            input += char
            input = normalizeKoreanReference(input, koreanBooks)?.value ?? input
        }
        expect(input).toBe("고린도전서 13:4-7")

        const typeAll = (chars: string) => {
            let value = ""
            for (const char of chars) {
                value += char
                value = normalizeKoreanReference(value, koreanBooks)?.value ?? value
            }
            return normalizeKoreanReference(value, koreanBooks)?.query
        }
        expect(typeAll("요3 1:12")).toBe("요한삼서 1:12")
        expect(typeAll("요3:16")).toBe("요한복음 3:16")
        expect(typeAll("요3 16")).toBe("요한복음 3:16")
        expect(typeAll("고1 13:4")).toBe("고린도전서 13:4")
        expect(typeAll("고전 13:4")).toBe("고린도전서 13:4")
        expect(typeAll("요한1서 1:9")).toBe("요한일서 1:9")
        expect(typeAll("요한3서 12")).toBe("요한삼서 1:12")
        expect(typeAll("코린토1서 13:4")).toBe("고린도전서 13:4")
        expect(typeAll("베드로2서 1:3")).toBe("베드로후서 1:3")
        expect(typeAll("요한1:1")).toBe("요한복음 1:1")
        expect(typeAll("요한 3:16")).toBe("요한복음 3:16")
    })

    it("completes the book name after a space", () => {
        expect(normalizeKoreanReference("요 ", koreanBooks)?.value).toBe("요한복음 ")
        expect(normalizeKoreanReference("ㅊㅅㄱ ", koreanBooks)?.value).toBe("창세기 ")
    })

    it("never changes input while a syllable may still be composed", () => {
        expect(normalizeKoreanReference("요3:16절", koreanBooks)?.value).toBe("요3:16절")
        expect(normalizeKoreanReference("요3:16절", koreanBooks)?.query).toBe("요한복음 3:16")
        expect(normalizeKoreanReference("요3:16ㅈ", koreanBooks)?.value).toBe("요3:16ㅈ")
        expect(normalizeKoreanReference("요", koreanBooks)).toBe(null)
        expect(normalizeKoreanReference("ㅊㅅㄱ", koreanBooks)).toBe(null)
        expect(normalizeKoreanReference("요한복", koreanBooks)).toBe(null)
    })

    it("is stable when run again on its own output", () => {
        cases.forEach(([input]) => {
            const first = normalizeKoreanReference(input, koreanBooks)!
            const second = normalizeKoreanReference(first.value, koreanBooks)!
            expect(second.query).toBe(first.query)
            const third = normalizeKoreanReference(second.value, koreanBooks)!
            expect(third.value).toBe(second.value)
        })
    })

    it("does nothing for other languages or unknown books", () => {
        const englishBooks = ENGLISH_NAMES.map((name, i) => ({ number: i + 1, name }))
        expect(normalizeKoreanReference("John 3:16", englishBooks)).toBe(null)
        expect(normalizeKoreanReference("1 John 1:9", englishBooks)).toBe(null)
        expect(normalizeKoreanReference("John 3:16", koreanBooks)).toBe(null)
        expect(normalizeKoreanReference("가나다 3:16", koreanBooks)).toBe(null)
        expect(normalizeKoreanReference("요3:16", null)).toBe(null)
        expect(normalizeKoreanReference("", koreanBooks)).toBe(null)
    })

    it("uses the active Bible's own book names (e.g. a Korean search in an English Bible)", () => {
        const englishBooks = ENGLISH_NAMES.map((name, i) => ({ number: i + 1, name }))
        expect(normalizeKoreanReference("요3:16", englishBooks)?.query).toBe("John 3:16")
        expect(normalizeKoreanReference("고전 13:4-7", englishBooks)?.query).toBe("1 Corinthians 13:4-7")
    })
})

// end-to-end with the json-bible reference search FreeShow uses
describe("json-bible bookSearch with Korean input", () => {
    it("fails on common Korean input without normalizing (the bug)", async () => {
        const bible = await JSONBible(createBible(KOREAN_NAMES))
        expect(bible.bookSearch("요3:16").book).not.toBe(43)
        expect(bible.bookSearch("고전 13:4").book).not.toBe(46)
        expect(bible.bookSearch("창1:1").book).not.toBe(1)
    })

    const expectations: [string, number, number, number[]][] = [
        ["요3:16", 43, 3, [16]],
        ["요 3장 16절", 43, 3, [16]],
        ["고전13:4-7", 46, 13, [4, 5, 6, 7]],
        ["창1:1", 1, 1, [1]],
        ["시 23편 1절", 19, 23, [1]],
        ["롬 8:1,3", 45, 8, [1, 3]],
        ["ㅇㅎㅂㅇ 3:16", 43, 3, [16]],
        ["요일 1:9", 62, 1, [9]],
        ["욥 1:1", 18, 1, [1]]
    ]

    it.each(expectations)("%s resolves to book %i chapter %i", async (input, book, chapter, verses) => {
        const bible = await JSONBible(createBible(KOREAN_NAMES))
        const normalized = normalizeKoreanReference(input, bible.data.books)
        const result = bible.bookSearch(normalized!.query)
        expect(result.book).toBe(book)
        expect(result.chapter).toBe(chapter)
        expect(result.verses).toEqual(verses)
    })

    it("resolves every book abbreviation + chapter in a full Korean Bible", async () => {
        const bible = await JSONBible(createBible(KOREAN_NAMES))
        KOREAN_NAMES.forEach((_, i) => {
            const book = i + 1
            const name = KOREAN_NAMES[i]
            const normalized = normalizeKoreanReference(`${name}2:5`, bible.data.books)
            const result = bible.bookSearch(normalized!.query)
            expect([book, result.book, result.chapter, result.verses]).toEqual([book, book, 2, [5]])
        })
    })
})

// the standard abbreviation list used by Korean churches (개역개정 / 공동번역 abbreviations)
const ABBREVIATION_TABLE: [string, string, string][] = [
        ["창세기", "창", "창세"],
        ["출애굽기", "출", "출애"],
        ["레위기", "레", "레위"],
        ["민수기", "민", "민수"],
        ["신명기", "신", "신명"],
        ["여호수아", "수", "여호"],
        ["사사기", "삿", "판관"],
        ["룻기", "룻", "룻"],
        ["사무엘상", "삼상", "1사무"],
        ["사무엘하", "삼하", "2사무"],
        ["열왕기상", "왕상", "1열왕"],
        ["열왕기하", "왕하", "2열왕"],
        ["역대상", "대상", "1역대"],
        ["역대하", "대하", "2역대"],
        ["에스라", "스", "에즈"],
        ["느헤미야", "느", "느헤"],
        ["에스더", "에", "에스"],
        ["욥기", "욥", "욥"],
        ["시편", "시", "시편"],
        ["잠언", "잠", "잠언"],
        ["전도서", "전", "전도"],
        ["아가", "아", "아가"],
        ["이사야", "사", "이사"],
        ["예레미야", "렘", "예레"],
        ["예레미야애가", "애", "애가"],
        ["에스겔", "겔", "에제"],
        ["다니엘", "단", "다니"],
        ["호세아", "호", "호세"],
        ["요엘", "욜", "요엘"],
        ["아모스", "암", "아모"],
        ["오바댜", "옵", "오바"],
        ["요나", "욘", "요나"],
        ["미가", "미", "미가"],
        ["나훔", "나", "나훔"],
        ["하박국", "합", "하바"],
        ["스바냐", "습", "스바"],
        ["학개", "학", "하깨"],
        ["스가랴", "슥", "즈가"],
        ["말라기", "말", "말라"],
        ["마태복음", "마", "마태"],
        ["마가복음", "막", "마르"],
        ["누가복음", "눅", "루가"],
        ["요한복음", "요", "요한"],
        ["사도행전", "행", "사도"],
        ["로마서", "롬", "로마"],
        ["고린도전서", "고전", "1고린"],
        ["고린도후서", "고후", "2고린"],
        ["갈라디아서", "갈", "갈라"],
        ["에베소서", "엡", "에페"],
        ["빌립보서", "빌", "필립"],
        ["골로새서", "골", "골로"],
        ["데살로니가전서", "살전", "1데살"],
        ["데살로니가후서", "살후", "2데살"],
        ["디모데전서", "딤전", "1디모"],
        ["디모데후서", "딤후", "2디모"],
        ["디도서", "딛", "디도"],
        ["빌레몬서", "몬", "필레"],
        ["히브리서", "히", "히브"],
        ["야고보서", "약", "야고"],
        ["베드로전서", "벧전", "1베드"],
        ["베드로후서", "벧후", "2베드"],
        ["요한1서", "요일", "1요한"],
        ["요한2서", "요이", "2요한"],
        ["요한3서", "요삼", "3요한"],
        ["유다서", "유", "유다"],
        ["요한계시록", "계", "묵시"]
] // prettier-ignore

describe("Korean abbreviation table", () => {
    it.each(ABBREVIATION_TABLE.map((row, i) => [...row, i + 1] as [string, string, string, number]))("%s: %s / %s", (_name, abbreviation, commonAbbreviation, number) => {
        expect(findKoreanBook(abbreviation, koreanBooks)).toBe(number)
        expect(normalizeKoreanReference(`${abbreviation} 1:1`, koreanBooks)?.book).toBe(number)
        expect(normalizeKoreanReference(`${commonAbbreviation} 1:1`, koreanBooks)?.book).toBe(number)
        expect(normalizeKoreanReference(`${commonAbbreviation}1:1`, koreanBooks)?.book).toBe(number)
    })

    it("numbered forms 요1 / 요2 / 요3 (요한1·2·3서) don't take over John (요한복음)", () => {
        expect(normalizeKoreanReference("요1 1:9", koreanBooks)?.query).toBe("요한일서 1:9")
        expect(normalizeKoreanReference("요2 1:5", koreanBooks)?.query).toBe("요한이서 1:5")
        expect(normalizeKoreanReference("요3 1:12", koreanBooks)?.query).toBe("요한삼서 1:12")
        expect(normalizeKoreanReference("1요한 1:9", koreanBooks)?.query).toBe("요한일서 1:9")
        expect(normalizeKoreanReference("1 요한 1:9", koreanBooks)?.query).toBe("요한일서 1:9")
        expect(normalizeKoreanReference("3요한 12", koreanBooks)?.query).toBe("요한삼서 1:12")
        // John
        expect(normalizeKoreanReference("요3:16", koreanBooks)?.query).toBe("요한복음 3:16")
        expect(normalizeKoreanReference("요3 16", koreanBooks)?.query).toBe("요한복음 3:16")
        expect(normalizeKoreanReference("요1:1", koreanBooks)?.query).toBe("요한복음 1:1")
        expect(normalizeKoreanReference("요한 3:16", koreanBooks)?.query).toBe("요한복음 3:16")
        expect(normalizeKoreanReference("요 3장 16절", koreanBooks)?.query).toBe("요한복음 3:16")
    })

    it("book names with a number inside", () => {
        expect(normalizeKoreanReference("요한1서 1:9", koreanBooks)?.query).toBe("요한일서 1:9")
        expect(normalizeKoreanReference("요한2서 1:5", koreanBooks)?.query).toBe("요한이서 1:5")
        expect(normalizeKoreanReference("요한3서 1:12", koreanBooks)?.query).toBe("요한삼서 1:12")
        expect(normalizeKoreanReference("요한3서 12", koreanBooks)?.query).toBe("요한삼서 1:12")
        expect(normalizeKoreanReference("코린토1서 13:4", koreanBooks)?.query).toBe("고린도전서 13:4")
        expect(normalizeKoreanReference("코린토2서13:4", koreanBooks)?.query).toBe("고린도후서 13:4")
        expect(normalizeKoreanReference("베드로2서 1:3", koreanBooks)?.query).toBe("베드로후서 1:3")
        expect(normalizeKoreanReference("테살로니카1서 4:16", koreanBooks)?.query).toBe("데살로니가전서 4:16")
        expect(normalizeKoreanReference("티모테오2서 3:16", koreanBooks)?.query).toBe("디모데후서 3:16")
        expect(normalizeKoreanReference("요한1서", koreanBooks)).toBe(null)
        expect(normalizeKoreanReference("요한1서 ", koreanBooks)?.value).toBe("요한일서 ")
        // John stays John
        expect(normalizeKoreanReference("요한 3:16", koreanBooks)?.query).toBe("요한복음 3:16")
        expect(normalizeKoreanReference("요3 16", koreanBooks)?.query).toBe("요한복음 3:16")
    })
})

describe("isKoreanLanguage", () => {
    it("is only true for the Korean FreeShow language", () => {
        expect(isKoreanLanguage("ko")).toBe(true)
        expect(isKoreanLanguage("ko_KR")).toBe(true)
        expect(isKoreanLanguage("ko-KR")).toBe(true)
        expect(isKoreanLanguage("en")).toBe(false)
        expect(isKoreanLanguage("ja")).toBe(false)
        expect(isKoreanLanguage("")).toBe(false)
        expect(isKoreanLanguage(null)).toBe(false)
        expect(isKoreanLanguage(undefined)).toBe(false)
    })
})
