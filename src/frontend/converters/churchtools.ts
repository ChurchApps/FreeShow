/**
 * ChurchTools Import Converter
 *
 * Handles conversion of ChurchTools event data into FreeShow project format.
 * Supports agenda items, songs, Bible verses, service teams, and file attachments
 * (PDF, PowerPoint, SongBeamer .sng, images).
 *
 * @module converters/churchtools
 */

import { get } from "svelte/store"
import { uid } from "uid"
import type { Item, Slide, SlideData, Show } from "../../types/Show"
import type { Project, ProjectShowRef } from "../../types/Projects"
import { DEFAULT_ITEM_STYLE } from "../components/edit/scripts/itemHelpers"
import { checkName, formatToFileName, initializeMetadata, newSlide } from "../components/helpers/show"
import { translateText } from "../utils/language"
import { newToast } from "../utils/common"
import { ShowObj } from "./../classes/Show"
import { activePage, activePopup, activeProject, activeShow, alertMessage, events as eventsStore, projects, shows, showsCache, contentProviderData, importPreviewData } from "./../stores"
import { translateChurchToolsErrorDetail, translateChurchToolsMessage } from "../utils/churchtoolsMessages"
import { addChurchToolsEventToCalendar } from "../components/drawer/calendar/churchtoolsCalendar"
import { history } from "../components/helpers/history"
import { openProject, openProjectItem } from "../components/show/project"
import { loadShows } from "../components/helpers/setShow"
import { getSelectedChurchToolsArrangement, hasSongLyrics, matchChurchToolsSong, stripChurchToolsImportedSuffix } from "./churchtoolsSongMatching"
import { buildChurchToolsAgendaSequence } from "./churchtoolsAgendaPlan"
import { parseSongBeamerLyrics, splitLyricsIntoSlides } from "./churchtoolsSongLyrics"
import { createChurchToolsPlayerProjectItems } from "./churchtoolsLinks"
import { createCategory, setTempShows } from "./importHelpers"
import { requestMain } from "../IPC/main"
import { Main } from "../../types/IPC/Main"
import { save } from "../utils/save"
import type { ChurchToolsEvent, ChurchToolsEventFull, ChurchToolsAgenda, ChurchToolsAgendaItem, ChurchToolsSong, ChurchToolsService, ChurchToolsServiceLead, ChurchToolsEventFile } from "../../electron/contentProviders/churchtools/types"

// ============================================================================
// Type Definitions
// ============================================================================

/**
 * Complete ChurchTools import data structure passed from main process
 */
interface ChurchToolsImportData {
    event: ChurchToolsEventFull
    agenda: ChurchToolsAgenda
    songs: ChurchToolsSong[]
    services: ChurchToolsService[]
    serviceLeads: ChurchToolsServiceLead[]
    eventFiles: ChurchToolsEventFile[]
    convertedFiles?: ConvertedFile[]
    attachmentOptions?: AttachmentOptions
}

/**
 * Song matching result between ChurchTools and FreeShow database
 */
interface MatchedSong {
    churchToolsSong: ChurchToolsSong
    freeShowShowId?: string
    freeShowShowName?: string
    confidence?: number
    matchType?: "exact" | "title_artist" | "title_only" | "ccli" | "manual" | "none"
    import?: boolean
    matched?: { freeShowShowId?: string }
}

export interface ConfirmedChurchToolsImportData {
    event?: ChurchToolsEventFull
    agenda?: ChurchToolsAgenda
    agendaItems?: ChurchToolsAgendaItem[]
    songs?: MatchedSong[]
    services?: ChurchToolsService[]
    serviceLeads?: ChurchToolsServiceLead[]
    eventFiles?: (ChurchToolsEventFile & { id: string })[]
    selectedFiles?: Record<string, boolean>
    convertedFiles?: ConvertedFile[]
    attachmentOptions?: Partial<AttachmentOptions>
    importOptions?: {
        importFiles?: boolean
        importSongs?: boolean
        createServiceSlides?: boolean
        convertPptxToPdf?: boolean
        convertPdfToSlides?: boolean
        importImagesAsSlides?: boolean
        maxAttachmentSizeMB?: number
        showTeamImages?: boolean
        showTeamNicknames?: boolean
        linkSongsOnly?: boolean
        importHeadersAsSlides?: boolean
    }
    bibleVerses?: string[] | string[][]
    createServiceSlides?: boolean
    /** Create a second project instead of updating the one for this event. */
    forceNewProject?: boolean
}

type ChurchToolsImportedShow = Show & {
    meta: Show["meta"] & { churchtoolsHash?: string }
}
type ChurchToolsProject = Project & { churchtoolsEventId?: number | string }

/**
 * Attachment handling options from settings
 */
interface AttachmentOptions {
    importAttachments: boolean
    convertPptxToSlides: boolean
    convertPdfToSlides: boolean
    importImagesAsSlides: boolean
    maxAttachmentSizeMB: number
}

/**
 * Converted file from ChurchTools (downloaded and processed)
 */
interface ConvertedFile {
    id: string
    originalUrl: string
    localPath: string
    type: "pdf" | "pptx" | "ppt" | "sng" | "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "mp4" | "mov" | "webm" | "m4v" | "error"
    /** Original file type before an optional PowerPoint-to-PDF conversion. */
    originalType?: string
    title: string
}

// ============================================================================
// Public API
// ============================================================================
// importPreviewData is imported from ../stores above, so the preview popup
// (which subscribes to that same store) actually receives the preview data

/**
 * Formats the start date of a ChurchTools event in the German DD.MM.YYYY format.
 * ChurchTools usually names all regular services "Gottesdienst", so the date is
 * required to tell them apart (both in the projects list and for re-imports).
 */
