import { get } from "svelte/store"
import { uid } from "uid"
import type { Item, Layout, LayoutRef, Line, Show, Slide, SlideData } from "../../types/Show"
import { getItemText, getLineText } from "../components/edit/scripts/textStyle"
import { changeValues, clone, removeDuplicates, sortObjectNumbers } from "../components/helpers/array"
import { history } from "../components/helpers/history"
import { addParents, cloneSlide, getCurrentLayout } from "../components/helpers/layout"
import { addToPos } from "../components/helpers/mover"
import { getLayoutRef } from "../components/helpers/show"
import { _show } from "../components/helpers/shows"
import { activeEdit, activeShow, refreshEditSlide, showsCache, slidesOptions } from "../stores"

// only available with right click: "simple", "groups", "grouped"
const slidesViews = { grid: "list", list: "lyrics", lyrics: "grid", simple: "grid", groups: "grid", grouped: "grid" }
export function changeSlidesView() {
    slidesOptions.set({ ...get(slidesOptions), mode: slidesViews[get(slidesOptions).mode] })
}

type GroupData = { globalGroup?: string; group?: string; color?: string }

export function changeSlideGroups(obj: { sel: { data: { index: number }[] }; menu: { id: string } }) {
    const ref = getLayoutRef()

    // get selected slides in ascending order
    const selectedSlides: number[] = sortObjectNumbers(obj.sel.data, "index").map(({ index }) => index)

    let groups = getConnectedGroups(obj.menu.id, selectedSlides, ref)

    // combine if next to each other
    groups = combineGroups(groups, selectedSlides)

    let newData = getCurrentLayout()
    groups = updateChildren(groups)

    const updated = updateValues(groups, newData)
    groups = updated.groups
    newData = updated.newData
    const newParents = updated.newParents

    let childrenLayoutData: { [key: string]: { [key: string]: any } } = {}

    // set new children
    groups.forEach(({ slides }) => {
        const slideId = slides[0].id

        // remove exising children
        newData.slides[slideId].children = []

        if (slides.length > 1) {
            const newChildren = slides.slice(1).map(({ id }) => id)
            newData.slides[slideId].children!.push(...newChildren)

            let childLayoutData: { [key: string]: any } = {}
            newChildren.forEach((childId, childIndex) => {
                childLayoutData[childId] = slides[childIndex + 1].data || {}
            })
            childrenLayoutData[slideId] = childLayoutData
        }
    })

    // add new parents
    newData = addParents(newData, newParents)

    // set child layout data from old parents
    const newLayout: SlideData[] = []
    newData.layout.forEach((layoutRef) => {
        if (childrenLayoutData[layoutRef.id]) layoutRef.children = childrenLayoutData[layoutRef.id]

        if (!layoutRef.remove) {
            newLayout.push(layoutRef)
            return
        }

        // "child" converted to parent slide will be removed from layout if this key is not removed
        delete layoutRef.remove

        const allNewChildIds = [layoutRef.id, ...Object.keys(layoutRef.children || {})]

        const newParentId = Object.keys(newData.slides).find((id) => newData.slides[id]?.children?.includes(layoutRef.id))
        if (!newParentId) return

        allNewChildIds.forEach(getData)

        function getData(slideId: string, i: number) {
            const newParentLayoutIndex = newData.layout.findIndex((a) => a.id === newParentId)
            if (!newData.layout[newParentLayoutIndex].children) newData.layout[newParentLayoutIndex].children = {}

            const newChildData = i === 0 ? clone(layoutRef) : clone(layoutRef.children?.[slideId] || {})
            delete newChildData.id
            delete newChildData.children
            newData.layout[newParentLayoutIndex].children![slideId] = newChildData
        }
    })
    // remove old parents
    newData.layout = newLayout

    // find matches and combine duplicates
    // TODO: combine duplicates (text editor does that)

    const activeLayout: string = _show().get("settings.activeLayout")
    history({ id: "slide", newData, location: { layout: activeLayout, page: "show", show: get(activeShow)! } })
}

//

function getConnectedGroups(newGroup: string, slides: number[], ref: LayoutRef[]) {
    // slides next to each other will be one group
    const groups: { slides: LayoutRef[]; groupData: GroupData }[] = []
    const parentIndexes = slides.map((index) => ref[index]?.parent?.layoutIndex ?? index)

    let previousParentIndex = -1
    ref.forEach((slideRef) => {
        let parentIndex = slideRef.parent?.layoutIndex ?? slideRef.layoutIndex
        if (!parentIndexes.includes(parentIndex)) return

        const parentIndexPos = parentIndexes.findIndex((a) => a === parentIndex)
        const selectedIndexWithinGroup = slides[parentIndexPos]

        let globalGroup = ""
        if (slideRef.layoutIndex >= selectedIndexWithinGroup) globalGroup = newGroup
        parentIndex = slideRef.layoutIndex >= selectedIndexWithinGroup ? selectedIndexWithinGroup : parentIndex

        if (parentIndex === previousParentIndex) groups[groups.length - 1].slides.push(slideRef)
        else {
            const groupData: GroupData = { globalGroup }
            if (newGroup === "none") groupData.group = "."
            groups.push({ slides: [slideRef], groupData })
        }

        previousParentIndex = parentIndex
    })

    return groups
}

