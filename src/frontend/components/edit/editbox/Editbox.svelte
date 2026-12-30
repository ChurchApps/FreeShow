<script lang="ts">
    import { onMount } from "svelte"
    import type { Item, Slide } from "../../../../types/Show"
    import { activeEdit, activeShow, isOptimizedMode, openToolsTab, os, outputs, overlays, showsCache, templates, variables } from "../../../stores"
    import { startResizing } from "../../../utils/cursor"
    import { translateText } from "../../../utils/language"
    import { getAccess } from "../../../utils/profile"
    import { listenToWindow } from "../../../utils/sharedEvents"
    import { deleteAction } from "../../helpers/clipboard"
    import { isCroppedItem } from "../../helpers/cropping"
    import { history } from "../../helpers/history"
    import { getExtension, getFileName, getMediaType } from "../../helpers/media"
    import { getFirstActiveOutput, getOutputResolution, percentageStylePos } from "../../helpers/output"
    import { isSlideLocked } from "../../helpers/show"
    import { createCSSVariables } from "../../helpers/showActions"
    import { getItemStyle, getStyles } from "../../helpers/style"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import SlideItems from "../../slide/SlideItems.svelte"
    import { handleEmptyMediaClick } from "../scripts/itemHelpers"
    import { getShapeGuideStyle, getShapeOutsideStyle, parseShapeOutsideValue } from "../scripts/shapeOutside"
    import { addStyleString } from "../scripts/textStyle"
    import EditboxCropping from "./EditboxCropping.svelte"
    import EditboxLines from "./EditboxLines.svelte"
    import EditboxPlain from "./EditboxPlain.svelte"

    export let item: Item | null
    export let slide: Slide | null = null // only for condition
    export let filter = ""
    export let backdropFilter = ""
    export let ref: {
        type?: "show" | "overlay" | "template"
        showId?: string
        origin?: string
        id: string
    }
    export let index: number
    export let editIndex = -1
    export let ratio = 1
    export let plain = false
    export let chordsMode = false
    export let chordsAction = ""

    let itemElem: HTMLElement | undefined
    let cropElem: EditboxCropping | undefined
    let cropActive = false
    let cropPreview = { top: 0, right: 0, bottom: 0, left: 0 }

    // reduce opacity of all items on top, so we can fully see and control the selected item
    function overlapsSelected(elem: HTMLElement | undefined, selectedItems: number[], currentIndex: number, _style?: string, _slideItems?: Item[]) {
        if (!elem || !selectedItems.length || selectedItems.includes(currentIndex)) return false

        const parent = elem.parentElement
        if (!parent) return false

        const rect = elem.getBoundingClientRect()
        return selectedItems.some((selectedIndex) => {
            if (currentIndex <= selectedIndex) return false
            const selectedElem = parent.querySelector(`.editItem[data-index="${selectedIndex}"]`)
            if (!selectedElem) return false
            const sRect = selectedElem.getBoundingClientRect()
            const overlapX = Math.min(rect.right, sRect.right) - Math.max(rect.left, sRect.left)
            const overlapY = Math.min(rect.bottom, sRect.bottom) - Math.max(rect.top, sRect.top)
            return overlapX >= 5 && overlapY >= 5
        })
    }

    $: isAboveSelected = overlapsSelected(itemElem, $activeEdit.items, index, item?.style, slide?.items)

    function updateEmptyMedia(key: "src" | "device", value: any) {
        const refType = ref.type || "show"
        if (refType === "overlay" || refType === "template") {
            ;(refType === "overlay" ? overlays : templates).update((a) => {
                if (a[ref.id]?.items?.[index]) a[ref.id].items[index][key] = value
                return a
            })
            return
        }

        history({ id: "setItems", newData: { style: { key, values: [value] } }, location: { page: "edit", show: $activeShow!, slide: ref.id, items: [index] } })
    }

    export let mouse: any = {}
    function mousedown(e: any) {
        if (e.target.closest(".chords") || e.target.closest(".editTools")) return
        if (!e.shiftKey && !e.target.closest(".line") && !e.target.closest(".square") && !e.target.closest(".rotate") && !e.target.closest(".radius") && !e.target.closest(".cropHandle") && !e.target.closest(".cropOverlay")) {
            openToolsTab.set("text")

            // Table shouldn't be draggable from the center
            if (item?.type === "table") return
        }

        const rightClick: boolean = e.button === 2 || e.buttons === 2 || ($os.platform === "darwin" && e.ctrlKey)
        const isSelected = $activeEdit.items.includes(index)

        if (rightClick) {
            if (!isSelected)
                activeEdit.update((ae) => {
                    ae.items = [index]
                    return ae
                })
        } else if (e.shiftKey) {
            if (!isSelected)
                activeEdit.update((ae) => {
                    ae.items.push(index)
                    return ae
                })
        } else if (!isSelected) {
            activeEdit.update((ae) => {
                ae.items = [index]
                return ae
            })
        } else if ($activeEdit.items.length > 1) {
            const startX = e.clientX,
                startY = e.clientY
            window.addEventListener(
                "mouseup",
                (upEvent) => {
                    if (Math.hypot(upEvent.clientX - startX, upEvent.clientY - startY) < 4) {
                        activeEdit.update((ae) => {
                            ae.items = [index]
                            return ae
                        })
                    }
                },
                { once: true }
            )
        }

        if (!plain && !isLocked && !rightClick && !e.shiftKey && !e.target.closest(".line, .square, .rotate, .radius, .cropHandle, .cropOverlay, .shapeOutsideGuide")) {
            handleEmptyMediaClick(e, item, updateEmptyMedia)
        }

        // deselect selected text
        if (e.shiftKey) {
            isShiftPressed = true
            e.preventDefault()
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
            window.getSelection()?.removeAllRanges()
        }

        let target = e.target.closest(".item")
        if (!target) return

        const square = e.target.closest(".square")
        if (square) {
            const cursor = window.getComputedStyle(square).cursor || "nwse-resize"
            startResizing(cursor)
        }

        const slideElem = target.closest(".slide")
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
            item,
            e: e,
            rightClick
        }
    }

    $: active = $activeShow?.id
    $: layout = active && $showsCache[active]?.settings ? $showsCache[active].settings.activeLayout : ""
    // $: slide = layout && $activeEdit.slide !== null && $activeEdit.slide !== undefined ? [$showsCache, GetLayoutRef(active, layout)[$activeEdit.slide].id][1] : null

    let isShiftPressed = false
    function keyup(e: KeyboardEvent) {
        if (e.key === "Shift") isShiftPressed = false
    }
    function keydown(e: KeyboardEvent) {
        if (e.key === "Shift") isShiftPressed = true

        if (cropElem?.handleKeydown(e)) return

        if (e.key === "Escape") {
            ;(document.activeElement as HTMLElement).blur()
            window.getSelection()?.removeAllRanges()
            if ($activeEdit.items.length) {
                // give time so output don't clear
                setTimeout(() => {
                    activeEdit.update((a) => {
                        a.items = []
                        return a
                    })
                })
            }
        }

        if (!$activeEdit.items.includes(index) || document.activeElement?.closest(".item") || document.activeElement?.closest("input")) return
        // selected timeline actions
        if (document.querySelector(".timeline-track .action-marker.selected")) return

        if (e.key === "Backspace" || e.key === "Delete") {
            // delete slide item using shortcut
            deleteAction({ id: "item", data: { layout, slideId: ref.id } })
        }
    }

    function deselect(e: any) {
        if (e.target.closest(".menus") || e.target.closest(".popup") || e.target.closest(".drawer") || e.target.closest(".chords") || e.target.closest(".contextMenu") || e.target.closest(".editTools") || e.target.closest(".group") || e.target.closest(".timeline")) return

        if (e.ctrlKey || e.metaKey || e.target.closest(".item") === itemElem || !$activeEdit.items.includes(index) || e.target.closest(".item")) return

        // timeout to allow inputs (like CSS and font size) to update selected items/text first if any
        setTimeout(() => {
            if (window.getSelection()) window.getSelection()?.removeAllRanges()

            activeEdit.update((ae) => {
                ae.items = []
                return ae
            })
        }, 60)
    }

    onMount(() => listenToWindow({ mousedown: deselect, keydown, keyup }))

    $: customOutputId = getFirstActiveOutput($outputs)?.id || ""
    function getCustomStyle(style: string, outputId = "") {
        if (outputId) {
            let outputResolution = getOutputResolution(outputId, $outputs, true)
            style = percentageStylePos(style, outputResolution)
        }

        // minimum of 50% opacity on all items in the editor
        if (style.includes("opacity:")) {
            style = style.replace(/opacity:\s*([0-9.]+)/, (match, p1) => {
                if (parseFloat(p1) < 0.5) return "opacity: 0.5"
                return match
            })
        }

        return style
    }

    // check if media fills entire slide, if it does it might be intended as a background
    let mediaShouldBeBackground = false
    $: if (item?.type === "media" && checkMedia()) mediaShouldBeBackground = true
    else mediaShouldBeBackground = false
    function checkMedia() {
        if (!item?.src) return false
        if ((ref?.type || "show") !== "show") return false

        // item fills entire width and height
        if (!item.style?.includes("width:1920") || !item.style?.includes("height:1080")) return false

        const currentLayoutSlide = $showsCache[active || ""]?.layouts?.[layout]?.slides?.[$activeEdit.slide ?? -1]
        // background is already set
        if (currentLayoutSlide?.background) return false

        return true
    }
    function convertToBackground() {
        if (!item?.src) return

        history({
            id: "showMedia",
            newData: { name: getFileName(item.src), path: item.src, type: getMediaType(getExtension(item.src)) },
            location: { page: "show", show: { id: active || "" }, layout: $showsCache[active || ""]?.settings?.activeLayout, layoutSlide: $activeEdit.slide ?? -1 }
        })

        deleteAction({ id: "item", data: { layout, slideId: ref.id } })
    }

    function dblclick(e: MouseEvent) {
        cropElem?.handleDblclick(e)
    }

    $: isDisabledVariable = item?.type === "variable" && $variables[item.variable?.id]?.enabled === false
    // SHOW IS LOCKED FOR EDITING
    let profile = getAccess("shows")
    $: isGroupLocked = (ref.type || "show") === "show" ? isSlideLocked(active || "", ref.id, $showsCache) : false
    $: isLocked = (ref.type || "show") !== "show" ? false : $showsCache[active || ""]?.locked || isGroupLocked || profile.global === "read" || profile[$showsCache[active || ""]?.category || ""] === "read"

    // give CSS access to certain dynamic values
    $: hasCssVar = JSON.stringify(item || {}).includes("var(--")
    $: cssVariables = hasCssVar ? createCSSVariables($variables) : ""

    const isOptimized = $isOptimizedMode
    let previewCropType: "clip" | "ppt" = "clip"
    $: previewCropType = item?.cropping?.type === "ppt" ? "ppt" : "clip"
    $: previewItem = cropActive && item ? { ...item, cropping: { ...cropPreview, type: previewCropType } } : item

    // fixed letter width
    $: fixedWidth = item?.type === "timer" || item?.type === "clock" ? "font-feature-settings: 'tnum' 1;" : ""

    $: noTextMode = ref?.type === "template" && $templates[ref?.id]?.settings?.mode === "item"

    // Cutout Shape
    let dragShapeOutside: string | null = null
    $: shapeGuideStyle = getShapeGuideStyle(dragShapeOutside ?? getStyles(item?.style)["shape-outside"])
    $: canDragShape = !plain && !isLocked && $activeEdit.items.includes(index)

    function shapeGuideMousedown(e: MouseEvent) {
        if (!canDragShape || !item || !itemElem) return
        const parsed = parseShapeOutsideValue(getStyles(item.style)["shape-outside"], item.style)
        const rect = itemElem.getBoundingClientRect()
        if (parsed.length < 4 || !rect.width || !rect.height) return

        e.stopPropagation()
        e.preventDefault()

        const [size, topStr, leftStr, radius] = parsed
        const [startTop, startLeft, baseStyle] = [parseFloat(topStr) || 0, parseFloat(leftStr) || 0, item.style]
        let [lastTop, lastLeft] = [startTop, startLeft]

        const onMouseMove = (ev: MouseEvent) => {
            const newTop = Math.min(100, Math.max(0, Math.round(startTop + ((ev.clientY - e.clientY) / rect.height) * 100)))
            const newLeft = Math.min(100, Math.max(0, Math.round(startLeft + ((ev.clientX - e.clientX) / rect.width) * 100)))
            if (newTop === lastTop && newLeft === lastLeft) return

            ;[lastTop, lastLeft] = [newTop, newLeft]
            dragShapeOutside = getShapeOutsideStyle(size, newTop, newLeft, radius, baseStyle)
        }

        const onMouseUp = () => {
            window.removeEventListener("mousemove", onMouseMove)
            window.removeEventListener("mouseup", onMouseUp)
            if (!dragShapeOutside) return

            const newStyle = addStyleString(baseStyle, ["shape-outside", dragShapeOutside])
            dragShapeOutside = null

            const refType = ref.type || "show"
            const location = refType === "show" ? { page: "edit" as const, show: $activeShow || undefined, slide: ref.id, items: [index], override: "shape_outside_drag" } : { page: "edit" as const, id: `${refType}_items`, override: "shape_outside_drag" }
            const newData = refType === "show" ? { style: { key: "style", values: [newStyle] } } : { key: "items", indexes: [index], subkey: "style", data: [newStyle] }
            history({ id: refType === "show" ? "setItems" : "UPDATE", newData, oldData: refType === "show" ? undefined : { id: ref.id }, location })
        }

        window.addEventListener("mousemove", onMouseMove)
        window.addEventListener("mouseup", onMouseUp)
    }
