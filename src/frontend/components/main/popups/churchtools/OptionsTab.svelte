<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import InputRow from "../../../input/InputRow.svelte"
    import MaterialToggleSwitch from "../../../inputs/MaterialToggleSwitch.svelte"
    import { translateText } from "../../../../utils/language"
    import { normalizeChurchToolsMaxAttachmentSizeMB } from "../../../../../shared/churchtoolsAttachments"
    import type { ImportOptions } from "./previewTypes"

    export let options: ImportOptions
    export let hasFiles = false
    export let hasTeam = false

    const dispatch = createEventDispatcher()

    let maxSize = options.maxAttachmentSizeMB

    $: maxSize = options.maxAttachmentSizeMB

    function change(key: keyof ImportOptions, value: boolean | number) {
        dispatch("change", { key, value })
    }

    function changeMaxSize() {
        const value = normalizeChurchToolsMaxAttachmentSizeMB(maxSize)
        maxSize = value
        change("maxAttachmentSizeMB", value)
    }
</script>

<div class="options">
    <div class="options-note">
        <Icon id="info" size={1} white />
        <span>{translateText("churchtools.options_apply_note")}</span>
    </div>

    <section class="option-group">
        <h4>{translateText("churchtools.content_options")}</h4>
        <InputRow>
            <MaterialToggleSwitch label={translateText("churchtools.import_songs")} small checked={options.importSongs} on:change={(event) => change("importSongs", event.detail)} />
        </InputRow>
        <InputRow>
            <MaterialToggleSwitch label={translateText("churchtools.import_files")} small checked={options.importFiles} on:change={(event) => change("importFiles", event.detail)} />
        </InputRow>
        <InputRow>
            <MaterialToggleSwitch label={translateText("churchtools.import_headers_as_slides")} small checked={options.importHeadersAsSlides} on:change={(event) => change("importHeadersAsSlides", event.detail)} />
        </InputRow>
        <p class="option-desc">{translateText("churchtools.import_headers_as_slides_desc")}</p>
        <InputRow>
            <MaterialToggleSwitch label={translateText("churchtools.link_songs_only")} small checked={options.linkSongsOnly} disabled={!options.importSongs} on:change={(event) => change("linkSongsOnly", event.detail)} />
        </InputRow>
        <p class="option-desc">{translateText("churchtools.link_songs_only_desc")}</p>
        <p class="option-desc">{translateText("churchtools.import_attachments_desc")}</p>
    </section>

    <section class="option-group" class:disabled={!hasTeam}>
        <h4>{translateText("churchtools.slide_generation")}</h4>
        <InputRow>
            <MaterialToggleSwitch label={translateText("churchtools.create_service_slides")} small checked={options.createServiceSlides} disabled={!hasTeam} on:change={(event) => change("createServiceSlides", event.detail)} />
        </InputRow>
        <InputRow>
            <MaterialToggleSwitch label={translateText("churchtools.team_show_images")} small checked={options.showTeamImages} disabled={!hasTeam || !options.createServiceSlides} on:change={(event) => change("showTeamImages", event.detail)} />
        </InputRow>
        <InputRow>
            <MaterialToggleSwitch label={translateText("churchtools.team_show_nicknames")} small checked={options.showTeamNicknames} disabled={!hasTeam || !options.createServiceSlides} on:change={(event) => change("showTeamNicknames", event.detail)} />
        </InputRow>
        <p class="option-desc">{translateText("churchtools.team_hint")}</p>
    </section>

    <section class="option-group" class:disabled={!hasFiles || !options.importFiles}>
        <h4>{translateText("churchtools.file_conversion")}</h4>
        <div class="toggle-list">
            <InputRow>
                <MaterialToggleSwitch label={translateText("churchtools.convert_pptx_to_slides")} small checked={options.convertPptxToPdf} disabled={!hasFiles || !options.importFiles} on:change={(event) => change("convertPptxToPdf", event.detail)} />
            </InputRow>
            <p class="option-desc">{translateText("churchtools.convert_pptx_desc")}</p>

            <InputRow>
                <MaterialToggleSwitch label={translateText("churchtools.convert_pdf_to_slides")} small checked={options.convertPdfToSlides} disabled={!hasFiles || !options.importFiles} on:change={(event) => change("convertPdfToSlides", event.detail)} />
            </InputRow>
            <p class="option-desc">{translateText("churchtools.convert_pdf_desc")}</p>

            <InputRow>
                <MaterialToggleSwitch label={translateText("churchtools.import_images_as_slides")} small checked={options.importImagesAsSlides} disabled={!hasFiles || !options.importFiles} on:change={(event) => change("importImagesAsSlides", event.detail)} />
            </InputRow>
            <p class="option-desc">{translateText("churchtools.import_images_desc")}</p>
        </div>

        <div class="number-row" class:disabled={!hasFiles || !options.importFiles}>
            <label class="number-label" for="churchtools-max-attachment-size">{translateText("churchtools.max_attachment_size")}</label>
            <div class="number-field">
                <input id="churchtools-max-attachment-size" type="number" min="1" max="500" step="1" bind:value={maxSize} disabled={!hasFiles || !options.importFiles} on:change={changeMaxSize} />
                <span>MB</span>
            </div>
        </div>
    </section>
</div>

<style>
    .options {
        display: flex;
        flex-direction: column;
        gap: 14px;
    }

    .options-note {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 9px 11px;
        border: 1px solid var(--primary-lighter);
        border-radius: 8px;
        background: var(--primary-darker);
        color: var(--secondary-text);
        font-size: 12.5px;
        line-height: 1.45;
        opacity: 0.8;
    }

    .option-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 4px 0;
    }

    .option-group.disabled {
        opacity: 0.55;
    }

    h4 {
        margin: 0 0 2px;
        color: var(--secondary-text);
        font-size: 11.5px;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        opacity: 0.6;
    }

    .toggle-list {
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .option-desc {
        margin: 0 0 4px;
        padding-inline-start: 2px;
        color: var(--secondary-text);
        font-size: 12px;
        line-height: 1.45;
        opacity: 0.55;
    }

    .number-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-top: 4px;
        padding: 8px 2px;
    }

    .number-row.disabled {
        opacity: 0.5;
    }

    .number-label {
        font-size: 13px;
    }

    .number-field {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 9px;
        border: 1px solid var(--primary-lighter);
        border-radius: 6px;
        background: var(--primary-darkest);
        font-size: 12.5px;
    }

    .number-field input {
        width: 60px;
        padding: 0;
        border: none;
        background: transparent;
        color: var(--text);
        font-family: inherit;
        font-size: 13px;
        text-align: end;
        outline: none;
    }

    .number-field span {
        opacity: 0.6;
    }
</style>