function combineGroups(groups: { slides: LayoutRef[]; groupData: GroupData }[], selectedSlides: number[]) {
    let previousSlide: LayoutRef | null = null

    const newGroups: { slides: LayoutRef[]; groupData: GroupData }[] = []
    groups.forEach((group) => {
        const firstSlide = group.slides[0]
        const lastSlide = group.slides[group.slides.length - 1]

        const bothParents = firstSlide.type === "parent" && previousSlide?.type === "parent"
        const bothSelected = selectedSlides.includes(firstSlide.layoutIndex) && selectedSlides.includes(previousSlide?.layoutIndex ?? -1)
        if (previousSlide && firstSlide.layoutIndex === previousSlide.layoutIndex + 1 && (bothParents || bothSelected)) newGroups[newGroups.length - 1].slides.push(...group.slides)
        else newGroups.push(group)

        previousSlide = lastSlide
    })

    return newGroups
}

function updateChildren(groups: { slides: LayoutRef[]; groupData: GroupData }[]) {
    groups.forEach(updateGroup)

    function updateGroup({ slides, groupData }) {
        const newChildren = clone(slides)
            .slice(1)
            .map(({ id }) => id)
        const layoutRef = clone(slides)
        layoutRef[0].children = newChildren
        if (groupData) layoutRef[0] = { ...layoutRef[0], ...groupData }
    }

    return groups
}

function updateValues(groups: { slides: LayoutRef[]; groupData: GroupData }[], newData: { slides: { [key: string]: Slide }; layout: SlideData[] }) {
    const newParents: { id: string; data: SlideData; parent: string; pos: number }[] = []
    const layouts: (Layout & { layoutId: string })[] = _show().layouts("active").get(null, true)
    const activeLayout: string = _show().get("settings.activeLayout")

    // , group = ""
    groups.forEach(({ slides, groupData }) => {
        const firstSlideChildren = slides.filter((slide, i) => (i === 0 ? slides[0].id === slide.id : slides[0].children?.includes(slide.id)))
        const hasChanged = slides[0].clone || slides[0].type === "child" || firstSlideChildren.length !== slides.length

        slides.forEach((slide, i) => {
            const otherSlides = layouts.find((l) => checkIfSlideExistsMorePlaces(l, slide, i))
            const activeLayoutIndex = layouts.findIndex((a) => a.layoutId === activeLayout)
            const childData = layouts[activeLayoutIndex].slides?.find((a) => a.children?.[slide.id])?.children?.[slide.id] || {}

            let slideId = slide.id
            if (!newData.slides?.[slideId]) return

            const originalHasChanged = otherSlides && hasChanged
            if (originalHasChanged) cloneOtherSlides()

            // delete id, it shouldn't be there!
            delete newData.slides[slideId].id

            const isFirstSlide = i === 0
            if (isFirstSlide) {
                const oldChildNotInUse = slide.type === "child" && !otherSlides
                if (oldChildNotInUse) removeChild()

                setAsParent()
            } else {
                const wasParent = slide.type === "parent"
                if (wasParent) removeParent()

                setAsChild()
            }

            function cloneOtherSlides() {
                slideId = uid()
                newData = cloneSlide(newData, slide.id, slideId, i === 0)
                slides[i].id = slideId
                const end = true

                if (slide.type === "child") {
                    // TODO: this does not work with multiple layouts
                    newParents.push({ id: slideId, data: childData, parent: slide.parent!.id, pos: slide.parent!.index + (end ? 1 : 0) })
                    return
                }

                newData.layout[slide.index].id = slideId
            }

            function removeChild() {
                if (!slide.parent) return

                newData.slides[slide.parent.id].children?.splice(newData.slides[slide.parent.id].children!.indexOf(slideId), 1)
                const end = false
                newParents.push({ id: slideId, data: childData, parent: slide.parent.id, pos: slide.parent.index + (end ? 1 : 0) })
            }

            function removeParent() {
                newData.layout[slide.index].remove = true
            }

            function setAsParent() {
                // const newValues: { group: string; color: string; globalGroup?: string } = { group: groupData.group || "", color: groupData.color || "" }
                const newValues: GroupData = {}
                if (groupData.globalGroup) {
                    newValues.globalGroup = groupData.globalGroup
                    newValues.group = groupData.group || ""
                    newValues.color = ""

                    // remove locked if set to "None" (should not be able to select if locked anyway)
                    if (groupData.group === ".") delete newData.slides[slideId].locked
                }
                changeValues(newData.slides[slideId], newValues)
            }

            function setAsChild() {
                changeValues(newData.slides[slideId], { globalGroup: undefined, group: null, color: null }) // color: parent color
            }
        })
    })

    return { newParents, groups, newData }

    function checkIfSlideExistsMorePlaces(layout, slide, i) {
        const ref = _show().layouts([layout.layoutId]).ref()[0] || []
        return ref.find((lslide) => lslide.id === slide.id && (lslide.index !== slide.index || layout.layoutId !== activeLayout || (i === 0 && slide.type === "child")))
    }
}

// move

