import { ApiBible as JsonBibleApi } from "json-bible/lib/api"
import type { Bible } from "json-bible/lib/Bible"
import { get } from "svelte/store"
import { getCustomApiBibleKey, SCRIPTURE_API_URL } from "../../components/drawer/bible/scripture"
import { scriptures, scripturesCache } from "../../stores"
import { getKey } from "../../values/keys"

export interface DownloadBibleProgress {
    completedBooks: number
    totalBooks: number
}

// fetches chapters a few at a time per book rather than all-at-once, so one slow/failed
// chapter request doesn't hold up the whole book, but we still don't hammer the API
const CHAPTER_CONCURRENCY = 6
const BOOK_CONCURRENCY = 3

async function runPool<T>(limit: number, items: T[], run: (item: T) => Promise<void>) {
    let index = 0
    async function worker() {
        while (index < items.length) {
            const item = items[index++]
            await run(item)
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

// Fetches the complete text of an existing API-backed scripture (added the normal way, through
// FreeShow's own "Import scripture" popup) and upgrades that same entry to a local one, in place -
// same store id, same name/metadata, just no longer `api: true`. This is the same content source
// already used for on-demand API-bible browsing; the only thing this adds is walking every book and
// chapter once instead of one at a time as the operator happens to browse to them, so the result can
// be used for auto-detection (which needs the complete text available locally) and reused offline
// afterwards. Persistence is free - FreeShow's existing scripture backup/save path already writes
// anything in scripturesCache out to disk, the same way an imported Bible is stored.
export async function downloadBibleContentToLocal(scriptureId: string, onProgress?: (progress: DownloadBibleProgress) => void): Promise<void> {
    const entry = get(scriptures)[scriptureId]
    if (!entry?.api || !entry.id) throw new Error("Not a downloadable API scripture")

    const customKey = await getCustomApiBibleKey()
    const key = getKey("bibleapi")
    const instance = await JsonBibleApi(customKey || key, entry.id, customKey ? "" : SCRIPTURE_API_URL)

    const booksData = instance.getBooksData()
    const fullBooks: Bible["books"] = []
    let completedBooks = 0
    onProgress?.({ completedBooks, totalBooks: booksData.length })

    await runPool(BOOK_CONCURRENCY, booksData, async (bookMeta) => {
        const bookResult = await instance.getBook(bookMeta.number)
        const chapterNumbers = bookResult.data.chapters.map((chapter) => chapter.number)

        await runPool(CHAPTER_CONCURRENCY, chapterNumbers, async (chapterNumber) => {
            await bookResult.getChapter(chapterNumber)
        })

        fullBooks.push(bookResult.data)
        completedBooks++
        onProgress?.({ completedBooks, totalBooks: booksData.length })
    })

    fullBooks.sort((a, b) => a.number - b.number)

    const fullBible: Bible = {
        name: entry.name,
        metadata: { ...instance.getMetadata(), ...entry.metadata },
        books: fullBooks
    }

    scripturesCache.update((cache) => ({ ...cache, [scriptureId]: fullBible }))
    scriptures.update((all) => ({ ...all, [scriptureId]: { ...all[scriptureId], api: false } }))
}
