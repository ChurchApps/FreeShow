<script lang="ts">
    import { onMount, untrack } from "svelte"
    import { get } from "svelte/store"
    import type { MediaStyle } from "../../../types/Main"
    import type { Resolution, Styles } from "../../../types/Settings"
    import type { Item, Media, Show, Slide, SlideData } from "../../../types/Show"
    import { removeTagsAndContent } from "../../show/slides"
    import { activeEdit, activePage, activeShow, activeTimers, editMode, effects, focusMode, fullColors, groups, isOptimizedMode, media, outputs, overlays, playerVideos, refreshListBoxes, refreshSlideThumbnails, slideDeleteHighlight, slideNotesActive, slidesOptions, slideTimers, special, styles } from "../../stores"
    import { wait } from "../../utils/common"
    import { translateText } from "../../utils/language"
    import { getAccess } from "../../utils/profile"
    import { slideHasAction } from "../actions/actions"
    import MediaLoader from "../drawer/media/MediaLoader.svelte"
    import Editbox from "../edit/editbox/Editbox.svelte"
    import { shouldItemBeShown } from "../edit/scripts/itemHelpers"
    import { getItemText } from "../edit/scripts/textStyle"
    import { clone, createStableValue } from "../helpers/array"
    import { getContrast, hexToRgb, splitRgb } from "../helpers/color"
    import Icon from "../helpers/Icon.svelte"
    import { getMedia, getMediaCached, getMediaStyle, mediaSize } from "../helpers/media"
    import { allOutputsHasStyleTemplate, getActiveOutputs, getFirstActiveOutput, getResolution, getSlideFilter, setTemplateStyle } from "../helpers/output"
    import { getGroupName, isSlideLocked } from "../helpers/show"
    import { _show } from "../helpers/shows"
    import Effect from "../output/effects/Effect.svelte"
    import SelectElem from "../system/SelectElem.svelte"
    import Actions from "./Actions.svelte"
    import BreakCountdown from "./BreakCountdown.svelte"
    import Icons from "./Icons.svelte"
    import Textbox from "./Textbox.svelte"
    import Zoomed from "./Zoomed.svelte"

    interface Props {
        showId: string
        slide: Slide
        layoutSlide: SlideData
        layoutSlides?: SlideData[]
        show: Show
        color?: string | null
        index: number
        columns?: number
        output?: { color: string; line: number; maxLines: number; cached: boolean; clickRevealed?: boolean } | null
        active?: boolean
        focused?: boolean
        list?: boolean
        endIndex?: null | number
        icons?: boolean
        noQuickEdit?: boolean
        altKeyPressed?: boolean
        disableThumbnails?: boolean
        centerPreview?: boolean
    }
    let { showId, slide, layoutSlide, layoutSlides = [], show, color: layoutColor = slide.color, index, columns = 1, output = null, active = false, focused = false, list = false, endIndex = null, icons = false, noQuickEdit = false, altKeyPressed = false, disableThumbnails = false, centerPreview = false }: Props = $props()

    // the whole show is updated when anything in it is changed (e.g. when typing in one of the slides),
    // so only strings/numbers/booleans or stable values are derived here, then a slide does not update when nothing in it has changed

    const slideId = $derived(layoutSlide.id)
    const isLessons = $derived(show?.reference?.type === "lessons")
    const viewMode = $derived(isLessons ? "grid" : $slidesOptions.mode || "grid")
    const showAsText = $derived(viewMode === "lyrics" && !noQuickEdit)

    // OUTPUT

    // the output helpers read directly from the stores, and might create an output if none exists
    const readOutputs = <T,>(_updater: any, read: () => T) => untrack(read)

    const keepStyle = createStableValue<Styles>()
    const currentOutputStyleId = $derived(readOutputs($outputs, () => getFirstActiveOutput()?.style || ""))
    const currentStyle = $derived(keepStyle($styles[currentOutputStyleId] || ({} as Styles)))
    const transparentOutput = $derived(readOutputs($outputs, () => !!getFirstActiveOutput()?.transparent))
    const outputId = $derived(readOutputs($outputs, () => getActiveOutputs(get(outputs), false, true)[0]))

    // slide?.settings?.resolution
    const keepResolution = createStableValue<Resolution>()
    const resolution = $derived(keepResolution(readOutputs([$outputs, $styles], () => getResolution())))

    // BACKGROUND

    const keepBackground = createStableValue<Media | { path: string } | null>()
    const background = $derived(keepBackground(getBackground()))
    function getBackground() {
        if (layoutSlide.background) return show.media[layoutSlide.background] || null
        return slide?.settings?.backgroundImage ? { path: slide.settings.backgroundImage } : null
    }

    const keepGhostBackground = createStableValue<Media | null>()
    // don't show ghost slides above 40 when using optimized mode
    const ghostBackground = $derived(background || ($isOptimizedMode && index >= 40) ? null : keepGhostBackground(getGhostBackground()))
    function getGhostBackground() {
        let ghost: Media | null = null
        for (let i = 0; i <= index && i < layoutSlides.length; i++) {
            const a = layoutSlides[i]
            const mediaData = a.background ? show.media[a.background] : null

            if (slideHasAction(a.actions, "clear_background") && (!a.disabled || i === index)) ghost = null
            else if (a.background && !a.disabled) ghost = mediaData || null

            if (mediaData && (mediaData.loop === false || mediaData.videoType === "foreground")) ghost = null
        }
        return ghost
    }

    // show loop icon if many backgrounds
    const backgroundCount = $derived(layoutSlides.filter((a) => a.background).length)

    let duration = $state(0)

    // LOAD BACKGROUND

    let mediaPath = $state("")
    let thumbnailPath = $state("")
    let mediaStyle: MediaStyle = $state.raw({})

    const ghostSize = $derived($isOptimizedMode || index + 1 > 28 ? mediaSize.small : mediaSize.drawerSize)

    const bg: any = $derived(background || ghostBackground)
    const bgPath: string = $derived(bg?.path || bg?.id || "")
    $effect.pre(() => {
        if (bgPath && !disableThumbnails) setTimeout(loadBackground)
    })
    async function loadBackground() {
        mediaPath = bgPath
        thumbnailPath = ""
        // thumbnailPath = getThumbnailPath(mediaPath, ghostBackground ? ghostSize : mediaSize.slideSize)

        if (bg?.type === "player" || $playerVideos[bgPath]) {
            const playerVid = $playerVideos[bgPath] || bg?.data || bg
            if (playerVid?.id) {
                if (playerVid.type === "youtube") thumbnailPath = `https://i.ytimg.com/vi/${playerVid.id}/sddefault.jpg`
                else if (playerVid.type === "vimeo") thumbnailPath = `https://vumbnail.com/${playerVid.id}_medium.jpg`
                return
            }
        }

        // make sure it's downloaded
        if (isLessons) await wait(1000)

        // first ghost creates image (if not created) - as it's a different resolution
        if (ghostBackground) {
            // ghost thumbnails does not need to be rendered right away
            await wait(50)

            // load ghost thumbnails
            const media = await getMediaCached(bgPath, ghostSize)
            if (!media) return

            thumbnailPath = media.thumbnail
            return
        }

        // create ghost ready thumbnails
        if (!bgPath.startsWith("http")) {
            getMedia(bgPath, mediaSize.drawerSize)
            const refs = _show().layouts().ref()
            if ($isOptimizedMode || refs.some((a) => a.length > 28)) getMedia(bgPath, mediaSize.small)
        }

        const media = await getMedia(bgPath, mediaSize.slideSize)
        if (!media) return

        mediaPath = media.path
        thumbnailPath = media.thumbnail
        mediaStyle = getMediaStyle(media.data, currentStyle)

        // when zoomed in show the full res image
        // if (columns < 3 && $activePage !== "edit") {
        //     thumbnailPath = media.path
        //     return
        // }
    }

    // updater
    $effect.pre(() => {
        if (bgPath) mediaStyle = getMediaStyle($media[bgPath], currentStyle)
    })

    const showBackground = $derived(!!background || !Array.isArray(currentStyle.layers) || currentStyle.layers.includes("background"))
    const slideFilter = $derived(getSlideFilter(layoutSlide))

    // GROUP

    const globalGroup = $derived(slide.globalGroup && $groups[slide.globalGroup] ? slide.globalGroup : "")
    const color = $derived(globalGroup ? $groups[globalGroup].color : layoutColor)
    const group = $derived.by(() => {
        if (!globalGroup) return slide.group
        if (globalGroup === "none") return "."
        return $groups[globalGroup].default ? translateText(`groups.${$groups[globalGroup].name}`) : $groups[globalGroup].name
    })
    const name = $derived(getGroupName({ show, showId }, slideId, group, index, true))

    // indexes of the active timers in this slide
    const keepTimers = createStableValue<number[]>()
    const timer = $derived(keepTimers(getSlideTimers()))
    function getSlideTimers() {
        const timerIds = Array.isArray(slide.items) ? slide.items.filter((item) => item?.type === "timer").map((item) => item.timer?.id) : []
        if (!timerIds.length || !$activeTimers) return []

        return timerIds.flatMap((id) => $activeTimers.flatMap((a, i) => (a.showId === showId && a.slideId === slideId && a.id === id ? [i] : [])))
    }

    const colorStyle = $derived.by(() => {
        if (showAsText) return "background-color: transparent;"
        if ($fullColors) return "background-color: black;"

        const rgb = hexToRgb(color || "")
        const isBlack = rgb.r < 30 && rgb.g < 30 && rgb.b < 30
        return `background-color: black;${isBlack ? "" : `color: ${color};`}`
    })
    const isGridView = $derived(viewMode === "grid" || viewMode === "simple" || viewMode === "groups" || viewMode === "grouped")
    const style = $derived(!isGridView && !noQuickEdit && viewMode !== "lyrics" ? `width: calc(${100 / columns}% - 6px)` : "")

    function fadeColor(hexColor: string | null, alpha = 0.7) {
        if (typeof hexColor !== "string" || !hexColor.startsWith("#")) return hexColor || ""
        const rgb = hexToRgb(hexColor)
        return `rgba(${rgb.r} ${rgb.g} ${rgb.b} / ${alpha})`
    }

    const zoomBackground = $derived.by(() => {
        if (!slide.items?.length || showAsText) return (showAsText ? "" : fadeColor(color)) || "transparent"
        if (transparentOutput || $special.transparentSlides) return "var(--primary);"
        return slide.settings?.color || currentStyle.background || "black"
    })

    function getOutputColor(color: string) {
        if (output?.cached) {
            let rgb = color.includes("rgb") ? splitRgb(color) : hexToRgb(color)
            return "rgb(" + [rgb.r, rgb.g, rgb.b].join(" ") + " / 0.5);"
        }

        return color
    }

    function openNotes() {
        if ($editMode === "text_edit") editMode.set("default")
        slideNotesActive.set(true)

        activeEdit.set({ slide: index, items: [], showId })
        activePage.set("edit")
    }

    $effect.pre(() => {
        if ($refreshListBoxes >= 0) {
            setTimeout(() => {
                refreshListBoxes.set(-1)
            }, 100)
        }
    })

    const refreshListBox = $derived($refreshListBoxes >= 0 && $refreshListBoxes !== index && layoutSlides[$refreshListBoxes]?.id === slideId)

    let profile = getAccess("shows")
    const isFake = $derived(slideId === "fake_empty")
    const isGroupLocked = $derived(isSlideLocked(showId, slideId, show))
    const isLocked = $derived(isFake || !!show?.locked || isGroupLocked || profile.global === "read" || profile[show?.category || ""] === "read")

    // ITEMS

    // style template preview
    const styleTemplateActive = $derived($special.styleTemplatePreview !== false && allOutputsHasStyleTemplate(show?.reference?.type === "scripture", { $outputs, $styles }))

    const keepItems = createStableValue<Item[]>()
    // correct view order based on arranged order in Items.svelte (?.reverse())
    const itemsList = $derived.by(() => {
        const items = getItems()
        // dynamic values can use anything from the show, so always update those
        const hasDynamicValues = items.some((item) => getItemText(item).includes("{"))
        return hasDynamicValues ? clone(items) : keepItems(items)
    })
    function getItems() {
        const items = slide.items || []
        if (!styleTemplateActive) return items

        // WIP show scripture style preview as well
        return setTemplateStyle({ id: showId, index }, currentStyle, clone(items), outputId, slide?.customDynamicValues, true)
    }

    // values sent to the items
    const origin = $derived(show.origin)
    const itemRef = $derived({ type: "show" as const, showId, slideId, id: slideId || "", origin })
    const backdropFilter = $derived(layoutSlide["backdrop-filter"] || "")
    const isOutputted = $derived(!!output?.color)
    const revealed = $derived(output?.line ?? -1)
    const clickRevealed = $derived(!!output?.clickRevealed)

    // $: styleTemplate = getStyleTemplate(null, currentStyle)
    // || styleTemplate.settings?.backgroundColor

    // slide timer
    const slideTimerProgress = $derived(active && $slideTimers[outputId] ? ($slideTimers[outputId].time / $slideTimers[outputId].max) * 100 : null)

    // "break" slide countdown helper
    const isBreakSlide = $derived(slide?.globalGroup === "break" && !slide?.items?.length)
    const breakActiveKey = $derived(active && isBreakSlide ? slideId : "")

    // function handleOpenInBrowserClick() {
    //     // The props showId and layoutSlide are available in this component's scope.
    //     if (!showId || !layoutSlide || !layoutSlide.id) {
    //         console.error("Missing showId or slideId for opening in browser")
    //         return
    //     }
    //     const slideId = layoutSlide.id
    //     const url = `http://localhost:5511/show/${showId}/${slideId}`
    //     console.log(`Requesting to open URL: ${url}`) // For debugging
    //     sendMain(Main.URL, url)
    // }

    let conditionsUpdater = $state(0)
    onMount(() => {
        const interval = setInterval(() => {
            if (itemsList.find((a) => a?.conditions)) conditionsUpdater++
        }, 3000)

        return () => {
            clearInterval(interval)
        }
    })

    const isDeleteHighlighted = $derived(!!$slideDeleteHighlight?.indexes?.includes(index) && (showId === $activeShow?.id || showId === $activeEdit?.showId))
    const highlightColor = $derived($slideDeleteHighlight?.color || "#ff5454")
