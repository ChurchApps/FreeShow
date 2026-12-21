import { get } from "svelte/store"
import type { History, HistoryNew, HistoryTypes } from "../../../types/History"
import { activeEdit, activePage, activeProject, activeShow, contextActive, historyCacheCount, isDev, outputs, projects, refreshEditSlide, refreshTextBoxes, undoHistory } from "../../stores"
import { isTypingTarget } from "../../utils/shortcutsHelper"
import { redoHistory } from "./../../stores"
import { areObjectsEqual, clone } from "./array"
import { historyActions } from "./historyActions"
import { createStore, createStoreHistory, deleteStore, deleteStoreHistory, updateStore, updateStoreHistory } from "./historyStores"
import { deselect } from "./select"
import { loadShows } from "./setShow"
import { removeTemplatesFromShow } from "./show"
import { _show } from "./shows"

// override previous history
const override = ["textAlign", "textStyle", "deleteItem", "setItems", "setStyle", "slideStyle", "STAGE"]

export function historyAwait(s: string[], obj: History) {
    loadShows(s)
        .then(() => {
            history(obj)
        })
        .catch((e) => {
            console.error(e)
        })
}

function isNoDataChange(obj: History) {
    if (obj.id === "UPDATE") {
        const data = obj.newData || {}
        // deleting/creating entries only carry one of the values
        if (data.previousData === undefined || data.data === undefined) return false
        if (typeof data.previousData !== "object" || data.previousData === null || typeof data.data !== "object" || data.data === null) return data.previousData === data.data
        return areObjectsEqual(data.previousData, data.data)
    }

    if (!obj.oldData || !obj.newData || typeof obj.oldData !== "object" || typeof obj.newData !== "object") return false
    return areObjectsEqual(obj.oldData, obj.newData)
}

