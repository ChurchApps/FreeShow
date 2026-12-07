<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import type { CustomFont, Item, ItemType, Slide } from "../../../../types/Show"
    import { activeEdit, activePopup, activeShow, alertMessage, categories, media, styles as outputStyles, overlays, selected, shownTips, showsCache, special, templates, theme, themes, timers } from "../../../stores"
    import { getNormalizedKey, isFormattingKey } from "../../../utils/shortcuts"
    import { newToast } from "../../../utils/common"
    import { clone } from "../../helpers/array"
    import { history } from "../../helpers/history"
    import { getExtension, getMediaType } from "../../helpers/media"
    import { getAllEnabledOutputs } from "../../helpers/output"
    import { getCustomMetadata, getLayoutRef, initializeMetadata } from "../../helpers/show"
    import { _show } from "../../helpers/shows"
    import { getStyles } from "../../helpers/style"
    import { MAX_FONT_SIZE } from "../scripts/autosize"
    import { addFilterString, addStyle, addStyleString, getItemStyleAtPos, getItemText, getLastLineAlign, getLineText, getSelectionRange } from "../scripts/textStyle"
    import { itemBoxes, setBoxInputValue } from "../values/boxes"
    import { VideoPlayer } from "../../media/video/videoPlayer"
    import EditValues from "./EditValues.svelte"

    export let id: ItemType
    export let allSlideItems: Item[] = []
    export let item: Item | null = null
    export let customLocalFonts: CustomFont[] = []

    // -----

    // selection
    const highlights: Map<string, unknown> | undefined = typeof CSS !== "undefined" ? (CSS as any).highlights : undefined
    let selection: null | { start: number; end: number }[] = null
    let activeRowIdx = -1
    let activeColIdx = -1
    const unsubscribe = activeEdit.subscribe((a) => {
        if (!a.items.length) {
            selection = null
            paintHighlight()
        }
    })
    onDestroy(unsubscribe)

    let selectionChangeListener: null | (() => void) = null

    onMount(() => {
        getTextSelection()

        selectionChangeListener = () => getTextSelection()
        document.addEventListener("selectionchange", selectionChangeListener)

        // set focus to textbox if only one without content
        if (allSlideItems.length === 1 && item && !getItemText(item).length && !$activeEdit.items.length) {
            activeEdit.update((a) => ({ ...(a || {}), items: [0] }))
            const elem = document.querySelector(".editItem")?.querySelector(".edit")
            if (elem) (elem as HTMLElement).focus()
        }
    })

    onDestroy(() => {
        if (selectionChangeListener) document.removeEventListener("selectionchange", selectionChangeListener)
        highlights?.delete("selection")
    })

    // restore text selection visually
    function paintHighlight(customRange?: Range | null) {
        if (!highlights) return

        const sel = window.getSelection()
        const activeEl = document.activeElement as HTMLElement | null
        const isNativeSelectionActive = !!(sel && !sel.isCollapsed && sel.anchorNode && activeEl?.closest?.(".edit"))

        if (isNativeSelectionActive || !selection?.some((a) => a?.start !== undefined && a.start !== a.end) || !$activeEdit.items.length) {
            highlights.delete("selection")
            return
        }

        const editElem = document.querySelector(".editArea")?.querySelectorAll(".editItem")?.[$activeEdit.items[0]]?.querySelector(".edit")
        const range = customRange ?? (editElem ? getSavedRange(editElem, selection)?.range : null)
        if (range) highlights.set("selection", new (window as any).Highlight(range))
        else highlights.delete("selection")
    }

    function getTextSelection(e: any = null) {
        if (e) {
            if (e.target.closest(".menus") || e.target.closest(".popup") || e.target.closest(".drawer") || e.target.closest(".chords") || e.target.closest(".contextMenu") || e.target.closest(".editTools")) return
        }

        const activeEl = document.activeElement as HTMLElement | null
        const isFocusedInEdit = !!activeEl?.closest?.(".edit")
        if (!isFocusedInEdit && (activeEl?.closest(".tools") || activeEl?.closest(".menus") || activeEl?.closest(".popup") || activeEl?.closest(".drawer") || activeEl?.closest(".chords") || activeEl?.closest(".contextMenu") || activeEl?.closest(".editTools") || document.querySelector(".editTools:hover"))) return

        let sel = window.getSelection()

        if (sel?.type === "None") {
            if (activeEl === document.body) return
            selection = null
            activeRowIdx = -1
            activeColIdx = -1
            paintHighlight()
            return
        }

        const anchorElem = (sel?.anchorNode as Element)?.nodeType === Node.ELEMENT_NODE ? (sel?.anchorNode as Element) : sel?.anchorNode?.parentElement
        if (!anchorElem?.closest?.(".edit")) {
            if (activeEl === document.body) return
            selection = null
            activeRowIdx = -1
            activeColIdx = -1
            paintHighlight()
            return
        }

        const cellEditElem = anchorElem?.closest(".cell-content.edit")
        const td = cellEditElem?.closest("td")
        activeRowIdx = td ? parseInt(td.getAttribute("data-row") || "") : -1
        activeColIdx = td ? parseInt(td.getAttribute("data-col") || "") : -1

        selection = getSelectionRange() // range
        paintHighlight()
    }

    function mousedown(e: any) {
        // store if going to a text input in the tools
        if (e.target.closest(".tools") || e.target.closest(".menus") || e.target.closest(".popup") || e.target.closest(".drawer") || e.target.closest(".chords") || e.target.closest(".contextMenu") || e.target.closest(".editTools")) getTextSelection(e)
    }

    function keyup(e: KeyboardEvent) {
        if (e.key.includes("Arrow") || e.key === "Home" || e.key === "End" || getNormalizedKey(e).toUpperCase() === "A") getTextSelection(e)
    }

    const formatting = {
        b: () => ({ id: "style", key: "font-weight", value: "bold" }),
        i: () => ({ id: "style", key: "font-style", value: "italic" }),
        u: () => ({ id: "style", key: "text-decoration", value: "underline" })
    }

    function getFormattingShortcut(e: KeyboardEvent) {
        if (!isFormattingKey(e)) return null
        return formatting[getNormalizedKey(e).toLowerCase()] || null
    }

    function getSelectionPoint(editElem: Element, line: number, pos: number) {
        const lineElem = editElem.querySelectorAll(".break")[line] || editElem.children[line] || editElem.childNodes[line]
        if (!lineElem) return null

        let count = 0
        let lastNode: Node | null = null
        let lastLen = 0

        const walker = document.createTreeWalker(lineElem, NodeFilter.SHOW_TEXT)
        let currentNode: Node | null = walker.nextNode()

        while (currentNode) {
            const textLength = currentNode.textContent?.replaceAll("\n", "")?.length ?? 0
            lastNode = currentNode
            lastLen = textLength

            if (pos <= count + textLength) {
                const localOffset = Math.max(0, pos - count)
                return { node: currentNode, offset: Math.min(textLength, localOffset) }
            }

            count += textLength
            currentNode = walker.nextNode()
        }

        if (lastNode) {
            return { node: lastNode, offset: lastLen }
        }

        return { node: lineElem, offset: 0 }
    }

    function isSelectionBackward(sel: Selection) {
        if (!sel.anchorNode || !sel.focusNode) return false
        if (sel.anchorNode === sel.focusNode) return sel.anchorOffset > sel.focusOffset

        const position = sel.anchorNode.compareDocumentPosition(sel.focusNode)
        if (position & Node.DOCUMENT_POSITION_PRECEDING) return true
        return false
    }

    function getSavedRange(editElem: Element, savedSelection: { start: number; end: number }[]) {
        const selectedLines = savedSelection.map((line, i) => ({ ...line, line: i })).filter((line) => line.start !== undefined && line.end !== undefined)

        if (!selectedLines.length) return null

        const first = selectedLines[0]
        const last = selectedLines[selectedLines.length - 1]
        const startPoint = getSelectionPoint(editElem, first.line, first.start)
        const endPoint = getSelectionPoint(editElem, last.line, last.end)
        if (!startPoint || !endPoint) return null

        const range = document.createRange()
        try {
            range.setStart(startPoint.node, startPoint.offset)
            range.setEnd(endPoint.node, endPoint.offset)
        } catch {
            return null
        }

        return { range, startPoint, endPoint }
    }

    function restoreTextSelection(editElem: Element, savedSelection: { start: number; end: number }[], keepBackwardSelection = false) {
        const saved = getSavedRange(editElem, savedSelection)
        if (!saved) return false
        const { range, startPoint, endPoint } = saved

        const activeEl = document.activeElement as HTMLElement | null
        const isFocusedInEdit = !!activeEl?.closest?.(".edit")

        const sel = window.getSelection()
        if (sel) {
            if (isFocusedInEdit) {
                if (sel.setBaseAndExtent) {
                    if (keepBackwardSelection) sel.setBaseAndExtent(endPoint.node, endPoint.offset, startPoint.node, startPoint.offset)
                    else sel.setBaseAndExtent(startPoint.node, startPoint.offset, endPoint.node, endPoint.offset)
                } else {
                    sel.removeAllRanges()
                    sel.addRange(range)
                }
            } else {
                sel.removeAllRanges()
            }
        }

        paintHighlight(range)
        return true
    }

    function keydown(e: KeyboardEvent) {
        const shortcut = getFormattingShortcut(e)
        if ((!e.ctrlKey && !e.metaKey) || !shortcut) return

        const liveSelection = getSelectionRange()
        const hasSelectionRange = !!liveSelection?.some((line) => line.start !== undefined && line.end !== undefined && line.start !== line.end)
        if (!hasSelectionRange) return

        e.preventDefault()

        const selectionSnapshot = liveSelection.map((line) => ({ ...line }))
        selection = selectionSnapshot.map((line) => ({ ...line }))
        const currentDomSelection = window.getSelection()
        const backwardSelection = currentDomSelection ? isSelectionBackward(currentDomSelection) : false

        let value = shortcut()

        if (value.key === "text-decoration") {
            // don't remove line-through if underline is toggled
            const currentVal = styles[value.key] || ""
            let parts = currentVal.split(" ").filter((p: string) => p)
            if (parts.includes(value.value)) parts = parts.filter((p: string) => p !== value.value)
            else parts.push(value.value)
            value.value = parts.join(" ")
        } else if (styles[value.key]?.includes(value.value)) {
            value.value = ""
        }

        updateValue({ detail: value })

        requestAnimationFrame(() => {
            const editElem = document.querySelector(".editArea")?.querySelectorAll(".editItem")?.[$activeEdit.items[0]]?.querySelector(".edit")
            if (!editElem) return

            restoreTextSelection(editElem, selectionSnapshot, backwardSelection)

            selection = selectionSnapshot.map((line) => ({ ...line }))
        })
    }

    // -----

    const setItemStyle = ["timer", "clock", "icon", "events", "camera", "variable", "web", "slide_tracker", "table"]

    const setBox = () => clone(itemBoxes[id])!
    let box = setBox()
    $: if ($activeEdit.id || $activeShow?.id || ($activeEdit.slide ?? -1) > -1) box = setBox()

    // get item values
    $: style = item?.lines ? getItemStyleAtPos(item.lines, selection) : item?.type === "table" && activeRowIdx >= 0 && activeColIdx >= 0 && item.table?.rows?.[activeRowIdx]?.cells?.[activeColIdx] ? item.table.rows[activeRowIdx].cells[activeColIdx].style || "" : item?.style || ""
    let styles: any = {}
    $: if (style !== undefined) styles = getStyles(style, true)

    $: lineAlignStyle = item?.lines ? getStyles(getLastLineAlign(item, selection)) : getStyles(item?.align)
    $: alignStyle = item?.align ? getStyles(item.align) : {}

    $: customValues = {
        "text-align": lineAlignStyle["text-align"] || "center",
        "align-items": alignStyle["align-items"] || "center"
    }

    /// SET INPUT VALUES ///

    // remove chord options
    $: if ($activeEdit.type === "overlay" && box?.sections?.chords) {
        delete box.sections.chords
    }

    $: if (box?.sections?.CSS && id !== "captions") {
        setBoxInputValue(box, "CSS", "CSS_text", "value", style)
    }

    $: if (box?.sections?.font) {
        setBoxInputValue(box, "font", "font-size", "disabled", item?.textFit !== "none")
        setBoxInputValue(box, "font", "textFit", "value", item?.textFit || (id === "table" ? "none" : "growToFit")) // other items (like clock, timer)
    }

    $: if (id === "text") {
        setBoxInputValue(box, "default", "font-family", "styleValue", getStyles(style)["font"] || "")
        setBoxInputValue(box, "lines", "specialStyle.lineRadius", "hidden", !item?.specialStyle?.lineRadius && !item?.specialStyle?.lineBg)
    }

    $: if (id === "media" && item) {
        const extension = getExtension(item.src || "")
        const isVideo = getMediaType(extension) === "video"
        // setBoxInputValue(box, "default", "muted", "hidden", !isVideo)
        setBoxInputValue(box, "default", "loop", "hidden", !isVideo)
        setBoxInputValue(box, "default", "volume", "hidden", !isVideo)
        setBoxInputValue(box, "default", "speed", "hidden", !isVideo)
        setBoxInputValue(box, "default", "fromTime", "hidden", !isVideo)
        setBoxInputValue(box, "default", "toTime", "hidden", !isVideo)

        // set default values to any global options
        const globalMedia = (item.src && $media[item.src]) || {}
        const defaultFields: Array<{ id: string; val: any; multiply?: number }> = [
            { id: "volume", val: globalMedia.volume, multiply: 100 },
            { id: "loop", val: globalMedia.loop },
            { id: "speed", val: globalMedia.speed },
            { id: "fromTime", val: globalMedia.fromTime },
            { id: "toTime", val: globalMedia.toTime }
        ]
        defaultFields.forEach(({ id, val, multiply }) => {
            if (val === undefined) return
            setBoxInputValue(box, "default", id, "values", { defaultValue: multiply ? val * multiply : val })
            setBoxInputValue(box, "default", id, "default", val)
            if (item[id] === undefined) setBoxInputValue(box, "default", id, "value", val)
        })

        if (isVideo && item.src) {
            const applyDuration = (duration: number) => {
                setBoxInputValue(box, "default", "fromTime", "values", { max: duration, sliderValues: { min: 0, max: duration } })
                setBoxInputValue(box, "default", "toTime", "values", { max: duration, sliderValues: { min: 0, max: duration }, defaultValue: globalMedia.toTime ?? duration })
                setBoxInputValue(box, "default", "toTime", "default", globalMedia.toTime ?? duration)
                box = box
            }

            if (mediaDurations[item.src]) {
                applyDuration(mediaDurations[item.src])
            } else {
                VideoPlayer.getDuration(item.src).then((duration) => {
                    if (!duration || !item.src) return
                    mediaDurations[item.src] = duration
                    applyDuration(duration)
                })
            }
        }
        box = box
    }
    let mediaDurations: { [path: string]: number } = {}

    $: if (id === "camera" && item) {
        if (item.device) {
            setBoxInputValue(box, "default", "device", "value", item.device)
            setBoxInputValue(box, "default", "device", "values", { name: item.device.name || item.device.id || "live.cameras" })
        }
    }

    $: if (id === "timer" && item) {
        setBoxInputValue(box, "default", "timer.circleMask", "hidden", item.timer?.viewType !== "circle")
        const timer = $timers[item.timer?.id || ""]
        const timerLength = Math.abs((timer?.start || 0) - (timer?.end || 0))
        setBoxInputValue(box, "default", "timer.showHours", "value", item.timer?.showHours !== false)
        setBoxInputValue(box, "default", "timer.showHours", "hidden", (item.timer?.viewType || "time") !== "time" || timerLength < 3600)
        setBoxInputValue(box, "default", "timer.padding", "value", item.timer?.padding !== false)
        setBoxInputValue(box, "default", "timer.padding", "hidden", (item.timer?.viewType || "time") !== "time")
    }
    $: if (id === "clock" && item) {
        const clockType = item.clock?.type || "digital"
        const dateFormat = item.clock?.dateFormat || "none"
        const customFormat = item.clock?.customFormat || ""
        const showOffsetDays = clockType === "custom" && /[MDY]/.test(customFormat) // has M or D or Y

        setBoxInputValue(box, "default", "clock.dateFormat", "hidden", clockType !== "digital")
        setBoxInputValue(box, "default", "clock.showTime", "hidden", clockType !== "digital" || dateFormat === "none")
        setBoxInputValue(box, "default", "clock.seconds", "hidden", clockType === "custom" || (clockType === "digital" && item.clock?.showTime === false && dateFormat !== "none"))
        setBoxInputValue(box, "default", "clock.customFormat", "hidden", clockType !== "custom")
        setBoxInputValue(box, "default", "clock.offsetDays", "hidden", !showOffsetDays)
        setBoxInputValue(box, "default", "tip", "hidden", clockType !== "custom")
    }
    $: if (id === "camera" && item) {
        if (item.device?.name) setBoxInputValue(box, "default", "device", "name", item.device.name)
        if (item.device?.type) setBoxInputValue(box, "default", "device", "icon", item.device.type === "ndi" ? "ndi" : item.device.type === "omt" ? "omt" : item.device.type === "screen" ? "screen" : item.device.type === "blackmagic" ? "blackmagic" : "camera")
    }
    $: if (id === "slide_tracker" && item) {
        setBoxInputValue(box, "default", "tracker.accent", "value", item.tracker?.accent || $themes[$theme]?.colors?.secondary || "#F0008C")

        const defaultMetadataKeys = Object.keys(initializeMetadata({}))
        const metadataOptions = [{ value: "name", label: "show.name" }, ...Object.keys(getCustomMetadata()).map((key) => ({ value: key, label: defaultMetadataKeys.includes(key) ? `meta.${key}` : key }))]
        setBoxInputValue(box, "default", "tracker.projectMetadata", "options", metadataOptions)

        setBoxInputValue(box, "default", "tracker.childProgress", "hidden", item.tracker?.type !== "group")
        setBoxInputValue(box, "default", "tracker.oneLetter", "hidden", item.tracker?.type !== "group")
        setBoxInputValue(box, "default", "tracker.projectMetadata", "hidden", item.tracker?.type !== "project")
    }
    $: if (id === "events" && item) {
        setBoxInputValue(box, "default", "events.startDaysFromToday", "disabled", !!item.events?.enableStartDate)
        setBoxInputValue(box, "default", "events.startDate", "hidden", !item.events?.enableStartDate)
        setBoxInputValue(box, "default", "events.startTime", "hidden", !item.events?.enableStartDate)
        setBoxInputValue(box, "default", "events.fromTime", "hidden", !item.events?.justOneDay)
        setBoxInputValue(box, "default", "events.toTime", "hidden", !item.events?.justOneDay)
    }
    $: if (id === "chart" && item) {
        setBoxInputValue(box, "default", "chart.holeSize", "hidden", item.chart?.type !== "pie")
        setBoxInputValue(box, "default", "chart.holeSize", "value", item.chart?.holeSize ?? 0)
    }
    $: if (id === "visualizer" && item) {
        const visualizerType = item.visualizer?.type || "bars"
        const showPalette = ["aurora", "horizon", "orbit", "soft-spectrum"].includes(visualizerType)
        setBoxInputValue(box, "default", "visualizer.palette", "hidden", !showPalette)
    }

    ///

    function setValue(input: any, allItems: any[]) {
        let value: any = input.value
        if (input.id === "filter") value = addFilterString(item?.filter || "", [input.key, value])
        else if (input.id === "align" && item?.type === "table") value = addStyleString(item?.align || "", [input.key, value])
        else if (input.key === "text-align") value = `text-align: ${value};`
        else if (input.key) value = { ...((item as any)?.[input.key] || {}), [input.key]: value }

        let targetId = input.id
        // set nested value
        if (input.id.includes(".")) {
            let splitted = input.id.split(".")
            let item = getSelectedItem()
            if (!item) return

            targetId = splitted[0]

            let newValue = item[splitted[0]]
            if (typeof newValue !== "object" || newValue === null) newValue = {}
            else newValue = clone(newValue)

            newValue[splitted[1]] = input.value
            value = newValue
        }

        function getSelectedItem() {
            if ($activeEdit.id) {
                if ($activeEdit.type === "overlay") {
                    return clone($overlays[$activeEdit.id]?.items?.[allItems[0]])
                } else if ($activeEdit.type === "template") {
                    return clone($templates[$activeEdit.id]?.items?.[allItems[0]])
                }
            }

            let slideId = getLayoutRef()[$activeEdit.slide!]?.id
            let slide = clone(_show().slides([slideId]).get()[0]) as Slide

            return slide?.items?.[allItems[0]]
        }

        if (id === "text") {
            let newFontSize = 0
            if (input.id === "textFit") {
                // change font size to more clearly indicate what the different text fit does
                if (input.value !== "growToFit" && Number(styles["font-size"]) < 200) {
                    newFontSize = 0
                } else {
                    newFontSize = input.value !== "growToFit" ? 100 : MAX_FONT_SIZE
                }
            }
            if (newFontSize) updateValue({ detail: { name: "font_size", id: "style", key: "font-size", value: newFontSize + "px" } })
        }

        // UPDATE

        if ($activeEdit.id) {
            if ($activeEdit.type === "overlay") overlays.update(updateItemValues)
            else if ($activeEdit.type === "template") templates.update(updateItemValues)

            return
        }

        history({
            id: "setItems",
            newData: { style: { key: targetId, values: [value] } },
            location: { page: "edit", show: $activeShow!, slide: getLayoutRef()[$activeEdit.slide!]?.id, items: allItems }
        })

        // update values
        // box2 = box2

        return

        function updateItemValues(a: any) {
            if (!a[$activeEdit.id!]?.items) return a

            allItems.forEach((i: number) => {
                if (!a[$activeEdit.id!].items[i]) return

                delete a[$activeEdit.id!].items[i].autoFontSize

                if (!targetId.includes(".")) {
                    a[$activeEdit.id!].items[i][targetId] = value
                    return
                }

                let splitted = targetId.split(".")
                let nested = a[$activeEdit.id!].items[i][splitted[0]]
                if (typeof nested !== "object" || nested === null) {
                    a[$activeEdit.id!].items[i][splitted[0]] = {}
                }
                a[$activeEdit.id!].items[i][splitted[0]][splitted[1]] = value
            })

            a[$activeEdit.id!].modified = Date.now()
            return a
        }
    }

    function isPartialTextSelection() {
        if (!selection?.length || !selection.some((a) => a?.start !== undefined && a.start !== a.end)) return false
        if (!item?.lines?.length) return false
        return !item.lines.every((line, i) => selection![i]?.start === 0 && selection![i]?.end === getLineText(line).length)
    }

    function disableAutoSize(items: number[]) {
        if ($activeEdit.id) {
            if ($activeEdit.type === "overlay") overlays.update(updateAutoSize)
            else if ($activeEdit.type === "template") templates.update(updateAutoSize)
            return
        }

        const location = { page: "edit" as const, show: $activeShow!, slide: getLayoutRef()[$activeEdit.slide!]?.id, items }
        // separate location ids so the different keys don't get coalesced into one history entry
        history({ id: "setItems", newData: { style: { key: "textFit", values: ["none"] } }, location: { ...location, id: "textFit" } })

        function updateAutoSize(a: any) {
            if (!a[$activeEdit.id!]?.items) return a
            items.forEach((i) => {
                if (!a[$activeEdit.id!].items[i]) return
                a[$activeEdit.id!].items[i].textFit = "none"
                delete a[$activeEdit.id!].items[i].autoFontSize
            })
            a[$activeEdit.id!].modified = Date.now()
            return a
        }
    }

    function updateValue(e: any) {
        let input = e.detail
        console.log("BOX INPUT:", input)

        // restore text selection visually
        const selectionSnapshot = selection?.map((line) => ({ ...line }))
        const backwardSelection = window.getSelection() ? isSelectionBackward(window.getSelection()!) : false
        const scheduleRestore = () => {
            if (!selectionSnapshot?.length) return
            requestAnimationFrame(() => {
                const editElem = document.querySelector(".editArea")?.querySelectorAll(".editItem")?.[$activeEdit.items[0]]?.querySelector(".edit")
                if (editElem) {
                    selection = selectionSnapshot.map((line) => ({ ...line }))
                    restoreTextSelection(editElem, selectionSnapshot, backwardSelection)
                }
            })
        }

        const sel = window.getSelection()
        const anchorNode = sel?.anchorNode
        const cellEditElem = anchorNode && (anchorNode.nodeType === Node.ELEMENT_NODE ? (anchorNode as Element) : anchorNode.parentElement)?.closest(".cell-content.edit")
        const td = cellEditElem?.closest("td")
        const rowIdx = td ? parseInt(td.getAttribute("data-row") || "") : -1
        const colIdx = td ? parseInt(td.getAttribute("data-col") || "") : -1

        if (item?.type === "table" && rowIdx >= 0 && colIdx >= 0 && input.key && item.table?.rows?.[rowIdx]?.cells?.[colIdx]) {
            let allItems: number[] = [...$activeEdit.items]
            if (!allItems.length) allSlideItems.forEach((_item, i) => allItems.push(i))
            let cellStyle = item.table.rows[rowIdx].cells[colIdx].style || ""
            cellStyle = addStyleString(cellStyle, [input.key, input.value])
            item.table.rows[rowIdx].cells[colIdx].style = cellStyle
            setValue({ id: "table", value: item.table }, allItems)
            scheduleRestore()
            return
        }

        let allItems: number[] = [...$activeEdit.items]
        // update all items if nothing is selected
        if (!allItems.length) allSlideItems.forEach((_item, i) => allItems.push(i))
        allSlideItems = clone(allSlideItems)

        // reverse to get same order as "Textbox" & "Items" etc., uses
        if (($activeEdit.type || "show") === "show") allItems = allItems.reverse()

        // only same type
        let currentType = id || allSlideItems[allItems[0]]?.type || "text"
        allItems = allItems.filter((index) => (allSlideItems[index]?.type || "text") === currentType)

        // font size on a partial selection is invisible while auto size is enabled, so disable auto size first
        const hasScriptureNumber = item?.lines?.some((line) => line.text?.some((t) => /scripture(?:\d+)?_number/.test(t.value || "")))
        if (id === "text" && input.id === "style" && input.key === "font-size" && input.name !== "font_size" && (item?.textFit || "none") !== "none" && isPartialTextSelection() && !hasScriptureNumber) {
            disableAutoSize(allItems)
            newToast("toast.autosize_disabled")
        }

        if (input.id === "nowrap") input = { ...input, id: "style", key: "white-space", value: input.value ? "nowrap" : undefined }

        if (input.id !== "style" && !input.id.includes("CSS")) {
            setValue(input, allItems)
            scheduleRestore()
            return
        }

        let aligns: boolean = input.key === "align-items" || input.key === "text-align"

        if (input.id.includes("CSS")) allItems = [allItems[0]]

        /////

        // this is only for show slides
        let ref = getLayoutRef()
        let slides: string[] = [ref[$activeEdit.slide ?? ""]?.id || "other"]
        let slideItems: number[][] = [allItems]
        let showSlides = $showsCache[$activeShow?.id || ""]?.slides || {}

        // get all selected slides
        if (slides[0] && $selected.id === "slide" && Array.isArray($selected.data)) {
            let selectedSlides = $selected.data.filter(({ index }) => index !== $activeEdit.slide!)
            slides.push(...selectedSlides.map(({ index }) => ref[index]?.id))

            slides.forEach((id, i) => {
                if (!id || i === 0) return
                if (!showSlides[id]) {
                    slideItems.push([])
                    return
                }

                let currentItems = showSlides[id].items
                let currentItemIndexes = currentItems.map((_item, i) => i)

                // only same type
                currentItemIndexes = currentItemIndexes.filter((index) => (currentItems[index].type || "text") === currentType)
                slideItems.push(currentItemIndexes)
            })
        }

        /////

        // WIP get relative value
        // ItemStyle.svelte

        let values: { [key: string]: any[] } = {}
        slides.forEach((slide, i) => {
            if (!slideItems[i]?.length) return
            values[slide] = []
            slideItems[i].forEach((i) => getNewItemValues(clone(showSlides[slide]?.items?.[i] || allSlideItems[i]), slide))
        })

        function getNewItemValues(currentSlideItem: Item, slideId: string) {
            if (!currentSlideItem) return

            let selected = selection
            if (!selected?.length || !selected?.filter((a) => a.start !== a.end).length) {
                selected = []
                currentSlideItem.lines?.forEach((line) => {
                    selected!.push({ start: 0, end: getLineText(line).length })
                })
            }

            let val = input.values?.value ?? input.value

            if (input.key === "text-align") {
                let newAligns: any[] = []
                currentSlideItem.lines?.forEach((line, linePos) => {
                    if (!selection?.length || selection[linePos]?.start !== undefined) newAligns.push(`${input.key}: ${val};`)
                    else newAligns.push(line.align)
                })
                values[slideId].push(newAligns)
            } else if (currentSlideItem.lines) {
                if (input.id.includes("CSS")) {
                    values[slideId].push(addStyle(selected, currentSlideItem, val).lines!.map((a) => a.text))
                } else {
                    values[slideId].push(aligns ? addStyleString(currentSlideItem.align || "", [input.key, val]) : addStyle(selected, clone(currentSlideItem), [input.key, val]).lines!.map((a) => a.text))
                }
            } else {
                if (input.id.includes("CSS")) {
                    values[slideId].push(input.value)
                } else {
                    // merge into each item's own style so position etc. is kept when changing multiple items
                    values[slideId].push(addStyleString(currentSlideItem.style || "", [input.key, input.value]))
                }
            }
        }

        // align other items (VARIABLE)
        if (aligns && item?.type && item.type !== "text") {
            input.id = "align"
            setValue(input, allItems)
            scheduleRestore()
            return
        }

        // TODO: remove unused (if default)

        if (!Object.values(values).length) return

        // update layout
        if ($activeEdit.id) {
            // overlay / template
            const sourceItems = ($activeEdit.type === "overlay" ? $overlays[$activeEdit.id]?.items : $templates[$activeEdit.id]?.items) || []
            // pair each selected item with its own computed value (data & indexes must stay aligned)
            let currentItems: Item[] = allItems.map((itemIndex) => clone(sourceItems[itemIndex]))
            const allValues: any[] = Object.values(values)[0] || []

            allItems.forEach((_itemIndex, i) => {
                if (!currentItems[i]) return

                let currentValue: any = allValues[i] ?? allValues[0]
                if (currentValue === undefined) return

                if (input.key === "align-items") currentItems[i].align = currentValue
                else if (currentType !== "text" || (!currentItems[i].lines && typeof currentValue === "string")) currentItems[i].style = currentValue
                else {
                    let lines = currentItems[i].lines
                    lines?.forEach((_a, j) => {
                        if (currentItems[i].lines?.[j] && currentValue?.[j] !== undefined) {
                            currentItems[i].lines![j][aligns ? "align" : "text"] = currentValue[j]
                        }
                    })
                }
            })

            // no text
            const textItems = currentItems.filter((a) => a?.lines)
            if (textItems.length) {
                let textLength = textItems.reduce((length, item) => (length += getItemText(item).length), 0)
                if (!textLength) {
                    newToast("empty.text")
                    return
                }
            }

            let override = $activeEdit.id + "#" + allItems.join(",")
            history({
                id: "UPDATE",
                oldData: { id: $activeEdit.id },
                newData: { key: "items", data: currentItems, indexes: allItems },
                location: { page: "edit", id: $activeEdit.type + "_items", override }
            })
            scheduleRestore()
            return
        }

        if (setItemStyle.includes(id)) {
            slides.forEach((slide, i) => {
                if (!slideItems[i].length) return

                history({
                    id: "setItems",
                    // oldData: { style: { key: "style", values: [oldData] } },
                    newData: { style: { key: "style", values: values[slide] } },
                    location: { page: "edit", show: $activeShow!, slide, items: slideItems[i], override: "slide_" + slide + "_items_" + slideItems[i].join(",") }
                })
            })
            scheduleRestore()
            return
        }

        let key: string = input.key === "text-align" || aligns ? "align" : "text"
        slides.forEach((slide, i) => {
            if (!slideItems[i].length) return
            history({
                // WIP
                id: input.key === "text-align" ? "textAlign" : aligns ? "setItems" : "textStyle",
                newData: { style: { key, values: values[slide] } },
                location: { page: "edit", show: $activeShow!, slide, items: slideItems[i], override: "slide_" + slide + "_items_" + slideItems[i].join(",") }
            })
        })
        scheduleRestore()
    }

    $: boxSections = box?.sections || {}
    function updateValue2(e: any) {
        const input = e.detail
        input.value = input.values.value
        input.input = input.type

        // unset transparent color
        if (input.key === "text-shadow" && input.value.includes("rgb(0 0 0 / 0)") && input.value.includes("px")) {
            input.value = input.value.replace("rgb(0 0 0 / 0)", "rgb(0 0 0 / 0.4)")
        }

        // store changes for detection
        if (!$activeEdit.id) {
            const id = `${input.id}${input.key || ""}`
            if (!changes[$activeEdit.slide || 0]) changes[$activeEdit.slide || 0] = {}
            changes[$activeEdit.slide || 0][id] = JSON.stringify(input)
            changes = changes
        }

        updateValue({ detail: input })
    }

    // don't load right away (because that will load content twice)
    let loaded = false
    let hasLoaded = false
    onMount(() => {
        loaded = true
        setTimeout(() => (hasLoaded = true), 100)
    })

    // check if the same changes are made to multiple slides, and notify the user to consider using templates
    let changes: { [key: string]: { [key: string]: string } } = {}
    $: if (changes) checkChanges()
    let shownTemplateTip = false
    function checkChanges() {
        // alert if category has template
        if (hasLoaded && !shownTemplateTip && ($activeEdit.type || "show") === "show") {
            const categoryId = $showsCache[$activeShow?.id || ""]?.category || ""
            const categoryTemplate = $categories[categoryId]?.template || ""
            if (categoryTemplate) {
                alertMessage.set("tips.category_template")
                activePopup.set("alert")
                shownTemplateTip = true
                return
            }
        }

        // alert if all outputs has style templates
        if (hasLoaded && !shownTemplateTip && $special.styleTemplatePreview !== false) {
            const outputsHasStyleTemplate = getAllEnabledOutputs().every((output) => {
                return !!$outputStyles[output?.style || ""]?.template
            })
            if (outputsHasStyleTemplate) {
                alertMessage.set("tips.style_template_active")
                activePopup.set("alert")
                shownTemplateTip = true
                return
            }
        }

        if ($shownTips.includes("consider_templates")) return

        const SLIDES = 3
        const allValues: string[] = Object.values(changes).flatMap((slide) => Object.values(slide))
        const valueCounts = new Map<string, number>()

        allValues.forEach((value) => {
            valueCounts.set(value, (valueCounts.get(value) || 0) + 1)
        })

        const duplicates = Array.from(valueCounts.entries()).filter(([_value, count]) => count > SLIDES)
        if (duplicates.length > 0) {
            // openDrawer("templates")
            alertMessage.set("tips.consider_templates")
            activePopup.set("alert")
            shownTips.set([...$shownTips, "consider_templates"])
        }
    }
</script>

<svelte:window on:keyup={keyup} on:keydown={keydown} on:mouseup={getTextSelection} on:mousedown={mousedown} />

{#if loaded}
    <EditValues sections={boxSections} {item} {styles} {customValues} {customLocalFonts} type="text" on:change={updateValue2} />
{/if}
