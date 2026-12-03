<script lang="ts">
    import { createEventDispatcher, onDestroy } from "svelte"
    import type { CustomFont } from "../../../../types/Show"
    import { actions, activeEdit, activePage, activeStage, outputs, special, timers } from "../../../stores"
    import { throttle } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { mediaExtensions } from "../../../values/extensions"
    import { getSortedTimers } from "../../drawer/timers/timers"
    import { clone, keysToID, sortByName } from "../../helpers/array"
    import Icon from "../../helpers/Icon.svelte"
    import { getFilters, getStyles } from "../../helpers/style"
    import Input from "../../input/Input.svelte"
    import InputRow from "../../input/InputRow.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialFilePicker from "../../inputs/MaterialFilePicker.svelte"
    import MaterialFontDropdown from "../../inputs/MaterialFontDropdown.svelte"
    import MaterialPopupButton from "../../inputs/MaterialPopupButton.svelte"
    import MaterialTextarea from "../../inputs/MaterialTextarea.svelte"
    import { getIsoLanguages } from "../../main/popups/localization/translation"
    import { SlideTimeline } from "../../timeline/SlideTimeline"
    import { parseShadowValue } from "../scripts/edit"
    import { filterItemStyle, mergeWithStyle } from "../scripts/itemClipboard"
    import { getShapeOutsideStyle, parseShapeOutsideValue } from "../scripts/shapeOutside"
    import type { EditBoxSection, EditInput } from "../values/boxes"
    import { captionTranslateLanguages } from "../values/captionLanguages"
    import { sectionColors } from "../values/item"

    export let sections: { [key: string]: EditBoxSection } = {}
    export let styles: { [key: string]: string } = {}
    export let customValues: { [key: string]: string } = {}
    export let customLocalFonts: CustomFont[] = []
    export let item: any = {}
    export let isStage = false
    export let type: string = ""

    function getValue(input: EditInput, _updater: any = null) {
        if (!item) return ""

        if (input.type === "toggle") return styles[input.key || ""] || ""
        if (input.type === "radio") return customValues[input.key || ""] || ""
        if (input.id.includes("CSS")) return getStyleString(input)

        const defaultValue = input.value
        let value: any = null
        if (input.id === "filter" || input.id === "backdrop-filter") {
            value = getFilters(item[input.id] || getStyles(item.style)[input.id])?.[input.key || ""] || input.values.value || input.value
        } else if (input.key) {
            value = styles[input.key || ""]
            if (input.type === "checkbox") {
                if (input.key === "box-shadow" || input.key === "text-shadow") {
                    value = value?.includes("inset") || false
                } else if (input.styleValue) {
                    value = value?.includes(input.styleValue) || false
                } else {
                    value = !!value
                }
            } else if (input.valueIndex !== undefined) {
                if (input.key === "box-shadow" || input.key === "text-shadow") {
                    const arr = parseShadowValue(value)
                    value = arr[input.valueIndex]
                } else if (input.key === "shape-outside") {
                    const arr = parseShapeOutsideValue(value, item?.style)
                    value = arr[input.valueIndex]
                } else {
                    value = value?.split(" ")[input.valueIndex]
                }
            }
            if (input.extension && value !== "" && typeof value !== "boolean") value = Number(value?.toString().replace(input.extension, ""))
        } else {
            const parts = input.id.split(".")
            if (parts.length > 1) value = item[parts[0]]?.[parts[1]]
            else value = item[input.id]
        }
        // if (value === undefined && input.values?.value !== undefined) value = input.values.value

        if (input.type === "number") {
            if (value === "") value = undefined
            else value = Number(value)
            if (isNaN(value)) value = undefined
        }
        if (value === undefined) value = defaultValue

        if (input.multiplier) value *= input.multiplier

        // pre 1.5.0 dropdowns
        if (input.type === "fontDropdown" && typeof value === "string") value = value.replaceAll("'", "")

        return value
    }

    function getStyleString(input: EditInput) {
        let style = ""
        const isItem = input.id === "CSS_item"
        const currentStyle = isItem ? item?.style : input.values?.value
        style = (item.type || "text") === "text" && !isStage ? currentStyle : filterItemStyle(currentStyle, isItem)
        if (!style) return ""

        // sort alphabetically
        let split = style.split(";").filter((a) => a)
        let sorted = split.sort((a, b) => a.localeCompare(b))
        style = sorted.join(";") + ";"

        style = style.replaceAll(";", ";\n").replaceAll(": ", ":").replaceAll(":", ": ").trim()
        return style
    }

    // CHANGE

    function toggle(input: any) {
        let value = styles[input.key || ""] || ""

        let exists: number = value.indexOf(input.value)
        if (exists > -1) value = value.slice(0, exists) + value.substring(exists + input.value.length)
        else value = value + " " + input.value
        value = value.trim()

        // changed({ detail: value }, input)
        input.values.value = value
        dispatch("change", clone(input))
    }

    function radio(input: any) {
        let value = input.value
        input.values.value = value
        dispatch("change", clone(input))
    }

    const dispatch = createEventDispatcher()
    let lastChanged = { value: "", key: "" }
    function changed(e: any, input: any, sectionId = "", onlyTimeline = false) {
        let value = e.detail

        if (input.multiplier) {
            if (!value || isNaN(Number(value))) value = input.value || 0
            value = value / input.multiplier
        }

        // update on change (if another keyframe of same key exists)
        if ($special.slideTimelineActive && $activePage === "edit" && ($activeEdit.type || "show") === "show" && (onlyTimeline || SlideTimeline.hasActionWithKey(input.key || "", type))) {
            let timelineValue = value

            if (!onlyTimeline && lastChanged.key === input.key && lastChanged.value === value) return
            lastChanged = { key: input.key, value }

            if (input.key === "width" || input.key === "left") timelineValue = 1920 * (timelineValue / 100)
            if (input.key === "height" || input.key === "top") timelineValue = 1080 * (timelineValue / 100)

            const indexes = $activeEdit?.items?.length ? $activeEdit.items : [0]
            SlideTimeline.addKeyframe({ name: input.values?.label, key: input.key, value: timelineValue, type, indexes }, onlyTimeline)
            if (onlyTimeline) return
        }

        if (input.extension) value += input.extension

        if (input.valueIndex !== undefined) {
            if (sections[sectionId]) {
                const allKeyValues = sections[sectionId]?.inputs.flat().filter((a) => a.key === input.key)
                const sortedKeys = allKeyValues.sort((a, b) => a.valueIndex! - b.valueIndex!)

                let currentValue = styles[input.key || ""] || ""
                const isInset = (input.key === "box-shadow" || input.key === "text-shadow") && currentValue.includes("inset")
                let arr
                if (input.key === "box-shadow" || input.key === "text-shadow") arr = parseShadowValue(currentValue)
                else if (input.key === "shape-outside") arr = parseShapeOutsideValue(currentValue, item?.style)
                else arr = currentValue.split(" ").filter(Boolean)
                arr[input.valueIndex] = value

                // add any extensions
                for (let i = 0; i < sortedKeys.length; i++) {
                    if (sortedKeys[i].extension && arr[i] !== undefined && arr[i] !== "") {
                        if (!arr[i].toString().endsWith(sortedKeys[i].extension)) {
                            arr[i] = arr[i].toString().replace(/[^0-9.\-]+$/, "") + sortedKeys[i].extension
                        }
                    }
                }

                if (input.key === "shape-outside") {
                    value = getShapeOutsideStyle(arr[0], arr[1], arr[2], arr[3], item?.style)
                } else {
                    value = arr.join(" ")
                    if (isInset) value = "inset " + value
                }
            } else {
                // reset
                value = ""
            }
        } else if (input.type === "checkbox" && (input.key === "box-shadow" || input.key === "text-shadow")) {
            let currentValue = styles[input.key || ""] || ""
            const isInset = value
            currentValue = currentValue.replace(/\binset\b/gi, "").trim()
            if (isInset) value = "inset " + currentValue
            else value = currentValue
        } else if (input.type === "checkbox" && input.key && input.id === "style") {
            if (input.styleValue) value = value ? input.styleValue : null
            else if (!value) value = null
        }

        /// CUSTOM

        // reset text shadow if unchanged & setting text color to gradient
        // there is also a different check to remove it if gradient & shadow does not exist (but only in the output)
        if (input.key === "color" && item.lines && sections["shadow"] && !hasChangedValues("shadow") && value.includes("gradient")) {
            toggleSection("shadow")
        }

        if (input.id.includes("CSS")) {
            value = value.replaceAll("\n", "")
            value = (item.type || "text") === "text" && !isStage ? value : mergeWithStyle(value, item.style, input.id === "CSS_item")
        }

        ///

        const dispatchedInput = clone(input)
        if (!dispatchedInput.values) dispatchedInput.values = {}
        dispatchedInput.values.value = value

        const inputKey = `${input.id}${input.key || ""}${input.valueIndex || ""}`
        throttle(inputKey, dispatchedInput, (val) => dispatch("change", val), 20)

        if (input.values) input.values.value = e.detail
    }

    function hasChangedValues(id, _updater: any = null) {
        if (!sections[id]) return

        let allInputsToCheck: EditInput[] = []
        let filterOut: string[] = []

        sections[id].inputs.flat().forEach((input) => {
            if (filterOut.includes(input.key || "")) return
            if (input.type === "radio") filterOut.push(input.key || "")
            allInputsToCheck.push(input)
        })

        const hasChanged = allInputsToCheck.some((a, i) => !isDefaultValue(a, sections[id].defaultValues?.[i]))
        if (hasChanged && !openedSections.includes(id)) openedSections.push(id)
        return hasChanged
    }

    function isDefaultValue(input: EditInput, defaultValue: any) {
        if (defaultValue === undefined || defaultValue === null) defaultValue = input.value
        const currentValue = getValue(input)

        if (input.type === "toggle") {
            return !currentValue?.includes(defaultValue)
        }

        if (input.multiplier) defaultValue *= input.multiplier

        return currentValue === defaultValue
    }

    function resetSection(id: string) {
        sections[id].inputs.forEach((inputRow, rowIndex) => {
            inputRow.forEach((input) => {
                const customDefaultValue = sections[id].defaultValues?.[rowIndex]
                if (isDefaultValue(input, customDefaultValue)) return

                let defaultValue = customDefaultValue ?? input.value

                if (input.type === "toggle") defaultValue = ""
                if (input.type === "radio" && input.value !== defaultValue) return

                if (input.multiplier) defaultValue *= input.multiplier

                // without timeout only last change will take effect as item don't get to update first
                setTimeout(() => changed({ detail: defaultValue }, input))
            })
        })

        if (sections[id].expandAutoValue) setTimeout(() => toggleSection(id))
    }

    let openedSections: string[] = []
    function toggleSection(id: string) {
        const activeIndex = openedSections.indexOf(id)
        if (activeIndex < 0) {
            if (sections[id].expandAutoValue) {
                Object.entries(sections[id].expandAutoValue).forEach(([key, value]) => {
                    const input = clone(sections[id].inputs.flat().find((a) => a.id === key || a.key === key))
                    if (!input) return

                    if (input.valueIndex !== undefined) {
                        delete input.valueIndex
                        delete input.extension
                    }

                    // custom default expand value for this special style
                    if (key === "shape-outside") {
                        const [size = 45, top = 0, left = 100, radius = 0] = typeof value === "string" ? value.split(/\s+/) : []
                        value = getShapeOutsideStyle(size, top, left, radius, item?.style)
                    }

                    changed({ detail: value }, input, id)
                })
            }

            openedSections.push(id)
        } else {
            openedSections.splice(activeIndex, 1)
        }

        openedSections = openedSections
    }

    $: sectionValues = Object.entries(sections || {})

    ///

    function getOptions(options: string | any[]): any[] {
        if (typeof options === "string") {
            if (options === "timers") {
                return getSortedTimers($timers, { showHours: item?.timer?.showHours !== false, firstActive: isStage }).map((a) => ({ value: a.id, label: a.name, data: a.extraInfo }))
            } else if (options === "actions") {
                return sortByName(keysToID($actions)).map((a) => ({ value: a.id, label: a.name || "" }))
            } else if (options === "outputWindows") {
                return sortByName(keysToID($outputs).filter((a) => a.stageOutput !== $activeStage.id)).map((a) => ({ value: a.id, label: a.name || "" }))
            } else if (options === "captionTranslateLanguages") {
                return item?.captions?.googlekey ? [{ value: "", label: "—" }, ...getIsoLanguages()] : captionTranslateLanguages.map((a) => ({ value: a.id, label: a.name }))
            }
            return []
        }
        return options
    }

    function getValues(input: any) {
        const values = clone(input.values)
        if (input.type === "dropdown") {
            if (values.options === "timers") values.addNew = "new.timer"
            values.options = getOptions(values.options)
        }
        return values
    }

    // Unlinked padding & border-radius control (4 sides/corners)
    const FOUR_SIDE_LABELS: Record<string, { keys: string[]; index: number }[]> = {
        padding: [
            { keys: ["screen.top"], index: 0 },
            { keys: ["screen.bottom"], index: 2 },
            { keys: ["screen.left"], index: 3 },
            { keys: ["screen.right"], index: 1 }
        ],
        "border-radius": [
            { keys: ["TL"], index: 0 },
            { keys: ["TR"], index: 1 },
            { keys: ["BL"], index: 3 },
            { keys: ["BR"], index: 2 }
        ]
    }

    function parseFourSides(raw: string | undefined, multiplier = 1): number[] {
        const [a = 0, b = a, c = a, d = b] = (raw || "")
            .trim()
            .split(/\s+/)
            .map(parseFloat)
            .filter((n) => !isNaN(n))
        return [a, b, c, d].map((v) => +(v * multiplier).toFixed(2))
    }

    function hasDistinctSides(raw: string | undefined): boolean {
        const nums = (raw || "")
            .trim()
            .split(/\s+/)
            .map(parseFloat)
            .filter((n) => !isNaN(n))
        return nums.length > 1 && new Set(nums).size > 1
    }

    let unlinkedSides: Record<string, boolean> = {}
    let lastEditKey = ""
    $: {
        const editKey = `${$activeEdit.slide}_${$activeEdit.id}_${$activeEdit.items?.join(",")}`
        if (editKey !== lastEditKey) {
            lastEditKey = editKey
            unlinkedSides = {}
        }
    }
    function toggleFourSidesLink(input: EditInput, sectionId: string, currentlyUnlinked: boolean) {
        const key = input.key || ""
        unlinkedSides = { ...unlinkedSides, [key]: !currentlyUnlinked }
        if (currentlyUnlinked) changed({ detail: parseFourSides(styles[key], input.multiplier || 1)[0] }, input, sectionId)
    }

    function changedFourSide(e: any, input: EditInput, sideIndex: number) {
        const key = input.key || ""
        const mult = input.multiplier || 1
        const sides = parseFourSides(styles[key], mult)
        sides[sideIndex] = Number(e.detail) || 0

        const dispatchedInput = clone(input)
        dispatchedInput.values = { ...dispatchedInput.values, value: sides.map((v) => `${Math.round(v / mult)}${input.extension || ""}`).join(" ") }
        throttle(`${input.id}${key}`, dispatchedInput, (val) => dispatch("change", val), 20)
    }

    // TIMELINE Updater
    let timelineUpdater = 0
    let updaterInterval: any = null
    $: if (sections?.timeline && !updaterInterval) {
        updaterInterval = setInterval(() => timelineUpdater++, 100)
    }
    onDestroy(() => {
        if (updaterInterval) clearInterval(updaterInterval)
    })
