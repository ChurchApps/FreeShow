<script lang="ts">
    import { uid } from "uid"
    import type { ChineseConversion } from "../../../../../electron/utils/chineseConvert"
    import { Main } from "../../../../../types/IPC/Main"
    import { ShowObj } from "../../../../classes/Show"
    import { getTextPlacement, type TextPlacement } from "../../../../converters/textPlacement"
    import { findKnownCCLI, getMetaValue, getSongSelectUrl, hasCCLIBlock, hasSongMetadata, parseCCLINumber, setMetaValue } from "../../../../converters/titleSlide"
    import { convertText, getQuickExample, getSongOrderPreview, trimNameFromString, type NewShowLook } from "../../../../converters/txt"
    import { mediaExtensions } from "../../../../values/extensions"
    import { activePopup, activeProject, activeShow, categories, drawerTabsData, formatNewShow, groups, popupData, quickTextCache, shows, special, splitLines, templates } from "../../../../stores"
    import { newToast } from "../../../../utils/common"
    import { translateText } from "../../../../utils/language"
    import { requestMain, sendMain } from "../../../../IPC/main"
    import { getNormalizedKey } from "../../../../utils/shortcuts"
    import { customIconsColors } from "../../../../values/customIcons"
    import { clone, sortObject } from "../../../helpers/array"
    import { history } from "../../../helpers/history"
    import { checkName } from "../../../helpers/show"
    import T from "../../../helpers/T.svelte"
    import List from "../../../input/List.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import InputRow from "../../../input/InputRow.svelte"
    import MaterialFilePicker from "../../../inputs/MaterialFilePicker.svelte"
    import MaterialPopupButton from "../../../inputs/MaterialPopupButton.svelte"
    import MaterialDropdown from "../../../inputs/MaterialDropdown.svelte"
    import MaterialMultiButtons from "../../../inputs/MaterialMultiButtons.svelte"
    import MaterialMultiChoice from "../../../inputs/MaterialMultiChoice.svelte"
    import MaterialNumberInput from "../../../inputs/MaterialNumberInput.svelte"
    import MaterialTextarea from "../../../inputs/MaterialTextarea.svelte"
    import MaterialTextInput from "../../../inputs/MaterialTextInput.svelte"
    import MaterialToggleSwitch from "../../../inputs/MaterialToggleSwitch.svelte"
    import BackgroundStrip from "./BackgroundStrip.svelte"
    import WebSearch from "./WebSearch.svelte"

    const changeValue = (e: any, key = "text") => {
        values[key] = e.target?.value || e.detail || ""

        // store text if popup is closed
        quickTextCache.set({ name: values.name, text: values.text })
    }
    // returning from another popup
    const draft = $quickTextCache.draft
    let storedCache = $quickTextCache.text.length > 20 || $quickTextCache.fromSearch || draft
    let values = {
        text: storedCache ? $quickTextCache.text : "",
        name: storedCache ? $quickTextCache.name : "",
        origin: draft?.origin || "",
        order: draft?.order || ""
    }
    if ($quickTextCache.fromSearch || draft) quickTextCache.set({ name: values.name, text: values.text })

    // CATEGORY

    let cats = [
        // { id: "", name: "—" }, // unlabeled
        ...sortObject(
            Object.keys($categories).map((key: string) => ({
                id: key,
                ...$categories[key]
            })),
            "name"
        ).map((cat) => ({
            id: cat.id,
            name: cat.name,
            icon: cat.icon || "unlabeled",
            iconColor: cat.icon ? customIconsColors[cat.icon] : "#FFFFFF"
        }))
    ]

    let selectedCategory: any = cats[0]
    // get the selected category
    if ($drawerTabsData.shows?.activeSubTab && $categories[$drawerTabsData.shows.activeSubTab]) selectedCategory = cats.find((a) => a.id === $drawerTabsData.shows.activeSubTab)
    // get the category from the active show
    else if ($shows[$activeShow?.id || ""]?.category && $categories[$shows[$activeShow!.id].category!]) selectedCategory = cats.find((a) => a.id === $shows[$activeShow?.id || ""]?.category)
    // set to "Songs" if it exists & nothing else if selected
    else if ($categories.song) selectedCategory = cats.find((a) => a.id === "song")
    // otherwise set to first category
    else if (cats.length > 1) selectedCategory = cats[1]

    if (draft && cats.find((a) => a.id === draft.categoryId)) selectedCategory = cats.find((a) => a.id === draft.categoryId)

    // OPTIONS

    const createOptions = [
        { id: "text", name: translateText("create_show.quick_lyrics"), title: translateText("create_show.quick_lyrics_tip [Enter]"), icon: "text" },
        // { id: "clipboard", name: "clipboard", icon: "clipboard" },
        { id: "web", name: translateText("create_show.web"), title: translateText("create_show.search_web [Ctrl+F]"), icon: "search" },
        { id: "empty", name: translateText("create_show.empty"), title: translateText("new.empty_show [Ctrl+Enter]"), icon: "add" }
    ]
    $: resolvedCreateOptions = clone(createOptions).map((a: any) => {
        if (a.id === "text") a.colored = values.text.length
        if (a.id === "web") a.disabled = !values.name?.trim()

        if (a.id === "empty") {
            if (values.text.length) {
                // don't create empty if there's text
                a.name = translateText("new.show")
                a.title = translateText("new.show [Ctrl+Enter]")
            } else {
                a.name = translateText("create_show.empty")
                a.title = translateText("new.empty_show [Ctrl+Enter]")
            }
        }

        return a
    })

    let selectedOption = draft ? "text" : ""
    function selectOption(id: string) {
        if (id === "empty") {
            // values.text = ""
            // values.origin = ""
            textToShow()
        } else {
            selectedOption = id

            // look for existing shows with the same title
            if (values.name) {
                const exists = Object.values($shows).find((a) => a?.name?.toLowerCase() === values.name.toLowerCase())
                if (exists) newToast("create_show.exists")
            }
        }
    }

    // CHINESE CONVERSION

    const chineseOptions: { value: ChineseConversion; label: string }[] = [
        { value: "", label: translateText("create_show.chinese_keep") },
        { value: "simplified", label: translateText("create_show.chinese_simplified") },
        { value: "traditional", label: translateText("create_show.chinese_traditional") },
        { value: "traditional_hk", label: translateText("create_show.chinese_traditional_hk") }
    ]

    const hasChinese = (text: string) => /[\u3400-\u9fff\uf900-\ufaff]/.test(text || "")

    async function convertChinese(text: string, conversion: ChineseConversion = $special.chineseConversion || "") {
        if (!conversion || !hasChinese(text)) return text
        return (await requestMain(Main.CONVERT_CHINESE, { text, conversion })) ?? text
    }

    async function setChineseConversion(conversion: ChineseConversion) {
        special.set({ ...$special, chineseConversion: conversion })
        if (!conversion) return

        // preview the converted text
        values.text = await convertChinese(values.text, conversion)
        values.name = await convertChinese(values.name, conversion)
        quickTextCache.set({ name: values.name, text: values.text })
    }

    // WEB SEARCH

    async function updateLyrics(e: any) {
        let data = e.detail || {}
        if (!data.lyrics) {
            selectedOption = ""
            return
        }

        // if name is lowercase, replace it
        if (data.title && values.name.toLowerCase() === values.name) {
            values.name = data.title
        }

        values.text = data.lyrics

        const metadata: string[] = []
        if (data.title) metadata.push(`Title=${data.title}`)
        if (data.artist) metadata.push(`Artist=${data.artist}`)
        if (metadata.length) values.text = `${metadata.join("\n")}\n\n${values.text}`

        if (data.source) values.origin = data.source.toLowerCase()

        if ($special.chineseConversion) {
            values.text = await convertChinese(values.text)
            values.name = await convertChinese(values.name)
        }

        // the song might have been used before
        const knownCCLI = getKnownCCLI()
        if (knownCCLI && !currentCCLI(values.text)) values.text = setMetaValue(values.text, "CCLI", knownCCLI)

        selectedOption = "text"
    }

    // LOOK (remembered for the next shows)

    $: look = ($special.newShowLook || {}) as NewShowLook
    function setLook(key: keyof NewShowLook, value: any) {
        special.update((a) => ({ ...a, newShowLook: { ...(a.newShowLook || {}), [key]: value } }))
    }

    // the category template is always used if set
    $: categoryTemplate = $templates[$categories[selectedCategory?.id]?.template || ""] ? $categories[selectedCategory.id].template || "" : ""
    $: templateId = categoryTemplate || ($templates[look.template || ""] ? look.template || "" : "")
    $: categoryBackground = $templates[categoryTemplate]?.settings?.backgroundPath || ""

    // the template decides the text placement until another is chosen
    const placementOptions = [
        { value: "top", label: "edit.align_start", icon: "alignTop" },
        { value: "middle", label: "edit.align_center", icon: "alignMiddle" },
        { value: "bottom", label: "edit.align_end", icon: "alignBottom" }
    ]
    const defaultTemplateId: string = new ShowObj().settings.template || ""
    $: templatePlacement = getTextPlacement($templates[templateId || defaultTemplateId]?.items)
    $: textPlacement = look.textPlacement || templatePlacement
    function setPlacement(placement: TextPlacement) {
        setLook("textPlacement", placement === templatePlacement ? "" : placement)
    }

    // enabled by default when it's a song with metadata
    $: titleSlide = look.titleSlide ?? hasSongMetadata(values.text)

    function selectTemplate() {
        quickTextCache.set({ name: values.name, text: values.text, draft: { origin: values.origin, categoryId: selectedCategory?.id || "", showMore, order: values.order } })
        popupData.set({ active: templateId, allowEmpty: true, revert: "show", trigger: (id: string) => setLook("template", id || "") })
        activePopup.set("select_template")
    }

    const currentCCLI = (text: string) => getMetaValue(text, "CCLI") || (hasCCLIBlock(text) ? parseCCLINumber(text) : "")
    const getSongTitle = () => getMetaValue(values.text, "Title") || values.name
    const getKnownCCLI = () => findKnownCCLI(getSongTitle(), Object.values($shows))
    $: knownCCLI = values && $shows ? getKnownCCLI() : ""

    let ccliInput = ""
    $: ccliInput = getMetaValue(values.text, "CCLI")
    function setCCLI(value: string) {
        values.text = setMetaValue(values.text, "CCLI", parseCCLINumber(value))
        ccliInput = getMetaValue(values.text, "CCLI")
        quickTextCache.set({ name: values.name, text: values.text })
    }

    function openSongSelect() {
        sendMain(Main.URL, getSongSelectUrl(getSongTitle()))
    }

    // SONG ORDER

    $: songOrder = selectedOption === "text" ? getSongOrderPreview(values.text, values.order) : null
    $: songOrderProblems = songOrder ? [...songOrder.unknown, ...songOrder.missing] : []

    function addToOrder(code: string) {
        const order = values.order.trim()
        // keep it readable when numbers are used
        const separator = !order || (!/\d/.test(order + code) && !order.includes(" ")) ? "" : " "
        values.order = order + separator + code
    }

    // CREATE

    let showMore = !!draft?.showMore

    async function textToShow() {
        let text = values.text
        let name = values.name
        if (typeof text !== "string") text = ""

        // also convert text that was pasted/typed after the option was set
        if ($special.chineseConversion) {
            text = await convertChinese(text)
            name = await convertChinese(name)
        }

        let sections = text.split("\n\n").filter((a) => a.length)

        // let metaData: string = ""
        // if (sections[1] && sections[0]?.split("\n").length < 3) metaData = sections.splice(0, 1)[0]
        let category = selectedCategory?.id?.length ? selectedCategory.id : null

        if (sections.length) {
            convertText({ name, category, text, origin: values.origin, order: values.order, look: { ...look, background: categoryBackground || look.background, titleSlide } })
        } else {
            let show = new ShowObj(false, category)
            show.name = checkName(name)
            const selectedIndex = $activeShow?.index === undefined ? undefined : $activeShow.index + 1
            history({ id: "UPDATE", newData: { data: show, remember: { project: $activeProject, index: selectedIndex } }, location: { page: "show", id: "show" } })
        }

        values = { name: "", text: "", origin: "", order: "" }
        quickTextCache.set({ name: "", text: "" })
        activePopup.set(null)
    }

    // SHORTCUTS

    function keydown(e: KeyboardEvent) {
        if (e.shiftKey || e.altKey) return

        const ctrl = e.ctrlKey || e.metaKey

        const ctrlKey = ctrl ? getNormalizedKey(e) : ""
        if (ctrlKey === "f") {
            e.preventDefault()
            selectOption("web")

            return
        }

        if (e.key === "Enter") {
            if (!ctrl && e.target?.closest?.(".edit") && !document.activeElement?.closest?.("#name")) return

            e.preventDefault()
            if (e.target?.closest?.("button")) return

            if (!ctrl) {
                selectOption("text")
                return
            }

            ;(document.activeElement as any)?.blur()
            textToShow()
        }
    }

    function getName(values) {
        if (values.name) return values.name
        // WIP get from "title" metadata
        if (values.text.trim().length) return trimNameFromString(values.text)
        return ""
    }

    function addNewCategory(e: any) {
        const name = e.detail
        const id = uid()
        history({ id: "UPDATE", newData: { data: { name, icon: "song" } }, oldData: { id }, location: { page: "drawer", id: "category_shows" } })

        cats.push({ id, name, icon: "song", iconColor: customIconsColors["song"] })
        cats = cats
        selectedCategory = cats.find((a) => a.id === id)
    }
