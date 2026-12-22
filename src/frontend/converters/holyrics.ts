import { uid } from "uid"
import { ShowObj } from "../classes/Show"
import { DEFAULT_ITEM_STYLE } from "../components/edit/scripts/itemHelpers"
import { checkName, initializeMetadata } from "../components/helpers/show"
import { activePopup, alertMessage } from "../stores"
import { translateText } from "../utils/language"
import { createCategory, setTempShows } from "./importHelpers"

interface HolyricsParagraph {
    number?: number
    description?: string
    text?: string
    text_with_comment?: string | null
    translations?: any
}

interface HolyricsSong {
    id?: number
    title?: string
    artist?: string
    author?: string
    note?: string
    copyright?: string
    language?: string
    key?: string
    bpm?: number
    time_sig?: string
    order?: string
    lyrics?: {
        full_text?: string
        full_text_with_comment?: string | null
        paragraphs?: HolyricsParagraph[]
    }
}

function createSlides(song: HolyricsSong) {
    const slides: Record<string, any> = {}
    const layout: { id: string }[] = []

    const paragraphs = song.lyrics?.paragraphs?.length
        ? song.lyrics.paragraphs
        : (song.lyrics?.full_text || "")
              .split(/\r?\n\s*\r?\n/)
              .filter((text) => text.trim())
              .map((text, index) => ({ number: index + 1, description: "", text }))

    for (const paragraph of paragraphs) {
        const text = paragraph.text?.trim()
        if (!text) continue

        const lines = text
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)

        if (!lines.length) continue

        const id = uid()
        layout.push({ id })

        slides[id] = {
            group: paragraph.description?.trim() || "",
            color: null,
            settings: {},
            notes: "",
            items: [
                {
                    style: DEFAULT_ITEM_STYLE,
                    lines: lines.map((line) => ({ align: "", text: [{ style: "", value: line }] }))
                }
            ]
        }
    }

    return { slides, layout }
}

export function convertHolyrics(data: any) {
    activePopup.set("alert")
    alertMessage.set("popup.importing")

    setTimeout(() => {
        const categoryId = createCategory("Holyrics")
        const tempShows: { id: string; show: ShowObj }[] = []

        data?.forEach(({ content, name }: any) => {
            if (!content) {
                console.error("File missing content!")
                return
            }

            let parsed: any = content
            if (typeof content === "string") {
                try {
                    parsed = JSON.parse(content.replace(/^\uFEFF/, ""))
                } catch (err) {
                    console.error("Error parsing Holyrics JSON:", err)
                    return
                }
            }

            const songs: HolyricsSong[] = Array.isArray(parsed) ? parsed : [parsed]

            for (const song of songs) {
                if (!song || typeof song !== "object") continue

                const layoutID = uid()
                const show = new ShowObj(false, categoryId, layoutID)
                show.origin = "holyrics"

                const title = song.title?.trim() || name || "Untitled"
                show.name = checkName(title)

                const { slides, layout } = createSlides(song)

                show.meta = initializeMetadata({
                    title,
                    artist: song.artist?.trim() || "",
                    author: song.author?.trim() || "",
                    copyright: song.copyright?.trim() || "",
                    key: song.key?.trim() || ""
                })
                show.slides = slides
                show.layouts = {
                    [layoutID]: {
                        name: translateText("example.default"),
                        notes: song.note?.trim() || "",
                        slides: layout
                    }
                }

                tempShows.push({ id: uid(), show })
            }
        })

        setTempShows(tempShows)
    }, 10)
}