export function history(obj: History, shouldUndo: null | boolean = null) {
    // let page: HistoryPages = obj.location?.page || "shows"
    if (!obj.location) obj.location = { page: get(activePage) as any }
    if (!obj.oldData) obj.oldData = null
    if (!obj.newData) obj.newData = null

    if (shouldUndo === null) obj.time = new Date().getTime()

    let showID: string | undefined
    if (obj.location?.show?.id) showID = obj.location.show.id
    let old: any = null
    const temp: any = {}

    if (historyActions({})[obj.id]) {
        historyActions({ obj, undo: shouldUndo })[obj.id]()
    } else {
        switch (obj.id) {
            // EDIT
            // style
            case "deleteItem":
                if (shouldUndo) _show(showID).slides([obj.location.slide!]).items(obj.location.items).add(obj.newData.items)
                else old = { items: _show(showID).slides([obj.location.slide!]).items(obj.location.items).remove() }
                _show(showID).set({ key: "timestamps.modified", value: new Date().getTime() })
                break
            // set items
            case "textStyle":
            case "textAlign":
                old = {
                    style: _show(showID)
                        .slides([obj.location.slide!])
                        .items(obj.location.items)
                        .lines(obj.location.lines! || [])
                        .set(obj.newData.style)
                }
                // CSS text style
                // if (obj.newData?.style?.key === "text-style" && old.style.values?.[0]?.[0]) old.style.values = old.style.values[0]

                // remove templates because slide has manual updates
                if (!shouldUndo) removeTemplatesFromShow(showID || "", obj.location.slide)
                break
            case "setItems":
            case "setStyle":
                old = {
                    style: _show(showID)
                        .slides([obj.location?.slide || ""])
                        .items(obj.location.items)
                        .set(obj.newData.style)
                }

                // remove templates because slide has manual updates
                if (!shouldUndo) removeTemplatesFromShow(showID || "", obj.location?.slide)
                break
            case "slideStyle":
                old = {
                    style: _show(showID)
                        .slides([obj.location?.slide || ""])
                        .set({ key: "settings", value: obj.newData.style })
                }
                break
            case "slide":
                const prevLayoutRef = _show(showID).layouts([obj.location.layout!]).ref()[0] || []
                old = {
                    slides: _show(showID).set({ key: "slides", value: obj.newData.slides }),
                    layout: _show(showID).layouts([obj.location.layout!]).set({ key: "slides", value: obj.newData.layout })[0]?.value,
                    media: _show(showID).set({ key: "media", value: obj.newData.media || _show(showID).get("media") || {} })
                }
                const newLayoutRef = _show(showID).layouts([obj.location.layout!]).ref()[0] || []
                updateOutputSlideIndexes(showID, obj.location.layout!, prevLayoutRef, newLayoutRef)
                break

            // show
            case "showMedia":
                let bgid: null | string = null
                if (obj.newData?.id)
                    _show(showID)
                        .media()
                        .get()
                        .forEach((media) => {
                            if (media.id === obj.newData.id) bgid = media.key
                        })

                if (shouldUndo) {
                    if (bgid) _show(showID).media([bgid]).remove()
                    _show(showID)
                        .layouts([obj.location.layout!])
                        .slides([[obj.location.layoutSlide!]])
                        .remove("background")
                } else {
                    const layoutRefSlide = _show(showID).layouts([obj.location.layout!]).ref()[0]?.[obj.location.layoutSlide!]
                    if (layoutRefSlide) {
                        // look for existing media
                        const existing = _show(showID)
                            .media()
                            .get()
                            .find((a) => a.path === obj.newData.path)
                        if (existing) bgid = existing.key
                        if (!bgid) bgid = _show(showID).media().add(obj.newData)

                        // let layoutSlide = _show(showIDs).layouts([obj.location!.layout!]).slides([ref.index]).get()[0]
                        if (layoutRefSlide.type === "parent") _show(showID).layouts([obj.location.layout!]).slides([layoutRefSlide.index]).set({ key: "background", value: bgid })
                        else _show(showID).layouts([obj.location.layout!]).slides([layoutRefSlide.parent?.index]).children([layoutRefSlide.id]).set({ key: "background", value: bgid })
                    }
                }
                break
            case "showAudio":
                // get existing show media id
                let audioId: null | string = null
                if (!obj.newData) return

                if (obj.newData.path) {
                    _show(showID)
                        .media()
                        .get()
                        .forEach((media) => {
                            if (media.path === obj.newData.path) audioId = media.key
                        })
                }

                // layout audio
                const ref = _show(showID).layouts([obj.location.layout!]).ref()[0]?.[obj.location.layoutSlide!]
                const audio = ref?.data?.audio || []
                if (!ref) return

                if (shouldUndo) {
                    _show(showID).media([obj.newData.path]).remove()
                    if (audioId) {
                        audio.splice(audioId, 1)
                        _show(showID)
                            .layouts([obj.location.layout!])
                            .slides([[obj.location.layoutSlide!]])
                            .set({ key: "audio", value: audio })
                    }
                } else {
                    if (!audioId) audioId = _show(showID).media().add(obj.newData)

                    if (!audio.includes(audioId)) {
                        audio.push(audioId)

                        if (ref.type === "parent") _show(showID).layouts([obj.location.layout!]).slides([ref.index]).set({ key: "audio", value: audio })
                        else _show(showID).layouts([obj.location.layout!]).slides([ref.parent?.index]).children([ref.id]).set({ key: "audio", value: audio })
                    }
                }
                break

            default:
                console.info("Missing history:", obj)
                break
        }
    }

    if (temp.obj) obj = temp.obj

    // set old
    if (old && !shouldUndo && !obj.oldData) obj.oldData = old

    if (obj.save === false) return
    // don't create a history entry (or clear the redo stack) if nothing changed
    if (shouldUndo === null && isNoDataChange(obj)) return
    if (shouldUndo === null) redoHistory.set([])

    // if (obj.id !== "SAVE") {
    // TODO: go to location
    if (obj.location!.page === "drawer") {
        // TODO: open drawer
    } else if (obj.location!.page !== "none") {
        // this makes more sense
        if ((get(activePage) === "show" || get(activePage) === "edit") && (obj.location!.page === "show" || obj.location!.page === "edit")) {
            // dont do anything
        } else activePage.set(obj.location!.page)
    }

    // }

    if (shouldUndo) {
        redoHistory.update((rh) => {
            rh.push(obj)

            // delete oldest if more than set value
            // rh = rh.slice(-get(historyCacheCount))

            return rh
        })
    } else {
        undoHistory.update((uh: any) => {
            const lastEntry = uh[uh.length - 1]
            // only coalesce entries changing the same key, otherwise the other key's change would be lost on undo
            const sameKeys = lastEntry?.newData?.style?.key === obj.newData?.style?.key && lastEntry?.newData?.key === obj.newData?.key && lastEntry?.newData?.subkey === obj.newData?.subkey
            // if id and location is equal push new data to previous stored
            // not: project | newProject | newFolder | addShowToProject | slide
            if (shouldUndo === null && sameKeys && (override.includes(obj.id) || obj.location?.override) && lastEntry?.id === obj.id && JSON.stringify(Object.values(lastEntry?.location || {})) === JSON.stringify(Object.values(obj.location || {}))) {
                // override, but keep previousData!!!
                const newestData = obj.newData
                if (newestData?.previousData) newestData.previousData = lastEntry.newData.previousData
                lastEntry.newData = newestData
                lastEntry.time = Date.now()
            } else {
                // add to start if redo
                // if (undo === false) uh = [obj, ...uh]
                // else uh.push(obj)
                uh.push(obj)
            }

            // delete oldest if more than set value
            uh = uh.slice(-get(historyCacheCount))

            return uh
        })
    }

    // restore correct opened project item when undoing (currently directed at undoing a Placeholder replacement)
    if (obj.id === "UPDATE" && obj.location?.page === "show" && (obj.newData?.key === "shows" || obj.oldData?.key === "shows")) {
        const projectId = obj.oldData?.id || obj.newData?.id || get(activeProject)
        if (projectId && get(activeProject) === projectId) {
            const showIndex = get(activeShow)?.index
            const item = get(projects)[projectId]?.shows?.[showIndex ?? -1]
            if (showIndex !== undefined && showIndex !== null && item?.type === "show_placeholder") {
                activeShow.set({ id: item.id, type: "show_placeholder", index: showIndex })
            }
        }
    }

    // deselect selected
    // not when in edit mode, changing slide layouts/items (changing multiple selected slides OR changing slide transition), or when context menu is active
    if (obj.location?.page !== "edit" && obj.id !== "SHOW_LAYOUT" && obj.id !== "setItems" && !get(contextActive)) {
        deselect()
    }

    if (!get(isDev)) return

    console.info("UNDO: ", [...get(undoHistory)])
    console.info("REDO: ", [...get(redoHistory)])
}