export function formatChurchToolsEventDate(event: Pick<ChurchToolsEvent, "startDate"> | null | undefined): string {
    const date = new Date(event?.startDate || "")
    if (isNaN(date.getTime())) return ""
    const pad = (value: number) => String(value).padStart(2, "0")
    return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`
}

/**
 * Builds the project title from the ChurchTools event: exact event name + date.
 * Example: "Gottesdienst – 22.11.2026".
 * If the name already contains a date, it is not appended twice.
 */
export function getChurchToolsProjectName(event: Pick<ChurchToolsEvent, "name" | "startDate"> | null | undefined): string {
    const name = String(event?.name || "ChurchTools").trim()
    const date = formatChurchToolsEventDate(event)
    if (!date) return name
    if (name.includes(date) || /\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/.test(name)) return name
    return `${name} – ${date}`
}

/**
 * Entry point for ChurchTools import
 * Called from IPC handler when import is triggered
 *
 * @param data - Complete ChurchTools import data from main process
 */
/**
 * Loads a ChurchTools event and opens the import preview for it.
 * Used from the calendar double-click and other entry points.
 */
export async function openChurchToolsEventPreview(eventId: number | string): Promise<boolean> {
    alertMessage.set("popup.importing")
    activePopup.set("alert")
    try {
        const result = await requestMain(Main.CHURCHTOOLS_IMPORT_EVENT, { eventId: Number(eventId) })
        if (result?.success && result.data) {
            convertChurchTools(result.data)
            return true
        }
        alertMessage.set(`${translateText("churchtools.load_failed")}: ${translateChurchToolsMessage(result?.message || "")}`)
        activePopup.set("alert")
        return false
    } catch (error) {
        console.error("ChurchTools event preview failed:", error)
        const detail = translateChurchToolsErrorDetail(error)
        alertMessage.set(detail ? `${translateText("churchtools.load_failed")}: ${detail}` : translateText("churchtools.load_failed"))
        activePopup.set("alert")
        return false
    }
}

export function convertChurchTools(data: ChurchToolsImportData): void {
    alertMessage.set("popup.importing")
    activePopup.set("alert")

    // The category and project are created only after the user confirms.
    // Opening or cancelling the preview must not modify the FreeShow library.
    showImportPreview(data)
}

/**
 * Processes confirmed import data and creates FreeShow shows
 * Called from the preview popup when user confirms the import
 *
 * @param confirmedData - User-confirmed import options and selections
 */

/**
 * Creates a FreeShow calendar event from a ChurchTools event
 * Integrates with the official calendar feature (events store)
 *
 * @param ctEvent - ChurchTools event with id, name, startDate, endDate
 * @param confirmedData - Full confirmed import data for notes/agenda summary
 */
function createCalendarEventFromChurchTools(ctEvent: ChurchToolsEventFull, confirmedData: ConfirmedChurchToolsImportData): void {
    if (!ctEvent || !ctEvent.id) return

    // Build notes from agenda items if available
    let notes = ""
    if (confirmedData.agendaItems && confirmedData.agendaItems.length) {
        notes = confirmedData.agendaItems
            .map((item) => item.title || "")
            .filter(Boolean)
            .join("\n")
    }

    // Use the shared calendar integration module (with the dated title, so multiple
    // services with the same ChurchTools name stay distinguishable)
    addChurchToolsEventToCalendar({ ...ctEvent, name: getChurchToolsProjectName(ctEvent) }, notes || undefined)
}

export type ChurchToolsImportReport = {
    projectId: string
    projectName: string
    songsImported: number
    songsSkipped: number
    agendaItems: number
    filesImported: number
    filesFailed: number
    warnings: string[]
    details: string[]
}

export async function processChurchToolsImport(confirmedData: ConfirmedChurchToolsImportData): Promise<ChurchToolsImportReport | null> {
    const previousActiveProject = get(activeProject)
    const previousActiveShow = get(activeShow)
    const previousActivePage = get(activePage)
    const categoryId = createCategory("ChurchTools")
    const tempShows: { id: string; show: ChurchToolsImportedShow }[] = []
    const steps = [
        { key: "service", label: "popup.import_service" },
        { key: "songs", label: "popup.import_songs" },
        { key: "bible", label: "popup.import_bible" },
        { key: "team", label: "popup.import_team" },
        { key: "attachments", label: "popup.import_attachments" }
    ]
    let currentStep = 0
    const abortController = new AbortController()
    let importRunning = true
    const throwIfAborted = () => {
        if (!abortController.signal.aborted) return
        const error = new Error("Import cancelled")
        error.name = "AbortError"
        throw error
    }
    // Closing the progress popup cancels the remaining work. Wait until the
    // progress alert was actually shown so an empty popup state at the start
    // does not cancel the import immediately.
    let progressShown = false
    const unsubscribeAbort = activePopup.subscribe((popup) => {
        if (popup === "alert") progressShown = true
        else if (importRunning && progressShown && popup === null) abortController.abort()
    })
    const updateProgress = (stepKey: string, message?: string) => {
        throwIfAborted()
        const step = steps.findIndex((s) => s.key === stepKey)
        if (step >= 0) currentStep = step
        const label = translateText(steps[currentStep]?.label || "popup.importing")
        const prefix = translateText("popup.import_step", null, [String(currentStep + 1), String(steps.length)])
        alertMessage.set(`${prefix}: ${label}${message ? ` ${message}` : ""}`)
        activePopup.set("alert")
    }

    // Get import options from config (prefer confirmedData, fallback to store).
    // The preview popup sends everything under confirmedData.importOptions; older
    // data used top-level flags, so support both to keep imports working.
    const config = get(contentProviderData)
    const storeOptions = config.churchtools?.attachmentOptions || {}
    const confirmedOptions = confirmedData.attachmentOptions || {}
    const attachmentOptions = { ...storeOptions, ...confirmedOptions }
    const importOptions = confirmedData.importOptions || {}
    const importAttachments = (importOptions.importFiles ?? attachmentOptions.importAttachments) !== false
    const convertPptxToSlides = (importOptions.convertPptxToPdf ?? attachmentOptions.convertPptxToSlides) !== false
    const convertPdfToSlides = (importOptions.convertPdfToSlides ?? attachmentOptions.convertPdfToSlides) !== false
    const importImagesAsSlides = (importOptions.importImagesAsSlides ?? attachmentOptions.importImagesAsSlides) !== false
    const createServiceSlides = (importOptions.createServiceSlides ?? confirmedData.createServiceSlides) !== false

    let planItems: ProjectShowRef[] = []
    const linkedMediaItems: ProjectShowRef[] = confirmedData.event?.id ? createChurchToolsPlayerProjectItems(confirmedData.event.id, importAttachments ? confirmedData.eventFiles || [] : [], importOptions.importSongs === false ? [] : (confirmedData.songs || []).map((song) => song.churchToolsSong)) : []
    let lyricCheckWarning = ""
    let projectOpened = false
    let reportProjectId = ""
    let reportProjectName = ""
    let convertedFilesForReport: ConvertedFile[] = []
    const songsSkippedWithoutLyrics: string[] = []
    const songsSkippedLinkOnly: string[] = []
    const matchedSongItems: ProjectShowRef[] = []
    const songProjectItemsByChurchToolsId = new Map<number, ProjectShowRef>()
    const importedSongIds = new Set<string>()

    try {
        updateProgress("service", translateText("popup.import_service"))

        // Create calendar event in FreeShow calendar
        if (confirmedData.event) {
            createCalendarEventFromChurchTools(confirmedData.event, confirmedData)
        }

        // Songs: import every selected song. Songs that already exist in FreeShow are
        // linked to the project instead of being duplicated; new songs are created.
        const importSongs = importOptions.importSongs !== false
        const songsToImport = importSongs ? confirmedData.songs || [] : []
        updateProgress("songs", `(0/${songsToImport.length})`)
        const freeShowIndex = get(shows)
        for (const [songIndex, song] of songsToImport.entries()) {
            throwIfAborted()
            updateProgress("songs", `(${songIndex + 1}/${songsToImport.length})`)
            if (song.import === false) continue
            // MatchedSong keeps the match result at the top level (see matchSongsWithFreeShow).
            // Older payloads nested it under `matched`, so accept both.
            const existingId = song.freeShowShowId || song.matched?.freeShowShowId
            if (existingId && freeShowIndex[existingId]) {
                const projectItem: ProjectShowRef = {
                    id: existingId,
                    type: "show",
                    name: freeShowIndex[existingId].name || song.freeShowShowName || song.churchToolsSong?.name || translateText("churchtools.song")
                }
                matchedSongItems.push(projectItem)
                if (song.churchToolsSong?.id != null) songProjectItemsByChurchToolsId.set(song.churchToolsSong.id, projectItem)
                importedSongIds.add(existingId)
                continue
            }
            if (!song.churchToolsSong) {
                console.warn("[ChurchTools] Skipping a selected song because its ChurchTools song data is missing.")
                continue
            }

            if (importOptions.linkSongsOnly) {
                // The user explicitly asked to never add songs to the library.
                songsSkippedLinkOnly.push(song.churchToolsSong.name || translateText("churchtools.unknown_song"))
                continue
            }

            const songShow = createSongShow(song.churchToolsSong, categoryId)
            if (songShow) {
                tempShows.push(songShow)
                const projectItem: ProjectShowRef = { id: songShow.id, type: "show", name: songShow.show.name }
                songProjectItemsByChurchToolsId.set(song.churchToolsSong.id, projectItem)
                importedSongIds.add(songShow.id)
            } else songsSkippedWithoutLyrics.push(song.churchToolsSong.name || translateText("churchtools.unknown_song"))
        }

        // Build the project plan only after songs are resolved. This lets each
        // ChurchTools agenda song point to its matched or newly imported FreeShow.
        const plan = createAgendaPlan(confirmedData, categoryId, songProjectItemsByChurchToolsId)
        planItems = plan.projectItems
        if (plan.shows.length) tempShows.push(...plan.shows)

        // Load matched .show files through FreeShow's normal loader. This keeps the
        // original library files untouched while making their slides available and
        // allowing us to verify that the linked songs contain lyric text.
        if (matchedSongItems.length) {
            const uniqueMatchedSongs = [...new Map(matchedSongItems.map((item) => [item.id, item])).values()]
            const matchedIds = uniqueMatchedSongs.map((item) => item.id)
            await loadShows(matchedIds)

            const loadedShows = get(showsCache)
            const songsNotLoaded = uniqueMatchedSongs.filter((item) => !loadedShows[item.id])
            const songsWithoutLyrics = uniqueMatchedSongs.filter((item) => {
                const show = loadedShows[item.id]
                return !!show && !hasSongLyrics(show, item.name || "")
            })

            const warningCount = songsNotLoaded.length + songsWithoutLyrics.length
            if (warningCount) {
                lyricCheckWarning = translateText("churchtools.unverified_linked_songs", null, [String(warningCount)])
            }
        }

        if (songsSkippedWithoutLyrics.length) {
            console.warn(`[ChurchTools] Skipped ${songsSkippedWithoutLyrics.length} unmatched song(s) because no lyrics were available: ${songsSkippedWithoutLyrics.join(", ")}`)
            lyricCheckWarning = [lyricCheckWarning, translateText("churchtools.skipped_unmatched_songs", null, [String(songsSkippedWithoutLyrics.length)])].filter(Boolean).join(" ")
        }

        // Create Bible verse shows (only for valid, unique references)
        updateProgress("bible", translateText("popup.import_bible"))
        const flatVerses: string[] = (Array.isArray(confirmedData.bibleVerses) ? confirmedData.bibleVerses : []).flat().filter((verse): verse is string => typeof verse === "string" && !!verse.trim())
        const uniqueVerses = [...new Set(flatVerses)]
        for (const verseRef of uniqueVerses) {
            throwIfAborted()
            const verseShow = createBibleVerseShow(verseRef, categoryId)
            if (verseShow) tempShows.push(verseShow)
        }

        // Create service team slides
        updateProgress("team", translateText("popup.import_team"))
        if (createServiceSlides) {
            throwIfAborted()
            const teamShow = createServiceTeamShow(confirmedData.serviceLeads || [], categoryId, { showImages: importOptions.showTeamImages, showNicknames: importOptions.showTeamNicknames })
            if (teamShow) tempShows.push(teamShow)
        }

        // Handle attachments (event files). They are downloaded only now, after
        // the user confirmed, and only when attachments were actually selected.
        let convertedFiles: ConvertedFile[] = confirmedData.convertedFiles || []
        const hasSelectedFiles = (confirmedData.eventFiles || []).some((f) => f.domainType !== "link" && confirmedData.selectedFiles?.[f.id] !== false)
        if (importAttachments && !convertedFiles.length && confirmedData.eventFiles?.length && hasSelectedFiles) {
            updateProgress("attachments", translateText("popup.import_attachments"))
            const downloadResult = await requestMain(Main.CHURCHTOOLS_DOWNLOAD_FILES, {
                eventFiles: confirmedData.eventFiles,
                options: {
                    convertPptxToPdf: convertPptxToSlides,
                    maxAttachmentSizeMB: importOptions.maxAttachmentSizeMB,
                    selectedFiles: confirmedData.selectedFiles
                }
            })
            if (downloadResult?.success) {
                convertedFiles = downloadResult.files as ConvertedFile[]
            } else {
                console.error("ChurchTools attachment download failed:", downloadResult?.error)
                newToast("churchtools.attachments_failed")
            }
        }
        throwIfAborted()
        convertedFilesForReport = convertedFiles
        if (importAttachments && convertedFiles.length) {
            await handleAttachments(convertedFiles, categoryId, tempShows, {
                convertPptxToSlides,
                convertPdfToSlides,
                importImagesAsSlides,
                selectedFiles: confirmedData.selectedFiles,
                throwIfAborted
            })
        }
        throwIfAborted()
    } catch (error) {
        const aborted = abortController.signal.aborted || (error instanceof Error && error.name === "AbortError")
        // Keep everything that was imported before the failure. Only restore the
        // previous workspace when the import never navigated to its project.
        if (!projectOpened) {
            activeProject.set(previousActiveProject)
            activeShow.set(previousActiveShow)
            activePage.set(previousActivePage)
        }
        if (!projectOpened && tempShows.length) setTempShows(tempShows, { suppressFinishedToast: true })
        if (aborted) {
            activePopup.set(null)
            newToast("churchtools.import_cancelled")
            return null
        }
        console.error("ChurchTools import failed:", error)
        throw error instanceof Error ? error : new Error(String(error))
    } finally {
        importRunning = false
        unsubscribeAbort()
    }

    if (tempShows.length) setTempShows(tempShows, { suppressFinishedToast: true })

    // Create a project containing the imported shows, so the import is visible
    // on the left side (Projects) and not only buried in the show category.
    if (confirmedData.event?.name) {
        // Exact ChurchTools event name + date, so regular services named "Gottesdienst"
        // do not overwrite each other in the projects list.
        const projectName = getChurchToolsProjectName(confirmedData.event)
        // Re-importing the same event updates the existing project instead of duplicating it.
        // Match by the ChurchTools event id first, so two different events that happen to
        // share name and date still get separate projects. Projects from older versions
        // have no event id stored, so fall back to the name for those only.
        const eventId = confirmedData.event.id
        const allProjects = Object.entries(get(projects)) as [string, ChurchToolsProject][]
        const byEventId = confirmedData.forceNewProject ? [] : allProjects.filter(([, p]) => p.origin === "churchtools" && p.churchtoolsEventId != null && String(p.churchtoolsEventId) === String(eventId))
        const byName = confirmedData.forceNewProject ? [] : allProjects.filter(([, p]) => p.origin === "churchtools" && p.churchtoolsEventId == null && p.name === projectName)
        const matches = byEventId.length ? byEventId : byName
        // use the most recent match, so older duplicates are not picked
        const existingProject = matches[matches.length - 1] as [string, ChurchToolsProject] | undefined
        const projectId = existingProject ? existingProject[0] : uid()
        const existingProjectData = existingProject?.[1] || null
        // Combine the agenda plan (sections + block shows) with the remaining created shows
        // (songs, Bible verses, service team, attachments). Block shows are already part of
        // planItems, so skip them here to avoid listing them twice in the project.
        const planShowIds = new Set(planItems.filter((i) => i.type === "show").map((i) => i.id))
        const tempShowItems = tempShows.map(({ id, show }) => ({ id, name: show?.name || "", type: "show" as const })).filter((item) => !planShowIds.has(item.id))
        // Existing songs matched to the FreeShow database are linked by their show id
        const usedShowIds = new Set([...planItems, ...tempShowItems].map((item) => item.id))
        const existingSongItems = matchedSongItems.filter((item) => {
            if (usedShowIds.has(item.id)) return false
            usedShowIds.add(item.id)
            return true
        })
        let projectShows: ProjectShowRef[] = [...planItems, ...tempShowItems, ...existingSongItems, ...linkedMediaItems]
        if (existingProjectData) {
            const newIds = new Set(projectShows.map((item) => item.id))
            const normalizeName = (value: string) =>
                (value || "")
                    .normalize("NFKC")
                    .toLowerCase()
                    .replace(/[^\p{L}\p{N}\s]/gu, "")
                    .replace(/\s+/g, " ")
                    .trim()
            const eventSectionPrefix = `churchtools:${eventId}:agenda-section:`
            const eventLinkPrefix = `churchtools:${eventId}:link:`
            const generatedSectionNames = new Set(planItems.filter((item) => item.type === "section").map((item) => normalizeName(item.name || "")))
            const preserved = (Array.isArray(existingProjectData.shows) ? existingProjectData.shows : []).filter((item) => {
                if (newIds.has(item.id)) return false
                if (String(item.providerItemId || "").startsWith(eventLinkPrefix)) return false

                // Replace sections generated by this ChurchTools event. Older imports
                // had no providerItemId, so exact generated section names are used as
                // a backwards-compatible cleanup key.
                if (item.type === "section") {
                    const providerItemId = String(item.providerItemId || "")
                    if (providerItemId.startsWith(eventSectionPrefix)) return false
                    if (!providerItemId && generatedSectionNames.has(normalizeName(item.name))) return false
                }

                // Replace unchanged generated ChurchTools shows from the previous
                // import, but preserve any ChurchTools show the user has edited.
                const existingShow = get(shows)[item.id]
                if (existingShow?.origin === "churchtools" && isUnmodifiedChurchToolsShow(existingShow)) return false
                return true
            })
            projectShows = [...projectShows, ...preserved]
        }
        history({
            id: "UPDATE",
            newData: {
                data: {
                    // Keep project metadata (created, notes, timeline, archived,
                    // sectionsCollapsed, ...) on re-imports; UPDATE replaces the object.
                    ...(existingProjectData || {}),
                    name: existingProjectData?.name || projectName,
                    parent: existingProjectData?.parent ?? "/",
                    shows: projectShows,
                    origin: "churchtools",
                    churchtoolsEventId: confirmedData.event.id,
                    ...(existingProjectData ? {} : { created: Date.now(), modified: Date.now(), used: Date.now() })
                }
            },
            oldData: { id: projectId },
            location: { page: "show", id: "project" }
        })
        // Persist all imported shows and the ChurchTools project before switching
        // away from the user's current project. A renderer-only store update is
        // not enough: FreeShow writes projects and activeProject through Main.SAVE.
        await saveChurchToolsState()
        // Use the same navigation path as opening a project from FreeShow's
        // project list. Setting activeProject alone does not leave the project
        // browser or select an item in the newly imported project.
        // The native drawer-to-project action also switches to the Show page.
        activePage.set("show")
        openProject(projectId, false)
        projectOpened = true
        reportProjectId = projectId
        reportProjectName = projectName
        // Link the calendar event to the imported project so it can be opened
        // directly from the calendar.
        if (confirmedData.event?.id != null) {
            eventsStore.update((allEvents) => {
                const calendarEvent = allEvents[`churchtools_${confirmedData.event?.id}`]
                if (calendarEvent) calendarEvent.action = { id: "id_select_project", data: { id: projectId } }
                return allEvents
            })
        }

        // Open a song first so the imported lyrics are on screen immediately;
        // if the event had no selected songs, fall back to the first agenda show.
        const firstSongIndex = projectShows.findIndex((item) => (item.type || "show") === "show" && importedSongIds.has(item.id))
        const firstShowIndex = projectShows.findIndex((item) => (item.type || "show") === "show")
        const initialItemIndex = firstSongIndex >= 0 ? firstSongIndex : firstShowIndex
        if (initialItemIndex >= 0) openProjectItem(projectId, initialItemIndex)

        // Persist the new activeProject only after the imported content and project
        // have been saved successfully and the native project navigation completed.
        await saveChurchToolsState()
    } else if (tempShows.length) {
        await saveChurchToolsState()
    }

    activePopup.set(null)
    newToast("main.finished")
    if (lyricCheckWarning) newToast(lyricCheckWarning)

    const converted = convertedFilesForReport
    return {
        projectId: reportProjectId,
        projectName: reportProjectName,
        songsImported: importedSongIds.size,
        songsSkipped: songsSkippedWithoutLyrics.length + songsSkippedLinkOnly.length,
        agendaItems: planItems.length,
        filesImported: converted.filter((file) => file.type !== "error").length,
        filesFailed: converted.filter((file) => file.type === "error").length,
        warnings: [lyricCheckWarning].filter(Boolean),
        details: [...songsSkippedWithoutLyrics.map((name) => `Skipped song (no lyrics): ${name}`), ...converted.filter((file) => file.type === "error").map((file) => `Failed file: ${file.title} – ${file.error || "unknown error"}`)]
    }
}

/**
 * Waits for the main-process save response. The project store and activeProject
 * are persisted together by the existing save pipeline.
 */
async function saveChurchToolsState(): Promise<void> {
    // Await the main-process save acknowledgement. The main save queue guarantees
    // this write runs after any save already in progress instead of being dropped.
    await save(false, {})
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Extracts lyrics from a ChurchTools song's default arrangement
 * Parses the SongBeamer format content from _sng_header
 */
function extractSongLyrics(ctSong: ChurchToolsSong): string[] | null {
    // Prefer lyrics matched from the user's local song folder
    if (Array.isArray(ctSong?.localLyrics) && ctSong.localLyrics.length) return ctSong.localLyrics

    // Then lyrics parsed from the ChurchTools arrangement's .sng file
    if (Array.isArray(ctSong?.sngLyrics) && ctSong.sngLyrics.length) return ctSong.sngLyrics

    if (!ctSong?.arrangements?.length) return null

    const arrangement = getSelectedChurchToolsArrangement(ctSong)
    if (!arrangement?._sng_header?.length) return null

    // Parse SongBeamer format from _sng_header. The shared parser also supports
    // plain-text arrangements that do not contain section markers.
    const lyrics = parseSongBeamerLyrics(arrangement._sng_header.join("\n"))
    return lyrics.length ? lyrics : null
}

// ============================================================================
// Preview Generation
// ============================================================================

/**
 * Generates preview data and opens the import preview popup
 *
 * @param data - Raw ChurchTools import data
 */
export function buildChurchToolsPreview(data: ChurchToolsImportData) {
    // Match songs with existing FreeShow database
    const matchedSongs = matchSongsWithFreeShow(data.songs || [])

    // Detect Bible verses in agenda
    const agendaItems = data.agenda?.items || []
    const bibleVerses = detectBibleVerses({ ...(data.agenda || { id: 0 }), items: agendaItems })

    // Create preview data structure
    return {
        event: data.event,
        agendaItems: agendaItems.map((item, index) => {
            const songData = item.song ? data.songs?.find((s) => s.id === item.song?.songId) : null
            return {
                index,
                type: item.type,
                title: item.type === "song" ? stripChurchToolsImportedSuffix(songData?.name || item.title || "") : item.title,
                song: item.song
                    ? {
                          ...item.song,
                          matched: matchedSongs.find((m) => m.churchToolsSong.id === item.song?.songId),
                          lyrics: songData ? extractSongLyrics(songData) : null
                      }
                    : null,
                bibleVerses: bibleVerses[index] || [],
                hasAttachment: data.eventFiles && data.eventFiles.length > 0
            }
        }),
        songs: matchedSongs,
        serviceLeads: data.serviceLeads || [],
        // Map domainIdentifier to id for preview component compatibility
        eventFiles: (data.eventFiles || []).map((f) => ({
            ...f,
            id: f.domainIdentifier || f.id
        })),
        convertedFiles: data.convertedFiles,
        attachmentOptions: data.attachmentOptions,
        // The preview UI shows a flat list with per-verse checkboxes.
        // Keep one entry per verse while preserving the agenda-item mapping
        // above (`bibleVerses[index]`).
        bibleVerses: [...new Set(bibleVerses.flat())]
    }
}

export type ChurchToolsPreviewData = ReturnType<typeof buildChurchToolsPreview>

function showImportPreview(data: ChurchToolsImportData): void {
    try {
        importPreviewData.set(buildChurchToolsPreview(data))
        activePopup.set("churchtools_import_preview")
    } catch (error) {
        // Surface the error instead of leaving the "importing" alert stuck forever
        console.error("ChurchTools preview failed:", error)
        const detail = translateChurchToolsErrorDetail(error)
        alertMessage.set(detail ? `${translateText("churchtools.import_failed")}: ${detail}` : translateText("churchtools.import_failed"))
        activePopup.set("alert")
    }
}

// ============================================================================
// Song Matching
// ============================================================================

/**
 * Matches ChurchTools songs against existing FreeShow database
 * Priority: CCLI > Title+Artist > Title only
 *
 * @param churchToolsSongs - Songs from ChurchTools event
 * @returns Array of matched songs with confidence scores
 */
function matchSongsWithFreeShow(churchToolsSongs: ChurchToolsSong[]): MatchedSong[] {
    const freeShowShows = get(shows)
    const cachedShows = get(showsCache)

    // Prefer the user's own FreeShow library over imported ChurchTools entries.
    const libraryShows = Object.entries(freeShowShows).filter(([, show]) => show.origin !== "churchtools")
    const candidateShows = libraryShows

    const candidates = candidateShows.map(([id, show]) => {
        const fullShow = cachedShows[id]
        return {
            id,
            name: show.name,
            artist: fullShow?.meta?.artist || fullShow?.meta?.author || "",
            ccli: show.quickAccess?.metadata?.CCLI || fullShow?.meta?.CCLI || ""
        }
    })

    return churchToolsSongs.map((sourceSong) => {
        const churchToolsSong = { ...sourceSong, name: stripChurchToolsImportedSuffix(sourceSong.name) }
        const match = matchChurchToolsSong(churchToolsSong, candidates)
        if (match.ambiguous) {
            console.warn(`[ChurchTools] Ambiguous FreeShow song match for "${churchToolsSong.name}". No library show was selected.`)
        }

        return {
            churchToolsSong,
            freeShowShowId: match.candidate?.id,
            freeShowShowName: match.candidate?.name,
            confidence: match.confidence,
            matchType: match.matchType
        }
    })
}

// ============================================================================
// Bible Verse Detection
// ============================================================================

/**
 * Detects Bible verse references in agenda items
 *
 * @param agenda - ChurchTools agenda with items
 * @returns Array of verse references per agenda item
 */
function detectBibleVerses(agenda: ChurchToolsAgenda): string[][] {
    // Regex matches common Bible verse formats:
    // - "John 3:16"
    // - "1 Corinthians 13:4-7"
    // - "Psalm 23:1, 23:4"
    // - "Genesis 1:1-31"
    const verseRegex = /\b([1-3]?\s?[A-Za-zÄÖÜäöüß]+\s+\d+:\d+(?:-\d+)?(?:,\s*\d+:\d+(?:-\d+)?)*|[A-Za-zÄÖÜäöüß]+\s+\d+:\d+(?:-\d+)?)\b/g
    const results: string[][] = []

    for (const item of agenda?.items || []) {
        const verses: string[] = []
        const text = (item.title || "") + " " + (item.type === "text" ? item.title || "" : "")

        let match
        while ((match = verseRegex.exec(text)) !== null) {
            verses.push(match[1].trim())
        }

        results.push(verses)
    }

    return results
}

// ============================================================================
// Attachment Handling
// ============================================================================

/**
 * Processes converted attachment files and creates appropriate shows
 *
 * @param convertedFiles - Array of downloaded and converted files
 * @param categoryId - Category for created shows
 * @param tempShows - Array to push created shows into
 * @param options - Processing options for different file types
 */
async function handleAttachments(
    convertedFiles: ConvertedFile[],
    categoryId: string,
    tempShows: { id: string; show: ChurchToolsImportedShow }[],
    options: {
        convertPptxToSlides: boolean
        convertPdfToSlides: boolean
        importImagesAsSlides: boolean
        selectedFiles?: Record<string, boolean>
        throwIfAborted?: () => void
    }
): Promise<void> {
    for (const file of convertedFiles) {
        options.throwIfAborted?.()
        // respect the per-file checkboxes from the preview (files are selected by default)
        if (options.selectedFiles && file.id != null && options.selectedFiles[file.id] === false) continue
        if (!file.localPath || file.type === "error") {
            continue
        }

        // Check if file is selected (if selection is provided)
        if (options.selectedFiles && options.selectedFiles[file.id] === false) continue

        try {
            const originalType = (file.originalType || file.type).toLowerCase()
            const isPowerPoint = originalType === "pptx" || originalType === "ppt"

            if (file.type === "pdf" && (isPowerPoint ? options.convertPptxToSlides : options.convertPdfToSlides)) {
                // A converted PowerPoint must follow the PowerPoint toggle, not the
                // independent "convert ordinary PDFs" toggle.
                const pdfShow = await importPdfAsSlides(file.localPath, file.originalUrl, categoryId, file.title)
                options.throwIfAborted?.()
                if (pdfShow) tempShows.push(pdfShow)
            } else if ((file.type === "pptx" || file.type === "ppt") && options.convertPptxToSlides) {
                // A PowerPoint conversion can fail when LibreOffice/PowerPoint is absent.
                // Never pass the original PPTX bytes to the PDF renderer.
                console.warn(`[ChurchTools] PowerPoint attachment was downloaded but could not be converted: ${file.title}`)
            } else if (file.type === "sng") {
                // SongBeamer .sng file - parse and import as a song show
                const sngShow = await importSngFile(file.localPath, file.originalUrl, categoryId, file.title)
                if (sngShow) tempShows.push(sngShow)
            } else if (["jpg", "jpeg", "png", "gif", "webp", "bmp"].includes(file.type) && options.importImagesAsSlides) {
                // Import image as a slide
                const imageShow = createMediaSlideShow(file.localPath, file.originalUrl, categoryId, file.title, "image")
                if (imageShow) tempShows.push(imageShow)
            } else if (["mp4", "mov", "webm", "m4v"].includes(file.type)) {
                // Import video as a slide with a video background
                const videoShow = createMediaSlideShow(file.localPath, file.originalUrl, categoryId, file.title, "video")
                if (videoShow) tempShows.push(videoShow)
            }
        } catch (error) {
            console.error(`Failed to process attachment ${file.originalUrl}:`, error)
        }
    }
}

/**
 * Imports each rendered PDF page as a background slide in the ChurchTools project
 *
 * @param pdfPath - Local path to PDF file
 * @param originalUrl - Original ChurchTools URL for reference
 * @param categoryId - Category for the show
 * @returns Show object or null on failure
 */
async function importPdfAsSlides(pdfPath: string, originalUrl: string, categoryId: string, displayName?: string): Promise<{ id: string; show: ChurchToolsImportedShow } | null> {
    // Render every PDF page and wait for the main process to finish before creating
    // the ChurchTools show. This keeps all pages inside the imported ChurchTools project
    // instead of creating a detached show in FreeShow's generic Converted category.
    const renderedPdf = await requestMain(Main.PDF_TO_IMAGE, { filePath: pdfPath, returnImagesOnly: true }, undefined, 5 * 60 * 1000)
    if (!renderedPdf?.images?.length) {
        console.error(`[ChurchTools] PDF attachment could not be rendered: ${displayName || originalUrl}`)
        return null
    }

    const layoutId = uid()
    const show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.origin = "churchtools"
    // originalUrl is a query string (?q=public/filedownload&id=...&filename=...) - prefer the ChurchTools title.
    const fileName = displayName || renderedPdf.name || decodeURIComponent(originalUrl.split("filename=")[1]?.split("&")[0] || "") || pdfPath.split("/").pop() || "PDF"
    const pdfName = `Anhang: ${fileName}`
    const existingId = findExistingChurchToolsShowId(pdfName)
    show.name = checkName(pdfName, existingId || uid())

    // Each rendered PDF page becomes a background on its own FreeShow slide.
    const slides: Record<string, Slide> = {}
    const layoutSlides: SlideData[] = []
    const media: Show["media"] = {}

    renderedPdf.images.forEach((imagePath, index) => {
        const slideId = uid()
        const backgroundId = uid()
        slides[slideId] = {
            group: null,
            color: null,
            settings: {},
            notes: "",
            items: []
        }
        layoutSlides.push({
            id: slideId,
            background: backgroundId,
            mediaTransition: { type: "none", duration: 0, easing: "linear" }
        })
        media[backgroundId] = {
            path: imagePath,
            name: `${fileName} – ${index + 1}`,
            videoType: "foreground"
        }
    })

    show.slides = slides
    show.layouts = {
        [layoutId]: {
            name: "Main",
            notes: "",
            slides: layoutSlides
        }
    }
    show.media = media
    show.meta = initializeMetadata({ title: show.name })

    markChurchToolsShow(show)
    return { id: existingId || uid(), show }
}

/**
 * Creates a show with a single media slide
 *
 * @param mediaPath - Local path to the media file
 * @param originalUrl - Original ChurchTools URL for reference
 * @param categoryId - Category for the show
 * @param displayName - Real file title from ChurchTools
 * @param kind - Media type, image or video
 * @returns Show object
 */
function createMediaSlideShow(mediaPath: string, originalUrl: string, categoryId: string, displayName?: string, kind: "image" | "video" = "image"): { id: string; show: ChurchToolsImportedShow } {
    const layoutId = uid()
    const show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.origin = "churchtools"
    // originalUrl is a query string - prefer the real file title
    const fileName = displayName || decodeURIComponent(originalUrl.split("filename=")[1]?.split("&")[0] || "") || mediaPath.split("/").pop() || kind
    const mediaName = `${kind === "video" ? "Video" : "Bild"}: ${fileName}`
    const existingId = findExistingChurchToolsShowId(mediaName)
    show.name = checkName(mediaName, existingId || uid())

    const slideId = uid()
    const backgroundId = uid()

    const slides = {
        [slideId]: {
            group: null,
            color: null,
            settings: {},
            notes: "",
            items: []
        }
    }

    show.slides = slides
    show.layouts = {
        [layoutId]: {
            name: "Main",
            notes: "",
            slides: [{ id: slideId, background: backgroundId, mediaTransition: { type: "none", duration: 0, easing: "linear" } }]
        }
    }
    show.media = {
        [backgroundId]: { path: mediaPath, name: fileName, videoType: "foreground" }
    }
    show.meta = initializeMetadata({ title: show.name })

    markChurchToolsShow(show)
    return { id: existingId || uid(), show }
}

/**
 * Parses and imports SongBeamer (.sng) file as a FreeShow show
 *
 * @param sngPath - Local path to .sng file
 * @param originalUrl - Original ChurchTools URL for reference
 * @param categoryId - Category for the show
 * @param displayName - Real file title from ChurchTools (originalUrl is only a query string)
 * @returns Show object or null on failure
 */
async function importSngFile(sngPath: string, originalUrl: string, categoryId: string, displayName?: string): Promise<{ id: string; show: ChurchToolsImportedShow } | null> {
    // Read through Electron IPC: Node integration is disabled in production renderers.
    // The main process detects UTF-8/UTF-16/ANSI encodings before returning the text.
    const file = await requestMain(Main.READ_FILE, { path: sngPath, decodeTextBuffer: true })
    const sngContent = file?.content || ""
    if (!sngContent.trim()) return null

    const layoutId = uid()
    const show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.origin = "churchtools"

    // Real SongBeamer .sng: "#Key=Value" header lines, slides separated by dash lines ("--", "---", "-----", ...)
    const sections = sngContent.replace(/\r/g, "").split(/(?:^|\n)-{2,}[ \t]*\n/)

    // read a few header values from the first section
    let title = ""
    let ccli = ""
    for (const line of (sections[0] || "").split("\n")) {
        if (line.startsWith("#Title=")) title = line.slice(7).trim()
        else if (line.startsWith("#CCLI=")) ccli = (line.slice(6).match(/^\d+/) || [""])[0]
    }
    const fallbackName = displayName || decodeURIComponent(originalUrl.split("filename=")[1]?.split("&")[0] || "") || sngPath.split("/").pop() || "song"
    const sngName = `Lied: ${title || fallbackName.replace(/\.sng$/i, "")}`
    const existingId = findExistingChurchToolsShowId(sngName)
    show.name = checkName(sngName, existingId || uid())

    const slides: Record<string, Slide> = {}
    const layoutSlides: SlideData[] = []

    for (const section of sections) {
        // drop metadata ("#...") and chord-marker ("$$...") lines
        const lines = section
            .split("\n")
            .map((l) => l.trim())
            .filter((l) => l !== "" && !l.startsWith("#") && !l.startsWith("$$"))
        if (!lines.length) continue
        const slideId = uid()
        slides[slideId] = newSlide({
            items: [
                {
                    style: DEFAULT_ITEM_STYLE,
                    lines: lines.map((line) => ({ align: "", text: [{ style: "", value: line }] }))
                }
            ]
        })
        layoutSlides.push({ id: slideId })
    }
    if (!layoutSlides.length) return null

    show.slides = slides
    show.layouts = {
        [layoutId]: {
            name: "Main",
            notes: "",
            slides: layoutSlides
        }
    }
    show.media = {}
    show.meta = initializeMetadata({
        title: title || show.name,
        CCLI: ccli || undefined
    })

    markChurchToolsShow(show)
    return { id: existingId || uid(), show }
}

// ============================================================================
// Show Creation Functions
// ============================================================================

/**
 * Stable fingerprint of the generated show content (slides/layouts/metadata/media).
 * Stored on the imported show so a re-import can detect whether the user edited
 * it afterwards and therefore must not overwrite those edits.
 */
function getChurchToolsContentHash(show: ChurchToolsImportedShow): string {
    const content = JSON.stringify({ slides: show.slides, layouts: show.layouts, media: show.media, meta: show.meta }, (key, value) => (key === "timestamps" || key === "id" || key === "churchtoolsHash" ? undefined : value))
    let hash = 5381
    for (let i = 0; i < content.length; i++) hash = ((hash << 5) + hash + content.charCodeAt(i)) | 0
    return String(hash)
}

/**
 * Finds an already imported ChurchTools show with the same name, so re-importing
 * the same event updates the existing show instead of creating a duplicate (" 2").
 * Existing shows that were edited by the user are NOT reused: overwriting them
 * with freshly generated content would silently destroy those edits. In that case
 * the caller creates a new revision (checkName adds " 2", " 3", ...).
 */
function findExistingChurchToolsShowId(name: string): string {
    if (!name) return ""
    // Do NOT strip trailing digits: "Hosanna 1" and "Hosanna 2" are different songs.
    // Use the same sanitization as checkName()/formatToFileName() so the lookup
    // key matches the actually stored FreeShow name (e.g. ":" -> ",").
    const normalize = (n: string) =>
        formatToFileName(
            String(n || "")
                .replace(/\s*\((?:importiert|imported)\)\s*$/i, "")
                .replace(/[/\\]+/g, " ")
        )
            .toLowerCase()
            .replace(/\s+/g, " ")
            .trim()
    const target = normalize(name)
    const match = Object.entries(get(shows)).find(([, rawShow]) => {
        const s = rawShow as ChurchToolsImportedShow
        if (s.origin !== "churchtools" || normalize(s.name) !== target) return false
        const storedHash = s.meta?.churchtoolsHash
        if (storedHash) return storedHash === getChurchToolsContentHash(s)
        // Legacy imports have no fingerprint. Treat a clearly later modification
        // as a user edit; the import itself only touches the show immediately.
        const created = Number(s.timestamps?.created || 0)
        const modified = Number(s.timestamps?.modified || 0)
        return !created || !modified || modified - created < 5000
    })
    return match ? match[0] : ""
}

/** Stores the fingerprint on the generated show (called by every show factory). */
function markChurchToolsShow(show: ChurchToolsImportedShow): void {
    show.meta = show.meta || {}
    show.meta.churchtoolsHash = getChurchToolsContentHash(show)
}

/**
 * Builds a FreeShow show from a list of agenda items.
 *
 * @param name - Show name
 * @param agendaItems - ChurchTools agenda items (already confirmed)
 * @param categoryId - Category for the show
 * @param eventMeta - Event metadata for the show meta
 * @returns Show object
 */
function createShowFromAgendaItems(name: string, agendaItems: ChurchToolsAgendaItem[], categoryId: string): { id: string; show: ChurchToolsImportedShow } {
    const layoutId = uid()
    const existingId = findExistingChurchToolsShowId(name)
    const show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.origin = "churchtools"
    show.name = checkName(name, existingId || uid())

    const slides: Record<string, Slide> = {}
    const layoutSlides: SlideData[] = []

    agendaItems.forEach((item, index) => {
        const slideId = uid()
        let items: Item[] = []

        if (item.type === "header") {
            items = [
                {
                    style: DEFAULT_ITEM_STYLE,
                    lines: [{ align: "center", text: [{ style: "heading", value: item.title }] }]
                }
            ]
        } else if (item.type === "text" || !["header", "song"].includes(item.type)) {
            items = [
                {
                    style: DEFAULT_ITEM_STYLE,
                    lines: String(item.title || "")
                        .split("\n")
                        .map((line: string) => ({ align: "", text: [{ style: "", value: line }] }))
                }
            ]
        } else if (item.type === "song" && item.song) {
            // Song title slide only (lyrics are in separate song shows)
            items = [
                {
                    style: DEFAULT_ITEM_STYLE,
                    lines: [{ align: "center", text: [{ style: "heading", value: `🎵 ${item.song.title || item.title || translateText("churchtools.song")}` }] }]
                }
            ]
        }

        const noteParts = [item.title, item.type === "song" ? item.song?.arrangement : "", item.type === "song" ? item.song?.key : ""].filter(Boolean)
        slides[slideId] = newSlide({ items, notes: noteParts.length ? `ChurchTools: ${noteParts.join(" · ")}` : `ChurchTools agenda item ${index + 1}` })
        layoutSlides.push({ id: slideId })
    })

    show.slides = slides
    show.layouts = {
        [layoutId]: {
            name: "Main",
            notes: "",
            slides: layoutSlides
        }
    }
    show.media = {}
    show.meta = initializeMetadata({ title: name })

    markChurchToolsShow(show)
    return { id: existingId || uid(), show }
}

/**
 * Returns true only while a generated ChurchTools show still matches its import
 * fingerprint (or is an untouched legacy import without a fingerprint).
 */
function isUnmodifiedChurchToolsShow(show: ChurchToolsImportedShow): boolean {
    const storedHash = show?.meta?.churchtoolsHash
    if (storedHash) return storedHash === getChurchToolsContentHash(show)
    const created = Number(show?.timestamps?.created || 0)
    const modified = Number(show?.timestamps?.modified || 0)
    return !created || !modified || modified - created < 5000
}

/**
 * Builds the FreeShow project plan in ChurchTools agenda order. Song references
 * are resolved to their imported or matched library shows, while non-song items
 * are grouped into consecutive content blocks between songs.
 */
function createAgendaPlan(data: ConfirmedChurchToolsImportData, categoryId: string, songItemsByChurchToolsId: Map<number, ProjectShowRef>): { shows: { id: string; show: ChurchToolsImportedShow }[]; projectItems: ProjectShowRef[] } {
    const fallbackName = data.event ? getChurchToolsProjectName(data.event) : "Gottesdienst"
    const sequence = buildChurchToolsAgendaSequence(data.agendaItems || [], fallbackName)
    const projectItems: ProjectShowRef[] = []
    const generatedShows: { id: string; show: ChurchToolsImportedShow }[] = []

    for (const entry of sequence) {
        if (entry.type === "section") {
            projectItems.push({
                id: uid(5),
                type: "section",
                name: entry.title,
                providerItemId: `churchtools:${data.event?.id ?? "unknown"}:agenda-section:${entry.sectionIndex}`
            })
            if (data.importOptions?.importHeadersAsSlides) {
                const headerShow = createShowFromAgendaItems(entry.title, [{ title: entry.title, type: "header", meta: { modifiedDate: new Date().toISOString() } }], categoryId)
                generatedShows.push(headerShow)
                projectItems.push({ id: headerShow.id, type: "show", name: headerShow.show.name })
            }
            continue
        }

        if (entry.type === "song") {
            const songItem = songItemsByChurchToolsId.get(entry.songId)
            if (songItem) projectItems.push({ ...songItem })
            continue
        }

        const show = createShowFromAgendaItems(entry.name, entry.items, categoryId)
        generatedShows.push(show)
        projectItems.push({ id: show.id, type: "show", name: show.show.name })
    }

    return { shows: generatedShows, projectItems }
}

/**
 * Creates a song show from ChurchTools song data
 *
 * @param ctSong - ChurchTools song object
 * @param categoryId - Category for the show
 * @returns Show object or null
 */
function createSongShow(ctSong: ChurchToolsSong, categoryId: string): { id: string; show: ChurchToolsImportedShow } | null {
    const song = { ...ctSong, name: stripChurchToolsImportedSuffix(ctSong.name) }
    const layoutId = uid()
    const show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.origin = "churchtools"
    const existingSongId = findExistingChurchToolsShowId(song.name)
    show.name = checkName(song.name, existingSongId || uid())

    const slides: Record<string, Slide> = {}
    const layoutSlides: SlideData[] = []

    // Use the same extraction path as the import preview so the preview and
    // the resulting slides cannot disagree about whether lyrics are available.
    const lyrics = extractSongLyrics(song)
    if (lyrics) {
        for (const part of splitLyricsIntoSlides(lyrics)) {
            const slideId = uid()
            slides[slideId] = newSlide({
                ...(part.group ? { group: part.group } : {}),
                items: [
                    {
                        style: DEFAULT_ITEM_STYLE,
                        lines: part.lines.map((line: string) => ({ align: "center", text: [{ style: "", value: line }] }))
                    }
                ],
                notes: `ChurchTools Song Lyrics: ${song.name}`
            })
            layoutSlides.push({ id: slideId })
        }
    }

    // Do not create title-only placeholders. When ChurchTools has no lyric data,
    // the user should link the existing FreeShow .show from the library instead.
    if (!layoutSlides.length) {
        console.warn(`[ChurchTools] Skipping "${song.name}": no lyrics were available and no existing FreeShow show matched it.`)
        return null
    }

    show.slides = slides
    show.layouts = {
        [layoutId]: {
            name: "Main",
            notes: "",
            slides: layoutSlides
        }
    }
    show.media = {}
    const arrangement = getSelectedChurchToolsArrangement(song)
    show.meta = initializeMetadata({
        title: song.name,
        artist: song.author ?? undefined,
        copyright: song.ccli ? `CCLI #${song.ccli}` : undefined,
        CCLI: song.ccli ?? undefined,
        key: arrangement?.key || ""
    })
    const tagNames = [...new Set((song.tags || []).map((tag) => tag.name).filter(Boolean))]
    if (tagNames.length) show.metadata = { tags: tagNames }

    markChurchToolsShow(show)
    return { id: existingSongId || uid(), show }
}