</script>

<!-- on:mouseup={() => chordUp({ showRef: ref, itemIndex: index, item })} -->
<div
    bind:this={itemElem}
    class={plain ? "editItem" : `editItem item ${isLocked ? "" : "context #edit_box"}`}
    class:selected={$activeEdit.items.includes(index)}
    class:aboveSelected={isAboveSelected}
    class:decoration={item?.decoration}
    class:isDisabledVariable
    class:chords={chordsMode}
    class:isOptimized
    class:showOverflow={item?.type === "table" || cropActive}
    class:isShiftPressed
    style="{plain ? 'width: 100%;' : `${getCustomStyle(getItemStyle(item?.style, isCroppedItem(item)), customOutputId)}; outline: ${3 / ratio}px solid rgb(255 255 255 / 0.2);z-index: ${index + 1};${filter ? 'filter: ' + filter + ';' : ''}${backdropFilter ? 'backdrop-filter: ' + backdropFilter + ';' : ''}`}{cssVariables}{fixedWidth}"
    data-index={index}
    on:mousedown={mousedown}
    on:dblclick={dblclick}
>
    {#if !plain}
        <EditboxPlain {item} {slide} {index} {ratio} hideMovebox={cropActive} />
    {/if}
    {#if item?.lines && !noTextMode}
        <EditboxLines {item} {ref} {index} {editIndex} {plain} {chordsMode} {chordsAction} {isLocked} shapeOutsideOverride={dragShapeOutside} />
    {:else if previewItem}
        {#if previewItem.type === "media" || previewItem.type === "camera"}
            <div class="mediaFrame" class:showOverflow={cropActive}>
                <SlideItems item={previewItem} {ratio} {ref} {itemElem} slideIndex={$activeEdit.slide || 0} edit cropPreviewMode={cropActive} />
            </div>
        {:else if previewItem.type === "table"}
            <SlideItems item={previewItem} {ratio} {ref} {itemElem} slideIndex={$activeEdit.slide || 0} {index} edit />
        {:else}
            <SlideItems item={previewItem} {ratio} {ref} {itemElem} slideIndex={$activeEdit.slide || 0} edit />
        {/if}
    {/if}

    <EditboxCropping bind:this={cropElem} {item} {index} {ref} {itemElem} {plain} {isLocked} selected={$activeEdit.items.includes(index)} bind:cropActive bind:cropPreview />

    {#if shapeGuideStyle && !plain}
        <div class="shapeOutsideGuide" style="{shapeGuideStyle}{canDragShape ? 'pointer-events: auto; cursor: move;' : ''}" on:mousedown={shapeGuideMousedown} />
    {/if}

    {#if mediaShouldBeBackground}
        <div class="tip">
            {translateText("edit.media_item_tip")}
            <MaterialButton style="color: var(--secondary);" on:click={convertToBackground}>{translateText("edit.convert_to_background")}</MaterialButton>
        </div>
    {/if}
</div>

<style>
    .item {
        outline: 5px solid rgb(255 255 255 / 0.2);
        outline-offset: 0;
        transition: background-color 0.3s;
        /* cursor: text; */

        /* media items */
        overflow: hidden;
    }
    .item.selected {
        overflow: visible;
    }
    .item.showOverflow {
        overflow: visible !important;
    }
    .item.selected :global(.align) {
        outline: 5px solid var(--secondary-opacity);
        overflow: visible !important;
    }

    .item.chords {
        overflow: visible;
    }

    .item.isDisabledVariable {
        opacity: 0.5;
    }

    .item:hover {
        /* .item:hover > .edit { */
        background-color: rgb(255 255 255 / 0.05);
        backdrop-filter: blur(20px);
    }
    .item.isShiftPressed,
    .item.isShiftPressed :global(.edit),
    .item.isShiftPressed :global(.line) {
        cursor: move !important;
    }
    .item.isShiftPressed :global(.edit) {
        pointer-events: none !important;
        user-select: none !important;
    }

    .mediaFrame {
        position: absolute;
        inset: 0;
        overflow: hidden;
    }
    .mediaFrame.showOverflow {
        overflow: visible;
    }

    .editItem.aboveSelected {
        pointer-events: none !important;
        opacity: 0.2 !important;
    }

    .item.decoration:not(.selected) {
        pointer-events: none;
        outline: none !important;
    }

    .tip {
        position: absolute;
        top: 0;
        left: 0;

        background-color: rgb(0 0 0 / 0.5);
        padding: 12px;

        font-family: unset;
        font-family: Arial, Helvetica, sans-serif;
        font-size: 0.32em;
        text-shadow: none;

        /* if parent is flipped, this will apply the same flip, so it's flipped back */
        /* WIP rotate means this also rotates on top */
        transform: inherit;
    }
</style>