// layout is old and ref is new
export function changeLayout(layout: LayoutRef[], slides: { [key: string]: Slide }, ref: LayoutRef[], moved: LayoutRef[], index: number) {
    const newLayout: (SlideData & { id: string })[] = []

    // find parent
    if (moved[0]?.type !== "parent") {
        while (ref[index]?.type !== "parent" && index > 0) index--
    }

    ref = checkParentMove(ref, moved, index)
    if (!ref.length) return []
    // WIP dont know why these are the same
    layout = ref

    let parent: string = ref[0].id
    const newChildrenOrder: { [key: string]: string[] } = {}

    const allChanged: string[] = ref.filter((a, i) => a.layoutIndex !== i).map(({ id }) => id)

    const skip: number[] = []

    ref.forEach((slideRef, i) => {
        const alreadyChanged: boolean = slideRef.layoutIndex === i ? allChanged.includes(slideRef.id) : false
        // if (!alreadyChanged) alreadyChanged = checkChanged(slideRef)

        let isParent: boolean = slideRef.newType ? slideRef.newType === "parent" : slideRef.type === "parent"
        let changedButNotThis = slideRef.newType ? false : ref.find((a) => a.id === slideRef.id && a.layoutIndex !== slideRef.layoutIndex && !a.newType) || true
        const replacesParent = slideRef.newType ? false : ref.find((a) => (a.id === slideRef.id || a.parent?.id === slideRef.id) && a.replacesParent)
        if (!replacesParent) changedButNotThis = false

        if (changedButNotThis) {
            const changedSlide = ref.find((a) => a.id === slideRef.id && a.layoutIndex !== slideRef.layoutIndex && a.newType)
            if (changedSlide) isParent = changedSlide.newType === "parent"
        }

        // set current parent
        if (isParent) parent = slideRef.id
        // update slide children
        if (!changedButNotThis && !alreadyChanged) slides = changeParent(clone(slides), parent, slideRef)

        if (layout[i].data?.color) delete layout[i].data.color

        if (isParent) {
            // // remove old children
            // delete layout[i].data.children
            newLayout.push({ ...layout[i].data, id: slideRef.id })

            return
        }

        // set new child data
        const lastIndex: number = newLayout.length - 1
        // if (!newLayout[index]) newLayout[index] = {}
        if (!newLayout[lastIndex].children) newLayout[lastIndex].children = {}
        newLayout[lastIndex].children![slideRef.id] = layout[i].data

        if (skip.includes(slideRef.parent?.layoutIndex ?? -1)) return
        if (changedButNotThis || alreadyChanged) {
            // skip will allow children of the same parent, in other than the first group in layout to be reordered
            if (slideRef.parent) skip.push(slideRef.parent.layoutIndex)
            return
        }

        // update children order
        // let differentSlideButSameId = moved.find((a) => a.id === slideRef.id && a.layoutIndex !== slideRef.layoutIndex)

        if (!newChildrenOrder[parent]) newChildrenOrder[parent] = []
        newChildrenOrder[parent].push(slideRef.id)
    })

    // update children order
    Object.entries(newChildrenOrder).forEach(([id, children]) => {
        slides[id].children = removeDuplicates(children)

        // find and remove old children (this is already done but wont remove all always)
        Object.keys(slides).forEach((slideId) => {
            if (slideId === id || !slides[slideId]) return
            children.forEach((childId) => {
                if (slides[slideId].children?.length) {
                    const childIndex = slides[slideId].children!.indexOf(childId)
                    if (childIndex < 0) return

                    // remove if it includes child from another slide
                    slides[slideId].children!.splice(childIndex, 1)
                }
            })
        })
    })

    return { layout: newLayout, slides }
}

// sorry for the complicated code, this function will check if a parent slide is moved over one of it's own children slides,
// and then change itself to be a child and its own child to be a parent
function checkParentMove(ref: LayoutRef[], moved: LayoutRef[], index: number) {
    const dropSlide = ref.find((a) => a.layoutIndex === index)!
    if (!dropSlide || dropSlide.type !== "child") return ref

    const moveToIsChildOfMovedParent = moved.find((a) => dropSlide.parent?.id === a.id)
    if (!moveToIsChildOfMovedParent) return ref

    const oldParentId = dropSlide.parent?.id || ""
    const oldParentRef = ref.find((a) => a.id === oldParentId)
    if (oldParentRef === undefined) return ref

    if (oldParentRef.layoutIndex >= index) return ref

    // parent moved over child
    const selectedChildrenOfParent = moved.filter((a) => a.type === "child" && a.parent?.id === oldParentId).map(({ id }) => id)
    let newChildren = oldParentRef.children?.filter((id) => !selectedChildrenOfParent.includes(id)) || []

    if (!newChildren.length) return ref

    const newParentId = newChildren[0]
    const newParentRef = ref.find((a) => a.id === newParentId)
    if (newParentRef === undefined) return ref

    newChildren = newChildren.slice(1)
    // newChildren[0] = oldParentId

    const movedToPosId = ref.find((a) => a.layoutIndex === index + 1)?.id
    let movedToPosChildren = newChildren.findIndex((id) => id === movedToPosId) // + 1
    if (movedToPosChildren < 0) movedToPosChildren = newChildren.length
    newChildren = addToPos(newChildren, [oldParentId], movedToPosChildren)

    // remove new parent
    ref = ref.filter((a) => a.layoutIndex !== newParentRef.layoutIndex)

    // new parent shall become parent of new children, and old parent shall become a child!
    let newChildrenRef = newChildren.map((id) => {
        const childIndex = ref.findIndex((a) => a.id === id && (a.parent?.layoutIndex === oldParentRef.layoutIndex || a.layoutIndex === newParentRef.parent?.layoutIndex))

        const newRef = clone(ref[childIndex])
        ref.splice(childIndex, 1)

        if (id === oldParentId) newRef.newType = "child"

        return newRef
    })

    newParentRef.newType = "parent"
    newParentRef.replacesParent = true
    newChildrenRef = [newParentRef, ...newChildrenRef]

    ref = addToPos(ref, newChildrenRef, oldParentRef.layoutIndex)

    return ref
}

