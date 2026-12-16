import { filterSongsToSelectedAgenda } from "../../../../converters/churchtoolsAgendaPlan"
import type { ConfirmedChurchToolsImportData } from "../../../../converters/churchtools"
import { isFileSelected } from "./status"
import type { ImportOptions, PreviewData } from "./previewTypes"
import { CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB } from "../../../../../shared/churchtoolsAttachments"

/**
 * Builds the payload for `processChurchToolsImport` from the preview's
 * selection state. Used by the interactive preview and by the quick import.
 */
export function buildConfirmedData(preview: PreviewData, options: ImportOptions, excludedAgenda: Set<number> = new Set(), excludedSongs: Set<number> = new Set(), forceNewProject = false): ConfirmedChurchToolsImportData {
    const allAgendaItems = preview.agendaItems || []
    const selectedAgendaItems = allAgendaItems.filter((_, index) => !excludedAgenda.has(index))
    const selectedSongs = (preview.songs || []).map((song, index) => ({
        ...song,
        import: !excludedSongs.has(index) && song.import !== false
    }))
    const songsForImport = filterSongsToSelectedAgenda(selectedSongs, allAgendaItems, selectedAgendaItems).filter((song) => song.import !== false)

    return {
        event: preview.event,
        agendaItems: selectedAgendaItems as ConfirmedChurchToolsImportData["agendaItems"],
        songs: songsForImport as ConfirmedChurchToolsImportData["songs"],
        bibleVerses: (preview.bibleVerses || [])
            .flat()
            .filter((verse): verse is string => typeof verse === "string" && !!verse.trim())
            .filter((verse, index) => preview.bibleVersesSelected?.[`${index}-${verse}`] !== false),
        serviceLeads: (preview.serviceLeads || []).filter((service) => preview.serviceSlidesSelected?.[service.serviceName] !== false),
        // Links are added as player entries and are controlled by the
        // "import files" toggle, not by a per-file checkbox.
        eventFiles: (preview.eventFiles || []).filter((file) => file.domainType === "link" || isFileSelected(file, preview.selectedFiles, options.maxAttachmentSizeMB)),
        selectedFiles: preview.selectedFiles,
        convertedFiles: preview.convertedFiles as ConfirmedChurchToolsImportData["convertedFiles"],
        attachmentOptions: preview.attachmentOptions as ConfirmedChurchToolsImportData["attachmentOptions"],
        importOptions: options,
        forceNewProject
    }
}

/** Default import options for a preview, honoring the saved attachment settings. */
export function getDefaultImportOptions(preview: PreviewData | null): ImportOptions {
    const saved = preview?.attachmentOptions || {}
    return {
        createServiceSlides: true,
        showTeamImages: true,
        showTeamNicknames: true,
        importFiles: saved.importAttachments !== false,
        importSongs: true,
        linkSongsOnly: false,
        convertPptxToPdf: saved.convertPptxToSlides !== false,
        convertPdfToSlides: saved.convertPdfToSlides !== false,
        importImagesAsSlides: saved.importImagesAsSlides !== false,
        importHeadersAsSlides: false,
        maxAttachmentSizeMB: saved.maxAttachmentSizeMB || CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB
    }
}
