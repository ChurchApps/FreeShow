import { describe, expect, it } from "vitest"
import { buildBookHotwords } from "./bookHotwords"

describe("buildBookHotwords", () => {
    it("keeps the words that name the book and drops ordinals and fillers", () => {
        const words = buildBookHotwords(["От Луки", "1-е Иоанна", "Послание к Колоссянам", "1 Царств", "Михей"])
        expect(words).toContain("Луки")
        expect(words).toContain("Иоанна")
        expect(words).toContain("Колоссянам")
        expect(words).toContain("Царств")
        expect(words).not.toContain("От")
        expect(words).not.toContain("1-е")
        expect(words).not.toContain("Послание")
    })

    it("adds the forms the names are spoken in", () => {
        const words = buildBookHotwords(["Михей", "Аввакум", "Второзаконие", "Иеремия", "Исаія"])
        expect(words).toContain("Михея")
        expect(words).toContain("Аввакума")
        expect(words).toContain("Второзакония")
        expect(words).toContain("Иеремии")
        expect(words).toContain("Исаії")
    })

    it("keeps multi-word names whole and in both cases", () => {
        const words = buildBookHotwords(["Повторення Закону", "Деяния апостолов"])
        expect(words).toContain("Повторення Закону")
        expect(words).toContain("повторення закону")
        expect(words).toContain("Деяния апостолов")
        expect(words).toContain("деяния")
    })

    it("handles English names and stays bounded", () => {
        const words = buildBookHotwords(["Genesis", "1 Corinthians", "Song of Solomon", "Revelation"])
        expect(words).toContain("Genesis")
        expect(words).toContain("Corinthians")
        expect(words).toContain("Song of Solomon")
        expect(words).not.toContain("Song Solomon")
        expect(words).not.toContain("of")
        expect(buildBookHotwords(Array.from({ length: 400 }, (_, i) => `Книга${"а".repeat(i % 7)} Имя${i}`)).length).toBeLessThanOrEqual(600)
    })
})