function changeParent(slides: { [key: string]: Slide }, parentId: string, slideRef: LayoutRef) {
    const isParent = slideRef.newType ? slideRef.newType === "parent" : slideRef.type === "parent"
    // remove old children
    if (slideRef.type === "child" && slideRef.parent?.id !== parentId) slides[slideRef.parent?.id || ""].children?.splice(slideRef.index, 1)
    if (!isParent) {
        // // remove children
        // if (slideRef.type === "parent") delete slides[slideRef.id].children

        // previously a parent
        if (slideRef.type === "parent") {
            delete slides[slideRef.id].children
            delete slides[slideRef.id].globalGroup
            slides[slideRef.id].group = null
            slides[slideRef.id].color = null
        }

        if (slideRef.id !== parentId && slideRef.parent?.id !== parentId) {
            // add new children
            if (!slides[parentId].children) slides[parentId].children = []
            slides[parentId].children!.push(slideRef.id)
        }
    }

    // remove children array if nothing left
    if (slides[parentId]?.children && !slides[parentId].children!.length) delete slides[parentId].children

    // the label defines if a slide is a child or not
    if (slideRef.type === "child" && slideRef.newType === "parent") {
        slides[slideRef.id].group = slides[slideRef.parent?.id || ""].group || ""
        if (slides[slideRef.parent?.id || ""].globalGroup) slides[slideRef.id].globalGroup = slides[slideRef.parent!.id].globalGroup
    } else if (slideRef.newType === "child") slides[slideRef.id].group = null

    return slides
}

/// //

export function removeItemValues(items: Item[]) {
    return items.map((item) => {
        if (!item.lines?.[0]) return item

        item.lines = [item.lines[0]]
        item.lines[0].text = [{ style: item.lines[0].text[0]?.style || "", value: "" }]

        delete item.lines[0].chords

        return item
    })
}

// merge duplicates
// const similarityNum: number = 0.95
// export function mergeDuplicateSlides({ slides, layout }) {
//     let newSlides = {}
//     let convertedText = {}
//     let changedIds = {}

//     let parentSlides = keysToID(slides).filter((a) => a.group !== null)
//     parentSlides.forEach((slide) => {
//         let fullSlideText: string = getSlideText(slide)
//         slide.children?.forEach((childId) => {
//             let childSlide = slides[childId]
//             fullSlideText += getSlideText(childSlide)
//         })

//         let match: false | string = false
//         Object.keys(convertedText).forEach((storedSlideId) => {
//             if (match) return

//             let difference = similarity(fullSlideText, convertedText[storedSlideId])
//             if (difference > similarityNum) {
//                 match = storedSlideId
//             }
//         })

//         if (match) {
//             changedIds[slide.id] = match
//         } else {
//             let slideId = slide.id
//             if (fullSlideText.length > 5) convertedText[slideId] = fullSlideText

//             delete slide.id
//             newSlides[slideId] = slide

//             // add children
//             slide.children?.forEach((childId) => {
//                 let childSlide = slides[childId]
//                 newSlides[childId] = childSlide
//             })
//         }
//     })

//     // convert layout
//     layout.forEach((layoutSlide, i) => {
//         if (changedIds[layoutSlide.id]) {
//             layout[i].id = changedIds[layoutSlide.id]

//             // move children layout data
//             if (layout[i].children) {
//                 let oldChildren = slides[layoutSlide.id]?.children || []
//                 let replacedChildren = slides[changedIds[layoutSlide.id]].children || []
//                 let newChildren = {}
//                 oldChildren.forEach((childId, j) => {
//                     let layoutData = layout[i].children[childId]
//                     if (!layoutData) return

//                     let newChildId = replacedChildren[j]
//                     newChildren[newChildId] = layoutData
//                 })

//                 layout[i].children = newChildren
//             }
//         }
//     })

//     return { slides: newSlides, layout }
// }

