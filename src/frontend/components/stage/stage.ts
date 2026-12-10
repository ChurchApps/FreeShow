import { get } from "svelte/store"
import { uid } from "uid"
import type { Item, LayoutRef } from "../../../types/Show"
import type { StageItem, StageLayout } from "../../../types/Stage"
import { isOutputWindow } from "../../utils/common"
import { translateText } from "../../utils/language"
import { arrayToObject, filterObjectArray } from "../../utils/sendData"
import { getLikelyPosition } from "../edit/scripts/autoPosition"
import { updateSortedStageItems } from "../edit/scripts/itemHelpers"
import { getItemText } from "../edit/scripts/textStyle"
import { getActiveOutputs } from "../helpers/output"
import { getLayoutRef } from "../helpers/show"
import { STAGE } from "./../../../types/Channels"
import { activeStage, allOutputs, connections, outputs, outputSlideCache, showsCache, stageShows, timers, variables } from "./../../stores"

const resolution = { width: 1920, height: 1080 }
const halfWidth = resolution.width * 0.5
const halfHeight = resolution.height * 0.5
const DEFAULT_STYLE = `width: ${halfWidth}px;height: ${halfHeight}px;left: ${halfWidth * 0.5}px;top: ${halfHeight * 0.5}px;`
const smallItems = ["timer", "clock", "slide_tracker"]

export function addStageItem(itemType: string, options: any = {}, textValue = "") {
    if (typeof options === "string") {
        textValue = options
        options = {}
    }

    const stageId = get(activeStage).id || ""
    if (!stageId) return

    let itemId = uid(5)
    stageShows.update((a) => {
        if (!a[stageId]?.items) return a

        let style = DEFAULT_STYLE
        if (smallItems.includes(itemType) || textValue) {
            const width = resolution.width * 0.45
            const left = halfWidth - width * 0.5
            const height = 150
            const top = halfHeight - height * 0.5
            style = `width: ${width}px;height: ${height}px;left: ${left}px;top: ${top}px;`
        }

        const existingItems: StageItem[] = Object.values(a[stageId].items)
        if (existingItems.length) style = getLikelyPosition(existingItems, style)

        let item: StageItem = { type: itemType as any, style, align: "", ...options }

        if (itemType === "text") {
            item.lines = [{ align: "", text: [{ style: "", value: textValue || "" }] }]
        } else if (itemType === "slide_text") {
            const slideTextItems = existingItems.filter((i: any) => i.type === "slide_text")
            item.slideOffset = slideTextItems.length
            item.style += "font-size: 800px;"
        } else if (itemType === "chat") {
            item.chat = { name: "Stage" }
        }

        a[stageId].items[itemId] = item
        a[stageId].modified = Date.now()
        return a
    })

    updateSortedStageItems()
    updateStageShow()

    if (Object.keys(get(stageShows)[stageId]?.items || {}).length > 1) {
        activeStage.update((a) => ({ ...a, items: [itemId] }))
    }

    return itemId
}

export function updateStageShow() {
    Object.entries(get(connections).STAGE || {}).forEach(([id, stage]) => {
        const show = arrayToObject(filterObjectArray([get(stageShows)[stage.active || ""]], ["disabled", "name", "settings", "items"]))[0]
        if (!show) return
        if (!show.disabled) window.api.send(STAGE, { channel: "LAYOUT", id, data: show })
    })
}

export function getCustomStageLabel(itemId: string, item: StageItem, _updater: any = null): string {
    if (!itemId.includes("#")) {
        let name = ""

        if (itemId === "variable") name = get(variables)[item.variable?.id || ""]?.name
        else if (itemId === "timer") name = get(timers)[item.timer?.id]?.name
        else if (itemId === "text") name = dynamicValueString(getItemText(item as Item))

        name = name || translateText(`items.${itemId}`)

        const slideOffset = Number(item.slideOffset || 0)
        if (itemId === "slide_text" && slideOffset === 0) name = translateText("stage.current_slide_text") || name
        else if (itemId === "slide_text" && slideOffset === 1) name = translateText("stage.next_slide_text") || name + " +1"
        else if ((itemId === "slide_text" || itemId === "slide_notes") && slideOffset) name += ` ${slideOffset > 0 ? "+" : ""}${slideOffset}`

        return name
    }

    // < 1.4.0
    if (itemId.includes("global_timers") && !itemId.includes("first_active_timer")) return get(timers)[getStageItemId(itemId)]?.name || ""
    if (itemId.includes("variables")) return get(variables)[getStageItemId(itemId)]?.name || ""

    return translateText(`stage.${itemId.split("#")[1]}`)
}