</script>

<svelte:window on:keydown={keydown} />

{#if !selectedOption}
    <List bottom={20}>
        <MaterialTextInput id="name" label="show.name" autofocus value={values.name} autofill={values.name ? "" : getName(values)} on:input={(e) => changeValue(e, "name")} />
        <MaterialDropdown label="show.category" value={selectedCategory?.id} options={cats.map((a) => ({ label: translateText(a.name || "main.unnamed"), value: a.id, icon: a.icon, iconColor: a.iconColor }))} on:change={(e) => (selectedCategory = cats.find((a) => a.id === e.detail))} addNew="new.category" on:new={addNewCategory} />
    </List>

    <MaterialMultiChoice options={resolvedCreateOptions} on:click={(e) => selectOption(e.detail)} />
{:else}
    <MaterialButton class="popup-back" icon="back" iconSize={1.3} title="actions.back" on:click={() => (selectedOption = "")} />
{/if}

{#if selectedOption === "text"}
    <MaterialButton class="popup-options {showMore ? 'active' : ''}" icon="options" iconSize={1.3} title={showMore ? "actions.close" : "create_show.more_options"} on:click={() => (showMore = !showMore)} white />

    <MaterialTextarea label="create_show.quick_lyrics" placeholder={getQuickExample()} value={values.text} autofocus={!values.text} groupLabels rows={showMore ? 6 : Math.max(6, Math.min(12, values.text.split("\n").length))} on:input={(e) => changeValue(e)} />
    <!-- WIP buttons for paste / format(remove chords, remove empty lines), etc. -->

    <List top={5}>
        <MaterialTextInput label="create_show.song_order" title="create_show.song_order_tip" placeholder="VPCVPCC / V1 C V2 C" value={values.order} on:input={(e) => (values.order = e.detail || "")} />
        {#if songOrder?.available.length || songOrderProblems.length}
            <div class="song-order" title={translateText("create_show.song_order_tip")}>
                {#if songOrder?.available.length}
                    <span class="hint">{translateText("create_show.song_order_found")}:</span>
                    {#each songOrder.available as part}
                        <button class="part" style="--color: {$groups[part.type]?.color || 'var(--secondary)'};" title={part.text} on:click={() => addToOrder(part.code)}>{part.code}</button>
                    {/each}
                {/if}
                {#if songOrderProblems.length}
                    <span class="problem">{translateText("create_show.song_order_missing")}: {songOrderProblems.join(", ")}</span>
                {/if}
            </div>
        {/if}
        <InputRow>
            <MaterialPopupButton label="info.template" value={templateId} name={$templates[templateId]?.name || ""} popupId="select_template" icon="templates" openEvent={selectTemplate} disabled={!!categoryTemplate} on:change={() => setLook("template", "")} allowEmpty />
            <MaterialFilePicker label="edit.background_media" value={categoryBackground || look.background} filter={{ name: "Media files", extensions: mediaExtensions }} disabled={!!categoryBackground} on:change={(e) => setLook("background", e.detail)} allowEmpty={!categoryBackground} />
        </InputRow>
        {#if !categoryBackground}
            <BackgroundStrip value={look.background} on:change={(e) => setLook("background", e.detail)} />
        {/if}
        <MaterialMultiButtons label="create_show.text_placement" value={textPlacement} options={placementOptions} on:click={(e) => setPlacement(e.detail)} />
        <MaterialNumberInput label="create_show.split_lines" value={$splitLines} max={100} on:change={(e) => splitLines.set(e.detail)} hideWhenZero />
        <MaterialToggleSwitch label="create_show.title_slide" title="create_show.title_slide_tip" checked={titleSlide} on:change={(e) => setLook("titleSlide", e.detail)} />
        {#if titleSlide}
            <InputRow>
                {#if !hasCCLIBlock(values.text)}
                    <MaterialTextInput label="meta.CCLI" value={ccliInput} autofill={ccliInput ? "" : knownCCLI} on:change={(e) => setCCLI(e.detail)} />
                    <MaterialButton style="flex-shrink: 0;min-width: 140px;" icon="search" title="create_show.find_ccli_tip" on:click={openSongSelect} disabled={!values.name && !getMetaValue(values.text, "Title")}>SongSelect</MaterialButton>
                {/if}
                <MaterialTextInput label="create_show.ccli_license" value={look.license || ""} on:change={(e) => setLook("license", e.detail)} />
            </InputRow>
        {/if}
    </List>

    {#if showMore}
        <List top={5}>
            <MaterialToggleSwitch label="create_show.auto_groups" checked={$special.autoGroups !== false} defaultValue={true} on:change={(e) => special.set({ ...$special, autoGroups: e.detail })} />
            <MaterialToggleSwitch label="create_show.format_new_show" checked={$formatNewShow} defaultValue={false} on:change={(e) => formatNewShow.set(e.detail)} />
            {#if $special.chineseConversion || hasChinese(values.text)}
                <MaterialDropdown label="create_show.chinese_conversion" value={$special.chineseConversion || ""} defaultValue="" options={chineseOptions} on:change={(e) => setChineseConversion(e.detail)} />
            {/if}
        </List>
    {/if}

    <MaterialButton on:click={textToShow} variant="contained" title="timer.create [Ctrl+Enter]" disabled={values.text.trim().length === 0} info={getName(values) || translateText("main.unnamed")} style="width: 100%;margin-top: 20px;" icon="add" data-testid="create.show.popup.new.show">
        <T id="timer.create" />
    </MaterialButton>
{:else if selectedOption === "web"}
    <WebSearch query={values.name} on:update={updateLyrics} />
{/if}

<style>
    .song-order {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px;
        padding: 2px 4px 6px;
        font-size: 0.85em;
    }

    .hint {
        opacity: 0.6;
    }

    .part {
        min-width: 28px;
        padding: 2px 7px;
        border: none;
        border-left: 3px solid var(--color);
        border-radius: 4px;
        background-color: var(--primary-darkest);
        color: var(--text);
        font-family: inherit;
        font-size: inherit;
        font-weight: 600;
        cursor: pointer;
    }
    .part:hover {
        background-color: var(--hover);
    }

    .problem {
        color: var(--error, #ff4136);
    }
</style>
