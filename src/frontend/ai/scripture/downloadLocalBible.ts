import { ApiBible as JsonBibleApi } from "json-bible/lib/api"
import type { CustomBibleListContent } from "json-bible/lib/api/ApiBible"
import type { Bible } from "json-bible/lib/Bible"
import { uid } from "uid"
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

// Downloads a complete translation from the same API.Bible/ChurchApps content source already used
// for on-demand browsing, then stores it as a local (non-API) scripture so it can be used for
// auto-detection offline. Takes a book-by-book, chapter-by-chapter pass (the content API has no
// bulk "whole bible" endpoint), reusing the same json-bible client as regular API-bible browsing.
export async function downloadBibleToLocal(bible: CustomBibleListContent, onProgress?: (progress: DownloadBibleProgress) => void): Promise<string> {
    const customKey = await getCustomApiBibleKey()
    const key = getKey("bibleapi")
    const instance = await JsonBibleApi(customKey || key, bible.sourceKey, customKey ? "" : SCRIPTURE_API_URL)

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

    const id = uid()
    const fullBible: Bible = {
        name: bible.name,
        abbreviation: bible.abbreviation,
        metadata: { ...instance.getMetadata(), copyright: bible.copyright },
        books: fullBooks
    }

    scripturesCache.update((cache) => ({ ...cache, [id]: fullBible }))
    scriptures.update((all) => ({
        ...all,
        [id]: {
            name: bible.name,
            metadata: { copyright: bible.copyright },
            attributionRequired: bible.attributionRequired,
            attributionString: bible.attributionString
        }
    }))

    return id
}