/**
 * Creates a Bible verse show
 *
 * @param verseRef - Bible verse reference (e.g., "John 3:16")
 * @param categoryId - Category for the show
 * @returns Show object
 */
function createBibleVerseShow(verseRef: string, categoryId: string): { id: string; show: ChurchToolsImportedShow } {
    const layoutId = uid()
    const show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.origin = "churchtools"
    const verseName = `Bibel: ${verseRef}`
    const existingVerseId = findExistingChurchToolsShowId(verseName)
    show.name = checkName(verseName, existingVerseId || uid())

    const slideId = uid()
    const slides = {
        [slideId]: newSlide({
            items: [
                {
                    style: DEFAULT_ITEM_STYLE,
                    lines: [{ align: "center", text: [{ style: "heading", value: verseRef }] }]
                }
            ]
        })
    }

    show.slides = slides
    show.layouts = {
        [layoutId]: {
            name: "Main",
            notes: "",
            slides: [{ id: slideId }]
        }
    }
    show.media = {}
    show.meta = initializeMetadata({ title: `Bibel: ${verseRef}` })

    markChurchToolsShow(show)
    return { id: existingVerseId || uid(), show }
}

/**
 * Creates a service team show with person data
 *
 * @param serviceLeads - Array of service leads with person data
 * @param categoryId - Category for the show
 * @param options - Optional display options
 * @param options.showImages - Whether to show person images (default: false)
 * @param options.showNicknames - Whether to show person nicknames (default: true)
 * @returns Show object
 */
