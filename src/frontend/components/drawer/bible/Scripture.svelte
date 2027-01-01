<script lang="ts">
    import JSONBible from "json-bible"
    import { ApiBible } from "json-bible/lib/api"
    import type { Verse } from "json-bible/lib/Bible"
    import type { VerseReference } from "json-bible/lib/reference"
    import { onMount } from "svelte"
    import { defaultBibleBookNames } from "../../../converters/bebliaBible"
    import { activeEdit, activeScripture, activeTriggerFunction, customScriptureBooks, notFound, openScripture, outLocked, outputs, resized, scriptureHistory, scriptureMode, scriptures, scriptureSettings, selected } from "../../../stores"
    import { escapeRegExp, wait } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { getNormalizedKey } from "../../../utils/shortcuts"
    import { clone } from "../../helpers/array"
    import { brightenDarkColor, fadeColor } from "../../helpers/color"
    import { setDrawerTabData } from "../../helpers/historyHelpers"
    import Icon from "../../helpers/Icon.svelte"
    import T from "../../helpers/T.svelte"
    import FloatingInputs from "../../input/FloatingInputs.svelte"
    import InputRow from "../../input/InputRow.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../../inputs/MaterialCheckbox.svelte"
    import MaterialNumberInput from "../../inputs/MaterialNumberInput.svelte"
    import TextInput from "../../inputs/TextInput.svelte"
    import Loader from "../../main/Loader.svelte"
    import Center from "../../system/Center.svelte"
    import { buildReferenceText, parseChapterAndVerses, smartReferenceSearch, type SearchableBook } from "./bibleReferenceSearch"
    import { createScriptureShow, formatBibleText, getShortBibleName, getVerseIdParts, getVersePartLetter, joinRange, loadJsonBible, moveSelection, outputIsScripture, playScripture, sanitizeVerseText, scriptureRangeSelect, sortScriptureSelection, splitText, swapPreviewBible } from "./scripture"

    export let active: string | null
    export let searchValue: string

    $: activeScriptureId = active || ""
    $: activeScriptures = [activeScriptureId]
    $: if ($scriptures[activeScriptureId]?.collection?.versions) activeScriptures = $scriptures[activeScriptureId].collection.versions

    $: previewBibleIndex = $scriptures[activeScriptureId]?.collection?.previewIndex || 0
    $: previewBibleId = activeScriptures[previewBibleIndex] || activeScriptures[0]
    $: previewBibleData = clone($scriptures[previewBibleId] || null)

    $: isApi = !!previewBibleData?.api
    $: isCollection = activeScriptures.length > 1

    // custom data
    $: if (previewBibleData?.copyright) previewBibleData.metadata = { ...(previewBibleData.metadata || {}), copyright: previewBibleData.copyright }
    $: if (previewBibleData?.customName) previewBibleData.name = previewBibleData.customName

    // auto load scriptures when changed
    // timeout is to load drawer tab "instantly", before loading scripture
    $: setTimeout(() => loadScripture(previewBibleId), 10)

    // Load all scriptures in collection for multi-version display
    $: if (isCollection) {
        activeScriptures.forEach((id) => {
            if (id && !data[id]) {
                loadScriptureForCollection(id)
            }
        })
    }

    async function loadScriptureForCollection(id: string) {
        if (!id || data[id]) return
        try {
            const jsonBible = await loadJsonBible(id)
            if (!jsonBible) return

            data[id] = { bibleData: jsonBible }
            data = data // trigger reactivity
        } catch (err) {
            console.error("Error loading collection scripture:", id, err)
        }
    }

    // Track what book/chapter each scripture's data is loaded for
    let collectionLoadedFor: { [scriptureId: string]: { book: number | string | null; chapter: number | string | null } } = {}

    // Reset tracking when the active scripture/collection changes
    $: if (activeScriptureId) collectionLoadedFor = {}

    // Load book/chapter data for all collection scriptures when navigating
    async function loadCollectionBookChapter(targetBook: number | string, targetChapter: number | string) {
        if (!isCollection) return

        for (const scriptureId of activeScriptures) {
            if (scriptureId === previewBibleId) continue
            const scriptureData = data[scriptureId]
            if (!scriptureData?.bibleData) continue

            const currentLoaded = collectionLoadedFor[scriptureId]
            const bookNeedsReload = !scriptureData.bookData || currentLoaded?.book !== targetBook
            const chapterNeedsReload = !scriptureData.chapterData || currentLoaded?.chapter !== targetChapter || bookNeedsReload

            try {
                // Load book if needed (book changed or not loaded)
                if (bookNeedsReload) {
                    scriptureData.bookData = await scriptureData.bibleData.getBook(targetBook)
                    // Clear chapter data when book changes since it's for the old book
                    delete scriptureData.chapterData
                }
                // Load chapter if needed (chapter changed or not loaded)
                if (chapterNeedsReload && scriptureData.bookData) {
                    scriptureData.chapterData = await scriptureData.bookData.getChapter(Number(targetChapter))
                }

                // Update tracking for this scripture
                collectionLoadedFor[scriptureId] = { book: targetBook, chapter: targetChapter }

                data = data // trigger reactivity
            } catch (err) {
                console.error("Error loading collection book/chapter:", scriptureId, err)
            }
        }
    }

    // Trigger loading book/chapter for all collection scriptures when reference changes
    $: if (isCollection && activeReference.book && activeReference.chapters.length) {
        loadCollectionBookChapter(activeReference.book, activeReference.chapters[0])
    }

    const GOLDEN_ANGLE = 137.508
    const BASE_HUE = 330
    function getVersionColor(index: number): string {
        const hue = (BASE_HUE + index * GOLDEN_ANGLE) % 360
        return `hsl(${hue}, 75%, 65%)`
    }
    function getVersionBgColor(index: number): string {
        const hue = (BASE_HUE + index * GOLDEN_ANGLE) % 360
        return `hsla(${hue}, 70%, 50%, 0.12)`
    }

    // Get verses for all scriptures in a collection
    function getCollectionVerses(verseId: string | number, _updater: any): { id: string; name: string; text: string; isSplit: boolean; repeated: boolean }[] {
        if (!isCollection) return []

        const { id, subverse } = getVerseIdParts(verseId)
        const isSplit = subverse > 0

        return activeScriptures
            .map((scriptureId) => {
                const scriptureData = data[scriptureId]
                const scriptureMeta = $scriptures[scriptureId]
                const name = scriptureMeta?.customName || scriptureMeta?.name || scriptureId

                const offset = getOffset(scriptureId)
                const currentId = id + offset

                if (!scriptureData?.chapterData || (offset && (currentId < 1 || currentId > scriptureData.chapterData.data.verses.length))) {
                    return { id: scriptureId, name, text: "", isSplit: false, repeated: false }
                }

                try {
                    const verse = scriptureData.chapterData.getVerse(currentId)
                    const fullText = sanitizeVerseText(verse.getHTML() || verse?.data?.text || "")

                    if (isSplit && fullText) {
                        const splitParts = splitText(fullText, splitChars, splitTolerance)
                        const part = splitParts[subverse - 1] || splitParts[splitParts.length - 1] || fullText
                        return { id: scriptureId, name, text: part, isSplit: true, repeated: subverse > splitParts.length }
                    }

                    return { id: scriptureId, name, text: fullText, isSplit: false, repeated: false }
                } catch {
                    return { id: scriptureId, name, text: "", isSplit: false, repeated: false }
                }
            })
            .filter((v) => v.text)
    }

    $: isActiveInOutput = outputIsScripture($outputs)

    type Reference = {
        book: number | string | null
        chapters: (number | string)[] // can have multiple chapters open
        verses: (number | string)[][] // can have multiple verses open per chapter
    }

    let activeReference: Reference = {
        book: $activeScripture.reference?.book || null,
        chapters: $activeScripture.reference?.chapters || [],
        verses: $activeScripture.reference?.verses || []
    }

    type BibleReturn = Awaited<ReturnType<typeof JSONBible>> | Awaited<ReturnType<typeof ApiBible>>
    type TBook = Awaited<ReturnType<BibleReturn["getBook"]>>
    type TChapter = Awaited<ReturnType<TBook["getChapter"]>>
    type TVerse = ReturnType<TChapter["getVerses"]>
    type Data = {
        bibleData?: BibleReturn
        bookData?: TBook
        chapterData?: TChapter
        verseData?: TVerse
    }

    let data: { [key: string]: Data } = {}

    $: currentBibleData = data[previewBibleId] || null
    $: currentBible = currentBibleData?.bibleData?.data || null
    $: books = currentBible?.books || null
    $: chapters = currentBibleData?.bookData?.data?.chapters?.filter((chapter) => chapter?.number != null) || null
    // $: verses = currentBibleData?.chapterData?.data?.verses || null
    $: verses = currentBibleData?.chapterData?.data?.verses?.map((a) => ({ ...a, text: currentBibleData?.chapterData?.getVerse(a.number).getHTML() || "" })) || null

    // category color / abbreviation data
    $: booksData = currentBibleData?.bibleData?.getBooksData() || []

    // every name this translation uses for a book, for the smart reference search
    // (json-bible fills in abbreviations from latin letters only, so very short ones are skipped)
    $: searchableBooks = getSearchableBooks(books, $customScriptureBooks[previewBibleId])
    function getSearchableBooks(bookList: typeof books, customNames: string[] | undefined): SearchableBook[] {
        if (!bookList?.length) return []
        return bookList.map((book, i) => ({
            number: Number(book.number),
            names: [book.name, getUsableAbbreviation((book as any).abbreviation), (book as any).customName, customNames?.[i]]
        }))
    }
    function getUsableAbbreviation(abbreviation: string | undefined) {
        return abbreviation && /\p{L}{2,}/u.test(abbreviation) ? abbreviation : ""
    }

    // Check if any translation in collection supports splitting for verses
    function checkCollectionSplitSupport(): { [verseNumber: number]: number } {
        if (!isCollection || !splitEnabled || !verses?.length) return {}

        const splitCounts: { [verseNumber: number]: number } = {}

        activeScriptures.forEach((scriptureId) => {
            const chapterData = data[scriptureId]?.chapterData
            if (!chapterData) return

            verses.forEach((verse) => {
                try {
                    const fullText = sanitizeVerseText(chapterData.getVerse(verse.number).getHTML() || "")
                    if (!fullText) return

                    const splitParts = splitText(fullText, splitChars, splitTolerance)
                    if (splitParts.length > 1) {
                        splitCounts[verse.number] = Math.max(splitCounts[verse.number] || 0, splitParts.length)
                    }
                } catch {}
            })
        })

        return splitCounts
    }

    // Extract values to ensure proper reactivity
    $: splitChars = Number($scriptureSettings.longVersesChars || 100)
    $: splitTolerance = Number($scriptureSettings.longVersesTolerance || 0)
    $: splitEnabled = $scriptureSettings.splitLongVerses

    let collectionSplitCounts: { [verseNumber: number]: number } = {}
    $: collectionSplitCounts = isCollection && splitEnabled && data && verses ? checkCollectionSplitSupport() : {}

    let splittedVerses: (Verse & { id: string })[] = []
    $: splittedVerses = updateSplitted(verses, $scriptureSettings, collectionSplitCounts)
    // Changing chapter selects verse 1 as a plain number. That plays every split part on one slide.
    // Keep just the first part, for a single Bible and for a collection.
    $: if (splitEnabled) focusFirstSplitPart(splittedVerses, activeReference.verses)

    let apiError = false

    async function loadScripture(id: string) {
        apiError = false

        if (!id) return
        if (data[id]) {
            openBook()
            return
        }

        try {
            const jsonBible = await loadJsonBible(id)
            if (!jsonBible) return

            data[id] = { bibleData: jsonBible }
        } catch (err) {
            console.error(err)
            if (isApi) apiError = true
            return
        }

        openBook()
    }

    // WIP similar to getSplittedVerses in scripture.ts
    function updateSplitted(verses: Verse[] | null, _updater: any, collectionSplitCounts: { [verseNumber: number]: number } = {}) {
        if (!verses) return []
        if (!$scriptureSettings.splitLongVerses) return verses.map((verse) => ({ ...verse, id: (verse.number || "").toString() + (verse.endNumber ? "-" + verse.endNumber : "") }))

        const newVerses: (Verse & { id: string })[] = []
        verses.forEach((verse) => {
            const sanitizedVerse = sanitizeVerseText(verse.text)
            const newVerseStrings = splitText(sanitizedVerse, splitChars, splitTolerance)
            const end = verse.endNumber ? `-${verse.endNumber}` : ""
            // Only line this Bible up with the others while Show all is on. Otherwise extra rows repeat the last sentence.
            const alignWithCollection = isCollection && $scriptureSettings.showAllVersions
            const numParts = Math.max(newVerseStrings.length, alignWithCollection ? collectionSplitCounts[verse.number] || 0 : 0)

            if (numParts > 1) {
                for (let i = 0; i < numParts; i++) {
                    const text = newVerseStrings[i] || (i === 0 ? verse.text : "")
                    newVerses.push({ ...verse, id: `${verse.number}_${i + 1}${end}`, text })
                }
            } else {
                newVerses.push({ ...verse, id: `${verse.number}${end}`, text: newVerseStrings[0] || verse.text })
            }
        })

        return newVerses
    }

    function buildVerseLabel(id: number, subverse: number, endNumber: number, showSuffix: boolean) {
        const baseVisible = !subverse || subverse === 1 || showSuffix
        const base = baseVisible ? `${id}${endNumber ? "-" + endNumber : ""}` : ""
        const suffix = showSuffix && subverse ? getVersePartLetter(subverse) : ""
        return { base, suffix }
    }

    function toggleChapter(e: any, id: string) {
        if (e.ctrlKey || e.metaKey) {
            if (activeReference.chapters?.find((cid) => cid?.toString() === id)) {
                // remove chapter
                const newChapters = activeReference.chapters.filter((cid) => cid.toString() !== id)
                const newVerses = activeReference.verses.filter((_, i) => i < newChapters.length)
                openChapter(newChapters, newVerses)
            } else {
                // add chapter
                openChapter([...activeReference.chapters, id], [...activeReference.verses, []])
            }
        } else openChapter([id])
    }

    let navigationId = 0

    let pendingBookId: string | null = null
    let pendingBookPromise: any | null = null

    let pendingChapterId: string | null = null
    let pendingChapterPromise: any | null = null

    async function openBook(bookNumber?: number | string, chapterNumbers?: (number | string)[], verseNumbers?: (number | string)[][], navId?: number): Promise<boolean> {
        const currentNavId = navId ?? ++navigationId

        const targetBookNumber = bookNumber ?? activeReference.book ?? 1

        const currentData = data[previewBibleId]?.bibleData
        if (!currentData) return false

        // remove current data so loading shows again
        delete data[previewBibleId].bookData
        delete data[previewBibleId].chapterData
        delete data[previewBibleId].verseData
        data = data

        // load new data
        const bookId = `${previewBibleId}_${targetBookNumber}`
        try {
            if (pendingBookId !== bookId) {
                pendingBookId = bookId
                pendingBookPromise = currentData.getBook(targetBookNumber)
            }
            data[previewBibleId].bookData = await pendingBookPromise
        } catch (err) {
            console.error(err)
            return false
        }

        if (currentNavId !== navigationId) return false

        // reset chapter and verse when changing book
        if (bookNumber && !chapterNumbers) activeReference.chapters = []
        if (bookNumber && !verseNumbers) activeReference.verses = []
        activeReference.book = targetBookNumber

        return await openChapter(chapterNumbers, verseNumbers, currentNavId)
    }

    async function openChapter(chapterNumbers?: (number | string)[], verseNumbers?: (number | string)[][], navId?: number): Promise<boolean> {
        const currentNavId = navId ?? ++navigationId
        const targetChapterNumbers = chapterNumbers?.length ? chapterNumbers : activeReference.chapters?.length ? activeReference.chapters : [1]
        const currentData = data[previewBibleId]?.bookData
        if (!currentData) return false

        // remove current data so loading shows again
        delete data[previewBibleId].chapterData
        delete data[previewBibleId].verseData
        data = data

        // load new data
        // NOTE: if chapter is not a number it does not work
        const chapterNumber = Number(targetChapterNumbers[targetChapterNumbers.length - 1])

        const chapterId = `${previewBibleId}_${activeReference.book}_${chapterNumber}`
        try {
            if (pendingChapterId !== chapterId) {
                pendingChapterId = chapterId
                pendingChapterPromise = currentData.getChapter(chapterNumber)
            }
            data[previewBibleId].chapterData = await pendingChapterPromise
        } catch (err) {
            console.error(err)
            return false
        }

        if (currentNavId !== navigationId) return false

        // reset verse when changing chapter
        if (chapterNumbers && !verseNumbers) activeReference.verses = []
        activeReference.chapters = targetChapterNumbers

        openVerse(verseNumbers)
        return true
    }

    let playWhenLoaded = false
    async function openVerse(verseNumbers?: (number | string)[][]) {
        verseNumbers = verseNumbers?.length ? verseNumbers : activeReference.verses.length ? activeReference.verses : [[1]]
        activeReference.verses = verseNumbers

        const currentData = data[previewBibleId]?.chapterData
        if (!currentData) return

        // load new data
        try {
            data[previewBibleId].verseData = currentData.getVerses(verseNumbers.map(Number))
        } catch {
            // failed to load
            return
        }

        // newToast(translateText("toast.verse_undefined").replace("{}", verse))

        if (activeReference.verses[0]?.length && activeReference.book !== null) {
            activeScripture.set({
                id: previewBibleId,
                reference: {
                    book: activeReference.book,
                    chapters: activeReference.chapters,
                    verses: activeReference.verses
                }
            })
        }

        if (playWhenLoaded) setTimeout(playScripture)
        playWhenLoaded = false
    }

    // update active reference
    $: if (activeReference.verses[0]?.length && activeReference.book !== null) {
        activeScripture.set({
            id: previewBibleId,
            reference: {
                book: activeReference.book,
                chapters: activeReference.chapters,
                verses: activeReference.verses
            }
        })
    }

    // WIP move this?
    // select book & chapter when opening bible show reference
    $: if ($openScripture) setTimeout(openReference, 200)
    function openReference() {
        if ($openScripture?.book === undefined) {
            openScripture.set(null)
            return
        }

        resetContentSearch()

        if ($openScripture.play) playWhenLoaded = true

        let verses = $openScripture.verses
        if (!Array.isArray(verses)) verses = [[1]]
        if (!Array.isArray(verses[0])) verses = [verses]

        openBook(Number($openScripture.book), [$openScripture.chapter], verses)

        openScripture.set(null)
    }

    /// HISTORY ///

    let historyOpened = false
    $: currentHistory = clone($scriptureHistory).reverse()
    $: sameHistoryVersions = currentHistory.map((a) => a.version).every((v, _i, arr) => v === arr[0])

    function openHistoryEntry(item) {
        let targetTabId = item.tabId
        if (!$scriptures[targetTabId]) targetTabId = item.id
        if (!$scriptures[targetTabId]) return // tab no longer exists

        const isOpen = targetTabId === activeScriptureId
        // if (isOpen) {
        //     openBook(item.book, [item.chapter], [item.verse])
        //     playWhenLoaded = true
        //     return
        // }

        // switch the drawer tab
        if (!isOpen) setDrawerTabData("scripture", targetTabId)

        // navigate (once loaded)
        openScripture.set({ book: item.book, chapter: item.chapter, verses: item.verse, play: true })
    }

    /// AUTOSCROLL ///

    let booksScrollElem: HTMLElement | undefined
    let chaptersScrollElem: HTMLElement | undefined
    let versesScrollElem: HTMLElement | undefined
    $: if (activeScriptureId && activeReference.book) setTimeout(() => scrollToActive(booksScrollElem))
    $: if (suggestedBooks.length) setTimeout(() => scrollToActive(booksScrollElem, ".bestSuggestion"))
    $: if (activeScriptureId && activeReference.chapters.length) setTimeout(() => scrollToActive(chaptersScrollElem))
    $: if (activeScriptureId && activeReference.verses[0]?.length) setTimeout(() => scrollToActive(versesScrollElem))
    function scrollToActive(scrollElem, selector = ".isActive") {
        if (!scrollElem || isSelected) return

        let selectedElemTop = scrollElem.querySelector(selector)?.offsetTop || 0

        // don't scroll if elem is in view
        let visibleElemPos = selectedElemTop - scrollElem.scrollTop
        if (visibleElemPos > 0 && visibleElemPos < scrollElem.offsetHeight) return

        scrollElem.scrollTo(0, Math.max(0, selectedElemTop - 70))
    }

    /// SELECTION ///

    onMount(() => selected.set({ id: "scripture", data: [] }))

    let previousSelection: (number | string)[] = []
    let isSelected = false
    let selectedTimeout: NodeJS.Timeout | null = null
    function updateVersesSelection(e: any, verseNumber: string, isClick: boolean = false) {
        const selectedVerses = clone(activeReference.verses)

        if (isClick) {
            if (previousSelection?.find((a) => a.toString() === verseNumber)) {
                return [[verseNumber]]
            }
            return selectedVerses
        }

        previousSelection = clone(selectedVerses[selectedVerses.length - 1]) || []

        isSelected = true
        if (selectedTimeout) clearTimeout(selectedTimeout)
        selectedTimeout = setTimeout(() => (isSelected = false), 100)

        const keys = e.ctrlKey || e.metaKey || e.shiftKey
        const clicked = verseNumber.toString()
        const current = selectedVerses[selectedVerses.length - 1] || []
        const isSelectedVerse = current.some((a) => a?.toString() === clicked || (!clicked.includes("_") && a?.toString() === getVerseId(clicked).toString()))
        if (keys || !isSelectedVerse) {
            selectedVerses[selectedVerses.length - 1] = scriptureRangeSelect(e, selectedVerses[selectedVerses.length - 1], verseNumber, splittedVerses)

            // Remove plain verse IDs if split versions exist (e.g., remove "1" if "1_1", "1_2" are present)
            const currentSelection = selectedVerses[selectedVerses.length - 1]
            const splitVerseIds = currentSelection.filter((id) => id.toString().includes("_"))
            if (splitVerseIds.length > 0) {
                const baseIdsToRemove = new Set(splitVerseIds.map((id) => id.toString().split("_")[0]))
                selectedVerses[selectedVerses.length - 1] = currentSelection.filter((id) => {
                    const idStr = id.toString()
                    return idStr.includes("_") || !baseIdsToRemove.has(idStr)
                })
            }

            // deselecting a verse
            if (!selectedVerses[selectedVerses.length - 1]?.find((id) => id.toString() === verseNumber)) {
                previousSelection = clone(selectedVerses[selectedVerses.length - 1]) || []
            }
        }

        // drop action (create slide/show from drag&drop)
        selected.set({ id: "scripture", data: [] })

        return selectedVerses

        function getVerseId(verseRef: number | string) {
            if (!verseRef) return 1
            return Number(verseRef.toString().split("_")[0])
        }
    }

    function focusFirstSplitPart(parts: { id: string }[], selectedChapters: (number | string)[][]) {
        const selected = selectedChapters?.[selectedChapters.length - 1]
        if (!parts?.length || selected?.length !== 1 || String(selected[0]).includes("_")) return

        const base = getVerseIdParts(selected[0]).id
        const firstPart = parts.find((part) => getVerseIdParts(part.id).id === base && getVerseIdParts(part.id).subverse === 1)
        if (!firstPart) return

        const next = selectedChapters.map((chapter, index) => (index === selectedChapters.length - 1 ? [firstPart.id] : chapter))
        openVerse(next)
        if (isActiveInOutput) setTimeout(playScripture)
    }

    $: if ($activeTriggerFunction === "scripture_selectAll") selectAllVerses()
    function selectAllVerses() {
        if (!splittedVerses) return

        openVerse([splittedVerses.map((a) => a.id)])

        // update
        setTimeout(() => (activeReference = activeReference))
    }

    /// SEARCH ///

    $: if (searchValue.length) referenceSearch()
    $: if (!searchValue) resetSuggestions()

    // books that look most like the typed book name (highlighted in the books list)
    let suggestedBooks: string[] = []
    let lastSearchValue = ""
    function resetSuggestions() {
        suggestedBooks = []
        lastSearchValue = ""
    }

    // Find the book even with typos, abbreviations in other languages (uk/ru/en), wrong keyboard layout etc.
    // text: the search text rewritten with this translation's book name, for the regular search
    // direct: the reference to open directly, when the regular search can't read this book name (e.g. "1-е Иоанна")
    type SmartSearch = { text?: string; direct?: { book: number; chapter: number; verses: number[] } }
    function getSmartSearch(value: string): SmartSearch {
        const isDeleting = value.length < lastSearchValue.length
        lastSearchValue = value

        const result = smartReferenceSearch(value, searchableBooks)
        suggestedBooks = result.book ? [] : result.matches.map((a) => a.number.toString())
        if (!result.book) return {}

        const book = books?.find((a) => Number(a.number) === result.book)
        if (!book?.name) return {}

        const newValue = buildReferenceText(book.name, result.tail, value)
        const canRead = (text: string) => Number(currentBibleData?.bibleData?.bookSearch(text.split(";")[0])?.book) === result.book

        let text: string | undefined = undefined
        if (!isDeleting && newValue !== value) {
            text = newValue
            lastSearchValue = newValue
        }

        if (canRead(text || value)) return { text }

        const reference = parseChapterAndVerses(result.tail)
        return { text, direct: { book: result.book, chapter: reference?.chapter || 0, verses: reference?.verses || [] } }
    }

    async function openSmartReference({ book, chapter, verses }: { book: number; chapter: number; verses: number[] }, searchId: number) {
        const bookChanged = book.toString() !== activeReference.book?.toString()
        const chapterChanged = !!chapter && (!activeReference.chapters.length || chapter.toString() !== activeReference.chapters[0]?.toString())

        let newVerses: (number | string)[][] | undefined = undefined
        if (verses.length) {
            newVerses = !bookChanged && !chapterChanged && splittedVerses ? [splittedVerses.filter((a) => verses.includes(a.number)).map((a) => a.id)] : [verses]
        }

        let success = true
        if (bookChanged) success = await openBook(book, chapter ? [chapter] : undefined, newVerses)
        else if (chapterChanged) success = await openChapter([chapter], newVerses)
        else if (chapter && newVerses) openVerse(newVerses)

        if (searchId !== currentSearchId || !success) return
        if (chapter && !newVerses) selectAllTimeout = setTimeout(selectAllVerses)
    }

    let selectAllTimeout: NodeJS.Timeout | null = null
    let freezeTimeout: NodeJS.Timeout | null = null
    let freezeInput: string | null = null

    let currentSearchId = 0
    async function referenceSearch() {
        const searchId = ++currentSearchId

        if (selectAllTimeout) clearTimeout(selectAllTimeout)

        // if search value ends with any number, unfreeze
        if (/\d$/.test(searchValue) || searchValue.length < (freezeInput?.length || 0)) {
            if (freezeTimeout) clearTimeout(freezeTimeout)
            freezeInput = null
        } else if (freezeInput) {
            searchValue = freezeInput
            return
        }

        const smartSearch = getSmartSearch(searchValue)
        if (smartSearch.text) searchValue = smartSearch.text
        if (smartSearch.direct) {
            await openSmartReference(smartSearch.direct, searchId)
            return
        }

        const multiReference = await parseMultiChapterReference(searchValue)

        if (searchId !== currentSearchId) return

        if (multiReference) {
            // normalize the search box so it reflects the exact selection the user will get
            searchValue = multiReference.referenceLabel
            await openBook(multiReference.bookNumber, multiReference.chapters, multiReference.verses)
            return
        }

        const result = currentBibleData?.bibleData?.bookSearch(searchValue)
        if (!result) return

        // json-bible returns empty verses when chapter is not loaded, this fixes search issues
        if (result.chapter && !result.verses?.length) {
            const verseMatch = searchValue.match(/[:.,]\s*(\d+)(?:-(\d+))?[^a-zA-Z]*$/)
            if (verseMatch) {
                const start = parseInt(verseMatch[1])
                const end = verseMatch[2] ? parseInt(verseMatch[2]) : start
                if (start > 0 && start <= 150) {
                    result.verses = Array.from({ length: end - start + 1 }, (_, i) => start + i)
                }
            }
        }

        const autocompleteChanged = result.autocompleted && result.autocompleted !== searchValue
        if (result.autocompleted) searchValue = result.autocompleted

        const bookChanged = result.book && result.book.toString() !== activeReference.book?.toString()
        const chapterChanged = result.chapter && (!activeReference.chapters.length || result.chapter.toString() !== activeReference.chapters[0]?.toString())

        let newVerses: (number | string)[][] | undefined = undefined
        if (result.verses?.length) {
            newVerses = !bookChanged && !chapterChanged && splittedVerses ? [splittedVerses.filter((a) => result.verses.includes(a.number)).map((a) => a.id)] : [result.verses]
        }

        let success = true
        if (bookChanged) {
            // prevent inputs right after auto complete
            if (!result.chapter) {
                freezeInput = searchValue
                freezeTimeout = setTimeout(() => (freezeInput = null), 1500)
            }
            success = await openBook(result.book, result.chapter ? [result.chapter] : undefined, newVerses)
        } else if (autocompleteChanged && !result.chapter) {
            // prevent inputs right after auto complete to already opened book
            freezeInput = searchValue
            freezeTimeout = setTimeout(() => (freezeInput = null), 1500)
        } else if (chapterChanged) {
            success = await openChapter([result.chapter], newVerses)
        } else if (result.chapter) {
            // Same book and chapter
            if (newVerses) openVerse(newVerses)
        }

        if (searchId !== currentSearchId || !success) return

        if (result.chapter && !newVerses) {
            selectAllTimeout = setTimeout(selectAllVerses)
        }
    }

    type MultiReference = {
        bookNumber: number
        referenceLabel: string
        chapters: (number | string)[]
        verses: (number | string)[][]
    }

    // Parse references like "Genesis 1:1-12;2:1-10" into discrete chapter/verse selections.
    async function parseMultiChapterReference(value: string): Promise<MultiReference | null> {
        const bibleData = currentBibleData?.bibleData
        if (!bibleData) return null

        const sanitizedValue = value?.replace(/\s+/g, " ").trim()
        if (!sanitizedValue) return null

        const rawSegments = sanitizedValue
            .split(";")
            .map((segment) => segment.trim())
            .filter(Boolean)
        const segmentsToProcess = rawSegments.length ? rawSegments : [sanitizedValue]

        const firstSegment = segmentsToProcess[0]
        let baseResult = bibleData.bookSearch(firstSegment)
        if (!baseResult?.book && firstSegment.includes("-")) {
            const fallbackTarget = firstSegment.split("-")[0]?.trim()
            if (fallbackTarget) baseResult = bibleData.bookSearch(fallbackTarget)
        }
        if (!baseResult?.book) return null

        const bookNumber = Number(baseResult.book)
        const canonicalBookName = books?.find((book) => Number(book.number) === bookNumber)?.name || firstSegment

        const resolvedSegments: string[] = []
        for (let i = 0; i < segmentsToProcess.length; i++) {
            const rawSegment = segmentsToProcess[i]
            const normalizedSegment = normalizeSegment(rawSegment, canonicalBookName, bookNumber, bibleData)
            const expandedSegments = await expandCrossChapterSegment(normalizedSegment, canonicalBookName, bookNumber, bibleData)
            resolvedSegments.push(...expandedSegments)
        }

        const hasExplicitSplit = rawSegments.length > 1
        if (!hasExplicitSplit && resolvedSegments.length <= 1) return null

        const chapters: (number | string)[] = []
        const verses: (number | string)[][] = []
        for (const segment of resolvedSegments) {
            const parsed = bibleData.bookSearch(segment)
            if (!parsed?.chapter) return null

            const chapterNumber = Number(parsed.chapter)
            const verseList = parsed.verses?.length ? parsed.verses : await getEntireChapterVerses(bookNumber, chapterNumber, bibleData)
            if (!verseList?.length) return null

            chapters.push(chapterNumber)
            verses.push(verseList)
        }

        return {
            bookNumber,
            referenceLabel: buildReferenceLabel(canonicalBookName, resolvedSegments),
            chapters,
            verses
        }
    }

    // Ensure a reference chunk includes the book name so bookSearch can resolve it reliably.
    function normalizeSegment(segment: string, bookName: string, bookNumber: number, bibleData: any) {
        const trimmed = segment?.trim()
        if (!trimmed) return bookName

        const attempt = bibleData.bookSearch(trimmed)
        if (attempt?.book === bookNumber) return trimmed

        return `${bookName} ${trimmed}`.replace(/\s+/g, " ").trim()
    }

    // Break a cross-chapter span (e.g. "1:1-2:10") into per-chapter segments.
    async function expandCrossChapterSegment(segment: string, bookName: string, bookNumber: number, bibleData: any) {
        const escapedBook = escapeRegExp(bookName)
        const remainder = segment.replace(new RegExp(`^${escapedBook}\\s*`, "i"), "").trim()
        const multiChapterMatch = remainder.match(/^(\d+):(\d+)\s*-\s*(\d+):(\d+)/)
        if (!multiChapterMatch) return [segment]

        const [_, startChapterStr, startVerseStr, endChapterStr, endVerseStr] = multiChapterMatch
        const startChapter = Number(startChapterStr)
        const startVerse = Number(startVerseStr)
        const endChapter = Number(endChapterStr)
        const endVerse = Number(endVerseStr)
        if (!startChapter || !endChapter || startChapter === endChapter) return [segment]

        const expanded: string[] = []
        for (let chapter = startChapter; chapter <= endChapter; chapter++) {
            const chapterStart = chapter === startChapter ? startVerse : 1
            const chapterEnd = chapter === endChapter ? endVerse : await getChapterLastVerse(bookNumber, chapter, bibleData)
            if (!chapterEnd) return [segment]
            expanded.push(`${bookName} ${chapter}:${chapterStart}-${chapterEnd}`)
        }

        return expanded
    }

    // Get the final verse number for a chapter so we can include the whole section when needed.
    async function getChapterLastVerse(bookNumber: number, chapterNumber: number, bibleData: any) {
        try {
            const bookData = await bibleData.getBook(bookNumber)
            const chapterData = await bookData.getChapter(chapterNumber)
            const verseEntries = chapterData?.data?.verses || []
            return Number(verseEntries[verseEntries.length - 1]?.number || verseEntries.length || 0)
        } catch (err) {
            console.error(err)
            return 0
        }
    }

    // Return every verse index for a chapter when no explicit range was provided.
    async function getEntireChapterVerses(bookNumber: number, chapterNumber: number, bibleData: any) {
        try {
            const bookData = await bibleData.getBook(bookNumber)
            const chapterData = await bookData.getChapter(chapterNumber)
            return (chapterData?.data?.verses || []).map((verse) => Number(verse.number)).filter(Boolean)
        } catch (err) {
            console.error(err)
            return []
        }
    }

    // Format the combined reference so the UI shows "Book 1:1-12 ; 2:1-10".
    function buildReferenceLabel(bookName: string, segments: string[]) {
        const escapedBook = escapeRegExp(bookName)
        const bookRegex = new RegExp(`^${escapedBook}\\s*`, "i")
        const [firstSegment, ...rest] = segments
        const firstLabel = firstSegment.replace(bookRegex, "").trim() || firstSegment
        const restLabels = rest.map((segment) => segment.replace(bookRegex, "").trim())
        const suffix = restLabels.length ? restLabels.map((label) => ` ; ${label}`).join("") : ""
        return `${bookName} ${firstLabel}${suffix}`.trim()
    }

    let contentSearchFieldActive = false
    let contentSearchValue = ""
    let contentSearchResults: VerseReference[] | null = null

    // auto search when char length is 5 or longer
    function searchValueChanged(e: any) {
        contentSearchValue = e.target?.value || ""
        if (contentSearchValue.length < 5) {
            contentSearchResults = null
            return
        }

        searchInBible()
    }

    async function searchInBible() {
        if (contentSearchValue.length < 3) {
            contentSearchResults = null
            return
        }

        try {
            const result = await currentBibleData?.bibleData?.textSearch(contentSearchValue)
            if (!result) return

            contentSearchResults = result
        } catch (err) {
            console.error(err)
        }
    }

    // reset if another reference is loaded
    $: if (activeReference) resetContentSearch()
    function resetContentSearch() {
        contentSearchValue = ""
        contentSearchResults = null
        contentSearchFieldActive = false
    }

    /// KEYBOARD SHORTCUTS ///

    function mouseup(e: any) {
        if (e.target.closest(".drawer")) return
        if (!contentSearchResults) resetContentSearch()
    }

    function keydown(e: KeyboardEvent) {
        if (e.key === "Escape") {
            resetContentSearch()
            return
        }

        if (e.key === "Enter") {
            // Enter in search to add to project or play
            if (e.target?.closest(".search")) {
                const enterSwapped = $scriptureSettings.enterSwapped
                const ctrlKey = e.ctrlKey || e.metaKey
                if (enterSwapped ? !ctrlKey : ctrlKey) {
                    playScripture()
                    ;(document.activeElement as any)?.blur()
                } else {
                    createScriptureShow()

                    const searchElem = document.activeElement
                    setTimeout(() => (searchElem ? (searchElem as any).focus() : null))
                }
                return
            }

            // Ctrl+Enter to play
            if (e.target?.closest?.(".edit")) return
            if (e.ctrlKey || e.metaKey) playScripture()
            return
        }

        // assign chapter:verse divider when pressing arrow right
        if (e.key === "ArrowRight" && document.activeElement?.classList?.contains("search")) {
            if (searchValue.includes(" ") && searchValue.length > 3 && /\d/.test(searchValue) && !searchValue.includes(":")) {
                searchValue += ":"

                // move caret
                let searchInput: any = document.activeElement
                setTimeout(() => (searchInput.selectionStart = searchInput.selectionEnd = 100))
            }

            return
        }

        if (!e.ctrlKey && !e.metaKey) return

        const ctrlKey = e.shiftKey || e.altKey ? "" : getNormalizedKey(e)

        // Ctrl+N Converts to show (shortcuts.ts)

        // Refresh
        if (ctrlKey === "r") {
            if (!isActiveInOutput) return
            e.preventDefault()
            playScripture()
            return
        }

        // Toggle History
        if (ctrlKey === "h") {
            e.preventDefault()
            historyOpened = !historyOpened
            return
        }

        // toggle Bible content search
        if (ctrlKey === "b") {
            if (contentSearchFieldActive) resetContentSearch()
            else contentSearchFieldActive = true
            return
        }

        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
        if ($activeEdit.items.length) return

        // go to next/previous verse
        let left = e.key.includes("Left")
        _moveSelection(left)
    }

    /// MOVE SELECTION ///

    let chapterLengths: { [key: number]: number } = {}
    $: if ($activeTriggerFunction === "scripture_next") _moveSelection(false)
    $: if ($activeTriggerFunction === "scripture_previous") _moveSelection(true)
    async function _moveSelection(moveLeft: boolean) {
        if (!activeReference.book) return

        // WIP this seems like duplicated code
        // most of the time the code underneath is never run I think, but it's the main code

        // Check if we're dealing with split verses
        const currentVerses = sortScriptureSelection(activeReference.verses[0] || [])
        const currentVerseId = currentVerses[0]?.toString()
        const selectionCount = currentVerses.length
        if (currentVerseId && splittedVerses.length) {
            const currentIndex = splittedVerses.findIndex((v) => v.id === currentVerseId || getVerseIdParts(v.id).id === Number(currentVerseId))
            if (currentIndex !== -1) {
                // Navigate within split verses, maintaining selection count
                const newIndex = moveLeft ? currentIndex - selectionCount : currentIndex + selectionCount

                if (newIndex >= 0 && newIndex + selectionCount - 1 < splittedVerses.length) {
                    // Stay within current split verses range, select the same count
                    const newSelection: string[] = []
                    for (let i = 0; i < selectionCount; i++) {
                        newSelection.push(splittedVerses[newIndex + i].id)
                    }

                    await wait(1) // this fixes API next not changing selection
                    openVerse([newSelection])
                    if (isActiveInOutput) setTimeout(playScripture)
                    return
                } else if (newIndex < 0 || newIndex + selectionCount - 1 >= splittedVerses.length) {
                    // Need to move to next/previous chapter or book
                    // Fall through to the regular moveSelection logic below
                }
            }
        }

        let versesCount = verses?.length || 0 // splittedVerses.length

        // get length from previous chapter when moving left from verse 1
        const normalizedVerses = (verses || []).map((v) => getVerseIdParts(v.number).id)
        const firstVerse = normalizedVerses[0]
        if (moveLeft && firstVerse === 1) {
            // get verses count from previous chapter
            const chapterNumber = activeReference.chapters[0]
            const prevChapterIndex = (chapters || []).findIndex((c) => c.number?.toString() === chapterNumber?.toString()) - 1
            const prevChapter = chapters?.[prevChapterIndex]
            versesCount = prevChapter ? prevChapter.verses.length || chapterLengths[Number(chapterNumber) - 1] : 0
        }

        const lengths = {
            book: books?.length || 0,
            chapters: chapters?.length || 0,
            verses: versesCount
        }

        const selection = {
            book: Number(activeReference.book),
            chapters: [Number(activeReference.chapters[0])],
            verses: sortScriptureSelection(activeReference.verses[0] || [])
        }

        // store
        if (lengths.verses) chapterLengths[selection.chapters[0]] = lengths.verses

        const newSelection = moveSelection(lengths, selection, moveLeft)

        openBook(newSelection.book, newSelection.chapters, [newSelection.verses])

        if (isActiveInOutput) setTimeout(playScripture)
    }

    $: reference = getReference({ data, activeReference })
    function getReference(_updater: any) {
        const book = data[previewBibleId]?.bookData?.name || ""
        const referenceDivider = $scriptureSettings.referenceDivider || ":"
        const range = joinRange(sortScriptureSelection(activeReference.verses[0] || []))
        const reference = `${book} ${activeReference.chapters}${referenceDivider}${range}`
        return reference
    }

    // OFFSETS

    $: useOffset = Object.keys($scriptures[activeScriptureId]?.collection?.offsets || {}).length > 0
    function updateOffset(scriptureId: string, value: number) {
        const offsetId = `${scriptureId}-${activeReference.book}-${activeReference.chapters[0]}`

        scriptures.update((a) => {
            const collection = a[activeScriptureId]?.collection
            if (!collection) return a

            const currentOffsets = collection.offsets || {}
            const newOffsets = { ...currentOffsets, [offsetId]: value }
            a[activeScriptureId].collection!.offsets = newOffsets

            return a
        })
    }
    function getOffset(scriptureId: string, _updater: any = null) {
        const offsetId = `${scriptureId}-${activeReference.book}-${activeReference.chapters[0]}`

        const offsets = $scriptures[activeScriptureId]?.collection?.offsets || {}
        return offsets[offsetId] || 0
    }
