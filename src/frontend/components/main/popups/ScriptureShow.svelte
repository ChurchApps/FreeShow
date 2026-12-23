<script lang="ts">
    import { onMount } from "svelte"
    import { contrastRatio, getAutoTextColor, getBoxColor, getTextColorSuggestions, MIN_CONTRAST, parseColor, resolveTextColor, type RGB } from "../../../converters/textColor"
    import { activePopup, media, scriptureSettings, templates } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { mediaExtensions } from "../../../values/extensions"
    import { createScriptureShow, getActiveScripturesContent, getScriptureTemplateId } from "../../drawer/bible/scripture"
    import { getBackgroundColor, setScriptureShowLook, type ScriptureShowLook } from "../../drawer/bible/scriptureLook"
    import { encodeFilePath, getExtension, getMediaType, loadThumbnail } from "../../helpers/media"
    import T from "../../helpers/T.svelte"
    import InputRow from "../../input/InputRow.svelte"
    import List from "../../input/List.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialColorInput from "../../inputs/MaterialColorInput.svelte"
    import MaterialFilePicker from "../../inputs/MaterialFilePicker.svelte"
    import MaterialToggleSwitch from "../../inputs/MaterialToggleSwitch.svelte"
    import BackgroundStrip from "./createShow/BackgroundStrip.svelte"

    // remembered for the next time
    $: look = ($scriptureSettings.showLook || {}) as ScriptureShowLook

    // TEMPLATE

    const templateId = getScriptureTemplateId()
    $: templateSettings = $templates[templateId]?.settings || {}
    $: templateColor = templateSettings.backgroundColor || "#000000"
    $: templateBackground = templateSettings.backgroundPath || ""
    $: templateHasFirstSlide = !!templateSettings.firstSlideTemplate

    // SAMPLE TEXT

    let reference = ""
    let sample = ""
    onMount(async () => {
        const content = (await getActiveScripturesContent())?.[0]
        if (!content) return

        const firstVerse = content.activeVerses?.[0]?.[0]
        reference = `${content.book} ${content.chapters?.[0] ?? ""}`.trim()
        sample = String(content.verses?.[0]?.[firstVerse ?? ""] || "")
            .replace(/<[^>]+>/g, "")
            .replace(/!?\{|\}!?/g, "")
            .slice(0, 90)
    })

    // BACKGROUND

    $: backgroundPath = look.background || templateBackground

    let backgroundColor: RGB | null = null
    $: loadBackgroundColor(backgroundPath, templateColor, $media)
    async function loadBackgroundColor(path: string, fallback: string, _updater: any) {
        const color = await getBackgroundColor(path, fallback)
        // a newer one might have been loaded already
        if (path === backgroundPath) backgroundColor = color
    }

    let thumbnail = ""
    $: loadPreview(backgroundPath)
    async function loadPreview(path: string) {
        thumbnail = ""
        if (!path) return
        const isVideo = getMediaType(getExtension(path)) === "video"
        const loaded = isVideo ? await loadThumbnail(path) : path
        if (path === backgroundPath) thumbnail = loaded
    }

    // TEXT COLOR

    $: choice = look.textColor || "auto"
    $: suggestions = getTextColorSuggestions(backgroundColor)
    $: autoColor = getAutoTextColor(backgroundColor)
    $: textColor = resolveTextColor(choice, backgroundColor)
    $: contrast = backgroundColor && parseColor(textColor) ? contrastRatio(parseColor(textColor)!, backgroundColor) : 21
    // the template's own colors are kept
    $: keepsTemplateColors = choice === "auto" && !look.background

    function create() {
        activePopup.set(null)
        createScriptureShow()
    }
</script>