export function historyNew(type: HistoryTypes, value: any) {
    if (type === "store_create") {
        createStoreHistory(value.id, value.value, value.key)
    } else if (type === "store_update") {
        // @ts-ignore
        updateStoreHistory(value.id, value.key, value.value)
    } else if (type === "store_delete") {
        deleteStoreHistory(value.id, value.key)
    } else {
        console.error("Invalid history type")
        return
    }

    const historyValue: HistoryNew = { version: 1, time: Date.now(), type, value }
    undoHistory.update((a) => {
        a.push(historyValue)
        return a.slice(-get(historyCacheCount))
    })
}

// text typed in a show slide is stored in the app history
function isSlideText(elem: Element | null) {
    if (!elem?.matches(".editItem .edit[data-textbox]")) return false
    return !["overlay", "template"].includes(get(activeEdit).type || "")
}

// all other text (input fields, overlays, templates, stage) only has the browser history
function runInTextField(command: "undo" | "redo") {
    const elem = document.activeElement
    if (!isTypingTarget(elem) || isSlideText(elem)) return false

    // no more text changes, but the item itself might have been changed
    if ((elem as HTMLElement).isContentEditable && !document.queryCommandEnabled(command)) return false

    document.execCommand(command)
    return true
}

// the editor does not update by itself when the text is changed by something else
function refreshEditor(historyId: string) {
    const isTextChange = historyId === "SHOW_ITEMS"
    if (isTextChange) refreshTextBoxes.update((count) => count + 1)

    // keep focus & caret when undoing while typing
    if (isTextChange && isSlideText(document.activeElement)) return
    if (get(activePage) === "edit") refreshEditSlide.set(true)
}

