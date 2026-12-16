<script lang="ts">
    import { getContext, onDestroy } from "svelte"
    import type { Resolution } from "../../../types/Settings"
    import type { StageItem, StageLayout as TStageLayout } from "../../../types/Stage"
    import { activePopup, activeStage, activeTimers, allOutputs, currentWindow, dictionary, media, outputs, outputSlideCache, refreshEditSlide, stageShows, timers, variables } from "../../stores"
    import { startResizing } from "../../utils/cursor"
    import { translateText } from "../../utils/language"
    import { sendBackgroundToStage } from "../../utils/stageTalk"
    import { videoExtensions } from "../../values/extensions"
    import EditboxLines from "../edit/editbox/EditboxLines.svelte"
    import autosize, { getAutoSizeOptions } from "../edit/scripts/autosize"
    import { handleEmptyMediaClick, isConditionMet } from "../edit/scripts/itemHelpers"
    import { getItemText } from "../edit/scripts/textStyle"
    import { history } from "../helpers/history"
    import Icon from "../helpers/Icon.svelte"
    import { getExtension, loadThumbnail, mediaSize } from "../helpers/media"
    import { getActiveOutputs, getStageResolution, percentageStylePos } from "../helpers/output"
    import { createCSSVariables, replaceDynamicValues } from "../helpers/showActions"
    import { getStyles } from "../helpers/style"
    import Button from "../inputs/Button.svelte"
    import Media from "../output/layers/Media.svelte"
    import Output from "../output/Output.svelte"
    import SlideItems from "../slide/SlideItems.svelte"
    import Textbox from "../slide/Textbox.svelte"
    import SlideProgress from "../slide/views/SlideProgress.svelte"
    import Timer from "../slide/views/Timer.svelte"
    import Variable from "../slide/views/Variable.svelte"
    import Clock from "../system/Clock.svelte"
    import Movebox from "../system/Movebox.svelte"
    import SlideNotes from "./items/SlideNotes.svelte"
    import SlideText from "./items/SlideText.svelte"
    import { getCustomStageLabel, getSlideTextItems, stageItemToItem, updateStageShow } from "./stage"
    import StageLayout from "./StageLayout.svelte"

    export let id: string
    export let item: StageItem | undefined
    export let stageLayout: TStageLayout | null = null
    export let ratio: number
    export let resolution: Resolution | undefined = undefined
    export let preview = false
    export let edit = false
    export let disableStagePreview = false

    $: currentShow = stageLayout === null ? ($activeStage.id ? $stageShows[$activeStage.id] : null) : stageLayout

    let itemElem: HTMLElement | undefined

    // reduce opacity of all items on top, so we can fully see and control the selected item
    function overlapsSelected(elem: HTMLElement | undefined, isEdit: boolean, selectedItems: string[], currentId: string, _style?: string, _stageItems?: { [key: string]: StageItem }) {
        if (!isEdit || !elem || !selectedItems.length || selectedItems.includes(currentId)) return false

        const parent = elem.parentElement
        if (!parent) return false

        const stageElems = Array.from(parent.querySelectorAll(".stage_item"))
        const rect = elem.getBoundingClientRect()
        return selectedItems.some((selectedId) => {
            const selectedElem = stageElems.find((el) => el.id === selectedId)
            if (!selectedElem) return false
            if (!(selectedElem.compareDocumentPosition(elem) & Node.DOCUMENT_POSITION_FOLLOWING)) return false
            const sRect = selectedElem.getBoundingClientRect()
            const overlapX = Math.min(rect.right, sRect.right) - Math.max(rect.left, sRect.left)
            const overlapY = Math.min(rect.bottom, sRect.bottom) - Math.max(rect.top, sRect.top)
            return overlapX >= 5 && overlapY >= 5
        })
    }

    $: isAboveSelected = overlapsSelected(itemElem, edit, $activeStage.items, id, item?.style, currentShow?.items)

    $: slideOffset = item?.type ? Number(item.slideOffset || 0) : id.includes("next") ? 1 : 0

    export let mouse: any = null
    function mousedown(e: any) {
        if (!edit) return

        const isSelected = $activeStage.items.includes(id)

        if (e.shiftKey) {
            if (!isSelected)
                activeStage.update((ae) => {
                    ae.items.push(id)
                    return ae
                })
        } else if (!isSelected) {
            activeStage.update((ae) => {
                ae.items = [id]
                return ae
            })
        } else if ($activeStage.items.length > 1) {
            const startX = e.clientX,
                startY = e.clientY
            window.addEventListener(
                "mouseup",
                (upEvent) => {
                    if (Math.hypot(upEvent.clientX - startX, upEvent.clientY - startY) < 4) {
                        activeStage.update((ae) => {
                            ae.items = [id]
                            return ae
                        })
                    }
                },
                { once: true }
            )
        }

        if (!e.shiftKey && e.button !== 2 && e.buttons !== 2 && !e.target.closest(".line, .square, .actions, .label")) {
            handleEmptyMediaClick(e, item, (key, value) => {
                if (!$activeStage.id) return
                history({ id: "UPDATE", newData: { data: value, key: "items", subkey: key, keys: [id] }, oldData: { id: $activeStage.id }, location: { page: "stage", id: "stage_item_content", override: $activeStage.id + id } })
                updateStageShow()
            })
        }

        // deselect selected text
        if (e.shiftKey) {
            isShiftPressed = true
            e.preventDefault()
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
            window.getSelection()?.removeAllRanges()
        }

        let target = e.target.closest(".stage_item")
        if (!target) return

        const square = e.target.closest(".square")
        if (square) {
            const cursor = window.getComputedStyle(square).cursor || "nwse-resize"
            startResizing(cursor)
        }

        const slideElem = target.closest(".slide") || target.closest(".stage")
        mouse = {
            x: e.clientX,
            y: e.clientY,
            width: target.offsetWidth,
            height: target.offsetHeight,
            top: target.offsetTop,
            left: target.offsetLeft,
            offset: {
                x: (e.clientX - (slideElem?.offsetLeft || 0)) / ratio - target.offsetLeft,
                y: (e.clientY - (slideElem?.offsetTop || 0)) / ratio - target.offsetTop,
                width: e.clientX / ratio - target.offsetWidth,
                height: e.clientY / ratio - target.offsetHeight
            },
            item: { type: "stage", ...item },
            e: e
        }
    }

    let isShiftPressed = false
    function keyup(e: KeyboardEvent) {
        if (!edit) return
        if (e.key === "Shift") isShiftPressed = false
    }
    function keydown(e: KeyboardEvent) {
        if (!edit) return
        if (e.key === "Shift") isShiftPressed = true

        if ((e.key === "Backspace" || e.key === "Delete") && $activeStage.items.includes(id) && !document.activeElement?.closest(".stage_item") && !document.activeElement?.closest(".edit")) {
            // selected timeline actions
            if (document.querySelector(".timeline-track .action-marker.selected")) return

            // TODO: history??
            stageShows.update((a) => {
                delete a[$activeStage.id!].items[id]
                a[$activeStage.id!].modified = Date.now()
                return a
            })
            activeStage.set({ ...$activeStage, items: [] })
        }
    }

    function deselect(e: any) {
        if (!edit) return
        if (e.target.closest(".stageTools") || e.target.closest(".contextMenu") || $activePopup) return

        if ((!e.shiftKey && e.target.closest(".stage_item")?.id !== id && $activeStage.items.includes(id) && !e.target.closest(".stage_item")) || e.target.closest(".panel")) {
            activeStage.update((ae) => {
                ae.items = []
                return ae
            })
        }
    }

    // timer
    let today = new Date()
    let dateInterval: any = null
    $: if ((item?.type === "timer" || id.includes("timer") || id.includes("clock")) && !dateInterval && !disableStagePreview) {
        dateInterval = setInterval(() => (today = new Date()), 1000)
    }

    onDestroy(() => {
        if (dateInterval) clearInterval(dateInterval)
        if (currentAutoSizeTimeout) clearTimeout(currentAutoSizeTimeout)
    })

    $: fontSize = Number(getStyles(item?.style, true)?.["font-size"] || 0) || 100 // item.autoFontSize ||
    $: hasLineFontSize = !!item?.lines?.some((line: any) => line.text?.some((t: any) => t.style?.includes("font-size")))

    // Exclude slide_text from Stagebox autosize - it uses Textbox's own autosize instead
    // Stagebox autosize is for SlideNotes, SlideProgress, VideoTime, etc.
    $: isAutoSized = item?.type === "text" ? (item.textFit || "none") !== "none" : item?.textFit !== "none"
    $: autoSizeEnabled = item?.type === "current_output" || item?.type === "slide_text" ? false : isAutoSized

    let alignElem
    let size = 100
    let prevAutoSizeKey = ""
    $: autoSizeKey = `${currentSlide?.id || ""}_${item?.style || ""}_${item?.textFit || ""}_${currentItemText || ""}_${JSON.stringify(item?.tracker || item?.clock || item?.timer || "")}`
    $: if (alignElem && autoSizeEnabled && autoSizeKey !== prevAutoSizeKey) {
        prevAutoSizeKey = autoSizeKey
        autoSizeRetryCount = 0
        updateAutoSize()
    }
    let currentAutoSizeTimeout: NodeJS.Timeout | null = null
    let autoSizeRetryCount = 0
    const MAX_AUTOSIZE_RETRIES = 5
    function updateAutoSize() {
        if (currentAutoSizeTimeout) clearTimeout(currentAutoSizeTimeout)
        currentAutoSizeTimeout = setTimeout(() => {
            // Check if the element has valid dimensions before measuring
            // If height is 0, the content hasn't rendered yet - retry with longer delay
            if (!alignElem || alignElem.clientHeight === 0) {
                autoSizeRetryCount++

                if (autoSizeRetryCount < MAX_AUTOSIZE_RETRIES) {
                    // Retry with progressively longer delays
                    currentAutoSizeTimeout = setTimeout(() => updateAutoSize(), 50 * autoSizeRetryCount)
                    return
                }
                // Give up after max retries - don't apply bad values
                currentAutoSizeTimeout = null
                return
            }

            // Reset retry count on successful measurement
            autoSizeRetryCount = 0

            let itemFontSize = getStyles(item?.style, true)?.["font-size"]
            const type = item?.textFit || "growToFit"
            const isTextboxItem = (item?.type || "text") === "text"
            const { defaultFontSize, maxFontSize } = getAutoSizeOptions(type, itemFontSize, isTextboxItem)

            size = autosize(alignElem, { type, textQuery: ".autoFontSize", defaultFontSize, maxFontSize })

            currentAutoSizeTimeout = null
        }, 20)
    }
    $: autoSize = isAutoSized ? size : fontSize

    // SLIDE
    $: sourceOutputId = currentShow?.settings?.output
    $: outputStores = $currentWindow === "output" ? $allOutputs : $outputs
    $: stageOutputId = sourceOutputId && outputStores[sourceOutputId] ? sourceOutputId : getActiveOutputs(outputStores, false, true, true)[0]
    $: currentOutput = outputStores[stageOutputId] || {}
    $: currentSlide = currentOutput.out?.slide || (slideOffset !== 0 ? $outputSlideCache[stageOutputId] || null : null)

    $: outputWindowId = item?.currentOutput?.source || stageOutputId

    let timeout: NodeJS.Timeout | null = null
    $: if (stageOutputId && ($allOutputs || $outputs)) startTimeout()
    function startTimeout() {
        if (timeout) clearTimeout(timeout)
        timeout = setTimeout(getCurrentBackground, 100)
    }
    let currentBackground: any
    async function getCurrentBackground() {
        if (item?.type ? !item.includeMedia : !id.includes("slide")) return

        let currentOutputs = $currentWindow ? $allOutputs : $outputs
        let bg = await sendBackgroundToStage(stageOutputId, currentOutputs, true)

        // show thumbnails instead of playing videos when "Slide offset" is not 0
        if (bg && slideOffset !== 0) {
            for (const key of ["next", "next2"]) {
                const item = bg[key]
                const path = item?.path
                if (typeof path !== "string" || !videoExtensions.includes(getExtension(path))) continue

                const customThumbnail = item?.thumbnail || $media[path]?.contentFile?.thumbnail
                if (customThumbnail) {
                    bg[key] = { ...item, path: customThumbnail, filePath: customThumbnail }
                    continue
                }

                const thumbnail = await loadThumbnail(path, mediaSize.big)
                if (thumbnail && thumbnail !== path) bg[key] = { ...item, path: thumbnail, filePath: thumbnail }
            }
        }

        currentBackground = bg
    }

    // $: resolution = getResolution(resolution, { $outputs, $styles })

    $: isDisabledVariable = id.includes("variables") && $variables[id.split("#")[1]]?.enabled === false

    let firstTimerId = ""
    $: if (item?.type === "timer" || id.includes("first_active_timer")) {
        firstTimerId = item?.timer?.id || $activeTimers[0]?.id || Object.values($timers).find((timer) => timer.type !== "counter")?.id || ""
    } else {
        firstTimerId = ""
    }

    let itemStyle = ""
    let textStyle = ""
    $: if (item?.style || isAutoSized !== undefined) updateStyles()
    function updateStyles() {
        const styles = getStyles(item?.style)
        const textStyleKeys = ["line-height", "text-decoration"]
        // For slide_text items with autosize, exclude font-size from container style
        // to prevent CSS inheritance of 800px (MAX_FONT_SIZE) before autosize computes correct value
        const isSlideTextWithAutosize = item?.type === "slide_text" && item?.textFit !== "none"

        itemStyle = ""
        textStyle = ""

        Object.entries(styles).forEach(([key, value]) => {
            if (textStyleKeys.includes(key)) textStyle += `${key}: ${value};`
            else if (key === "font-size" && isSlideTextWithAutosize) {
                // Skip font-size for autosize items - let Textbox's autosize compute it
                // Otherwise 800px gets inherited and causes giant text flash
            } else itemStyle += `${key}: ${value};`
        })
    }

    $: stageResolution = resolution || getStageResolution(stageOutputId, outputStores)
    $: customStyle = percentageStylePos(itemStyle, stageResolution)

    // pause video at middle
    // let video: HTMLVideoElement | undefined
    // function loaded() {
    //     if (!video) return
    //     video.pause()
    //     video.currentTime = video.duration / 2
    // }

    $: if ($refreshEditSlide) {
        setTimeout(() => {
            refreshEditSlide.set(false)
        }, 100)
    }

    $: newItem = item?.type === "timer" && firstTimerId && item.timer?.id !== firstTimerId ? { ...item, timer: { ...(item.timer || {}), id: firstTimerId } } : item

    // ACTIONS

    // conditions
    function removeConditions() {
        stageShows.update((a) => {
            if (!a[$activeStage.id!]?.items?.[id]?.conditions) return a
            delete a[$activeStage.id!].items[id].conditions
            a[$activeStage.id!].modified = Date.now()
            return a
        })
    }

    $: contextId = item?.type === "text" ? "stage_text_item" : item?.type === "current_output" ? "stage_item_output" : "stage_item"

    let conditionsUpdater = 0
    let updateTrigger = 0
    let updaterInterval: any = null
    let cssInterval: any = null

    const intervalTime = disableStagePreview || preview ? 5000 : 1000
    const condIntervalTime = disableStagePreview || preview ? 5000 : 3000

    $: hasConditions = edit && !!Object.keys(item?.conditions || {}).length
    $: if (hasConditions && !updaterInterval) updaterInterval = setInterval(() => conditionsUpdater++, condIntervalTime)
    $: if (!hasConditions && updaterInterval) {
        clearInterval(updaterInterval)
        updaterInterval = null
    }

    $: hasCssVar = !!(item?.style?.includes("var(--") || item?.align?.includes("var(--") || item?.lines?.some((l) => l.text?.some((t) => t.style?.includes("var(--"))))
    $: if (hasCssVar && !cssInterval) cssInterval = setInterval(() => updateTrigger++, intervalTime)
    $: if (!hasCssVar && cssInterval) {
        clearInterval(cssInterval)
        cssInterval = null
    }

    onDestroy(() => {
        if (updaterInterval) clearInterval(updaterInterval)
        if (cssInterval) clearInterval(cssInterval)
    })

    $: currentItemText = item ? (item.type === "slide_text" ? getSlideTextItems(stageLayout!, item).map(getItemText).join("") : getItemText(stageItemToItem(item))) : ""
    $: showItemState = edit && item?.conditions?.showItem ? isConditionMet(item.conditions.showItem, currentItemText, "stage", conditionsUpdater) : false

    // fixed letter width
    $: fixedWidth = item?.type === "timer" || item?.type === "clock" ? "font-feature-settings: 'tnum' 1;" : ""

    $: cssVariables = hasCssVar ? createCSSVariables($variables, $outputs, "stage", updateTrigger) : ""

    // flash background (on mount & text changes)
    $: flashColor = item?.flash?.color || "#FF0000"
    $: flashCount = (() => {
        if (edit) return 0
        let value = Number(item?.flash?.count)
        return !value || !Number.isFinite(value) || value < 1 ? 3 : Math.floor(value)
    })()

    const getLayoutMounted = getContext<() => boolean>("layoutMounted")
    let lastText = ""
    let flashTriggerId = 0
    $: if (item?.flash?.enabled) {
        const evaluatedText = replaceDynamicValues(currentItemText, { type: "stage", id }, ($variables ? 0 : 0) + updateTrigger)
        const currentText = evaluatedText || ""
        const parentIsMounting = getLayoutMounted ? !getLayoutMounted() : false

        if (lastText !== currentText && currentText.trim() && !parentIsMounting) flashTriggerId++
        lastText = currentText
    }