</script>

<div class="main" class:active class:focused style="{output?.color ? 'outline: 2px solid ' + getOutputColor(output.color) + ';' : ''}width: {isGridView || noQuickEdit ? 100 / columns : 100}%;">
    <!-- group box -->
    {#if $fullColors}
        <div class="group_box" style="background-color: {color};" />
    {/if}
    <!-- icons -->
    {#if icons && !altKeyPressed && viewMode !== "simple" && !$focusMode}
        <Icons {slide} {timer} {layoutSlide} {background} {backgroundCount} {duration} {columns} {index} style={viewMode === "lyrics" ? "padding-top: 23px;" : ""} />
        <Actions {slide} {columns} {index} actions={layoutSlide.actions || {}} />
    {/if}
    <!-- content -->
    <div class="slide context #{isFake ? 'slideFake' : isLocked ? 'default' : $focusMode ? 'slideFocus' : name === null ? 'slideChild' : 'slide'}" class:disabled={layoutSlide.disabled} class:afterEnd={endIndex !== null && index > endIndex} class:isDeleteHighlighted style="{style};{isDeleteHighlighted ? `--highlight-color: ${highlightColor};--highlight-bg: ${fadeColor(highlightColor, 0.35)};` : ''}" role="none" on:click>
        <div class="hover overlay" />

        {#if isDeleteHighlighted}
            <div class="deleteOverlay">
                <Icon id={$slideDeleteHighlight?.icon || "delete"} size={8 * (1 / columns)} style="color: {highlightColor};" white />
            </div>
        {/if}

        <!-- <DropArea id="slide" hoverTimeout={0} file> -->
        <div style="width: 100%;height: 100%;">
            <SelectElem style={colorStyle} id="slide" data={{ index, showId }} draggable={!$focusMode && !isLocked} shiftRange={layoutSlides.map((_, index) => ({ index, showId }))} onlyRightClickSelect={$focusMode} selectable={!isLocked} trigger={list ? "column" : "row"}>
                <!-- TODO: tab select on enter -->
                {#if showAsText}
                    <!-- border-bottom: 1px dashed {color}; -->
                    <div class="label" data-title={removeTagsAndContent(name || "")} style="color: {color};margin-bottom: 5px;">
                        <span style="color: var(--text);opacity: 0.85;font-size: 0.9em;">{index + 1}</span>
                        <span class="text">{@html name === null || name === "." ? "" : name || "—"}</span>
                    </div>
                {/if}
                <Zoomed background={zoomBackground} checkered={viewMode !== "lyrics" && !!slide.items?.length && (transparentOutput || $special.transparentSlides) && !bg} let:ratio {resolution} zoom={!showAsText} aspectRatio={!showAsText} disableStyle={showAsText} relative={showAsText}>
                    <!-- backgrounds -->
                    {#if !altKeyPressed && bg && !showAsText && showBackground}
                        {#key $refreshSlideThumbnails}
                            <div class="background" style="zoom: {1 / ratio};{slideFilter}" class:ghost={!background}>
                                <MediaLoader name={translateText("error.load")} ghost={!background} path={mediaPath} {thumbnailPath} cameraGroup={bg.cameraGroup || ""} type={bg.type !== "player" ? bg.type : null} {mediaStyle} bind:duration getDuration />
                                <!-- loadFullImage={!!(bg.path || bg.id)} -->
                            </div>
                        {/key}
                    {/if}

                    <!-- effects -->
                    {#if !altKeyPressed && layoutSlide.effects?.length && !showAsText}
                        {#each layoutSlide.effects as id}
                            {#if $effects[id]?.placeUnderSlide === true}
                                <Effect effect={{ id, ...$effects[id] }} preview />
                            {/if}
                        {/each}
                    {/if}

                    <!-- "underlays" -->
                    {#if !altKeyPressed && layoutSlide.overlays?.length && !showAsText}
                        {#each layoutSlide.overlays as id}
                            {#if $overlays[id]?.placeUnderSlide === true}
                                {#each $overlays[id]?.items || [] as item}
                                    <Textbox {item} ref={{ type: "overlay", id }} preview miniPreview />
                                {/each}
                            {/if}
                        {/each}
                    {/if}

                    <!-- text content -->
                    {#if slide.items}
                        {#each itemsList as item, i}
                            {#if item && shouldItemBeShown(item, (item.type || "text") === "text" ? [] : itemsList, { outputId, id: showId, slideIndex: index }, conditionsUpdater, true) && (viewMode !== "lyrics" || item.type === undefined || ["text", "events", "list"].includes(item.type))}
                                <!-- && (!item.clickReveal || output?.clickRevealed) -->
                                <!-- filter={layoutSlide.filterEnabled?.includes("foreground") ? layoutSlide.filter : ""} -->
                                <!-- backdropFilter={layoutSlide.filterEnabled?.includes("foreground") ? layoutSlide["backdrop-filter"] : ""} -->
                                <Textbox {backdropFilter} {item} {isOutputted} {revealed} itemIndex={i} {ratio} slideIndex={index} ref={itemRef} style={!showAsText} smallFontSize={showAsText} {clickRevealed} {centerPreview} preview outputStyle={styleTemplateActive ? currentStyle : null} styleTemplateUsed={styleTemplateActive} chords={item.chords?.enabled} />
                            {/if}
                        {/each}
                    {/if}

                    <!-- effects -->
                    {#if !altKeyPressed && layoutSlide.effects?.length && !showAsText}
                        {#each layoutSlide.effects as id}
                            {#if $effects[id] && !$effects[id]?.placeUnderSlide}
                                <Effect effect={{ id, ...$effects[id] }} preview />
                            {/if}
                        {/each}
                    {/if}

                    <!-- overlays -->
                    {#if !altKeyPressed && layoutSlide.overlays?.length && !showAsText}
                        {#each layoutSlide.overlays as id}
                            {#if $overlays[id] && !$overlays[id]?.placeUnderSlide}
                                {#each $overlays[id]?.items || [] as item}
                                    <Textbox {item} ref={{ type: "overlay", id }} preview miniPreview />
                                {/each}
                            {/if}
                        {/each}
                    {/if}

                    <!-- break slide countdown -->
                    {#if isBreakSlide && layoutSlide.breakDuration}
                        <BreakCountdown activeKey={breakActiveKey} breakDuration={layoutSlide.breakDuration} {ratio} />
                    {/if}
                </Zoomed>

                <!-- {#if viewMode === "grid" && capped}Max limit reached{/if} -->

                {#if viewMode === "simple"}
                    <!-- WIP get any enabled output with maxLines, not just first one... -->
                    <!-- Object.values($outputs).find((a) => $styles[a.style || ""]?.lines) -->
                    {#if output?.maxLines}
                        <div class="lineProgress">
                            <!-- WIP line custom cleared slide cache color does not work -->
                            <div class="fill" style="width: {((output.line + 1) / output.maxLines) * 100}%;background-color: {getOutputColor(output.color)};" />
                        </div>
                    {/if}

                    <div data-title={name || ""} style="height: 2px;background-color: {color};" />
                {:else if !showAsText}
                    <!-- style="width: {resolution.width * zoom}px;" -->
                    <div class="label" data-title={removeTagsAndContent(name || "")} style={$fullColors ? `background-color: ${color};color: ${getContrast(color || "")};` : `border-bottom: 2px solid ${color || "var(--primary-darkest)"};`}>
                        {#if name === null && $fullColors && $activePage === "show"}
                            <!-- WIP this works fine without full colors, but is it neccesary? (UI vs UX) -->
                            <div class="childLink" style="background-color: {color};" class:full={$fullColors} />
                        {/if}
                        {#if output?.maxLines}
                            <div class="lineProgress">
                                <div class="fill" style="width: {((output.line + 1) / output.maxLines) * 100}%;background-color: {getOutputColor(output.color)};" />
                            </div>
                        {/if}
                        {#if slideTimerProgress !== null && output}
                            <div class="slideTimer" style={output.maxLines ? "top: -3px;" : ""}>
                                <div class="fill" style="width: {slideTimerProgress}%;background-color: {getOutputColor(output.color)};"></div>
                            </div>
                        {/if}
                        {#if slide.notes && icons}
                            <button class="notes" data-title={slide.notes} on:click={openNotes}>
                                <Icon id="notes" white right />
                                <span>{slide.notes.slice(0, 80)}{slide.notes.length > 80 ? "..." : ""}</span>
                            </button>
                        {/if}

                        <!-- <div class="label" title={name || ""} style="border-bottom: 2px solid {color};"> -->
                        <!-- font-size: 0.8em; -->
                        <span style="color: {$fullColors ? getContrast(color || '') : 'var(--text)'};opacity: 0.85;font-size: 0.9em;">{index + 1}</span>
                        <span class="text" style={name === null || name === "." ? "opacity: 0;" : ""}>{@html name === null || name === "." ? "-" : name || "—"}</span>

                        <!-- group is locked! -->
                        {#if isGroupLocked}
                            <span class="lock"><Icon id="lock" size={0.7} style="color: var(--text);opacity: 0.3;" white /></span>
                        {/if}

                        <!--HTML SHOW
                        <button class="open-in-browser-btn" title="Open slide in browser" on:click={handleOpenInBrowserClick}>
                            <Icon id="open_in_new" />
                        </button>
                        -->
                    </div>
                {/if}
            </SelectElem>
        </div>
        <!-- </DropArea> -->
    </div>
    {#if viewMode === "list" && !noQuickEdit}
        <hr />
        <div class="quickEdit" style="font-size: {(-1.1 * $slidesOptions.columns + 12) / 6}em;" data-index={index} on:mousedown|stopPropagation>
            {#key refreshListBox}
                {#if slide.items}
                    {#each itemsList as item, itemIndex}
                        {#if item?.lines}
                            <Editbox {item} ref={{ showId, id: slideId || "" }} editIndex={index} index={itemIndex} plain />
                        {/if}
                    {/each}
                {/if}
            {/key}
        </div>
    {/if}
</div>

<style>
    .main {
        display: flex;
        position: relative;
        padding: 2px;
        /* height: fit-content; */
    }

    .slide {
        /* padding: 3px; */
        background-color: var(--primary-darkest);
        z-index: 0;
        outline-offset: 0;
        width: 100%;

        position: relative;
        display: flex;

        /* height: fit-content; */
        /* border: 2px solid var(--primary-lighter); */

        /* border-radius: 4px; */
    }

    /* .slide :global(.selectElem#slide) {
        border-radius: 4px;
    }
    .slide :global(.zoomed .slide) {
        border-top-left-radius: 4px;
        border-top-right-radius: 4px;
    } */

    .slide :global(.isSelected) {
        outline: 5px solid var(--text) !important;
        border-radius: 0 !important;
    }

    /* hover highlight */
    .slide.isDeleteHighlighted {
        outline: 3px solid var(--highlight-color, #ff4444) !important;
        outline-offset: -2px;
        z-index: 3;
    }
    .deleteOverlay {
        display: flex;
        align-items: center;
        justify-content: center;

        position: absolute;
        width: 100%;
        height: 100%;

        background-color: var(--highlight-bg, rgba(239, 68, 68, 0.35));

        pointer-events: none;
        z-index: 4;
    }

    .main.focused {
        outline: 2px solid var(--secondary-opacity);
        outline-offset: -1px;
        z-index: 2;
    }
    .main.active {
        /* outline: 3px solid var(--secondary); */
        outline: 2px solid var(--secondary);
        outline-offset: -1px;
        /* this z-index causes the button title to show behind! */
        /* z-index: 2; */
    }

    .group_box {
        position: absolute;
        width: 100%;
        height: 100%;
        top: 0;
        left: 0;

        opacity: 0.25;
    }

    .slide.afterEnd {
        opacity: 0.7;
    }
    .slide.disabled {
        opacity: 0.2;
    }

    .slide:hover > .hover {
        /* background-color: var(--primary-lighter); */
        /* filter: brightness(1.1); */
        opacity: 1;
    }
    .hover {
        pointer-events: none;
        width: 100%;
        height: 100%;
        opacity: 0;
        background-color: rgb(255 255 255 / 0.05);
        position: absolute;
        top: 0;
        left: 0;
        z-index: 1;
    }

    .background {
        width: 100%;
        height: 100%;
        position: absolute;
        top: 0;
    }
    .background.ghost {
        opacity: 0.4;
    }
    .background :global(img) {
        width: 100%;
        height: 100%;
        object-fit: contain;
    }

    .label {
        position: relative;
        background-color: var(--primary-darkest);
        display: flex;
        padding: 5px;
        padding-bottom: 3px;
        font-size: 0.8em;
        font-weight: bold;
        align-items: center;
        /* opacity: 0.8; */

        /* border-bottom-left-radius: 4px;
        border-bottom-right-radius: 4px; */
    }

    .label .text {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
    }

    .label .text :global(.group_count) {
        color: var(--text);
        opacity: 0.3;
        /* opacity: 0.8; */
        font-size: 0.8em;
    }

    .childLink {
        position: absolute;
        left: 0;
        bottom: 0;
        transform: translate(-100%, 100%);
        width: 8px;
        height: 2px;
    }
    .childLink.full {
        transform: translate(-100%, 0);
        height: 24px;
    }

    .lineProgress,
    .slideTimer {
        position: absolute;
        top: 0;
        left: 0;
        transform: translateY(-100%);
        width: 100%;
        height: 2px;
        z-index: 2;
        background-color: var(--primary-darkest);
    }
    .lineProgress .fill,
    .slideTimer .fill {
        width: 0;
        height: 100%;
        background-color: var(--secondary);
    }

    .notes {
        display: flex;
        align-items: center;

        position: absolute;
        top: 0;
        left: 0;
        transform: translateY(-100%);
        width: 100%;
        padding: 4px 8px;
        background-color: rgb(0 0 0 / 0.5);
        border: none;
        color: white;
        font-weight: normal;

        cursor: pointer;
        transition: 0.2s background-color;
    }
    .notes:hover {
        background-color: rgb(255 255 255 / 0.2);
    }
    .notes span {
        text-align: left;
    }

    .label .text {
        flex-grow: 1; /* Allow text to take available space */
        margin-inline: 15px 5px; /* Keep existing left margin if needed | Space between text and button */
        /* width: 100%; */ /* Potentially remove or adjust this if flex-grow is used */
        margin-inline-end: 15px; /* Keep existing right margin if needed, or adjust for button */
        text-align: center;
        overflow-x: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    /* .open-in-browser-btn {
        background: none;
        border: none;
        color: inherit;
        cursor: pointer;
        padding: 0 4px;
        margin-inline-start: auto;
        display: flex;
        align-items: center;
    }
    .open-in-browser-btn:hover {
        opacity: 0.7;
    } */

    hr {
        height: 100%;
        width: 3px;
        border: none;
        margin: 0 10px;
        background-color: var(--primary-lighter);
    }

    .quickEdit {
        display: flex;
        flex-direction: column;
        gap: 10px;
        justify-content: space-between;

        background-color: rgb(0 0 0 / 0.8);
        color: white;
        padding: 10px;
        flex: 1;

        overflow: auto;
        z-index: 2;
    }
    .quickEdit :global(.editItem) {
        height: 100%;
    }

    .quickEdit :global(.placeholder) {
        top: 0;
        height: 100%;
        padding: 15px 0;
        width: unset !important;
        /* font-size: 1.5em; */
    }
</style>
