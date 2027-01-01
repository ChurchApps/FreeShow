import { get, type Unsubscriber } from "svelte/store"
import { Main } from "../../../types/IPC/Main"
import { loadJsonBible } from "../../components/drawer/bible/scripture"
import { sendMain } from "../../IPC/main"
import { drawerTabsData, scriptures } from "../../stores"
import { getSpokenBookAliases } from "../../components/drawer/bible/bibleReferenceSearch"
import { buildBookHotwords } from "./bookHotwords"

/** The local Bibles on screen: the open tab, or every version of an open collection (e.g. Ukrainian and Russian side by side). */
export function getOpenBibleIds(): string[] {
    const id = get(drawerTabsData)?.scripture?.activeSubTab
    if (!id) return []

    const all = get(scriptures)
    const ids = all[id]?.collection?.versions?.length ? all[id].collection!.versions : [id]
    return ids.filter((versionId) => {
        const data = all[versionId]
        return !!data && !data.collection && !data.api
    })
}

export async function getBookHotwords(bibleIds: string[]): Promise<string[]> {
    if (!bibleIds.length) return []
    try {
        const bibles = await Promise.all(bibleIds.map((id) => loadJsonBible(id)))
        const names = bibles.flatMap((bible) => (bible?.data?.books || []).map((book) => book.name))
        if (!names.length) return []
        // people say the names in Russian or Ukrainian whatever the translation spells ("Галатам" with "До галатів" open)
        return buildBookHotwords([...names, ...getSpokenBookAliases()])
    } catch (err) {
        console.error("Could not read the book names for the transcription vocabulary:", err)
        return []
    }
}

/** Sends the open Bible's book names to the running engine, and again each time another Bible is opened. */
export class SttVocabulary {
    private static unsubscribers: Unsubscriber[] = []
    private static bibleKey = ""
    // the Bible list can still be loading when transcription starts: an empty result is tried again on the next change
    private static loaded = false
    private static requestId = 0

    static async current(): Promise<string[]> {
        const request = ++this.requestId
        const ids = getOpenBibleIds()
        this.bibleKey = ids.join("|")
        const hotwords = await getBookHotwords(ids)
        if (request === this.requestId) this.loaded = hotwords.length > 0
        return hotwords
    }

    static watch() {
        this.stop()
        const refresh = () => {
            const ids = getOpenBibleIds()
            const key = ids.join("|")
            if (key === this.bibleKey && (this.loaded || !key)) return
            this.bibleKey = key

            const request = ++this.requestId
            getBookHotwords(ids).then((hotwords) => {
                if (request !== this.requestId) return
                this.loaded = hotwords.length > 0
                sendMain(Main.AI_STT_HOTWORDS, { hotwords })
            })
        }
        this.unsubscribers = [drawerTabsData.subscribe(refresh), scriptures.subscribe(refresh)]
    }

    static stop() {
        this.unsubscribers.forEach((unsubscribe) => unsubscribe())
        this.unsubscribers = []
        this.requestId++
    }
}