</script>

<div class="tools">
    {#each sectionValues as [id, section]}
        {@const hasChanged = section.noReset ? false : hasChangedValues(id, { styles, item })}
        {@const expanded = id === "default" || section.alwaysOpen || openedSections.includes(id)}

        <div class="section" style={expanded ? "margin-bottom: 3px;" : ""}>
            {#if id !== "default"}
                <div class="title">
                    <MaterialButton style="width: 100%;{hasChanged ? 'padding: 4px 12px;' : 'padding: 8px 12px;'}" disabled={hasChanged || section.alwaysOpen} on:click={() => toggleSection(id)}>
                        <span style="display: flex;gap: 8px;align-items: center;">
                            {#if id === "CSS"}
                                <Icon id="code" white />
                                <p>CSS</p>
                            {:else}
                                <Icon {id} style="color: {sectionColors[id]};" white />
                                <p>{translateText(section.name || "edit." + id)}</p>
                            {/if}
                        </span>

                        {#if hasChanged}
                            <MaterialButton title="actions.reset" style="pointer-events: all;padding: 4px;" on:click={() => resetSection(id)}>
                                <Icon id="reset" size={0.8} white />
                            </MaterialButton>
                        {:else if !section.alwaysOpen}
                            <!-- paste / edit -->
                            <Icon id={section.expandAutoValue && !expanded ? "add" : "arrow_back_modern"} class="arrow {expanded ? 'open' : ''}" size={section.expandAutoValue && !expanded ? 0.9 : 0.6} style="opacity: 0.5;" white />
                        {/if}
                    </MaterialButton>
                </div>
            {/if}

            {#if expanded}
                {#each section.inputs as inputRow}
                    <InputRow>
                        {#each inputRow as input}
                            {#if !input.hidden}
                                {@const value = getValue(input, { styles, item, customValues })}
                                {@const values = getValues(input)}
                                {@const hasTimelineAction = $special.slideTimelineActive && $activePage === "edit" && ($activeEdit.type || "show") === "show" && SlideTimeline.hasActionAtTime(input.key || "", type, $activeEdit?.items?.length ? $activeEdit.items : [0], timelineUpdater)}

                                {#if input.type === "fontDropdown"}
                                    <MaterialFontDropdown label={values.label} {value} style={values.style} fontStyleValue={input.styleValue} {customLocalFonts} on:change={(e) => changed(e, input)} on:fontStyle={(e) => changed(e, { ...input, key: "font" })} enableFontStyles />
                                {:else if input.type === "toggle"}
                                    <MaterialButton style="min-width: 50px;flex: 1;" title={values.label} on:click={() => toggle(input)}>
                                        <Icon id={values.icon} size={1.2} white />
                                        <div class="highlight" class:active={value.includes(input.value)}></div>
                                    </MaterialButton>
                                {:else if input.type === "radio"}
                                    <MaterialButton style="min-width: 50px;flex: 1;" title={values.label} on:click={() => radio(input)}>
                                        <Icon id={values.icon} size={1.2} white />
                                        <div class="highlight radio" class:active={value === input.value}></div>
                                    </MaterialButton>
                                {:else if input.type === "textarea"}
                                    <MaterialTextarea label={values.label} {value} on:change={(e) => changed(e, input, id)} />
                                {:else if input.type === "media"}
                                    <MaterialFilePicker label={(value ? values.label : "") || "edit.choose_media"} {value} filter={{ name: "Media files", extensions: mediaExtensions }} on:change={(e) => changed(e, input, id)} autoTrigger={$activeEdit.type !== "template"} allowEmpty />
                                {:else if input.type === "popup"}
                                    <MaterialPopupButton {...values} {value} on:change={(e) => changed(e, input, id)} allowEmpty={values.allowEmpty !== false} />
                                {:else if input.type === "tip"}
                                    <p class="tip">
                                        {#if values.label}{translateText(values.label)}{/if}
                                        {@html input.values?.subtext || ""}
                                        {#if input.values?.subtext.includes("<a href=")}<Icon id="launch" white />{/if}
                                    </p>
                                {:else if input.key === "padding" || input.key === "border-radius"}
                                    {@const unlinked = unlinkedSides[input.key] ?? hasDistinctSides(styles[input.key])}
                                    {#if unlinked}
                                        {@const sides = parseFourSides(styles[input.key], input.multiplier || 1)}
                                        <div class="fourSidesGrid">
                                            {#each FOUR_SIDE_LABELS[input.key] as side, i}
                                                <Input input={{ type: "number", ...values, max: 1000, sliderValues: { ...values.sliderValues, max: input.key === "padding" ? 300 : 100 }, label: `${translateText(values.label)} (${side.keys.map((k) => translateText(k)).join(" ")})`, value: sides[side.index] }} on:change={(e) => changedFourSide(e, input, side.index)} />
                                            {/each}
                                        </div>
                                    {:else}
                                        <Input input={{ type: input.type, ...values, value }} {hasTimelineAction} on:change={(e) => changed(e, input, id)} on:keyframe={(e) => changed(e, input, id, true)} />
                                    {/if}

                                    <MaterialButton style="padding: 10px;flex: 0;" title={unlinked ? "actions.link" : "actions.unlink"} on:click={() => toggleFourSidesLink(input, id, unlinked)}>
                                        <Icon id={unlinked ? "unlink" : "bind"} size={0.9} white={unlinked} />
                                    </MaterialButton>
                                {:else}
                                    <Input input={{ type: input.type, ...values, value }} {hasTimelineAction} on:change={(e) => changed(e, input, id)} on:keyframe={(e) => changed(e, input, id, true)} />
                                {/if}
                            {/if}
                        {/each}
                    </InputRow>
                {/each}
            {/if}
        </div>
    {/each}
</div>

<style>
    .tools {
        padding: 8px 5px;

        display: flex;
        flex-direction: column;
        /* gap: 5px; */
        gap: 2px;
    }

    .fourSidesGrid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        flex: 1;
    }
    .tools .fourSidesGrid > :global(.textfield:nth-child(3)) {
        border-left: none !important;
    }

    .title {
        background-color: var(--primary-darker);
        border-bottom: 1px solid var(--primary-lighter);

        border-top-left-radius: 10px;
        border-top-right-radius: 10px;
        overflow: hidden;
    }
    .title p {
        font-weight: 500;
        font-size: 0.8rem;
        opacity: 0.8;
    }

    .title :global(button) {
        display: flex;
        justify-content: space-between;

        /* when disabled */
        opacity: 1;
    }

    .title :global(svg.arrow) {
        transition: 0.1s transform ease;
        transform: rotate(180deg);
    }
    .title :global(svg.arrow.open) {
        transform: rotate(-90deg);
    }

    .section {
        border: 1px solid var(--primary-lighter);

        border-radius: 6px;
        border-top-left-radius: 10px;
        border-top-right-radius: 10px;

        /* overflow: hidden; */
    }

    /* toggle */

    .highlight {
        position: absolute;
        bottom: 5px;
        left: 50%;
        transform: translateX(-50%);

        height: 2px;
        width: 80%;

        background-color: var(--primary-lighter);
        transition: 0.2s background-color ease;
    }
    .highlight.radio {
        width: 100%;
        bottom: 0;
    }
    .highlight.active {
        background-color: var(--secondary);

        box-shadow: 0 0 3px rgb(255 255 255 / 0.2);
    }

    /* tip */

    .tip {
        font-size: 0.8em;
        opacity: 0.8;
        padding: 8px;

        text-align: center;
        text-overflow: revert;
        white-space: normal;

        display: flex;
        justify-content: center;
        align-items: center;
        gap: 5px;
        width: 100%;
    }

    /* Link */
    .tip :global(a) {
        color: var(--text);
        opacity: 0.7;
    }
    .tip :global(a):hover {
        opacity: 0.75;
    }
    .tip :global(a):active {
        opacity: 0.9;
    }
</style>