export const undo = () => {
    if (runInTextField("undo")) return
    if (!get(undoHistory).length) return

    let lastUndo: any
    undoHistory.update((uh) => {
        lastUndo = uh.pop()!
        return uh
    })

    if (lastUndo.version === 1) {
        if (lastUndo.type === "store_create") {
            deleteStore(lastUndo.value.id, lastUndo.value.key, false)
        } else if (lastUndo.type === "store_update") {
            // @ts-ignore
            updateStore(lastUndo.value.id, lastUndo.value.key, lastUndo.value.oldValue, false)
        } else if (lastUndo.type === "store_delete") {
            createStore(lastUndo.value.id, lastUndo.value.oldValue, lastUndo.value.key, false)
        }

        redoHistory.update((rh) => {
            rh.push(lastUndo)
            return rh.slice(-get(historyCacheCount))
        })
        refreshEditor(lastUndo.type)
        return
    }

    const oldData: any = clone(lastUndo!.oldData)
    lastUndo!.oldData = clone(lastUndo!.newData)
    lastUndo!.newData = oldData

    if (get(isDev)) console.info("UNDO", [...get(undoHistory)], [...get(redoHistory)])

    history(lastUndo!, true)
    refreshEditor(lastUndo.id)
}

export const redo = () => {
    if (runInTextField("redo")) return
    if (!get(redoHistory).length) return

    let lastRedo: any
    redoHistory.update((rh) => {
        lastRedo = rh.pop()!
        return rh
    })

    if (lastRedo.version === 1) {
        if (lastRedo.type === "store_create") {
            createStore(lastRedo.value.id, lastRedo.value.value, lastRedo.value.key, false)
        } else if (lastRedo.type === "store_update") {
            // @ts-ignore
            updateStore(lastRedo.value.id, lastRedo.value.key, lastRedo.value.value, false)
        } else if (lastRedo.type === "store_delete") {
            deleteStore(lastRedo.value.id, lastRedo.value.key, false)
        }

        undoHistory.update((a) => {
            // a[a.length - 1].time = Date.now()
            lastRedo.time = Date.now()
            a.push(lastRedo)
            return a.slice(-get(historyCacheCount))
        })
        refreshEditor(lastRedo.type)
        return
    }

    const oldData: any = clone(lastRedo!.oldData)
    lastRedo!.oldData = clone(lastRedo!.newData)
    lastRedo!.newData = oldData

    if (get(isDev)) console.info("REDO", [...get(undoHistory)], [...get(redoHistory)])

    history(lastRedo!, false)
    refreshEditor(lastRedo.id)
}

// {
//   action: "moveSlide",
//   fromState: 2,
//   page: "shows",
// },

// change outputted slide indexes when show layout changes, so it reflects the new layout slides position correctly
function updateOutputSlideIndexes(showId: string | undefined, layoutId: string, prevRef: any[], newRef: any[]) {
    if (!showId || !prevRef.length || !newRef.length) return

    outputs.update((a) => {
        Object.keys(a).forEach((outputId) => {
            const outSlide = a[outputId]?.out?.slide
            if (!outSlide || outSlide.id !== showId || outSlide.layout !== layoutId || outSlide.index === undefined) return

            const targetSlideId = prevRef[outSlide.index]?.id
            if (!targetSlideId) return

            // find the correct slide index in case there are multiple slides with the same ID
            const occurrence = prevRef.slice(0, outSlide.index).filter((item) => item?.id === targetSlideId).length
            const newMatches = newRef.map((item, i) => (item?.id === targetSlideId ? i : -1)).filter((i) => i !== -1)
            const newIndex = newMatches[occurrence] ?? newMatches[0]

            if (newIndex !== undefined && newIndex !== outSlide.index) {
                outSlide.index = newIndex
                outSlide.silentIndexUpdate = true
            }
        })
        return a
    })
}
