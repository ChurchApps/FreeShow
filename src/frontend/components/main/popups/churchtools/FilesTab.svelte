<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../../../inputs/MaterialCheckbox.svelte"
    import StatusChip from "./StatusChip.svelte"
    import { translateText } from "../../../../utils/language"
    import { getSafeChurchToolsLinkUrl, parseChurchToolsYouTubeLink } from "../../../../converters/churchtoolsLinks"
    import { formatFileSize, getFileIcon, getFileStatus, isFileSelected, isFileTooLarge } from "./status"
    import { CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB } from "../../../../../shared/churchtoolsAttachments"
    import type { ConvertedFile, EventFile } from "./previewTypes"

    export let files: EventFile[] = []
    export let selectedFiles: Record<string, boolean> = {}
    export let convertedFiles: ConvertedFile[] = []
    export let enabled = true
    export let maxAttachmentSizeMB = CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB

    const dispatch = createEventDispatcher()

    $: fileRows = files.filter((file) => file.domainType === "file")
    $: linkRows = files.filter((file) => file.domainType === "link")

    function isSelected(file: EventFile): boolean {
        return isFileSelected(file, selectedFiles, maxAttachmentSizeMB)
    }

    function fileTypeLabel(file: EventFile): string {
        const extension = (file.title || "").split(".").pop() || file.type || ""
        return extension && extension !== file.title ? extension.toUpperCase() : translateText("churchtools.file")
    }

    function fileStatus(file: EventFile) {
        const status = getFileStatus(file, convertedFiles, maxAttachmentSizeMB)
        if (status) return status

        if (!isSelected(file)) {
            return { text: translateText("churchtools.chip_skipped"), tone: "neutral" as const, icon: "close", title: "" }
        }

        return { text: translateText("churchtools.chip_will_download"), tone: "neutral" as const, icon: "download", title: "" }
    }
</script>

{#if !enabled}
    <div class="disabled-note">
        <Icon id="info" size={1} white />
        <span>{translateText("churchtools.files_disabled_hint")}</span>
    </div>
{/if}

{#if files.length}
    <p class="hint">{translateText("churchtools.files_hint")}</p>
    <div class="files-list">
        {#each fileRows as file (file.id)}
            {@const selected = isSelected(file)}
            {@const tooLarge = isFileTooLarge(file, maxAttachmentSizeMB)}
            {@const status = fileStatus(file)}
            {@const size = formatFileSize(file.size)}
            <div class="file-row" class:excluded={!selected}>
                <MaterialCheckbox bare checked={selected} disabled={!enabled} label={file.title} ariaLabel={file.title} on:change={() => dispatch("toggle", { id: file.id, checked: !selected })} />
                <span class="file-icon"><Icon id={getFileIcon(file)} size={1.15} white /></span>
                <div class="file-info">
                    <span class="file-title">{file.title}</span>
                    <span class="file-meta">
                        <span>{fileTypeLabel(file)}</span>
                        {#if size}
                            <span class="file-dot">·</span>
                            <span>{size}</span>
                        {/if}
                        {#if tooLarge}
                            <span class="file-dot">·</span>
                            <span>{translateText("churchtools.max_attachment_size")}: {maxAttachmentSizeMB} MB</span>
                        {/if}
                    </span>
                </div>
                <StatusChip text={status.text} tone={status.tone} icon={status.icon} title={status.title} />
            </div>
        {/each}

        {#each linkRows as file (file.id)}
            {@const youtubeLink = parseChurchToolsYouTubeLink(file.frontendUrl, file.title)}
            {@const safeUrl = getSafeChurchToolsLinkUrl(file.frontendUrl)}
            <div class="file-row link-row">
                <span class="file-icon link-icon"><Icon id="web" size={1.1} white /></span>
                <div class="file-info">
                    <span class="file-title">{file.title}</span>
                    <span class="file-meta">
                        <span>{youtubeLink ? "YouTube" : translateText("churchtools.link")}</span>
                        {#if safeUrl}
                            <a class="file-link" href={safeUrl} target="_blank" rel="noopener noreferrer">{file.frontendUrl}</a>
                        {/if}
                    </span>
                </div>
                <StatusChip text={translateText("churchtools.chip_link")} tone="neutral" icon="web" />
            </div>
        {/each}
    </div>

    {#if fileRows.length}
        <div class="batch-actions">
            <MaterialButton variant="text" small disabled={!enabled} on:click={() => dispatch("select-all", true)}>
                <Icon id="check" size={1} />
                {translateText("actions.select_all")}
            </MaterialButton>
            <MaterialButton variant="text" small disabled={!enabled} on:click={() => dispatch("select-all", false)}>
                <Icon id="close" size={1} />
                {translateText("actions.deselect_all")}
            </MaterialButton>
        </div>
    {/if}
{:else}
    <div class="empty-state">
        <Icon id="folder" size={2.2} white />
        <p>{translateText("churchtools.files_empty")}</p>
    </div>
{/if}

<style>
    .hint {
        margin: 0 0 4px;
        font-size: 12.5px;
        opacity: 0.62;
    }

    .disabled-note {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 8px;
        padding: 8px 10px;
        border-radius: 7px;
        background: var(--primary-darker);
        color: var(--secondary-text);
        font-size: 12.5px;
        opacity: 0.75;
    }

    .files-list {
        display: flex;
        flex-direction: column;
        gap: 4px;
    }

    .file-row {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 46px;
        padding: 7px 10px;
        border: 1px solid transparent;
        border-radius: 8px;
        transition:
            background-color 0.12s ease,
            opacity 0.12s ease;
    }

    .file-row:hover {
        background: var(--hover);
        border-color: var(--primary-lighter);
    }

    .file-row.excluded {
        opacity: 0.48;
    }

    .file-row.excluded .file-title {
        text-decoration: line-through;
    }

    .file-row.link-row {
        border-color: var(--primary-lighter);
    }

    .file-icon {
        display: inline-flex;
        flex-shrink: 0;
        width: 24px;
        justify-content: center;
        color: var(--secondary);
    }

    .link-icon {
        color: var(--secondary-text);
        opacity: 0.7;
    }

    .file-info {
        display: flex;
        flex-direction: column;
        gap: 2px;
        flex: 1;
        min-width: 0;
    }

    .file-title {
        font-size: 13.5px;
        font-weight: 500;
        overflow-wrap: anywhere;
    }

    .file-meta {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
        color: var(--secondary-text);
        font-size: 11.5px;
        opacity: 0.55;
    }

    .file-dot {
        opacity: 0.6;
    }

    .file-link {
        min-width: 0;
        color: var(--secondary-text);
        overflow-wrap: anywhere;
        text-decoration: none;
        opacity: 0.8;
    }

    .file-link:hover {
        opacity: 1;
        text-decoration: underline;
    }

    .batch-actions {
        display: flex;
        gap: 4px;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid var(--primary-lighter);
    }

    .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 40px 20px;
        text-align: center;
        opacity: 0.65;
    }

    .empty-state p {
        margin: 0;
    }

    @media (max-width: 640px) {
        .file-row {
            align-items: flex-start;
            flex-wrap: wrap;
        }
    }
</style>