</script>

<svelte:window on:mousedown={deselect} on:keydown={keydown} on:keyup={keyup} />

<div
    bind:this={itemElem}
    {id}
    class="stage_item item {edit ? `context #${contextId}` : ''}"
    class:border={currentShow?.settings?.labels}
    class:outline={edit}
    class:selected={edit && $activeStage.items.includes(id)}
    class:aboveSelected={isAboveSelected}
    class:isDisabledVariable
    class:isOutput={!!$currentWindow}
    class:isShiftPressed
    style="{customStyle}{id.includes('slide') && !id.includes('tracker') ? '' : textStyle}{edit ? `outline: ${3 / ratio}px solid rgb(255 255 255 / 0.2);` : ''}--labelColor: {currentShow?.settings?.labelColor || '#d0a853'};{fixedWidth}{cssVariables}"
    on:mousedown={mousedown}
>
    {#if currentShow?.settings?.labels && id && item}
        <div class="label">{getCustomStageLabel(item.type || id, item, $dictionary)}</div>
    {/if}

    <!-- flash background -->
    {#if item?.flash?.enabled && flashTriggerId > 0}
        {#key flashTriggerId}
            <div class="flashBackground" style="background-color: {flashColor};animation-iteration-count: {flashCount};"></div>
        {/key}
    {/if}

    {#if edit && item}
        <Movebox {ratio} itemStyle={item.style} active={$activeStage.items.includes(id)} />

        <!-- ACTIONS -->
        <div class="actions">
            <!-- button -->
            {#if item.button?.press || item.button?.release}
                <div data-title={translateText("popup.action")} class="actionButton" style="zoom: {1 / ratio};left: 0;inset-inline-end: unset;">
                    <span style="padding: 5px;z-index: 3;font-size: 0;">
                        <Icon id="button" white />
                    </span>
                </div>
            {/if}

            <!-- conditions -->
            {#if Object.values(item.conditions || {}).length}
                <div data-title={translateText("actions.conditions")} class="actionButton" style="zoom: {1 / ratio};left: 0;inset-inline-end: unset;background-color: var(--{showItemState ? '' : 'dis'}connected);">
                    <Button on:click={removeConditions} redHover>
                        <Icon id="light" white />
                    </Button>
                </div>
            {/if}
        </div>
    {/if}

    {#if item}
        <div bind:this={alignElem} class="align" style="--align: {item.align};--text-align: {item.alignX || 'center'};{item.type !== 'slide_text' || item.keepStyle ? 'height: 100%;' : ''}">
            <span style="pointer-events: none;width: 100%;height: 100%;{item.type === 'current_output' ? 'position: relative;' : ''}">
                {#if item.type === "current_output" || id.includes("current_output")}
                    <!-- use PreviewCanvas only in remote StageShow -->
                    <!-- {#if $currentWindow === "output" && !$isOptimizedMode} -->
                    <!-- <PreviewCanvas capture={$previewBuffers[outputWindowId]} id={outputWindowId} fullscreen /> -->
                    {#if ($outputs[outputWindowId] || $allOutputs[outputWindowId])?.stageOutput}
                        {#if !disableStagePreview}
                            <StageLayout outputId={outputWindowId} stageId={($outputs[outputWindowId] || $allOutputs[outputWindowId])?.stageOutput} edit={false} disableStagePreview={true} />
                        {/if}
                    {:else if ($outputs[outputWindowId] || $allOutputs[outputWindowId])?.enabled !== false}
                        <Output outputId={outputWindowId} mirror style="width: 100%; height: 100%;" />
                    {/if}

                    {#if item.currentOutput?.showLabel}
                        <div class="label" style="position: absolute;top: unset;bottom: 10px;left: 50%;transform: translateX(-50%);pointer-events: none;font-size: 28px;background-color: rgba(0, 0, 0, 0.5);padding: 2px 6px;border-radius: 12px;height: 46px;width: 180px;display: flex;justify-content: center;align-items: center;">
                            <p>{$outputs[outputWindowId]?.name || $allOutputs[outputWindowId]?.name || ""}</p>
                        </div>
                    {/if}
                {:else if item.type === "slide_text" || id.includes("slide")}
                    {#if (item.type ? item.includeMedia : !id.includes("_text")) && currentBackground}
                        {@const slideBackground = slideOffset === 0 ? currentBackground : slideOffset === 1 ? currentBackground.next : slideOffset === 2 ? currentBackground.next2 : null}
                        <!-- WIP this only includes "next" slide background -->
                        {#if typeof slideBackground?.path === "string" && slideBackground.path}
                            <div class="image" style="position: absolute;left: 0;top: 0;width: 100%;height: 100%;">
                                <!-- bind:video on:loaded={loaded} -->
                                <Media outputId={outputWindowId} path={slideBackground.path} path2={slideBackground.filePath} mediaStyle={slideBackground.mediaStyle || {}} mirror pauseCenter={slideOffset !== 0} />
                            </div>
                        {/if}
                    {/if}

                    <!-- For slide_text items with autosize, don't pass fontSize from item style (which is MAX_FONT_SIZE=800) -->
                    <!-- When autosize is disabled (None), pass stage item's fontSize -->
                    {#key currentSlide?.id || currentSlide?.index}
                        <SlideText {currentSlide} {slideOffset} stageItem={item} chords={typeof item.chords === "boolean" ? item.chords : item.chords?.enabled} ref={{ type: "stage", id }} autoSize={isAutoSized} fontSize={isAutoSized ? 0 : fontSize} {textStyle} style={item.type ? item.keepStyle : false} />
                    {/key}
                {:else if item.type === "slide_notes" || id.includes("notes")}
                    <SlideNotes {currentSlide} {slideOffset} {autoSize} />
                {:else if item.type === "text"}
                    {#if edit}
                        {#key $refreshEditSlide}
                            <span class="edit_item" style="pointer-events: initial;--font-size: {fontSize}px;">
                                <EditboxLines item={stageItemToItem(item)} ref={{ type: "stage", id }} index={-1} />
                            </span>
                        {/key}
                    {:else}
                        <Textbox item={stageItemToItem(item)} stageItem={item} ref={{ type: "stage", id }} fontSize={hasLineFontSize ? 0 : fontSize} stageAutoSize={isAutoSized} isStage />
                    {/if}
                {:else if item.type === "chat"}
                    <div style="display: flex;align-items: center;justify-content: center;gap: 8px;width: 100%;height: 100%;opacity: 0.7;font-size: 40px;text-shadow: none;">
                        <Icon id="message" size={2.2} white />
                        <span>StageShow {translateText("chat.chat")}</span>
                    </div>
                {:else if item.type}
                    {#if newItem}
                        <SlideItems item={stageItemToItem(newItem)} ref={{ type: "stage", id }} fontSize={autoSize} {preview} outputId={stageOutputId} isStage />
                    {/if}
                {:else}
                    <!-- OLD CODE -->
                    <div>
                        {#if id.includes("slide_tracker")}
                            <SlideProgress tracker={item.tracker || {}} {autoSize} outputId={stageOutputId} />
                        {:else if id.includes("clock")}
                            <Clock style={false} fontStyle="font-size: {edit ? autoSize : fontSize}px;" seconds={item.clock?.seconds ?? true} dateFormat={item.clock?.show_date ? "DD/MM/YYYY" : "none"} />
                        {:else if id.includes("first_active_timer")}
                            <Timer item={stageItemToItem(item)} id={firstTimerId} {today} style="font-size: {autoSize}px;" />
                        {:else if id.includes("timers")}
                            {#if $timers[id.split("#")[1]]}
                                <Timer item={stageItemToItem(item)} id={id.split("#")[1]} {today} style="font-size: {autoSize}px;" />
                            {/if}
                        {:else if id.includes("variables")}
                            {#if $variables[id.split("#")[1]]}
                                <Variable id={id.split("#")[1]} style="font-size: {autoSize}px;" ref={{ type: "stage", id }} hideText={!!$currentWindow} />
                            {/if}
                        {:else}
                            {id}
                        {/if}
                    </div>
                {/if}
            </span>
        </div>
    {/if}
</div>

<style>
    .stage_item {
        /* inital values */
        font-family: Arial, Helvetica, sans-serif;
        text-shadow: 2px 2px 10px #000000;

        /* overflow is not hidden on stage display */
        /* overflow: hidden; */

        border-width: 0;
        border-style: solid;
    }
    .stage_item :global(.item) {
        -webkit-text-stroke-color: unset;
    }

    .item.border {
        outline: 3px solid var(--labelColor) !important;
        outline-offset: 0;
    }

    .stage_item.outline {
        outline: 5px solid rgb(255 255 255 / 0.2);
        isolation: isolate;
    }
    .stage_item.isShiftPressed,
    .stage_item.isShiftPressed :global(*:not(.line)) {
        cursor: default !important;
    }
    .stage_item.isShiftPressed :global(.line) {
        cursor: move !important;
    }
    .stage_item.selected {
        outline: 5px solid var(--secondary);
        overflow: visible;
    }
    .stage_item.selected :global(.item),
    .stage_item.selected :global(.item .align) {
        overflow: visible;
    }

    .align {
        /* height: 100%; */
        display: flex;
        text-align: center;
        align-items: center;
    }

    .align div,
    .align :global(.item) {
        width: 100%;
        height: 100%;
        color: unset;
        /* overflow-wrap: break-word; */
    }

    .isDisabledVariable {
        opacity: 0.5;
    }
    .isDisabledVariable.isOutput {
        display: none;
    }

    .label {
        position: absolute;
        top: 0;
        transform: translateY(calc(-100% - 3px));
        width: 100%;

        background: rgb(0 0 0 / 0.4);
        color: var(--labelColor);

        /* RESET LABEL STYLE */
        font-family: sans-serif;
        font-size: 42px;
        -webkit-text-stroke-width: 0;
        text-shadow: none;

        font-weight: normal;
        font-style: normal;
        text-align: center;
        text-transform: none;

        line-height: normal;
        letter-spacing: normal;
        word-spacing: normal;
    }

    .align :global(.item .align) {
        align-items: var(--align);
    }
    .align .edit_item {
        height: 100%;
        display: flex;
        align-items: var(--align);
    }
    .align .edit_item :global(.align) {
        height: auto;
        width: 100%;
    }

    .align :global(.item .align .lines),
    .align .edit_item :global(.align .edit) {
        text-align: var(--text-align);
    }

    .align .edit_item :global(.align .edit span) {
        font-size: var(--font-size);
    }

    /* ACTIONS */

    .actions {
        position: absolute;
        top: 0;
        left: 0;

        display: flex;
        flex-direction: column;
    }
    .actionButton {
        display: flex;
        align-items: center;
        background-color: var(--focus);
        color: var(--text);
    }
    .actionButton :global(button) {
        padding: 5px !important;
        z-index: 3;
    }

    @keyframes stage-flash {
        0% {
            opacity: 0;
        }
        15% {
            opacity: 1;
        }
        100% {
            opacity: 0;
        }
    }
    .flashBackground {
        position: absolute;
        inset: 0;
        opacity: 0;
        pointer-events: none;
        z-index: 0;
        animation-name: stage-flash;
        animation-duration: 600ms;
        animation-timing-function: ease-out;
        animation-fill-mode: forwards;
    }

    .stage_item.aboveSelected {
        opacity: 0.2 !important;
    }
    .stage_item.aboveSelected,
    .stage_item.aboveSelected :global(*) {
        pointer-events: none !important;
    }

    :global(.stage_item.isShiftPressed),
    :global(.stage_item.isShiftPressed .edit),
    :global(.stage_item.isShiftPressed .line) {
        cursor: move !important;
    }
    :global(.stage_item.isShiftPressed .edit) {
        pointer-events: none !important;
        user-select: none !important;
    }
</style>
