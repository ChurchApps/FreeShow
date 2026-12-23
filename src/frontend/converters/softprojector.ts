import { uid } from "uid"
import { ShowObj } from "../classes/Show"
import { DEFAULT_ITEM_STYLE } from "../components/edit/scripts/itemHelpers"
import { checkName, getGlobalGroup } from "../components/helpers/show"
import { activePopup, alertMessage } from "../stores"
import { translateText } from "../utils/language"
import { createCategory, setTempShows } from "./importHelpers"

// interface Songbook {
//     title: string
//     info: string
// }
interface Song {
    alignment_h: null
    alignment_v: null
    background: null
    background_name: string
    category: number
    color: null
    count: number
    date: null
    ending_color: null
    ending_font: null
    font: string
    info_color: null
    info_font: null
    music: string
    notes: string
    number: number
    song_text: string
    title: string
    tune: string
    use_background: null
    use_private: null
    words: string
}

export function convertSoftProjector(data: any) {
    activePopup.set("alert")
    alertMessage.set("popup.importing")

    const categoryId = createCategory("SoftProjector")

    const tempShows: any[] = []

    // set timeout to allow popup to open
    setTimeout(() => {
        data?.forEach(({ content }: any) => {
            if (content.Songs) content.Songs.map(convertSong)
        })

        setTempShows(tempShows)
    })

    function convertSong(song: Song) {
        const layoutID = uid()
        const show = new ShowObj(false, categoryId, layoutID)
        show.origin = "softprojector"
        show.name = checkName(song.title)

        show.meta = {
            number: song.number || "",
            title: song.title || "",
            author: song.words || "",
            composer: song.music || "",
            note: song.notes || "",
            key: song.tune || ""
        }
        if (show.meta.number !== undefined) show.quickAccess = { number: show.meta.number }

        const { slides, layout }: any = createSlides(song)

        show.slides = slides
        show.layouts = { [layoutID]: { name: translateText("example.default"), notes: "", slides: layout } }

        tempShows.push({ id: uid(), show })
    }
}

// same section titles as SoftProjector, "&" is used for additional parts of a section
const sectionTitles = /^&?(Verse|Куплет|Strophe|Verš|Chorus|Sbor|Refrain|Припев|Приспів|Refrén|Slide|Слайд|Dia|Snímek|Insert|Вставка|Einfügung|Vložka|Intro|Вступление|Einleitung|Úvod|Ending|Окончание|Закінчення|Ende|Závěr)(?!\p{L})/u

// a new section starts at a title, not at every empty line
function getSections(lyrics: string) {
    const sections: { groupName: string; lines: string[] }[] = []

    const allLines = lyrics.trim().split("\n")
    allLines.forEach((line, i) => {
        const isTitle = sectionTitles.test(line) || (!allLines[i - 1]?.trim() && !!getGlobalGroup(line))
        if (isTitle || !sections.length) sections.push({ groupName: isTitle ? line.replace("&", "") : "", lines: [] })
        if (!isTitle) sections[sections.length - 1].lines.push(line)
    })

    // remove empty lines between sections
    sections.forEach(({ lines }) => {
        while (lines.length && !lines[0].trim()) lines.shift()
        while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    })

    return sections
}

function createSlides(song: Song) {
    const lyrics = song.song_text || ""

    const slides: any = {}
    const layout: any[] = []

    if (!lyrics) return { slides, layout }

    getSections(lyrics).forEach(({ groupName, lines }) => {
        const id: string = uid()
        layout.push({ id })

        const items = [
            {
                style: DEFAULT_ITEM_STYLE,
                lines: lines.map((text: any) => ({ align: "", text: [{ style: "", value: text }] }))
            }
        ]

        slides[id] = {
            group: "",
            color: null,
            settings: {},
            notes: "",
            items
        }

        const globalGroup = getGlobalGroup(groupName)
        if (globalGroup) slides[id].globalGroup = globalGroup
        else slides[id].group = groupName.replace(/[\s\d]/g, "")
    })

    return { slides, layout }
}
