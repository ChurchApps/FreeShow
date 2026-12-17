<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { get } from "svelte/store"
    import { activePopup, alertMessage, importPreviewData, contentProviderData, popupData, projects } from "../../../stores"
    import { buildChurchToolsPreview, convertChurchTools, processChurchToolsImport } from "../../../converters/churchtools"
    import { buildConfirmedData, getDefaultImportOptions } from "./churchtools/importSelection"
    import { getAgendaIconHints } from "./churchtools/status"
    import { requestMain } from "../../../IPC/main"
    import { Main } from "../../../../types/IPC/Main"
    import { translateText } from "../../../utils/language"
    import { translateChurchToolsMessage } from "../../../utils/churchtoolsMessages"
    import Icon from "../../helpers/Icon.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../../inputs/MaterialCheckbox.svelte"
    import ImportHeader from "./churchtools/ImportHeader.svelte"
    import ImportSummary from "./churchtools/ImportSummary.svelte"
    import TabBar from "./churchtools/TabBar.svelte"
    import AgendaTab from "./churchtools/AgendaTab.svelte"
    import SongsTab from "./churchtools/SongsTab.svelte"
    import BibleTab from "./churchtools/BibleTab.svelte"
    import FilesTab from "./churchtools/FilesTab.svelte"
    import TeamTab from "./churchtools/TeamTab.svelte"
    import OptionsTab from "./churchtools/OptionsTab.svelte"
    import PreviewFooter from "./churchtools/PreviewFooter.svelte"
    import InlineError from "./churchtools/InlineError.svelte"
    import { getSongStatus, isFileSelected, isFileTooLarge } from "./churchtools/status"
    import { getAgendaSelectedCount, isAgendaImportable, isAgendaPlaceholder, toggleAgendaGroupExclusion, toggleIndex } from "./churchtools/selection"
    import type { ImportOptions, PreviewData, ServiceLead, StatusTone, TabId, TabItem } from "./churchtools/previewTypes"
    import type { ChurchToolsEvent, ChurchToolsEventFile } from "../../../../electron/contentProviders/churchtools/types"
    import { redact } from "../../../../shared/redact"
    import { CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB } from "../../../../shared/churchtoolsAttachments"

    // ========================================================================
    // State
    // ========================================================================
    let mode: "select" | "preview" = "select"
    let previewData: PreviewData | null = null
    type EventWithCounts = ChurchToolsEvent & { agendaItemCount?: number; songCount?: number; agendaError?: boolean }
    let events: EventWithCounts[] = []
    let lastEventsError = ""
    let loading = false
    let loadingEvent = false
    let closing = false

    // Per-preview selection state. Agenda items and songs are stored as the set
    // of excluded indices, matching the previous implementation.
    let excludedAgenda = new Set<number>()
    let excludedSongs = new Set<number>()
    let collapsedAgenda = new Set<number>()
    let previousPreviewData: PreviewData | null = null
    let activeTab: TabId = "agenda"
    let tabItems: TabItem[] = []
    let eventsRequestId = 0
    let showExpiredEvents = false
    let agendaOnly = true
    let forceNewProject = false
    let actionError: { message: string; detail: string; retry?: () => void; settings: boolean } | null = null

    let importOptions: ImportOptions = {
        createServiceSlides: true,
        showTeamImages: true,
        showTeamNicknames: true,
        importFiles: true,
        importSongs: true,
        linkSongsOnly: false,
        convertPptxToPdf: true,
        convertPdfToSlides: true,
        importImagesAsSlides: true,
        importHeadersAsSlides: false,
        maxAttachmentSizeMB: CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB
    }

    function applySavedAttachmentOptions(data: PreviewData | null): void {
        const options = data?.attachmentOptions || {}
        importOptions = {
            ...importOptions,
            importFiles: options.importAttachments !== false,
            convertPptxToPdf: options.convertPptxToSlides !== false,
            convertPdfToSlides: options.convertPdfToSlides !== false,
            importImagesAsSlides: options.importImagesAsSlides !== false,
            maxAttachmentSizeMB: options.maxAttachmentSizeMB || CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB
        }
    }

    function resetSelectionState(): void {
        excludedAgenda = new Set()
        excludedSongs = new Set()
        collapsedAgenda = new Set()
        activeTab = "agenda"
        forceNewProject = false
    }

    // ========================================================================
    // Lifecycle
    // ========================================================================
    onMount(() => {
        const initialData = get(importPreviewData) as PreviewData | null
        if (!initialData) {
            mode = "select"
            previewData = null
            // The subscription below is called immediately with null and loads the
            // events - calling loadEvents() here as well would request them twice.
        } else {
            previewData = initialData
            applySavedAttachmentOptions(initialData)
            resetSelectionState()
            mode = "preview"
        }

        const unsubscribe = importPreviewData.subscribe((data) => {
            const nextData = (data || null) as PreviewData | null
            if (nextData) {
                if (nextData !== previousPreviewData) {
                    resetSelectionState()
                    applySavedAttachmentOptions(nextData)
                    previousPreviewData = nextData
                }
                previewData = nextData
                mode = "preview"
            } else {
                previousPreviewData = null
                mode = "select"
                previewData = null
                if (!closing) loadEvents()
            }
        })

        return unsubscribe
    })

    onDestroy(() => {
        // Closing the popup (X/Escape) must not resume a stale preview next time.
        // During an import the popup is replaced by the progress alert - keep the
        // preview data in that case so the import can finish normally.
        if (!loading && !closing) importPreviewData.set(null)
    })

    // ========================================================================
    // Derived data
    // ========================================================================
    $: agendaRows = previewData?.agendaItems || []
    $: songRows = previewData?.songs || []
    $: bibleRows = previewData?.bibleVerses || []
    $: serviceRows = previewData?.serviceLeads || []
    $: fileRows = (previewData?.eventFiles || []).filter((file) => file.domainType === "file")
    $: linkRows = (previewData?.eventFiles || []).filter((file) => file.domainType === "link")
    $: agendaIconHints = getAgendaIconHints(agendaRows, previewData?.eventFiles || [])
    $: convertedFiles = previewData?.convertedFiles || []

    $: agendaSelectedCount = getAgendaSelectedCount(agendaRows, excludedAgenda)
    $: agendaContentSelectedCount = agendaRows.reduce((count, item, index) => count + (item.type !== "song" && isAgendaImportable(item) && !excludedAgenda.has(index) ? 1 : 0), 0)
    $: placeholderCount = agendaRows.filter(isAgendaPlaceholder).length

    $: songStatuses = songRows.map((song, index) => ({
        song,
        index,
        status: getSongStatus(song),
        selected: importOptions.importSongs && !excludedSongs.has(index) && song.import !== false
    }))
    $: songsSelectedCount = songStatuses.filter((entry) => entry.selected).length
    $: reviewSongsCount = songStatuses.filter((entry) => entry.selected && entry.status.needsReview).length
    $: errorSongsCount = songStatuses.filter((entry) => entry.selected && entry.status.tone === "error").length
    $: skippedSongsCount = songStatuses.filter((entry) => entry.selected && entry.status.skipped).length

    $: bibleSelectedCount = bibleRows.filter((verse, index) => previewData?.bibleVersesSelected?.[`${index}-${verse}`] !== false).length
    $: teamSelectedCount = importOptions.createServiceSlides ? serviceRows.filter((service) => previewData?.serviceSlidesSelected?.[service.serviceName] !== false).length : 0
    $: filesSelectedCount = importOptions.importFiles ? fileRows.filter((file) => isFileSelected(file, previewData?.selectedFiles, importOptions.maxAttachmentSizeMB)).length : 0
    $: tooLargeFilesCount = importOptions.importFiles ? fileRows.filter((file) => isFileTooLarge(file, importOptions.maxAttachmentSizeMB) && isFileSelected(file, previewData?.selectedFiles, importOptions.maxAttachmentSizeMB)).length : 0
    $: failedFilesCount = convertedFiles.filter((file) => file.type === "error").length

    $: totalSelectedCount = agendaContentSelectedCount + songsSelectedCount + bibleSelectedCount + teamSelectedCount + filesSelectedCount + (importOptions.importFiles ? linkRows.length : 0)
    $: skippedCount = skippedSongsCount + placeholderCount
    $: reviewCount = reviewSongsCount + placeholderCount + tooLargeFilesCount + errorSongsCount

    $: summaryTone = (totalSelectedCount === 0 || reviewCount > 0 ? "warning" : "success") as StatusTone
    $: summaryTitle = totalSelectedCount === 0 ? translateText("churchtools.summary_nothing_selected") : reviewCount > 0 ? translateText("churchtools.summary_review_title") : translateText("churchtools.summary_ready_title")
    $: summaryDetail = totalSelectedCount === 0 ? translateText("churchtools.summary_nothing_selected_detail") : reviewCount > 0 ? translateText("churchtools.summary_review_detail", null, [String(reviewCount)]) : translateText("churchtools.summary_ready_detail", null, [String(totalSelectedCount)])

    // Inlined as a reactive block so Svelte tracks every count as a dependency.
    $: {
        const tabs: TabItem[] = [
            {
                id: "agenda",
                label: translateText("churchtools.tab_agenda"),
                count: agendaSelectedCount,
                tone: placeholderCount > 0 ? "warning" : "",
                title: placeholderCount > 0 ? translateText("churchtools.tab_agenda_warning", null, [String(placeholderCount)]) : ""
            }
        ]

        if (songRows.length) {
            tabs.push({
                id: "songs",
                label: translateText("churchtools.songs"),
                count: songsSelectedCount,
                tone: errorSongsCount > 0 ? "error" : reviewSongsCount > 0 ? "warning" : "",
                title: errorSongsCount + reviewSongsCount > 0 ? translateText("churchtools.tab_song_warning", null, [String(errorSongsCount + reviewSongsCount)]) : ""
            })
        }
        if (bibleRows.length) tabs.push({ id: "bible", label: translateText("churchtools.bible_verses"), count: bibleSelectedCount })
        if (fileRows.length || linkRows.length) {
            tabs.push({
                id: "files",
                label: translateText("churchtools.attachments"),
                count: filesSelectedCount + (importOptions.importFiles ? linkRows.length : 0),
                tone: failedFilesCount > 0 ? "error" : tooLargeFilesCount > 0 ? "warning" : "",
                title: failedFilesCount + tooLargeFilesCount > 0 ? translateText("churchtools.tab_file_warning", null, [String(failedFilesCount + tooLargeFilesCount)]) : ""
            })
        }
        if (serviceRows.length) tabs.push({ id: "team", label: translateText("churchtools.tab_team"), count: teamSelectedCount })

        tabs.push({ id: "options", label: translateText("churchtools.tab_options") })
        tabItems = tabs
    }
    $: if (tabItems.length && !tabItems.some((tab) => tab.id === activeTab)) activeTab = tabItems[0].id

    // ========================================================================
    // ChurchTools connection / event selection
    // ========================================================================
    function getImportOptions() {
        const ct = $contentProviderData.churchtools || {}
        return {
            localSongsFolder: ct.localSongsFolder || "",
            attachmentOptions: ct.attachmentOptions
        }
    }

    const EVENT_WINDOW_DAYS = 30
    const EXPIRED_LOOKBACK_DAYS = 365

    function getEventDateRange() {
        const from = showExpiredEvents ? Date.now() - EXPIRED_LOOKBACK_DAYS * 24 * 60 * 60 * 1000 : Date.now()
        return {
            fromDate: new Date(from).toISOString(),
            toDate: new Date(Date.now() + EVENT_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
        }
    }

    function eventTime(event: ChurchToolsEvent): number {
        const value = new Date(event.startDate || 0).getTime()
        return Number.isFinite(value) ? value : 0
    }

    function isPastEvent(event: ChurchToolsEvent): boolean {
        const end = new Date(event.endDate || event.startDate || 0).getTime()
        return Number.isFinite(end) && end < Date.now()
    }

    function getImportedProject(event: ChurchToolsEvent) {
        return Object.values($projects).find((project) => {
            const churchToolsProject = project as typeof project & { churchtoolsEventId?: number | string }
            return project?.origin === "churchtools" && churchToolsProject.churchtoolsEventId != null && String(churchToolsProject.churchtoolsEventId) === String(event.id)
        })
    }

    $: orderedEvents = [...events].sort((a, b) => eventTime(a) - eventTime(b))
    $: nextEvent = orderedEvents.find((event) => !isPastEvent(event) && (event.agendaItemCount === undefined || event.agendaItemCount > 0)) || null
    $: listedEvents = [...orderedEvents.filter((event) => event !== nextEvent && !isPastEvent(event)), ...orderedEvents.filter(isPastEvent).sort((a, b) => eventTime(b) - eventTime(a))]

    $: previewImportedAt = previewData?.event ? importedAt(previewData.event as ChurchToolsEvent) : ""

    function eventCounts(event: EventWithCounts): string {
        if (event.agendaItemCount == null) return ""
        return translateText("churchtools.event_counts", null, [String(event.agendaItemCount), String(event.songCount || 0)])
    }

    function importedAt(event: ChurchToolsEvent): string {
        const project = getImportedProject(event)
        if (!project) return ""
        const timestamp = project.modified || project.created
        return timestamp ? formatDate(new Date(timestamp).toISOString()) : ""
    }

    function errorMessage(error: unknown): string {
        return error instanceof Error ? error.message : String(error ?? "")
    }

    function isAuthError(message: string): boolean {
        return /\b(401|403)\b|token|permission|authorization|auth\b/i.test(message)
    }

    function showActionError(error: unknown, options: { retry?: () => void; kind?: "load" | "import"; errorCode?: string } = {}): void {
        // Raw errors are only shown in the collapsed technical details; strip
        // tokens, cookies and URL query strings before they reach the UI.
        const detail = redact(errorMessage(error))
        const authProblem = isAuthError(detail) || options.errorCode === "auth" || options.errorCode === "permission" || options.errorCode === "missing_token"
        const translated = translateChurchToolsMessage(detail, options.errorCode)
        let message = translated
        if (authProblem) message = translateText("churchtools.token_invalid_mid_import")
        else if (options.kind === "import") message = `${translateText("churchtools.import_failed")}: ${translated}`
        else if (options.kind === "load") message = `${translateText("churchtools.load_failed")}: ${translated}`
        actionError = { message, detail, retry: options.retry, settings: authProblem }
    }

    async function loadEvents(): Promise<void> {
        // A slow, older response must never overwrite a newer one.
        const requestId = ++eventsRequestId
        loading = true
        lastEventsError = ""
        try {
            if (!$contentProviderData.churchtools?.baseUrl) {
                events = []
                lastEventsError = translateText("churchtools.enter_base_url")
                return
            }
            const result = await requestMain(Main.CHURCHTOOLS_GET_EVENTS, { ...getEventDateRange(), agendaOnly })
            if (requestId !== eventsRequestId) return
            if (result?.success) {
                events = Array.isArray(result.events) ? result.events : []
                if (!Array.isArray(result.events)) lastEventsError = translateText("churchtools.invalid_events_response")
            } else {
                events = []
                lastEventsError = result?.error ? translateChurchToolsMessage(result.error, result.errorCode) : translateText("churchtools.no_response")
            }
        } catch (error) {
            if (requestId !== eventsRequestId) return
            events = []
            lastEventsError = translateChurchToolsMessage(errorMessage(error))
            console.error("Failed to load events:", error)
        } finally {
            if (requestId === eventsRequestId) loading = false
        }
    }

    async function quickImport(event: ChurchToolsEvent): Promise<void> {
        if (loadingEvent) return
        loadingEvent = true
        actionError = null
        try {
            const result = await requestMain(Main.CHURCHTOOLS_IMPORT_EVENT, { eventId: event.id, config: getImportOptions() })
            if (!result?.success || !result.data) {
                showActionError(result?.message || translateText("churchtools.no_response"), { kind: "load", retry: () => quickImport(event), errorCode: result?.errorCode })
                return
            }

            const preview = buildChurchToolsPreview(result.data) as PreviewData
            // Quick import is only safe when every song is securely matched;
            // otherwise the user has to review the preview.
            const needsReview = (preview.songs || []).some((song) => !getSongStatus(song).secure)
            if (needsReview) {
                importPreviewData.set(preview)
                activePopup.set("churchtools_import_preview")
                return
            }

            const report = await processChurchToolsImport(buildConfirmedData(preview, getDefaultImportOptions(preview), new Set(), new Set(), forceNewProject))
            importPreviewData.set(null)
            showImportReport(report)
        } catch (error) {
            // The progress alert replaced this component - an inline error would
            // never be visible. Keep the alert open with the actual error instead.
            alertMessage.set(`${translateText("churchtools.import_failed")}: ${translateChurchToolsMessage(errorMessage(error))}`)
            activePopup.set("alert")
            console.error("ChurchTools quick import failed:", error)
        } finally {
            loadingEvent = false
        }
    }

    async function selectEvent(event: ChurchToolsEvent): Promise<void> {
        if (loadingEvent) return
        loadingEvent = true
        // A previous event's error must not stay visible for the new one.
        actionError = null
        try {
            const result = await requestMain(Main.CHURCHTOOLS_IMPORT_EVENT, {
                eventId: event.id,
                config: getImportOptions()
            })
            if (result?.success) {
                // Open the preview directly with the returned data. Pushing it through
                // IMPORT2 as well raced with the IPC reply and could close the preview.
                if (result.data) convertChurchTools(result.data)
            } else {
                actionError = null
                showActionError(result?.message || translateText("churchtools.no_response"), { kind: "load", retry: () => selectEvent(event), errorCode: result?.errorCode })
            }
        } catch (error) {
            console.error("Failed to load event:", error)
            showActionError(error, { kind: "load", retry: () => selectEvent(event) })
        } finally {
            loadingEvent = false
        }
    }

    // ========================================================================
    // Selection
    // ========================================================================
    function toggleAgendaItem(index: number): void {
        excludedAgenda = toggleIndex(excludedAgenda, index)
    }

    function toggleAgendaGroup(headerIndex: number): void {
        excludedAgenda = toggleAgendaGroupExclusion(agendaRows, excludedAgenda, headerIndex)
    }

    function toggleAgendaCollapse(headerIndex: number): void {
        collapsedAgenda = toggleIndex(collapsedAgenda, headerIndex)
    }

    function selectAllAgenda(selected: boolean): void {
        excludedAgenda = selected ? new Set<number>() : new Set(agendaRows.map((_, index) => index))
    }

    function toggleSong(index: number): void {
        excludedSongs = toggleIndex(excludedSongs, index)
    }

    function selectAllSongs(selected: boolean): void {
        excludedSongs = selected ? new Set<number>() : new Set(songRows.map((_, index) => index))
    }

    function toggleBibleVerse(verse: string, index: number): void {
        importPreviewData.update((data) => {
            if (!data) return data
            const key = `${index}-${verse}`
            const selected = { ...(data.bibleVersesSelected || {}) }
            selected[key] = selected[key] === false
            data.bibleVersesSelected = selected
            return data
        })
    }

    function selectAllBibleVerses(selected: boolean): void {
        importPreviewData.update((data) => {
            if (!data) return data
            const next: Record<string, boolean> = {}
            ;(data.bibleVerses || []).forEach((verse: string, index: number) => {
                next[`${index}-${verse}`] = selected
            })
            data.bibleVersesSelected = next
            return data
        })
    }

    function toggleServiceSlide(serviceName: string): void {
        importPreviewData.update((data) => {
            if (!data) return data
            const selected = { ...(data.serviceSlidesSelected || {}) }
            selected[serviceName] = selected[serviceName] === false
            data.serviceSlidesSelected = selected
            return data
        })
    }

    function selectAllServiceSlides(selected: boolean): void {
        importPreviewData.update((data) => {
            if (!data) return data
            const next: Record<string, boolean> = {}
            ;(data.serviceLeads || []).forEach((service: ServiceLead) => {
                next[service.serviceName] = selected
            })
            data.serviceSlidesSelected = next
            return data
        })
    }

    function toggleFileSelect(fileId: string, checked: boolean): void {
        importPreviewData.update((data) => {
            if (!data) return data
            const selected = { ...(data.selectedFiles || {}) }
            selected[fileId] = checked
            data.selectedFiles = selected
            return data
        })
    }

    function selectAllFiles(selected: boolean): void {
        importPreviewData.update((data) => {
            if (!data) return data
            const next: Record<string, boolean> = { ...(data.selectedFiles || {}) }
            ;(data.eventFiles || []).forEach((file: ChurchToolsEventFile & { id: string }) => {
                if (file.domainType === "file") next[file.id] = selected
            })
            data.selectedFiles = next
            return data
        })
    }

    // ========================================================================
    // Import confirmation
    // ========================================================================
    async function confirmImport(): Promise<void> {
        const currentPreview = previewData
        if (!currentPreview || loading) return

        loading = true
        try {
            const confirmedData = buildConfirmedData(currentPreview, importOptions, excludedAgenda, excludedSongs, forceNewProject)
            const report = await processChurchToolsImport(confirmedData)
            closing = true
            importPreviewData.set(null)
            showImportReport(report)
        } catch (error) {
            console.error("ChurchTools import failed:", error)
            // The progress alert replaced this component - an inline error would
            // never be visible. Keep the alert open with the actual error instead.
            alertMessage.set(`${translateText("churchtools.import_failed")}: ${translateChurchToolsMessage(errorMessage(error))}`)
            activePopup.set("alert")
        } finally {
            loading = false
        }
    }

    function showImportReport(report: Awaited<ReturnType<typeof processChurchToolsImport>>): void {
        if (!report) {
            activePopup.set(null)
            return
        }
        popupData.set(report)
        activePopup.set("churchtools_import_result")
    }

    function cancelImport(): void {
        closing = true
        importPreviewData.set(null)
        activePopup.set(null)
    }

    function goBack(): void {
        // Setting the store to null switches back to event selection and triggers
        // the subscription, which loads the events. Do not request them twice.
        importPreviewData.set(null)
    }

    function changeImportOption(event: CustomEvent<{ key: keyof ImportOptions; value: boolean | number }>): void {
        const { key, value } = event.detail
        importOptions = { ...importOptions, [key]: value }
    }

    function selectTab(tab: TabId): void {
        activeTab = tab
    }

    function formatDate(dateStr: string | undefined): string {
        if (!dateStr) return ""
        const date = new Date(dateStr)
        return date.toLocaleDateString(undefined, { weekday: "short", day: "2-digit", month: "short", year: "numeric" })
    }
</script>

{#if mode === "select"}
    <!-- Event Selection Mode -->
    <div class="churchtools-event-selection">
        <div class="selection-header">
            <div class="selection-title">
                <span class="selection-icon"><Icon id="calendar" size={1.25} white /></span>
                <div>
                    <h3>{translateText("churchtools.select_event")}</h3>
                    <p>{translateText("churchtools.select_event_hint")}</p>
                </div>
            </div>
            <MaterialButton variant="text" icon="refresh" title={translateText("churchtools.reload_events")} disabled={loading || loadingEvent} on:click={loadEvents} />
        </div>

        {#if actionError}
            <InlineError message={actionError.message} detail={actionError.detail} canRetry={!!actionError.retry} showSettings={actionError.settings} on:retry={() => actionError?.retry?.()} on:settings={() => activePopup.set("churchtools_config")} on:close={() => (actionError = null)} />
        {/if}

        <div class="event-filters">
            <MaterialCheckbox
                small
                label={translateText("churchtools.only_events_with_agenda")}
                checked={agendaOnly}
                on:change={(event) => {
                    agendaOnly = event.detail
                    loadEvents()
                }}
            />
            <MaterialCheckbox
                small
                label={translateText("churchtools.show_expired_events")}
                checked={showExpiredEvents}
                on:change={(event) => {
                    showExpiredEvents = event.detail
                    loadEvents()
                }}
            />
        </div>

        {#if loading}
            <div class="loading-state">
                <Icon id="refresh" size={2} class="spin" />
                <p>{translateText("churchtools.loading_events")}</p>
            </div>
        {:else if loadingEvent}
            <div class="loading-state">
                <Icon id="refresh" size={2} class="spin" />
                <p>{translateText("churchtools.importing")}</p>
            </div>
        {:else if events.length === 0}
            <div class="empty-state">
                <Icon id="calendar" size={3} white />
                {#if lastEventsError}
                    <p class="error-text">{lastEventsError}</p>
                {:else}
                    <p>{translateText("churchtools.no_upcoming_events")}</p>
                    <p class="hint">{translateText("churchtools.no_upcoming_events_hint")}</p>
                    {#if agendaOnly}
                        <MaterialButton
                            variant="outlined"
                            icon="calendar"
                            on:click={() => {
                                agendaOnly = false
                                loadEvents()
                            }}>{translateText("churchtools.show_all_events")}</MaterialButton
                        >
                    {/if}
                {/if}
            </div>
        {:else}
            <div class="events-list">
                {#if nextEvent}
                    {@const upcoming = nextEvent}
                    {@const nextImported = importedAt(upcoming)}
                    <div class="next-event-card">
                        <div class="next-event-head">
                            <span class="next-event-badge"><Icon id="calendar" size={0.75} white /> {translateText("churchtools.next_event")}</span>
                            <div class="event-info" data-event-id={upcoming.id}>
                                <h4 class="event-title">{upcoming.name}</h4>
                                <div class="event-meta">
                                    <span>{formatDate(upcoming.startDate)}</span>
                                    <span class="divider">·</span>
                                    <span>{upcoming.calendar?.title || ""}</span>
                                </div>
                                {#if upcoming.agendaError}
                                    <div class="event-counts agenda-warning"><Icon id="warning" size={0.7} white /> {translateText("churchtools.agenda_unavailable")}</div>
                                {:else if eventCounts(upcoming)}
                                    <div class="event-counts">{eventCounts(upcoming)}</div>
                                {/if}
                            </div>
                            {#if nextImported}
                                <p class="imported-hint">{translateText("churchtools.already_imported", null, [nextImported])}</p>
                            {/if}
                        </div>
                        <div class="next-event-actions">
                            <MaterialButton variant="contained" on:click={() => quickImport(upcoming)}>{translateText("churchtools.import_now")}</MaterialButton>
                            <MaterialButton variant="outlined" on:click={() => selectEvent(upcoming)}>{translateText("churchtools.review_first")}</MaterialButton>
                        </div>
                        {#if nextImported}
                            <MaterialCheckbox small label={translateText("churchtools.create_new_project")} checked={forceNewProject} on:change={(event) => (forceNewProject = event.detail)} />
                        {/if}
                    </div>
                {/if}

                {#each listedEvents as event}
                    {@const imported = importedAt(event)}
                    <MaterialButton variant="outlined" class="event-card" style="justify-content:space-between;width:100%;text-align:start;{isPastEvent(event) ? 'opacity:0.62;' : ''}" on:click={() => selectEvent(event)}>
                        <div class="event-info" data-event-id={event.id}>
                            <div class="event-title">{event.name}</div>
                            <div class="event-meta">
                                <span>{formatDate(event.startDate)}</span>
                                <span class="divider">·</span>
                                <span>{event.calendar?.title || ""}</span>
                            </div>
                            {#if event.agendaError}
                                <div class="event-counts agenda-warning"><Icon id="warning" size={0.7} white /> {translateText("churchtools.agenda_unavailable")}</div>
                            {:else if eventCounts(event)}
                                <div class="event-counts">{eventCounts(event)}</div>
                            {/if}
                            {#if imported}
                                <div class="imported-hint">{translateText("churchtools.already_imported", null, [imported])}</div>
                            {/if}
                        </div>
                        <Icon id="arrow_right" size={1.1} white />
                    </MaterialButton>
                {/each}
            </div>
        {/if}
    </div>
{:else if mode === "preview" && previewData}
    <!-- Import Preview Mode -->
    <div class="churchtools-import-preview">
        <ImportHeader eventName={previewData.event?.name || ""} eventDate={formatDate(previewData.event?.startDate)} calendarName={previewData.event?.calendar?.title || ""} on:back={goBack} />

        {#if previewImportedAt}
            <div class="reimport-choice">
                <MaterialCheckbox small label={translateText("churchtools.create_new_project")} checked={forceNewProject} on:change={(event) => (forceNewProject = event.detail)} />
            </div>
        {/if}

        {#if actionError}
            <InlineError message={actionError.message} detail={actionError.detail} canRetry={!!actionError.retry} showSettings={actionError.settings} on:retry={() => actionError?.retry?.()} on:settings={() => activePopup.set("churchtools_config")} on:close={() => (actionError = null)} />
        {/if}

        <ImportSummary tone={summaryTone} title={summaryTitle} detail={summaryDetail} />

        <TabBar tabs={tabItems} active={activeTab} on:change={(event) => selectTab(event.detail)} />

        <div class="tab-panel" role="tabpanel" id={`churchtools-tabpanel-${activeTab}`} aria-labelledby={`churchtools-tab-${activeTab}`}>
            {#if activeTab === "agenda"}
                <AgendaTab items={agendaRows} excluded={excludedAgenda} collapsed={collapsedAgenda} iconHints={agendaIconHints} on:toggle-item={(event) => toggleAgendaItem(event.detail)} on:toggle-group={(event) => toggleAgendaGroup(event.detail)} on:toggle-collapse={(event) => toggleAgendaCollapse(event.detail)} on:select-all={(event) => selectAllAgenda(event.detail)} />
            {:else if activeTab === "songs"}
                <SongsTab songs={songRows} excluded={excludedSongs} enabled={importOptions.importSongs} on:toggle={(event) => toggleSong(event.detail)} on:select-all={(event) => selectAllSongs(event.detail)} />
            {:else if activeTab === "bible"}
                <BibleTab verses={bibleRows} selected={previewData.bibleVersesSelected || {}} on:toggle={(event) => toggleBibleVerse(event.detail.verse, event.detail.index)} on:select-all={(event) => selectAllBibleVerses(event.detail)} />
            {:else if activeTab === "files"}
                <FilesTab files={previewData.eventFiles || []} selectedFiles={previewData.selectedFiles || {}} {convertedFiles} enabled={importOptions.importFiles} maxAttachmentSizeMB={importOptions.maxAttachmentSizeMB} on:toggle={(event) => toggleFileSelect(event.detail.id, event.detail.checked)} on:select-all={(event) => selectAllFiles(event.detail)} />
            {:else if activeTab === "team"}
                <TeamTab services={serviceRows} selected={previewData.serviceSlidesSelected || {}} enabled={importOptions.createServiceSlides} on:toggle={(event) => toggleServiceSlide(event.detail)} on:select-all={(event) => selectAllServiceSlides(event.detail)} />
            {:else if activeTab === "options"}
                <OptionsTab options={importOptions} hasFiles={fileRows.length > 0} hasTeam={serviceRows.length > 0} on:change={changeImportOption} />
            {/if}
        </div>

        <PreviewFooter {skippedCount} selectedCount={totalSelectedCount} {loading} disabled={totalSelectedCount === 0} on:back={goBack} on:cancel={cancelImport} on:confirm={confirmImport} />
    </div>
{/if}

<style>
    .churchtools-event-selection,
    .churchtools-import-preview {
        font-family: inherit;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        min-width: 0;
    }

    .churchtools-import-preview {
        height: min(78vh, 720px);
        max-height: 85vh;
        border-radius: 6px;
    }

    .churchtools-event-selection {
        min-height: 320px;
        max-height: 75vh;
    }

    /* Event selection */
    .selection-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        flex: none;
        padding: 2px 2px 12px;
        border-bottom: 1px solid var(--primary-lighter);
    }

    .selection-title {
        display: flex;
        align-items: flex-start;
        gap: 10px;
        min-width: 0;
    }

    .selection-icon {
        display: inline-flex;
        flex-shrink: 0;
        margin-top: 2px;
        color: var(--secondary);
    }

    .selection-title h3 {
        margin: 0;
        color: var(--text);
        font-size: 15px;
        font-weight: 600;
    }

    .selection-title p {
        margin: 2px 0 0;
        color: var(--secondary-text);
        font-size: 12.5px;
        opacity: 0.6;
    }

    .events-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        overflow-y: auto;
        min-width: 0;
        min-height: 0;
        padding-top: 10px;
    }

    /* Cards must keep their natural height; the list scrolls instead. */
    .events-list :global(.event-card) {
        flex: 0 0 auto;
        box-sizing: border-box;
        max-width: 100%;
        gap: 8px;
        align-items: flex-start;
    }

    .events-list :global(.event-card .event-info) {
        min-width: 0;
        flex: 1 1 auto;
    }

    .events-list :global(.event-card .event-title),
    .events-list :global(.event-card .event-meta) {
        overflow-wrap: anywhere;
    }

    .event-info {
        flex: 1;
        min-width: 0;
    }

    .event-title {
        font-weight: 500;
        font-size: 1em;
    }

    .event-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 3px;
        font-size: 0.85em;
        opacity: 0.62;
    }

    .divider {
        opacity: 0.4;
    }

    /* Loading & empty states */
    .loading-state,
    .empty-state {
        display: flex;
        flex: 1;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 40px 20px;
        text-align: center;
    }

    .empty-state p {
        margin: 0;
        opacity: 0.7;
    }

    .hint {
        font-size: 0.85em;
        opacity: 0.5;
    }

    .error-text {
        color: var(--error);
        overflow-wrap: anywhere;
    }

    /* Scrollable tab content: header, summary, tabs and footer stay fixed. */
    .tab-panel {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        padding: 12px 16px 14px;
        outline: none;
    }

    :global(.spin) {
        animation: spin 1s linear infinite;
    }

    @keyframes spin {
        to {
            transform: rotate(360deg);
        }
    }

    .event-filters {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 14px;
        flex: none;
        padding: 4px 2px;
    }

    .next-event-card {
        flex: none;
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 12px 14px;
        border: 1px solid var(--primary-lighter);
        border-radius: 9px;
        background: var(--primary-darker);
    }

    .next-event-head {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
    }

    .next-event-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        color: var(--secondary-text);
        font-size: 10.5px;
        font-weight: 600;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        opacity: 0.65;
    }

    .next-event-card .event-title {
        margin: 0;
        font-size: 15.5px;
        font-weight: 600;
        line-height: 1.3;
        overflow-wrap: anywhere;
    }

    .next-event-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }

    .next-event-actions :global(button) {
        max-width: 100%;
    }

    .agenda-warning {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        color: var(--warning);
    }

    .event-counts {
        margin-top: 2px;
        color: var(--secondary-text);
        font-size: 11.5px;
        opacity: 0.7;
    }

    .imported-hint {
        margin: 0;
        color: var(--success);
        font-size: 11.5px;
        opacity: 0.85;
    }

    .reimport-choice {
        flex: none;
        padding: 0 16px;
    }

    @media (max-width: 700px) {
        .churchtools-import-preview,
        .churchtools-event-selection {
            min-height: 0;
            max-height: 90vh;
        }

        .churchtools-import-preview {
            height: 82vh;
        }

        .tab-panel {
            padding-inline: 10px;
        }
    }
</style>