// split in half
// WIP similar to Editbox.svelte
export function splitItemInTwo(slideRef: LayoutRef, itemIndex: number | number[], sel: { start?: number; end?: number }[] = [], cutIndex = -1) {
    const itemIndexes = Array.isArray(itemIndex) ? itemIndex : [itemIndex]
    if (!itemIndexes.length) return

    // create new slide
    const newSlide = clone(_show().slides([slideRef.id]).get()[0])
    const slides = clone(_show().get("slides"))

    for (const idx of itemIndexes) {
        if (!newSlide.items?.[idx]) continue
        let lines: Line[] = clone(_show().slides([slideRef.id]).items([idx]).get("lines")[0]?.[0] || [])
        lines = lines.filter((a) => a.text?.[0]?.value?.length)

        // if only one line (like scriptures, split by text)
        if (cutIndex === -1 && lines.length === 1 && lines[0]?.text?.length > 1) {
            const newLines: Line[] = []
            let centerTextIndex = Math.ceil(lines[0]?.text?.length / 2)
            if (lines[0]?.text?.[centerTextIndex - 1]?.customType) centerTextIndex++
            newLines.push({ ...lines[0], text: lines[0]?.text.slice(0, centerTextIndex) || [] })
            if (centerTextIndex < lines[0]?.text?.length) newLines.push({ ...lines[0], text: lines[0].text.slice(centerTextIndex) })
            lines = newLines
        }

        // split text content directly in half
        if (cutIndex === -1 && lines.length === 1 && lines[0]?.text?.[0]?.value?.length) {
            // verse number style
            const custom = lines[0].text[0].customType ? lines[0].text.shift() : null

            const text = getItemText({ lines } as Item)
            const [firstHalf, secondHalf] = splitTextContentInHalf(text)
            const newLines: Line[] = []
            // try getting second text first (if customType is first)
            const styling = lines[0].text[1] || lines[0].text[0]
            newLines.push({ ...lines[0], text: [...(custom ? [custom] : []), { ...styling, value: firstHalf }] })
            newLines.push({ ...lines[0], text: [{ ...styling, value: secondHalf }] })

            lines = newLines
        }

        if (lines.length <= 1) continue

        let itemSel = sel
        if (cutIndex > -1) {
            itemSel = []
            itemSel[cutIndex] = { start: 0 }
        } else if (!itemSel.length) {
            // auto find center line
            // round up to 5 = 3+2
            const centerLineIndex = Math.ceil(lines.length / 2)
            itemSel = []
            itemSel[centerLineIndex] = { start: 0 }
        }

        let firstLines: Line[] = []
        let secondLines: Line[] = []

        let currentIndex = 0
        let textPos = 0
        let start = -1

        // split lines in two
        lines.forEach((line, i) => {
            if (start > -1 && currentIndex >= start) secondLines.push({ align: line.align, text: [] })
            else firstLines.push({ align: line.align, text: [] })

            textPos = 0
            line.text?.forEach(splitLines)

            if (!firstLines.at(-1)?.text.length) firstLines.pop()

            function splitLines(text) {
                const value = text.value || ""

                currentIndex += value.length
                if (itemSel[i]?.start !== undefined) start = itemSel[i].start!

                if (start < 0 || currentIndex < start) {
                    if (!firstLines.length) firstLines.push({ align: line.align, text: [] })
                    firstLines[firstLines.length - 1].text.push(text)
                    textPos += value.length
                    return
                }

                if (!secondLines.length) secondLines.push({ align: line.align, text: [] })
                const pos = (itemSel[i]?.start || 0) - textPos

                if (pos > 0) {
                    if (!firstLines.length) firstLines.push({ align: line.align, text: [] })
                    firstLines[firstLines.length - 1].text.push({
                        ...text,
                        style: text.style,
                        value: value.slice(0, pos)
                    })
                }
                secondLines[secondLines.length - 1].text.push({
                    ...text,
                    style: text.style,
                    value: value.slice(0, value.length)
                })

                textPos += value.length
            }
        })

        const defaultLine = [
            {
                align: lines[0]?.align || "",
                text: [{ style: (lines[0].text[1] || lines[0].text[0])?.style || "", value: "" }]
            }
        ]
        if (!firstLines.length || !firstLines[0].text.length) firstLines = defaultLine
        if (!secondLines.length) secondLines = defaultLine

        // add chords
        const chordLines = clone(lines.map((a) => a.chords || []))
        ;[...firstLines, ...secondLines].forEach((line) => {
            const oldLineChords = chordLines.shift()
            if (oldLineChords?.length) line.chords = oldLineChords
        })

        newSlide.items[idx].lines = secondLines
        delete newSlide.items[idx].autoFontSize
        slides[slideRef.id].items[idx].lines = firstLines
        delete slides[slideRef.id].items[idx].autoFontSize
    }

    delete newSlide.id
    delete newSlide.globalGroup
    newSlide.group = null
    newSlide.color = null

    // add new slide
    const slideId = uid()
    slides[slideId] = newSlide

    // update scripture dynamic values
    const split = splitCustomDynamicValues(slides[slideRef.id].customDynamicValues, slides[slideRef.id].items, newSlide.items)
    if (split) {
        slides[slideRef.id].customDynamicValues = split.firstDV
        slides[slideId].customDynamicValues = split.secondDV
    }

    // set child
    const parentId = slideRef.type === "child" ? slideRef.parent!.id : slideRef.id
    let children = _show().slides([parentId]).get("children")[0] || []
    const slideIndex = slideRef.type === "child" ? slideRef.index + 1 : 0
    children = addToPos(children, [slideId], slideIndex)
    slides[parentId].children = children

    const showId = get(activeShow)?.id || ""
    copySlideLayoutProperties(showId, slideRef, slideId)

    history({ id: "UPDATE", newData: { key: "slides", data: clone(slides) }, oldData: { id: showId }, location: { page: "show", id: "show_key", override: "show_slides_" + showId } })

    refreshEditSlide.set(true)
}