function createServiceTeamShow(serviceLeads: ChurchToolsServiceLead[], categoryId: string, options: { showImages?: boolean; showNicknames?: boolean } = {}): { id: string; show: ChurchToolsImportedShow } | null {
    // No team, no slide - an empty title slide would only clutter the project.
    if (!serviceLeads.length) return null

    const layoutId = uid()
    const show = new ShowObj(false, categoryId, layoutId, Date.now(), false)
    show.origin = "churchtools"
    // no "/" in the show name - formatToFileName strips it and leaves a double space
    const teamName = "Mitarbeiter Service Team"
    const existingTeamId = findExistingChurchToolsShowId(teamName)
    show.name = checkName(teamName, existingTeamId || uid())

    const slides: Record<string, Slide> = {}
    const layoutSlides: SlideData[] = []

    // Title slide
    const titleSlideId = uid()
    slides[titleSlideId] = newSlide({
        items: [
            {
                style: DEFAULT_ITEM_STYLE,
                lines: [{ align: "center", text: [{ style: "heading", value: "Mitarbeiter / Service Team" }] }]
            }
        ]
    })
    layoutSlides.push({ id: titleSlideId })

    // One slide per service with person data
    const showImages = options.showImages !== false // Default: false (images not shown by default)
    const showNicknames = options.showNicknames !== false // Default: true (nicknames shown by default)

    for (const lead of serviceLeads) {
        const slideId = uid()

        // Create items for each person
        const personItems = lead.persons.map((person) => {
            const items: Item[] = []

            // Add person image if available and enabled
            if (showImages && person.imageUrl) {
                items.push({
                    style: DEFAULT_ITEM_STYLE,
                    lines: [{ align: "center", text: [{ style: "image", value: person.imageUrl }] }]
                })
            }

            // Add person name
            items.push({
                style: DEFAULT_ITEM_STYLE,
                lines: [{ align: "center", text: [{ style: "heading", value: person.fullname }] }]
            })

            // Add role/shortname if different and enabled
            if (showNicknames && person.shortname && person.shortname !== person.fullname.split(" ")[0]) {
                items.push({
                    style: DEFAULT_ITEM_STYLE,
                    lines: [{ align: "center", text: [{ style: "italic", value: person.shortname }] }]
                })
            }

            return items
        })

        // Flatten all person items
        const allItems = personItems.flat()

        // Add service name as heading at the top
        const serviceItems = [
            {
                style: DEFAULT_ITEM_STYLE,
                lines: [{ align: "center", text: [{ style: "heading", value: lead.serviceName }] }]
            },
            ...allItems
        ]

        slides[slideId] = newSlide({
            items: serviceItems
        })
        layoutSlides.push({ id: slideId })
    }

    show.slides = slides
    show.layouts = {
        [layoutId]: {
            name: "Main",
            notes: "",
            slides: layoutSlides
        }
    }
    show.media = {}
    show.meta = initializeMetadata({ title: "Mitarbeiter / Service Team" })

    markChurchToolsShow(show)
    return { id: existingTeamId || uid(), show }
}