</script>

<svelte:window on:keydown={keydown} on:mouseup={mouseup} />

<div class="scroll" style="flex: 1;overflow-y: auto;">
    <div class="main scripture">
        {#if !previewBibleId || $notFound.bible?.includes(previewBibleId) || !$scriptures[previewBibleId] || apiError}
            <Center faded>
                <T id="error.bible{apiError ? '_api' : ''}" />
            </Center>
        {:else if contentSearchResults !== null}
            {#if contentSearchResults.length}
                <div class="verses verseList">
                    {#each contentSearchResults as match}
                        <span
                            class="verse context #scripture_search_result"
                            class:showAllText={$resized.rightPanelDrawer <= 5}
                            data-book={match.book}
                            data-chapter={match.chapter}
                            data-verse={match.verse.number}
                            on:dblclick={() => {
                                openBook(match.book, [match.chapter], [[match.verse.number]])
                                playWhenLoaded = true
                            }}
                            data-title={formatBibleText(match.verse.text)}
                            role="none"
                        >
                            <span style="width: 250px;text-align: start;color: var(--text);" class="v">{match.reference}</span>{@html formatBibleText(match.verse.text, true)}
                        </span>
                    {/each}
                </div>
            {:else}
                <Center faded>
                    <T id="empty.search" />
                </Center>
            {/if}
        {:else if historyOpened}
            {#if currentHistory.length}
                <div class="verses verseList">
                    {#each currentHistory as item}
                        <span class="verse" class:showAllText={$resized.rightPanelDrawer <= 5} on:dblclick={() => openHistoryEntry(item)} data-title={formatBibleText(item.text)}>
                            <span style="width: 250px;text-align: start;color: var(--text);{!sameHistoryVersions && item.version ? 'padding-left: 0;' : ''}" class="v">
                                {#if !sameHistoryVersions && item.version}<span class="v history-version">{getShortBibleName(item.version)}</span>{/if}
                                {item.reference}
                            </span>
                            {@html formatBibleText(item.text, true)}
                        </span>
                    {/each}
                </div>
            {:else}
                <Center faded>
                    <T id="empty.general" />
                </Center>
            {/if}
        {:else}
            <!-- LIST/GRID MODE -->
            <div class={$scriptureMode === "grid" ? "grid" : "list"}>
                <div class="books" bind:this={booksScrollElem} class:center={!books?.length}>
                    {#if books?.length}
                        {#key books}
                            {#each books as book, i}
                                {@const id = book.number?.toString()}
                                {@const color = booksData[i]?.category?.color || ""}
                                {@const name = $scriptureMode === "grid" ? booksData[i]?.abbreviation : $customScriptureBooks[previewBibleId]?.[i] || book.name}
                                {@const isActive = activeReference.book?.toString() === id}
                                {@const suggestionIndex = suggestedBooks.indexOf(id)}

                                <span
                                    {id}
                                    class={isApi || isCollection || !Object.values(defaultBibleBookNames).includes(book.name) ? "" : "context #bible_book_local"}
                                    class:isActive
                                    class:suggested={suggestionIndex > -1}
                                    class:bestSuggestion={suggestionIndex === 0}
                                    style="{color ? `border-${$scriptureMode === 'grid' ? 'bottom' : 'left'}: 2px solid ${color};` : ''}{$scriptureMode === 'grid' ? `border-radius: 2px;background-color: ${fadeColor(color, isActive ? 0.35 : 0.15)};color: ${brightenDarkColor(color)};` : ''}"
                                    on:click={() => openBook(id)}
                                    role="none"
                                >
                                    {name}
                                </span>
                            {/each}
                        {/key}
                    {:else}
                        <Loader />
                    {/if}
                </div>
                <div class="content">
                    <div class="chapters context #scripture_chapter" bind:this={chaptersScrollElem} style="text-align: center;" class:center={!chapters?.length}>
                        {#if chapters?.length}
                            {#each chapters as chapter}
                                {@const id = chapter.number.toString()}
                                {@const isActive = activeReference.chapters?.find((cid) => cid?.toString() === id)}

                                <span
                                    {id}
                                    class:isActive
                                    on:click={(e) => toggleChapter(e, id)}
                                    on:contextmenu={() => {
                                        openChapter([id])
                                        setTimeout(selectAllVerses)
                                    }}
                                    role="none"
                                >
                                    {chapter.number}
                                </span>
                            {/each}
                        {:else}
                            <Loader />
                        {/if}
                    </div>
                    <div class="verses context #scripture_verse" class:showFloatingButtons={$resized.rightPanelDrawer > 5 && splittedVerses.length > 10} bind:this={versesScrollElem} class:center={!splittedVerses.length}>
                        {#if isCollection && useOffset && splittedVerses.length}
                            <InputRow style="width: 100%;margin-bottom: 5px;">
                                {#each activeScriptures as scriptureId, i}
                                    {@const scripture = $scriptures[scriptureId]}
                                    <MaterialNumberInput label={scripture.name} value={getOffset(scriptureId, activeReference)} disabled={i === 0} min={-10} max={10} on:change={(e) => updateOffset(scriptureId, e.detail)} />
                                {/each}
                            </InputRow>
                        {/if}

                        {#if splittedVerses.length}
                            {#each splittedVerses as content}
                                {@const { id, subverse, endNumber } = getVerseIdParts(content.id)}
                                {@const showSplitSuffix = $scriptureSettings.splitLongVersesSuffix}
                                {@const showSuffixInPicker = $scriptureMode === "grid" || (isCollection && $scriptureSettings.showAllVersions) ? true : showSplitSuffix}
                                {@const verseLabel = buildVerseLabel(id, subverse, endNumber, showSuffixInPicker)}
                                {@const isActive = activeReference.verses[activeReference.verses.length - 1]?.find((vid) => vid.toString() === content.id || vid.toString() === id.toString())}
                                {@const text = formatBibleText(content.text, true) || (isCollection ? '<span style="opacity: 0.6; font-size: 0.85em; margin: 0; padding: 0;">~</span>' : "")}
                                {@const collectionVerses = $scriptureSettings.showAllVersions && isCollection && $scriptureMode !== "grid" ? getCollectionVerses(content.id, $scriptures) : []}

                                <!-- custom drag -->
                                <span
                                    id={content.id.toString()}
                                    class="verse"
                                    class:showAllText={$resized.rightPanelDrawer <= 5}
                                    class:showAllVersions={$scriptureSettings.showAllVersions}
                                    class:isActive
                                    class:collection-verse={isCollection && $scriptureMode !== "grid"}
                                    data-title="{text}<br><br>{translateText('tooltip.scripture')}"
                                    draggable="true"
                                    on:mousedown={(e) => openVerse(updateVersesSelection(e, content.id))}
                                    on:click={(e) => openVerse(updateVersesSelection(e, content.id, true))}
                                    on:click={(e) => (isActiveInOutput && !e.ctrlKey && !e.metaKey ? playScripture() : false)}
                                    on:dblclick={(e) => (isActiveInOutput && !e.ctrlKey && !e.metaKey ? false : playScripture())}
                                    role="none"
                                >
                                    <span class="v" style={endNumber && subverse && showSuffixInPicker ? "width: 60px;" : ""}
                                        >{verseLabel.base}{#if verseLabel.suffix}<span style="padding: 0;color: var(--text);opacity: 0.5;font-size: 0.8em;">{verseLabel.suffix}</span>{/if}</span
                                    >

                                    {#if $scriptureMode !== "grid"}
                                        {#if isCollection && $scriptureSettings.showAllVersions}
                                            <!-- Show all versions for collections -->
                                            <div class="collection-versions">
                                                {#each collectionVerses as cv, cvIndex}
                                                    <div class="version-item" class:repeated={cv.repeated} style="--version-color: {getVersionColor(cvIndex)}; --version-bg: {getVersionBgColor(cvIndex)}">
                                                        <span class="version-text">
                                                            <!-- && cv.text !== collectionVerses.reduce((acc, v) => acc + v.text, "") -->
                                                            {#if cv.isSplit}
                                                                <span style="opacity: 0.6; font-size: 0.85em; margin: 0; padding: 0;">~</span>
                                                            {/if}
                                                            {@html formatBibleText(cv.text, true)}
                                                        </span>
                                                    </div>
                                                {/each}
                                            </div>
                                        {:else}
                                            {@html text}
                                        {/if}
                                    {/if}
                                </span>
                            {/each}

                            {#if $scriptureMode !== "grid"}
                                {#if previewBibleData?.metadata?.copyright}
                                    <copy>{previewBibleData?.metadata?.copyright}</copy>
                                {/if}
                            {/if}
                        {:else}
                            <Loader />
                        {/if}
                    </div>
                </div>
            </div>
        {/if}
    </div>
</div>

{#if $scriptureMode !== "grid"}
    <FloatingInputs side="left">
        <span class="version" style={isCollection && $scriptureSettings.showAllVersions === false ? "padding-left: 0;" : ""}>
            {#if previewBibleData?.name}
                <!-- swap translation preview in collections -->
                {#if isCollection && $scriptureSettings.showAllVersions}
                    <!--  -->
                {:else if isCollection}
                    <MaterialButton icon="refresh" on:click={() => swapPreviewBible(activeScriptureId)} title={$scriptures[activeScriptures[(previewBibleIndex + 1) % activeScriptures.length]]?.name || ""} style="padding-right: 0.2em;font-weight: normal;">
                        {#if isApi}<Icon id="web" style="margin: 0 5px;" size={0.8} white />{/if}
                        {previewBibleData.name}:
                    </MaterialButton>
                {:else}
                    {#if isApi}<Icon id="web" style="margin-right: 5px;" white />{/if}
                    <span style="opacity: 0.8;">{previewBibleData.name}:</span>
                {/if}

                {#key data}
                    {reference}

                    {#if isCollection}
                        <MaterialCheckbox
                            label="scripture.show_all"
                            checked={$scriptureSettings.showAllVersions}
                            on:change={(e) => {
                                scriptureSettings.update((s) => ({ ...s, showAllVersions: e.detail }))
                            }}
                            small
                        />

                        <MaterialCheckbox label="edit.offset" checked={useOffset} on:change={(e) => (useOffset = e.detail)} small />
                    {/if}

                    <!-- WIP had some issues with selecting multiple verses -->
                    <!-- !NaN = temp solution to split long verses -->
                    <!-- {#if !currentBibleData?.verseData?.getReference()?.includes("NaN")}
                        {currentBibleData?.verseData?.getReference() || "..."}
                    {/if} -->
                {/key}
            {/if}
        </span>
    </FloatingInputs>
{/if}

{#if contentSearchFieldActive}
    <FloatingInputs>
        <TextInput placeholder={translateText("scripture.search")} value={contentSearchValue} on:input={searchValueChanged} on:change={searchInBible} style="width: 300px;border-radius: 20px;" autofocus />
    </FloatingInputs>
{:else if $scriptureMode !== "grid" || $resized.rightPanelDrawer > 5}
    <FloatingInputs>
        {#if isActiveInOutput}
            <MaterialButton disabled={activeReference.book?.toString() === "1" && !!activeReference.chapters?.find((a) => a.toString() === "1") && !!activeReference.verses[0]?.find((a) => a?.toString() === "1")} title="{translateText('preview._previous_slide')} [Ctrl+Arrow Left]" on:click={() => _moveSelection(true)}>
                <Icon size={1.3} id="previous" />
            </MaterialButton>
            <MaterialButton disabled={activeReference.book?.toString() === books?.length.toString() && activeReference.chapters?.includes(chapters ? chapters.length : 1) && activeReference.verses[0]?.includes(verses ? verses.length : 1)} title="{translateText('preview._next_slide')} [Ctrl+Arrow Right]" on:click={() => _moveSelection(false)}>
                <Icon size={1.3} id="next" />
            </MaterialButton>
        {/if}

        <MaterialButton disabled={$outLocked} title={isActiveInOutput ? "preview._update [Ctrl+R]" : "menu._title_display"} on:click={playScripture}>
            <Icon size={isActiveInOutput ? 1.1 : 1.3} id={isActiveInOutput ? "refresh" : "play"} white={!isActiveInOutput} />
        </MaterialButton>

        <div class="divider" />

        <MaterialButton disabled={historyOpened} on:click={() => scriptureMode.set($scriptureMode === "list" ? "grid" : "list")} title="show.{[$scriptureMode === 'grid' ? 'grid' : 'list']}">
            <Icon size={1.3} id={$scriptureMode === "grid" ? "grid" : "list"} white />
        </MaterialButton>

        {#if currentHistory.length}
            <div class="divider" />

            <MaterialButton disabled={!currentHistory.length && !historyOpened} isActive={historyOpened} on:click={() => (historyOpened = !historyOpened)} title="popup.history [Ctrl+H]">
                <Icon size={1.2} id="history" white />
            </MaterialButton>
        {/if}

        <!-- content search is not supported for YouVersion Bibles (at the moment)-->
        <MaterialButton title="scripture.search [Ctrl+B]" disabled={typeof $scriptures[activeScriptureId]?.id === "string" ? $scriptures[activeScriptureId].id.includes("YOUVERSION") : false} on:click={() => (contentSearchFieldActive = true)}>
            <Icon size={1.1} id="search" white />
        </MaterialButton>
    </FloatingInputs>
{/if}

<style>
    .main {
        display: flex;
        height: 100%;
        width: 100%;
    }
    .main div {
        display: flex;
        flex-direction: column;
        overflow-y: auto;
        overflow-x: hidden;
        align-content: flex-start;

        position: relative;
        scroll-behavior: smooth;
    }
    .main div:not(.verses):not(.grid):not(.list):not(.list .content):not(.grid div) {
        border-inline-end: 2px solid var(--primary-lighter);
    }
    .main div:not(.grid):not(.list):not(.list .content):not(.grid div) {
        padding-bottom: 60px;
    }
    .main .verses {
        flex: 1;
        flex-flow: wrap;
    }

    .main .grid .verses.showFloatingButtons::after {
        content: "";
        display: block;
        width: 250px;
        height: 50px;
        flex-shrink: 0;
    }

    .main div.center {
        display: flex;
        align-content: center;
        justify-content: center;
    }

    .main span {
        padding: 4px 10px;
    }
    .main span.isActive,
    .main :global(p).isActive {
        background-color: var(--focus);
        outline: none;
    }
    /* books similar to the typed reference */
    .main .books span.suggested:not(.isActive) {
        outline: 1px dashed var(--secondary);
        outline-offset: -1px;
    }
    .main .books span.bestSuggestion:not(.isActive) {
        outline: 2px solid var(--secondary);
        outline-offset: -2px;
        font-weight: bold;
    }

    .main span:hover:not(.isActive):not(.v),
    .main :global(p):hover:not(.isActive) {
        background-color: var(--hover);
    }
    .main span:focus,
    .main span:active:not(.isActive):not(.v),
    .main :global(p):focus,
    .main :global(p):active:not(.isActive) {
        background-color: var(--focus);
    }

    .main span.verse {
        width: 100%;
        padding: 4px 10px;

        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;

        /* text-align-last: justify; */
    }
    .main .list :global(.v),
    .main .verseList :global(.v) {
        color: var(--secondary);
        font-weight: bold;
        display: inline-block;
        width: 45px;
        margin-inline-end: 10px;
        text-align: center;
        white-space: nowrap;
    }
    .main span.verse.showAllText {
        white-space: initial;
    }
    /* .add, .wj, .w, .xt */
    /* .main :global(.add) {
    font-style: italic;
  } */
    .main :global(.wj) {
        color: #ff5050;
    }
    .main :global(.xt) {
        position: absolute;
        display: flex;
        width: 400px;
        white-space: initial;
        background-color: var(--primary-lighter);
        padding: 10px;

        display: none;
    }
    .main copy {
        opacity: 0.5;
        padding: 32px 120px;
        font-size: 0.8em;
        font-style: italic;
        width: 100%;
        text-align: center;
    }

    /* bible parts */
    .main :global(.uncertain) {
        opacity: 0.7;
        font-size: 0.8em;
        font-style: italic;
    }
    /* clip keeps the text baseline, hidden would align the box bottom */
    .main span.verse :global(span.undertitle) {
        display: inline-block;
        max-width: 35%;
        overflow: clip;
        text-overflow: ellipsis;
        white-space: pre;
        color: var(--secondary);
        font-weight: 600;
    }

    /* LIST MODE */

    .list {
        display: flex !important;
        flex-direction: row !important;
        width: 100%;
    }
    .list .content {
        display: flex;
        flex-direction: row;
        flex: 1;
    }

    /* GRID MODE */

    .grid {
        display: flex;
        flex-direction: column;
    }
    .grid .books {
        border-bottom: 2px solid var(--primary-lighter);
    }
    .grid .chapters {
        border-inline-end: 2px solid var(--primary-lighter);
    }

    .grid .books,
    .grid .content {
        flex-direction: row;
        height: 50%;
    }
    .grid .chapters,
    .grid .verses {
        flex-direction: row;
        width: 50%;
    }

    .grid .books,
    .grid .chapters,
    .grid .verses {
        flex-wrap: wrap;
        align-content: normal;
    }

    .grid span {
        display: flex;
        justify-content: center;
        align-items: center;

        min-width: 40px;
        flex: 1;

        font-weight: 600;
    }
    .grid .verses .v span {
        display: inline;
        flex: none;
        min-width: 0;
    }
    .grid .books span {
        min-width: 52px;
    }

    .grid .verses {
        color: var(--secondary);
        font-weight: bold;
    }

    /* Version */

    .version {
        flex: 1;
        padding: 0 10px;
        display: flex;
        gap: 5px;
        align-items: center;
    }

    /* Collection multi-version display */
    .verse.collection-verse {
        display: block !important;
        flex: none !important;
        height: auto !important;
        min-height: 0 !important;
    }
    .verse.collection-verse.showAllVersions {
        padding: 0 !important;
    }

    .collection-versions {
        display: block !important;
        width: 100%;
        padding: 0 !important;
        margin: 2px 0 0 0 !important;
    }

    .version-item {
        display: block !important;
        padding: 3px 6px 3px 8px !important;
        margin: 0 0 2px 0 !important;
        border-left: 4px solid var(--version-color, var(--secondary));
        background: var(--version-bg, transparent);
        border-radius: 0 4px 4px 0;
        line-height: 1.2;
    }

    .version-item:last-child {
        margin-bottom: 0 !important;
    }
    .version-item.repeated {
        opacity: 0.38;
    }

    .version-text {
        display: block;
        font-size: 0.9em;
        line-height: 1.2;
        font-weight: normal;
        padding: 0 !important;
    }
    .verse:not(.showAllText) .version-text {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
    }

    /* history */

    .history-version {
        color: var(--text) !important;

        margin-right: 5px !important;
        width: initial !important;
        min-width: 45px;

        border: 1px solid var(--primary-lighter);
        background-color: var(--primary-darkest);
        font-size: 0.7em;
        border-radius: 20px;
        opacity: 0.9;
    }
</style>