export function copySlideLayoutProperties(showId: string, slideRef: LayoutRef, newSlideId: string) {
    if (!slideRef?.data?.transition && !slideRef?.data?.mediaTransition && !slideRef?.data?.bindings) return
    showsCache.update((a) => {
        if (!a[showId]) return a
        const activeLayout = a[showId].settings?.activeLayout
        const parentLayoutIndex = slideRef.type === "child" ? slideRef.parent!.index : slideRef.index
        const layoutSlide = a[showId].layouts?.[activeLayout]?.slides?.[parentLayoutIndex]
        if (layoutSlide) {
            if (!layoutSlide.children) layoutSlide.children = {}
            if (!layoutSlide.children[newSlideId]) layoutSlide.children[newSlideId] = {}

            // only chosen values
            if (slideRef.data.transition) layoutSlide.children[newSlideId].transition = clone(slideRef.data.transition)
            if (slideRef.data.mediaTransition) layoutSlide.children[newSlideId].mediaTransition = clone(slideRef.data.mediaTransition)
            if (slideRef.data.bindings) layoutSlide.children[newSlideId].bindings = clone(slideRef.data.bindings)
        }
        return a
    })
}

export function splitCustomDynamicValues(originalDV: any, firstItems?: Item[], secondItems?: Item[]): { firstDV: any; secondDV: any } | null {
    if (!originalDV) return null
    const firstDV = clone(originalDV)
    const secondDV = clone(originalDV)

    if (firstItems?.length || secondItems?.length) {
        const extractVerses = (items: Item[] = [], isFirst: boolean) => {
            const result: Record<string, [string, string][]> = {}
            items.forEach((item, itemIdx) => {
                const key = itemIdx === 0 ? "scripture_text" : `scripture${itemIdx + 1}_text`
                let verseNum = isFirst ? originalDV[key]?.[0]?.[0] || "0" : "0"
                let currentText = ""
                const verses: [string, string][] = []

                item.lines?.forEach((line) => {
                    line.text?.forEach((t) => {
                        if (t.customType?.includes("disableTemplate")) {
                            if (currentText.trim()) verses.push([verseNum, currentText.trim()])
                            verseNum = (t.value || "").trim() || "0"
                            currentText = ""
                        } else if (t.value) {
                            currentText += t.value
                        }
                    })
                })
                if (currentText.trim()) verses.push([verseNum, currentText.trim()])
                if (verses.length) result[key] = verses
            })
            if (result.scripture_text) result.scripture1_text = result.scripture_text
            return result
        }

        const firstVerses = extractVerses(firstItems, true)
        const secondVerses = extractVerses(secondItems, false)

        Object.keys(originalDV).forEach((key) => {
            if (Array.isArray(originalDV[key])) {
                if (firstVerses[key]) firstDV[key] = firstVerses[key]
                if (secondVerses[key]) secondDV[key] = secondVerses[key]
            }
        })

        firstDV.scripture_reference_last = ""
        secondDV.scripture_reference_last = originalDV.scripture_reference_last || ""
        return { firstDV, secondDV }
    }

    Object.keys(originalDV).forEach((key) => {
        const val = originalDV[key]
        if (Array.isArray(val)) {
            const center = Math.ceil(val.length / 2)
            firstDV[key] = val.slice(0, center)
            secondDV[key] = val.slice(center)
        }
    })
    return { firstDV, secondDV }
}

export function splitTextContentInHalf(text: string) {
    const center = Math.floor(text.length / 2)
    const splitIndex = findBestBreak(text, center, center / 2)

    if (splitIndex === -1) return [text]
    return [text.slice(0, splitIndex).trim(), text.slice(splitIndex).trim()]
}