function dynamicValueString(text: string) {
    // check if it is a dynamic value
    const regex = /^\{.*\}$/
    if (!regex.test(text)) return ""

    text = text.slice(1, -1)
    if (!text.length || text.includes("{") || text.includes("}")) return ""

    const fallback = text.indexOf("|")
    if (fallback !== -1) text = text.slice(0, fallback)

    text = text.replace("$", "").replace("variable_", "")
    // if (text.includes("$") || text.includes("variable_")) {
    //     text = text.replace("$", "variable_").replace("variable_", "variable:_")
    //     // text = (get(dictionary).items?.variable || "Variable") + ": " + (text.replace("$", "").replace("variable_", ""))
    // }

    text = text.replace("meta_", "").replace("time_", "")
    if (!text.length) return ""

    if (text === "bpm" || text === "ccli") return text.toUpperCase()

    // return text.split("_").map((a) => `${a[0].toUpperCase()}${a.slice(1)}`).join(" ")
    return text[0].toUpperCase() + text.slice(1).replaceAll("_", " ")
}

export function getStageItemId(itemId: string) {
    return itemId.split("#")[1]
}

export function stageItemToItem(item: StageItem) {
    const newItem: Item = {
        style: item?.style || ""
    }
    if (!item) return newItem

    // type, align, auto, src, timer, clock, tracker, variable, etc.
    if (item.chords) newItem.chords = typeof item.chords === "boolean" ? { enabled: item.chords, ...((item as any).chordsData || {}) } : item.chords

    return { ...item, ...newItem } as Item
}

export function getSlideTextItems(stageLayout: StageLayout, item: StageItem, _updater: any = null) {
    const slideOffset = Number(item.slideOffset || 0)
    const currentShow = stageLayout === null ? (get(activeStage).id ? get(stageShows)[get(activeStage).id!] : null) : stageLayout
    const sourceOutputId = currentShow?.settings?.output
    const outputStores = isOutputWindow() ? get(allOutputs) : get(outputs)
    const stageMainOutputId = sourceOutputId && outputStores[sourceOutputId] ? sourceOutputId : getActiveOutputs(outputStores, false, true, true)[0]
    const currentOutput = outputStores[stageMainOutputId] || {}
    const currentSlide = currentOutput.out?.slide || (slideOffset !== 0 ? get(outputSlideCache)[stageMainOutputId] || null : null)
    const showRef = currentSlide ? getLayoutRef(currentSlide.id) : []

    const slideIndex = currentSlide && currentSlide.index !== undefined && currentSlide.id !== "temp" ? currentSlide.index : null
    const customOffset = getStageTextLayoutOffset(showRef, slideOffset, slideIndex)

    const slideId = (customOffset !== null || slideIndex !== null) && showRef ? showRef[(customOffset ?? slideIndex)!]?.id || null : null
    const currentItems = get(showsCache)[currentSlide?.id]?.slides?.[slideId || ""]?.items || []
    return currentItems
}

// GET CORRECT INDEX OFFSET, EXCLUDING DISABLED SLIDES
export function getStageTextLayoutOffset(showRef: LayoutRef[], slideOffset: number, slideIndex: number | null) {
    let customOffset: number | null = null
    if (slideOffset > 0 && slideIndex !== null && showRef) {
        let layoutOffset = slideIndex
        let offsetFromCurrentExcludingDisabled = 0
        while (offsetFromCurrentExcludingDisabled < slideOffset && layoutOffset <= showRef.length) {
            layoutOffset++
            if (!showRef[layoutOffset]?.data?.disabled) offsetFromCurrentExcludingDisabled++
        }
        customOffset = layoutOffset
    } else if (slideOffset < 0 && slideIndex !== null && showRef) {
        let layoutOffset = slideIndex
        let offsetFromCurrentExcludingDisabled = 0
        while (offsetFromCurrentExcludingDisabled > slideOffset && layoutOffset >= 0) {
            layoutOffset--
            if (!showRef[layoutOffset]?.data?.disabled) offsetFromCurrentExcludingDisabled--
        }
        customOffset = layoutOffset
    } else customOffset = null

    return customOffset
}
