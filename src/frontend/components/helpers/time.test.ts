import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// time.ts reads the UI language from the stores; stub them with a settable store.
const h = vi.hoisted(() => {
    const makeStore = (initial: unknown) => {
        let value = initial
        return { set: (v: unknown) => (value = v), subscribe: (fn: (v: unknown) => void) => (fn(value), () => undefined) }
    }
    return { language: makeStore("en"), dictionary: makeStore({}) }
})
vi.mock("../../stores", () => ({ language: h.language, dictionary: h.dictionary }))

import { dateToString } from "./time"

describe("dateToString", () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(2026, 11, 11, 12))
    })
    afterEach(() => {
        vi.useRealTimers()
        h.language.set("en")
    })

    // dates follow the UI language, not the system locale (#4133)
    it.each([
        { language: "en", date: new Date(2026, 11, 11), short: false, expected: "Friday, December 11, 2026" },
        { language: "id_ID", date: new Date(2026, 11, 11), short: false, expected: "Jumat, 11 Desember 2026" },
        { language: "no", date: new Date(2026, 11, 11), short: false, expected: "Fredag 11. desember 2026" },
        { language: "id_ID", date: new Date(2026, 11, 11), short: true, expected: "Hari ini" },
        { language: "id_ID", date: new Date(2026, 11, 8), short: true, expected: "3 hari yang lalu" },
        { language: "id_ID", date: new Date(2025, 11, 11), short: true, expected: "11 Des 2025" },
        { language: "en", locale: "id_ID", date: new Date(2026, 11, 11), short: false, expected: "Jumat, 11 Desember 2026" }
    ])("$language $locale short=$short -> $expected", ({ language, locale, date, short, expected }) => {
        h.language.set(language)
        expect(dateToString(date, short, locale)).toBe(expected)
    })
})