export function mergeSlides(indexes: { index: number }[]) {
    const layoutRef = getLayoutRef()

    // merge in slide order, instead of selection order
    indexes.sort((a, b) => a.index - b.index)

    const allMergedSlideIds: string[] = []
    const firstSlideIndex = indexes[0].index
    const firstSlideId: string = layoutRef[firstSlideIndex]?.id
    const newSlide: Slide = clone(_show().slides([firstSlideId]).get()[0])
    const previousTextboxes = newSlide.items.filter((a) => (a.type || "text") === "text").map((a) => clone(a))

    if (newSlide.group === null) {
        newSlide.group = ""
        newSlide.globalGroup = "verse"
    }
    newSlide.items = []
    const pushedItems: string[] = []
    const newLines: Line[][] = []
    const sameTextboxCount =
        new Set(
            indexes.map(({ index }) => {
                const slide: Slide = _show().slides([layoutRef[index]?.id]).get()?.[0]
                return (slide?.items || []).filter((a) => (a.type || "text") === "text").length
            })
        ).size === 1

    indexes.forEach(({ index }) => {
        const ref = layoutRef[index]
        if (!ref || allMergedSlideIds.includes(ref.id)) return
        allMergedSlideIds.push(ref.id)

        const currentSlide: Slide = _show().slides([ref.id]).get()[0]
        let textItemIndex = 0
        currentSlide.items.forEach((item) => {
            if ((item.type || "text") === "text") {
                const textboxIndex = sameTextboxCount ? textItemIndex : 0
                if (!newLines[textboxIndex]) newLines[textboxIndex] = []
                newLines[textboxIndex].push(...(item.lines || []))
                textItemIndex++
            } else {
                const uniqueItem = JSON.stringify(item)
                if (pushedItems.includes(uniqueItem)) return

                newSlide.items.push(item)
                pushedItems.push(uniqueItem)
            }
        })
    })

    // add textbox
    newSlide.items = [...getTextItems(), ...newSlide.items]
    function getTextItems() {
        return newLines.map((lines, i) => {
            const item: Item = previousTextboxes[i] || { type: "text", style: "" }
            item.lines = lines
            delete item.autoFontSize
            return item
        })
    }

    const newShow: Show = clone(_show().get())
    const activeLayoutId = newShow.settings.activeLayout
    let layoutIndex = layoutRef[firstSlideIndex].index

    // add to layout if child
    if (layoutRef[firstSlideIndex].parent) {
        const slides = newShow.layouts[activeLayoutId].slides
        const parentIndex = layoutRef[firstSlideIndex].parent?.index ?? -1
        layoutIndex = parentIndex + 1
        newShow.layouts[activeLayoutId].slides = [...slides.slice(0, layoutIndex), { id: firstSlideId }, ...slides.slice(layoutIndex)]
    }

    // delete parents child refs
    const firstLayoutIndex = layoutRef[firstSlideIndex].parent?.index ?? layoutRef[firstSlideIndex].index
    indexes.forEach(({ index }) => {
        const ref = layoutRef[index]
        if (!ref.parent) {
            if (firstLayoutIndex > ref.index) layoutIndex--
            return
        }

        const children = newShow.slides[ref.parent.id]?.children || []
        const childIndex = children.indexOf(ref.id)
        if (childIndex < 0) return

        children.splice(childIndex, 1)
        newShow.slides[ref.parent.id].children = children
    })

    // delete layout slides (except for first one)
    const activeLayoutIndex = Object.keys(newShow.layouts).findIndex((id) => id === activeLayoutId)
    Object.values(newShow.layouts).forEach((layout, currentIndex) => {
        layout.slides = layout.slides.filter((a, i) => {
            if (activeLayoutIndex === currentIndex && i === layoutIndex) return true
            return !allMergedSlideIds.includes(a.id)
        })
    })

    // delete slides
    allMergedSlideIds.forEach((id) => {
        // only delete if no children or they are selected!
        const children = newShow.slides[id]?.children || []
        // return if at least one children is not selected
        if (children.find((childId) => !allMergedSlideIds.includes(childId))) {
            if (id === firstSlideId) {
                newShow.layouts[activeLayoutId].slides.push({ id: firstSlideId })
                layoutIndex = newShow.layouts[activeLayoutId].slides.length - 1
                // remove extra children
                delete newSlide.children
            }
            return
        }

        delete newShow.slides[id]
    })

    // add new slide
    delete newSlide.id // delete old id if it's there
    const newSlideId = uid()
    newShow.slides[newSlideId] = newSlide
    if (!newShow.layouts[newShow.settings.activeLayout].slides[layoutIndex]) return // something went wrong!
    newShow.layouts[newShow.settings.activeLayout].slides[layoutIndex].id = newSlideId

    history({ id: "UPDATE", newData: { data: newShow }, oldData: { id: get(activeShow)?.id }, location: { page: "show", id: "show_key" } }) // , override: "merge_slides"
}

export function mergeTextboxes(customSlideIndex = -1) {
    const editSlideIndex: number = customSlideIndex < 0 ? (get(activeEdit).slide ?? -1) : customSlideIndex
    if (editSlideIndex < 0) return

    const slideRef = getLayoutRef()[editSlideIndex] || {}
    const slide: Slide = clone(
        _show()
            .slides([slideRef.id || ""])
            .get()[0]
    )
    if (!slide) return

    let selected = get(activeEdit).items
    if (!selected.length) selected = slide.items.map((_, i) => i)
    const selectedItems = slide.items.filter((a, i) => selected.includes(i) && (a.type || "text") === "text")
    if (selectedItems.length < 2) return

    // add all lines into one
    const newLines: Line[] = []
    selectedItems.forEach((item) => {
        newLines.push(...(item.lines || []))
    })

    // create new textbox
    const newTextbox: Item = clone(selectedItems[0])
    newTextbox.lines = newLines
    delete newTextbox.autoFontSize

    // set new item & remove old ones
    slide.items[selected.shift()!] = newTextbox
    selected.forEach((i) => {
        slide.items.splice(i, 1)
    })

    // update
    history({ id: "UPDATE", newData: { data: slide, key: "slides", keys: [slideRef.id] }, oldData: { id: get(activeShow)?.id }, location: { page: "edit", id: "show_key" } })
}

export function removeTagsAndContent(input) {
    const regex = /<[^>]*>[^<]*<\/[^>]*>/g
    return input.replace(regex, "")
}

// BREAK LONG LINES

