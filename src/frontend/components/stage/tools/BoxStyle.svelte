<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { activeStage, stageShows, theme, themes } from "../../../stores"
    import { getNormalizedKey } from "../../../utils/shortcuts"
    import { MAX_FONT_SIZE } from "../../edit/scripts/autosize"
    import { addStyle, addStyleString, getItemStyleAtPos, getLastLineAlign, getLineText, getSavedRange, getSelectionRange, isSelectionBackward, restoreSelection } from "../../edit/scripts/textStyle"
    import EditValues from "../../edit/tools/EditValues.svelte"
    import { itemBoxes, setBoxInputValue } from "../../edit/values/boxes"
    import { clone } from "../../helpers/array"
    import { history } from "../../helpers/history"
    import { getCustomMetadata } from "../../helpers/show"
    import { getStyles } from "../../helpers/style"
    import { updateStageShow } from "../stage"
    import { slideTextSections } from "../values/text"

    // selection
    const highlights: Map<string, unknown> | undefined = typeof CSS !== "undefined" ? (CSS as any).highlights : undefined
    let selection: null | { start: number; end: number }[] = null

    const unsubscribe = activeStage.subscribe((a) => {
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
    })
    onDestroy(() => {
        if (selectionChangeListener) document.removeEventListener("selectionchange", selectionChangeListener)
        highlights?.delete("selection")
    })

    function getEditElem() {
        return activeItemId ? document.getElementById(activeItemId)?.querySelector(".edit") || null : null
    }

    function paintHighlight(customRange?: Range | null) {
        if (!highlights) return

        const sel = window.getSelection()
        const activeEl = document.activeElement as HTMLElement | null
        const isNativeSelectionActive = !!(sel && !sel.isCollapsed && sel.anchorNode && activeEl?.closest?.(".edit"))

        if (isNativeSelectionActive || !selection?.some((a) => a?.start !== undefined && a.start !== a.end) || !$activeStage.items.length) {
            highlights.delete("selection")
            return
        }

        const editElem = getEditElem()
        const range = customRange ?? (editElem ? getSavedRange(editElem, selection)?.range : null)
        if (range) highlights.set("selection", new (window as any).Highlight(range))
        else highlights.delete("selection")
    }

    function getTextSelection(e: any = null) {
        const IGNORED_SELECTION_TARGETS = ".menus, .popup, .drawer, .chords, .contextMenu, .stageTools"
        if (e?.target?.closest?.(IGNORED_SELECTION_TARGETS)) return

        const activeEl = document.activeElement as HTMLElement | null
        const isFocusedInEdit = !!activeEl?.closest?.(".edit")
        if (!isFocusedInEdit && (activeEl?.closest(`.tools, ${IGNORED_SELECTION_TARGETS}`) || document.querySelector(".stageTools:hover"))) return

        const sel = window.getSelection()
        const anchorElem = (sel?.anchorNode as Element)?.nodeType === Node.ELEMENT_NODE ? (sel?.anchorNode as Element) : sel?.anchorNode?.parentElement

        if (sel?.type === "None" || !anchorElem?.closest?.(".edit")) {
            if (activeEl === document.body) return
            selection = null
            paintHighlight()
            return
        }

        selection = getSelectionRange()
        paintHighlight()
    }

    function mousedown(e: any) {
        if (e.target.closest(".tools")) getTextSelection(e)
    }

    function keyup(e: KeyboardEvent) {
        if (e.key.includes("Arrow") || e.key === "Home" || e.key === "End" || getNormalizedKey(e).toUpperCase() === "A") getTextSelection(e)
    }

    let activeItemIds: string[] = []
    $: activeItemIds = $activeStage.items?.length ? $activeStage.items : Object.keys(stageItems)
    $: stageItems = $stageShows[$activeStage.id!]?.items || {}
    $: activeItemId = activeItemIds[0] || ""

    $: item = activeItemId ? stageItems[activeItemId] : null

    $: type = item?.type || ""
    $: {
        if (activeItemId.includes("tracker")) type = "slide_tracker"
        else if (item?.type === "slide_text" || item?.type === "slide_notes" || item?.type === "variable" || activeItemId.includes("text") || activeItemId.includes("slide") || activeItemId.includes("notes") || activeItemId.includes("variable")) type = "text"
        else if (activeItemId.includes("clock")) type = "clock"
        else if (activeItemId.includes("timer")) type = "timer"
    }

    $: isSlideText = item?.type === "slide_text" // || activeItemId?.includes("slide_text")
    $: isTextItem = item?.type === "slide_text" || item?.type === "text"
    $: stageSections = item ? clone(isSlideText ? slideTextSections : itemBoxes[item.type || ""]?.sections) || {} : {}

    $: if (item?.type === "text" && stageSections) {
        delete stageSections.chords
        delete stageSections.scrolling

        // item background flash
        if (stageSections.special) {
            const flashEnabled = !!item.flash?.enabled
            stageSections.special = {
                ...stageSections.special,
                inputs: [
                    ...stageSections.special.inputs,
                    [{ id: "flash.enabled", type: "checkbox", value: false, values: { label: "timer.flash" } }],
                    [
                        { id: "flash.color", type: "color", value: item.flash?.color || "#FF0000", hidden: !flashEnabled, values: { label: "edit.color" } },
                        { id: "flash.count", type: "number", value: item.flash?.count ?? 3, hidden: !flashEnabled, values: { label: "edit.count", min: 1, max: 20 } }
                    ]
                ]
            }
        }
    }
    $: if (isSlideText) {
        stageSections = clone(item?.keepStyle ? { default: slideTextSections.default, chords: slideTextSections.chords, special: slideTextSections.special } : slideTextSections)

        // line height
        if (stageSections.text) stageSections.text = { inputs: [...stageSections.text.inputs, [{ id: "style", key: "line-height", type: "number", value: 1.1, multiplier: 10, extension: "em", values: { label: "edit.line_height", max: 50 } }]] }

        // setBoxInputValue(stageSections, "font", "font-weight", "default", "bold")

        // allow no color (inherit from slide)
        if (stageSections.font) stageSections.font.inputs[0][1].values.allowEmpty = true
    }

    $: if (stageSections?.CSS) {
        setBoxInputValue(stageSections, "CSS", "CSS_text", "value", item?.style || "")
    }

    // align
    let alignStyle: any = {}
    let lineAlignStyle: any = {}
    $: if (item?.align) alignStyle = { "align-items": item.align }
    $: if (item?.type === "text" && item?.lines?.length) {
        lineAlignStyle = getStyles(getLastLineAlign(item as any, selection))
        if (!lineAlignStyle["text-align"] && item?.alignX) lineAlignStyle = { "text-align": item.alignX }
    } else if (item?.alignX) {
        lineAlignStyle = { "text-align": item.alignX }
    }

    $: customValues = {
        "text-align": lineAlignStyle["text-align"] || "center",
        "align-items": alignStyle["align-items"] || "center"
    }

    let styles: { [key: string]: any } = {}
    $: if (item?.type === "text" && item?.lines?.length) {
        const lineStyle = getItemStyleAtPos(item.lines, selection)
        styles = getStyles(lineStyle || item?.style, true)
    } else if (item?.style || item === null) {
        styles = getStyles(item?.style, true)
    }

    $: if (stageSections?.font || type === "text") {
        let sectionId = stageSections?.font ? "font" : "default"
        const defaultTextFit = item?.type === "text" ? "none" : "growToFit"
        const currentTextFit = item?.textFit || defaultTextFit
        setBoxInputValue(stageSections, sectionId, "font-size", "disabled", !isTextItem && currentTextFit === "growToFit")
        setBoxInputValue(stageSections, sectionId, "textFit", "default", defaultTextFit)
    }

    $: if (item && type === "text") {
        let sectionId = stageSections?.font ? "font" : "default"
        setBoxInputValue(stageSections, sectionId, "font-family", "default", "Arial")
        setBoxInputValue(stageSections, sectionId, "font-family", "styleValue", styles["font"] || "")
    }
    $: if (item && isSlideText) {
        setBoxInputValue(stageSections, "default", "lineCount", "hidden", Number(item.slideOffset || 0) === 0)
        setBoxInputValue(stageSections, "default", "invertItems", "hidden", Number(item.itemNumber || 0) !== 0)
    }

    $: if (item?.type === "slide_tracker" || activeItemId?.includes("tracker")) {
        setBoxInputValue(stageSections, "default", "tracker.accent", "value", item?.tracker?.accent || $themes[$theme]?.colors?.secondary || "#F0008C")

        const metadataLabelMap: Record<string, string> = {
            number: "meta.number",
            title: "meta.title",
            artist: "meta.artist",
            author: "meta.author",
            composer: "meta.composer",
            publisher: "meta.publisher",
            copyright: "meta.copyright",
            CCLI: "meta.CCLI",
            year: "meta.year",
            key: "meta.key"
        }
        const metadataOptions = [{ value: "name", label: "show.name" }, ...Object.keys(getCustomMetadata()).map((key) => ({ value: key, label: metadataLabelMap[key] || key }))]
        setBoxInputValue(stageSections, "default", "tracker.projectMetadata", "options", metadataOptions)

        setBoxInputValue(stageSections, "default", "tracker.childProgress", "hidden", item?.tracker?.type !== "group")
        setBoxInputValue(stageSections, "default", "tracker.oneLetter", "hidden", item?.tracker?.type !== "group")
        setBoxInputValue(stageSections, "default", "tracker.projectMetadata", "hidden", item?.tracker?.type !== "project")
    }

    $: if (item?.type === "media" && stageSections) {
        const isInput = item.mediaType === "input"
        setBoxInputValue(stageSections, "default", "src", "hidden", isInput)
        setBoxInputValue(stageSections, "default", "device", "hidden", !isInput)
        setBoxInputValue(stageSections, "default", "loop", "hidden", isInput)
        setBoxInputValue(stageSections, "default", "volume", "hidden", isInput)
        setBoxInputValue(stageSections, "default", "speed", "hidden", isInput)
        setBoxInputValue(stageSections, "default", "fromTime", "hidden", isInput)
        setBoxInputValue(stageSections, "default", "toTime", "hidden", isInput)
        if (isInput && item.device) {
            if (item.device.name) setBoxInputValue(stageSections, "default", "device", "name", item.device.name)
            if (item.device.type) setBoxInputValue(stageSections, "default", "device", "icon", item.device.type === "ndi" ? "ndi" : item.device.type === "omt" ? "omt" : item.device.type === "screen" ? "screen" : item.device.type === "blackmagic" ? "blackmagic" : "camera")
        }
    }

    // DEPRECATED in 1.6.8
    $: if (item?.type === "camera") {
        if (item.device?.name) setBoxInputValue(stageSections, "default", "device", "name", item.device.name)
        if (item.device?.type) setBoxInputValue(stageSections, "default", "device", "icon", item.device.type === "ndi" ? "ndi" : item.device.type === "omt" ? "omt" : item.device.type === "screen" ? "screen" : item.device.type === "blackmagic" ? "blackmagic" : "camera")
    }

    $: if (item?.type === "timer" && item) {
        setBoxInputValue(stageSections, "default", "timer.circleMask", "hidden", item.timer?.viewType !== "circle")
        // setBoxInputValue(stageSections, "default", "timer.showHours", "value", item.timer?.showHours !== false)
        setBoxInputValue(stageSections, "default", "timer.showHours", "hidden", (item.timer?.viewType || "time") !== "time")
    }
    $: if (item?.type === "clock" && item) {
        const clockType = item.clock?.type || "digital"
        const dateFormat = item.clock?.dateFormat || "none"
        const customFormat = item.clock?.customFormat || ""
        const showOffsetDays = clockType === "custom" && /[MDY]/.test(customFormat) // has M or D or Y

        setBoxInputValue(stageSections, "default", "clock.dateFormat", "hidden", clockType !== "digital")
        setBoxInputValue(stageSections, "default", "clock.showTime", "hidden", clockType !== "digital" || dateFormat === "none")
        setBoxInputValue(stageSections, "default", "clock.seconds", "hidden", clockType === "custom" || (clockType === "digital" && item.clock?.showTime === false && dateFormat !== "none"))
        setBoxInputValue(stageSections, "default", "clock.customFormat", "hidden", clockType !== "custom")
        setBoxInputValue(stageSections, "default", "clock.offsetDays", "hidden", !showOffsetDays)
    }

    function setValue(input: any) {
        let value: any = input.value
        // if (input.id === "filter") value = addFilterString(item?.filter || "", [input.key, value])
        // else if (input.key) value = { ...((item as any)?.[input.key] || {}), [input.key]: value }

        if (input.id.includes(".")) {
            let splitted = input.id.split(".")
            input.id = splitted[0]

            let newValue = item?.[input.id]
            if (typeof newValue !== "object" || newValue === null) newValue = {}
            else newValue = clone(newValue)

            newValue[splitted[1]] = value
            value = newValue
        }
        history({
            id: "UPDATE",
            newData: { data: value, key: "items", subkey: input.id, keys: activeItemIds },
            oldData: { id: $activeStage.id },
            location: { page: "stage", id: "stage_item_content", override: $activeStage.id + activeItemIds.join("") }
        })
    }

    function updateStageHistory(subkey: string, data: any, keys: string[] = activeItemIds) {
        history({
            id: "UPDATE",
            newData: { data, key: "items", subkey, keys },
            oldData: { id: $activeStage.id },
            location: { page: "stage", id: "stage_item_content", override: $activeStage.id + activeItemIds.join("") }
        })
    }

    function scheduleStageUpdate() {
        if (timeout) return
        updateStageShow()
        timeout = setTimeout(() => {
            updateStageShow()
            timeout = null
        }, 500)
    }

    function updateTextLines(transform: (stageItem: any) => any[] | undefined, scheduleRestore: () => void): boolean {
        if (item?.type !== "text" || !item?.lines?.length) return false

        const newLinesByItem: { [key: string]: any[] } = {}
        activeItemIds.forEach((itemId) => {
            const stageItem = stageItems[itemId]
            if (!stageItem?.lines?.length || (!$activeStage.items?.length && stageItem.type !== "text")) return

            const lines = transform(stageItem)
            if (lines) newLinesByItem[itemId] = lines
        })

        const keys = Object.keys(newLinesByItem)
        if (!keys.length) return false

        updateStageHistory("lines", newLinesByItem, keys)
        scheduleStageUpdate()
        scheduleRestore()
        return true
    }

    function updateStyle(e: any) {
        let input = e.detail

        const selectionSnapshot = selection?.map((line) => ({ ...line }))
        const backwardSelection = isSelectionBackward(window.getSelection())
        const scheduleRestore = () => {
            if (!selectionSnapshot?.length) return
            requestAnimationFrame(() => {
                const editElem = getEditElem()
                if (!editElem) return
                selection = selectionSnapshot.map((line) => ({ ...line }))
                const range = restoreSelection(editElem, selectionSnapshot, backwardSelection)
                if (range) paintHighlight(range)
            })
        }

        if (input.key === "text-align" || input.key === "align-items") {
            if (input.key === "text-align") {
                const updated = updateTextLines(
                    (stageItem) =>
                        clone(stageItem.lines).map((line: any, linePos: number) => {
                            if (!selection?.length || selection[linePos]?.start !== undefined) line.align = `text-align: ${input.value};`
                            return line
                        }),
                    scheduleRestore
                )
                if (updated) return
            }

            updateStageHistory(input.key === "text-align" ? "alignX" : "align", input.value)
            scheduleRestore()
            return
        }

        if (input.id === "nowrap") input = { ...input, id: "style", key: "white-space", value: input.value ? "nowrap" : undefined }

        if (input.id !== "style" && !input.id.includes("CSS")) {
            setValue(input)
            scheduleRestore()
            return
        }

        const isCSS = input.id.includes("CSS")
        const updated = updateTextLines((stageItem) => {
            const hasRange = !!selection?.some((a) => a.start !== a.end)
            const selected = hasRange ? selection! : stageItem.lines.map((line: any) => ({ start: 0, end: getLineText(line).length }))
            const styleArg: any = isCSS ? input.value.replaceAll("\n", "") : [input.key, input.value]
            return addStyle(selected, clone(stageItem) as any, styleArg).lines
        }, scheduleRestore)
        if (updated) return

        const value = isCSS ? input.value.replaceAll("\n", "") : addStyleString(item?.style || "", [input.key, input.value]) || ""
        if (!value) return

        const updateType = item?.type
        const styles: { [key: string]: string } = {}
        activeItemIds.forEach((itemId) => {
            const stageItem = stageItems[itemId]
            if (!stageItem || (!$activeStage.items?.length && stageItem.type !== updateType)) return
            styles[itemId] = isCSS ? value : addStyleString(stageItem.style, [input.key, input.value])
        })

        updateStageHistory("style", styles, Object.keys(styles))
        scheduleStageUpdate()
    }

    function updateStyle2(e: any) {
        const input = e.detail
        input.value = input.values.value
        input.input = input.type

        if (input.id === "textFit") {
            if (isTextItem) {
                let newFontSize = 0
                // change font size to more clearly indicate what the different text fit does
                if (input.value !== "growToFit" && Number(styles["font-size"]) < 200) newFontSize = 0
                else newFontSize = input.value !== "growToFit" ? 100 : MAX_FONT_SIZE
                if (newFontSize) updateStyle({ detail: { name: "font_size", id: "style", key: "font-size", value: newFontSize + "px" } })
            }
        }

        updateStyle({ detail: input })
    }

    let timeout: NodeJS.Timeout | null = null
</script>

<svelte:window on:keyup={keyup} on:mouseup={getTextSelection} on:mousedown={mousedown} />

<EditValues sections={stageSections} {styles} {item} {customValues} on:change={updateStyle2} isStage />
