<script lang="ts">
    import { get } from "svelte/store"
    import { activePopup, activeProject, popupData, projects, saved } from "../../../stores"
    import { openProject, openProjectItem } from "../../show/project"
    import { translateText } from "../../../utils/language"
    import { newToast } from "../../../utils/common"
    import { getFileName, getMediaType } from "../../helpers/media"
    import { sendMain } from "../../../IPC/main"
    import { Main } from "../../../../types/IPC/Main"
    import MaterialFilePicker from "../../inputs/MaterialFilePicker.svelte"
    import Icon from "../../helpers/Icon.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import type { ChurchToolsImportReport } from "../../../converters/churchtools"

    $: report = ($popupData || {}) as Partial<ChurchToolsImportReport>
    let showManualPicker = false

    const manualUploadExtensions = ["pdf", "ppt", "pptx", "odp", "jpg", "jpeg", "png", "gif", "webp", "bmp", "mp3", "wav", "m4a", "mp4", "mov", "webm", "txt", "sng"]

    /** Adds files the user picks manually to the imported project and media folder. */
    function addManualFiles(event: CustomEvent<string | string[]>): void {
        const selected = Array.isArray(event.detail) ? event.detail : [event.detail]
        const paths = selected.filter(Boolean)
        if (!paths.length) return

        const projectId = get(activeProject)
        if (projectId) {
            projects.update((allProjects) => {
                const project = allProjects[projectId]
                if (project) {
                    project.shows = [
                        ...project.shows,
                        ...paths.map((filePath) => ({
                            id: filePath,
                            name: getFileName(filePath),
                            type: getMediaType(filePath.split(".").pop() || "")
                        }))
                    ]
                }
                return allProjects
            })
            saved.set(false)
        }
        sendMain(Main.MEDIA_FOLDER_COPY, { paths })
        newToast("churchtools.manual_files_added")
        showManualPicker = false
    }

    function openImportedProject(): void {
        if (report.projectId) {
            openProject(report.projectId, false)
            // Open the first show item so the imported content is visible immediately.
            const project = get(projects)[report.projectId]
            const index = (project?.shows || []).findIndex((item) => (item.type || "show") === "show")
            if (index >= 0) openProjectItem(report.projectId, index)
        }
        activePopup.set(null)
    }

    function copyDetails(): void {
        const details = [...(report.warnings || []), ...(report.details || [])].join("\n")
        navigator.clipboard.writeText(details).catch(() => {})
        newToast("settings.copied_to_clipboard")
    }
</script>

<div class="import-result">
    <div class="result-summary">
        <span class="result-icon"><Icon id="check" size={1.4} white /></span>
        <div class="result-heading">
            <h3>{translateText("churchtools.import_result_title")}</h3>
            {#if report.projectName}<p>{report.projectName}</p>{/if}
        </div>
    </div>

    <ul class="result-lines">
        <li>{translateText("churchtools.result_songs", null, [String(report.songsImported || 0)])}</li>
        {#if report.songsSkipped}
            <li class="warning">{translateText("churchtools.result_songs_skipped", null, [String(report.songsSkipped)])}</li>
        {/if}
        <li>{translateText("churchtools.result_agenda", null, [String(report.agendaItems || 0)])}</li>
        <li>{translateText("churchtools.result_files", null, [String(report.filesImported || 0)])}</li>
        {#if report.filesFailed}
            <li class="warning">{translateText("churchtools.result_files_failed", null, [String(report.filesFailed)])}</li>
        {/if}
    </ul>

    {#if report.details?.length}
        <details class="result-details">
            <summary>{translateText("churchtools.technical_details")}</summary>
            <ul>
                {#each report.details as detail}
                    <li>{detail}</li>
                {/each}
            </ul>
        </details>
    {/if}

    {#if report.filesFailed}
        {#if showManualPicker}
            <MaterialFilePicker label={translateText("churchtools.manual_upload")} value={undefined} filter={{ name: "Media files", extensions: manualUploadExtensions }} multiple on:change={addManualFiles} autoTrigger />
        {:else}
            <MaterialButton variant="outlined" icon="upload" on:click={() => (showManualPicker = true)}>
                {translateText("churchtools.manual_upload")}
            </MaterialButton>
        {/if}
    {/if}

    <div class="result-actions">
        {#if report.projectId}
            <MaterialButton variant="contained" on:click={openImportedProject}>{translateText("churchtools.open_project")}</MaterialButton>
        {/if}
        <MaterialButton variant="outlined" on:click={copyDetails}>{translateText("churchtools.copy_details")}</MaterialButton>
        <MaterialButton variant="text" on:click={() => activePopup.set(null)}>{translateText("actions.close")}</MaterialButton>
    </div>
</div>

<style>
    .import-result {
        display: flex;
        flex-direction: column;
        gap: 14px;
        min-width: 320px;
    }

    .result-summary {
        display: flex;
        align-items: center;
        gap: 10px;
    }

    .result-icon {
        display: inline-flex;
        flex-shrink: 0;
        color: var(--success);
    }

    .result-heading h3 {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
    }

    .result-heading p {
        margin: 2px 0 0;
        font-size: 12.5px;
        opacity: 0.65;
        overflow-wrap: anywhere;
    }

    .result-lines {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin: 0;
        padding: 10px 12px;
        border: 1px solid var(--primary-lighter);
        border-radius: 8px;
        background: var(--primary-darker);
        list-style: none;
        font-size: 13px;
    }

    .result-lines .warning {
        color: var(--warning);
    }

    .result-details {
        font-size: 12px;
    }

    .result-details summary {
        cursor: pointer;
        opacity: 0.65;
    }

    .result-details ul {
        margin: 6px 0 0;
        padding-inline-start: 18px;
        max-height: 140px;
        overflow-y: auto;
        opacity: 0.75;
    }

    .result-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 6px;
    }
</style>