export function breakLongLines(slides: { [key: string]: Slide }, breakPoint: number) {
    if (!slides || !Number(breakPoint)) return slides

    Object.values(slides).forEach((slide) => {
        slide.items.forEach((item) => {
            let freezeStop = 0
            do {
                const newLines: Line[] = []
                item.lines?.forEach((line) => {
                    // merge all text styles into one, if multiple!
                    const lineText = line.text?.[0]
                    if (!lineText) {
                        newLines.push(line)
                        return
                    }

                    const fullLineText = getLineText(line)
                    const words = fullLineText.split(" ").filter((w) => w !== "")
                    if (words.length > Number(breakPoint)) {
                        const center = Math.floor(fullLineText.length / 2)
                        const res = findBestBreak(fullLineText, center, center / 2)
                        const pivot = res > -1 ? res : center

                        const firstPart = fullLineText.slice(0, pivot).trim()
                        const secondPart = fullLineText.slice(pivot).trim()
                        const firstLine = { ...clone(line), text: [{ ...clone(lineText), value: firstPart }] }
                        const secondLine = { ...clone(line), text: [{ ...clone(lineText), value: secondPart }] }

                        newLines.push(firstLine)
                        newLines.push(secondLine)
                        return
                    }

                    newLines.push(line)
                })

                item.lines = newLines
                freezeStop++
            } while (
                item.lines?.find(
                    (a) =>
                        getLineText(a)
                            .split(" ")
                            .filter((w) => w !== "").length > breakPoint
                ) &&
                freezeStop < 500
            )
        })
    })

    return slides
}

// SPLIT AT PUNCTUATION

const CJK_PUNC = ["，", "。", "；", "：", "！", "？", "、"]
const CJK_START = ["「", "『", "（", "《", "〈", "【", "〔", "“", "‘"]
const CJK_END = ["」", "』", "）", "》", "〉", "】", "〕", "”", "’"]
const WRAP_CHARS = [...CJK_START, ...CJK_END, '"', "'", "(", ")", "[", "]", "{", "}"]
const PUNC_REGEX = new RegExp(`[.,;:!?${CJK_PUNC.join("")}]`)

export function findBestBreak(text: string, target: number, range: number) {
    let best = -1
    let bestDist = Infinity

    const start = Math.floor(Math.max(0, target - range))
    const end = Math.floor(Math.min(text.length, target + range))

    for (let i = start; i < end; i++) {
        const char = text[i]
        const isPunc = PUNC_REGEX.test(char)
        const isSpace = char === " "
        if (!isPunc && !isSpace) continue

        const dist = Math.abs(i - target)
        const score = dist + (isPunc ? 0 : text.length)

        if (score < bestDist) {
            let pos = i + (isPunc ? 1 : 0)
            if (isPunc) while (pos < text.length && (WRAP_CHARS.includes(text[pos]) || PUNC_REGEX.test(text[pos]))) pos++

            if (pos > 0 && pos < text.length) {
                // Ensure the second half isn't just punctuation
                const remaining = text.slice(pos)
                const hasContent = [...remaining].some((c) => !/\s/.test(c) && !PUNC_REGEX.test(c) && !WRAP_CHARS.includes(c))

                if (hasContent) {
                    bestDist = score
                    best = pos
                }
            }
        }
    }
    return best
}

export function formatTextLines(lines: Line[], skipVirtualBreaks = false) {
    lines = clone(lines || [])

    const replaceWith = skipVirtualBreaks ? "" : "<br>"
    lines.forEach((line) => {
        if (!Array.isArray(line?.text)) return

        // check that text has Capitalize value and virtual breaks are not skipped
        const capitalizeLine = !skipVirtualBreaks && line.text.some((t) => /text-transform:\s*capitalize-line/i.test(t?.style || ""))

        line.text.forEach((text) => {
            if (typeof text !== "object" || text === null) return
            if (!text.value) text.value = ""

            text.value = replaceVirtualBreaks(text.value, replaceWith)
            text.value = replaceShortHyphens(text.value)

            // capitalize first letter in line that is split by <br> (or [_VB])
            if (capitalizeLine) text.value = text.value.replace(/<br>(\s*)(\p{L})/gu, (_m, ws, ch) => `<br>${ws}${ch.toLocaleUpperCase()}`)
        })
    })

    return lines
}

export const VIRTUAL_BREAK_CHAR = "[_VB]"
export function replaceVirtualBreaks(line: string, replaceWith = "<br>") {
    // replace & remove spaces
    return line.replaceAll(VIRTUAL_BREAK_CHAR, replaceWith).replace(/\s*<br>\s*/g, "<br>")
}

// replaces hyphens with 1-3 letter prefixes/suffixes with non-breaking hyphens
// ignores punctuation, numbers, and standalone hyphens
const HYPHENATED_WORD_REGEX = /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)+/gu
function replaceShortHyphens(text: string) {
    if (!text?.includes("-")) return text

    return text.replace(HYPHENATED_WORD_REGEX, (word) => {
        if (/\d/.test(word)) return word
        const parts = word.split("-")
        return parts.map((part, i) => (i && (parts[i - 1].length <= 3 || part.length <= 3) ? "\u2011" : i ? "-" : "") + part).join("")
    })
}
