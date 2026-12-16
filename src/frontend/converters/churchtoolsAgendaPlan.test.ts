import { describe, expect, it } from "vitest"
import { buildChurchToolsAgendaSequence, filterSongsToSelectedAgenda } from "./churchtoolsAgendaPlan"

describe("buildChurchToolsAgendaSequence", () => {
    it("keeps songs between the agenda content blocks where ChurchTools placed them", () => {
        const sequence = buildChurchToolsAgendaSequence(
            [
                { type: "header", title: "Lobpreis" },
                { type: "text", title: "Begrüßung" },
                { type: "song", title: "Lied 1", song: { songId: 12 } },
                { type: "text", title: "Gebet" },
                { type: "song", title: "Lied 2", song: { songId: 34 } },
                { type: "header", title: "Predigt" },
                { type: "text", title: "Bibeltext" }
            ],
            "Gottesdienst"
        )

        expect(sequence.map((entry) => (entry.type === "song" ? `song:${entry.songId}` : entry.type === "section" ? `section:${entry.title}` : `show:${entry.name}`))).toEqual(["section:Lobpreis", "show:Lobpreis", "song:12", "show:Lobpreis (2)", "song:34", "section:Predigt", "show:Predigt"])
    })

    it("omits generic song placeholders and empty content blocks", () => {
        const sequence = buildChurchToolsAgendaSequence(
            [
                { type: "header", title: "Lobpreis" },
                { type: "text", title: "Lied" },
                { type: "text", title: "Bitte beachten: Lied folgt" },
                { type: "song", title: "Lied ohne ID" },
                { type: "header", title: "Predigt" },
                { type: "text", title: "Bibeltext" }
            ],
            "Gottesdienst"
        )

        expect(sequence.map((entry) => entry.type)).toEqual(["section", "section", "agenda"])
        expect(sequence.at(-1)).toMatchObject({ type: "agenda", name: "Predigt" })
    })

    it("does not append an agenda song that was explicitly excluded", () => {
        const agenda = [
            { type: "song", title: "Song A", song: { songId: 12 } },
            { type: "song", title: "Song B", song: { songId: 34 } },
            { type: "text", title: "Song C" }
        ]
        const selected = [agenda[1], agenda[2]]
        const songs = [12, 34, 56].map((id) => ({ churchToolsSong: { id } }))

        expect(filterSongsToSelectedAgenda(songs, agenda, selected).map((song) => song.churchToolsSong?.id)).toEqual([34, 56])
    })

    it("keeps a repeated song when at least one agenda occurrence remains selected", () => {
        const first = { type: "song", title: "Song A", song: { songId: 12 } }
        const second = { type: "song", title: "Song A again", song: { songId: 12 } }

        expect(filterSongsToSelectedAgenda([{ churchToolsSong: { id: 12 } }], [first, second], [second])).toHaveLength(1)
    })

    it("gives repeated sections distinct names while preserving section order", () => {
        const sequence = buildChurchToolsAgendaSequence(
            [
                { type: "header", title: "Gebet" },
                { type: "text", title: "Erstes Gebet" },
                { type: "header", title: "Gebet" },
                { type: "text", title: "Zweites Gebet" }
            ],
            "Gottesdienst"
        )

        expect(sequence.filter((entry) => entry.type === "agenda").map((entry) => entry.name)).toEqual(["Gebet", "Gebet (2)"])
        expect(sequence.filter((entry) => entry.type === "section").map((entry) => entry.sectionIndex)).toEqual([0, 1])
    })
})