<div class="preview" style="background-color: {templateColor};">
    {#if thumbnail}
        <img src={encodeFilePath(thumbnail)} alt="" style="filter: {$media[backgroundPath]?.filter || 'none'};" draggable="false" />
    {/if}
    <div class="sample" style="color: {keepsTemplateColors ? '#FFFFFF' : textColor};{keepsTemplateColors ? '' : `background-color: ${getBoxColor(textColor)};`}">
        {#if look.titleSlide && !templateHasFirstSlide}
            <p class="title">{reference || translateText("tabs.scripture")}</p>
        {:else}
            <p>{sample || reference}</p>
        {/if}
    </div>
</div>

<List>
    <MaterialToggleSwitch label="create_show.title_slide" title={templateHasFirstSlide ? "scripture.title_slide_from_template" : "scripture.title_slide_tip"} checked={!!look.titleSlide && !templateHasFirstSlide} disabled={templateHasFirstSlide} on:change={(e) => setScriptureShowLook("titleSlide", e.detail)} />
    <MaterialToggleSwitch
        label="scripture.verses_on_individual_lines"
        checked={!!$scriptureSettings.versesOnIndividualLines}
        on:change={(e) =>
            scriptureSettings.update((a) => {
                a.versesOnIndividualLines = e.detail
                return a
            })}
    />

    <InputRow>
        <MaterialFilePicker label="edit.background_media" value={look.background || ""} filter={{ name: "Media files", extensions: mediaExtensions }} on:change={(e) => setScriptureShowLook("background", e.detail)} allowEmpty />
    </InputRow>
    <BackgroundStrip value={look.background || ""} on:change={(e) => setScriptureShowLook("background", e.detail)} />

    <div class="colors">
        <span class="label"><T id="scripture.text_color" /></span>

        <button type="button" class="auto" class:active={choice === "auto"} data-title={translateText("scripture.auto_color_tip")} on:click={() => setScriptureShowLook("textColor", "auto")}>
            <span class="swatch" style="background-color: {autoColor};"></span>
            <T id="scripture.auto_color" />
        </button>

        {#each suggestions as suggestion (suggestion.color)}
            <button type="button" class="swatch" class:active={choice.toUpperCase() === suggestion.color} style="background-color: {suggestion.color};" data-title="{translateText('scripture.suggested_color_tip')} ({suggestion.contrast}:1)" aria-label={suggestion.color} on:click={() => setScriptureShowLook("textColor", suggestion.color)}></button>
        {/each}
    </div>
    <MaterialColorInput label="edit.color" value={textColor} on:change={(e) => setScriptureShowLook("textColor", e.detail)} />
    {#if contrast < MIN_CONTRAST}
        <p class="warning"><T id="scripture.low_contrast" /> ({Math.round(contrast * 10) / 10}:1)</p>
    {/if}
</List>

<MaterialButton on:click={create} variant="contained" icon="slide" style="width: 100%;margin-top: 20px;">
    <T id="new.show_convert" />
</MaterialButton>

<style>
    .preview {
        position: relative;
        width: 100%;
        aspect-ratio: 16 / 9;
        margin-bottom: 10px;
        border-radius: 6px;
        overflow: hidden;

        display: flex;
        align-items: center;
        justify-content: center;
    }

    img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    .sample {
        position: relative;
        width: 86%;
        max-height: 80%;
        padding: 10px 16px;
        border-radius: 8px;
        overflow: hidden;

        font-size: 1.3em;
        line-height: 1.4;
        white-space: normal;
    }
    .sample p {
        margin: 0;
    }
    .sample .title {
        text-align: center;
        font-size: 1.6em;
        font-weight: bold;
    }

    .colors {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding: 8px 12px;
        background-color: var(--primary-darker);
    }
    .label {
        margin-inline-end: auto;
        opacity: 0.8;
    }

    button {
        cursor: pointer;
        border: 2px solid transparent;
        outline-offset: 1px;
    }
    button.active,
    button:focus-visible {
        outline: 2px solid var(--secondary);
    }

    .swatch {
        display: inline-block;
        width: 26px;
        height: 26px;
        padding: 0;
        border-radius: 50%;
        border-color: var(--primary-lighter);
    }
    .auto {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 3px 10px 3px 4px;
        border-radius: 20px;
        color: var(--text);
        background-color: var(--primary-darkest);
        font-family: inherit;
        font-size: inherit;
    }
    .auto .swatch {
        width: 20px;
        height: 20px;
        border: 2px solid var(--primary-lighter);
    }

    .warning {
        padding: 4px 12px;
        font-size: 0.85em;
        color: var(--secondary);
        white-space: normal;
    }
</style>
