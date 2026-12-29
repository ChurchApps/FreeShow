<script lang="ts">
    import type { Line, SlideData } from "../../../../types/Show"
    import { activePopup, activeProject, activeShow, audioRouting, calendars, customScriptureBooks, drawerTabsData, effectsLibrary, projects, scripturesCache, selected, showsCache } from "../../../stores"
    import { renameCalendar } from "../../drawer/calendar/calendars"
    import { clone, removeDuplicates } from "../../helpers/array"
    import { history } from "../../helpers/history"
    import { getLayoutRef } from "../../helpers/show"
    import { _show } from "../../helpers/shows"
    import T from "../../helpers/T.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"
    import { registerPopupSubmit } from "../../../utils/popup"

    registerPopupSubmit(rename)

    let list: string[] = []
    $: {
        list = []
        let selectionData = $selected.data
        if (!Array.isArray(selectionData)) selectionData = []

        if (($activeShow && $selected.id === "slide") || $selected.id === "group") {
            selectionData.forEach((a, i) => {
                let slide = a.id ? a : getLayoutRef()[a.index]
                if (!slide) return

                if (slide.parent) slide = slide.parent.id
                else slide = slide.id
                let name: string = $showsCache[$activeShow!.id].slides[slide].group || ""
                if (name === ".") name = ""
                list.push(name || "—")
                if (i === 0) groupName = name
            })
            list = removeDuplicates(list)
        } else if ($selected.id === "layout") {
            const layoutId = selectionData[0]?.id || ""
            const currentShow = $activeShow?.id || ""
            const layout = $showsCache[currentShow].layouts[layoutId] || {}
            groupName = layout.name || ""
        } else if ($selected.id === "chord") {
            groupName = selectionData[0]?.chord?.key || ""
        } else if ($selected.id === "bible_book") {
            const scriptureId = $drawerTabsData.scripture?.activeSubTab || ""
            const activeBible = $scripturesCache[scriptureId]
            const bookIndex = selectionData[0]?.index - 1
            const book = activeBible.books?.[bookIndex] || {}
            groupName = (book as any).customName || book.name || ""
        } else if ($selected.id === "audio_channel") {
            const channelId = selectionData[0]?.id
            const channel = ($audioRouting?.channels || []).find((m) => m.id === channelId)
            groupName = channel?.name || ""
        } else if ($selected.id === "calendar") {
            const calId = selectionData[0]?.id
            groupName = $calendars?.[calId]?.name || ""
        } else if (selectionData[0]?.name) {
            groupName = selectionData[0].name
        }
    }

    const renameAction = {
        slide: () => {
            const data = $selected.data
            if (!Array.isArray(data)) return

            const showId = $activeShow?.id
            if (!showId) return

            const ref = getLayoutRef()

            // get selected ids
            let ids: string[] = []
            data.forEach((a) => {
                const id = a.id || ref[a.index]?.id
                ids.push(id)
            })

            // remove duplicates
            ids = [...new Set(ids)]

            // remove children if parent is selected
            ids.map((id) => {
                const slide = _show().slides([id]).get()[0]
                if (slide?.children?.length) ids = ids.filter((id) => !slide.children.includes(id))
            })

            // get slide refs
            let refs: any[] = []
            ids.forEach((id) => {
                refs.push(ref.find((a) => a.id === id))
            })

            // sort by last index first
            refs = refs.sort((a, b) => b.layoutIndex - a.layoutIndex)

            // WIP index might become incorrect when multiple slides are renamed at once (if index changes)

            // TODO: history (x3)
            refs.forEach((ref) => {
                if (!ref?.id) return

                const slideId = ref.id

                // remove global group if active
                if ($activeShow && $showsCache[showId].slides[slideId].globalGroup) history({ id: "UPDATE", newData: { data: null, key: "slides", keys: [slideId], subkey: "globalGroup" }, oldData: { id: showId }, location: { page: "show", id: "show_key" } })

                history({ id: "UPDATE", newData: { data: newName, key: "slides", keys: [slideId], subkey: "group" }, oldData: { id: showId }, location: { page: "show", id: "show_key" } })

                if (!ref?.parent) return
                // make child a parent

                let children = _show().slides([ref.parent.id]).get("children")[0]
                let offsetIndex: number = ref.parent.index - children.indexOf(ref.id)

                // remove renamed child
                history({
                    id: "UPDATE",
                    newData: { data: children.filter((a: string) => a !== ref.id), key: "slides", keys: [ref.parent.id], subkey: "children" },
                    oldData: { id: showId },
                    location: { page: "show", id: "show_key" }
                })

                let currentLayouts: SlideData[][] = _show().layouts().get("slides")
                let layoutIds: string[] = Object.keys($showsCache[showId].layouts)
                let newLayouts: { [key: string]: SlideData[] } = {}

                currentLayouts.forEach((layout, i: number) => {
                    let l: SlideData[] = []

                    let added = false
                    layout.forEach((slide, index: number) => {
                        l.push(slide)

                        if (added || index + 1 < offsetIndex || slide.id !== ref.parent?.id) return
                        added = true

                        l.push({ id: ref.id, ...(slide.children?.[ref.id] || {}) })
                    })

                    newLayouts[layoutIds[i]] = l
                })

                // set updated layout slides
                history({ id: "UPDATE", newData: { key: "layouts", keys: layoutIds, subkey: "slides", data: newLayouts }, oldData: { id: showId }, location: { page: "show", id: "show_key" } })
            })
        },
        group: () => {
            $selected.data.forEach((a) => {
                if (!a?.id) return

                const slideId = a.id

                // remove global group if active
                if ($activeShow && $showsCache[$activeShow.id].slides[slideId].globalGroup) history({ id: "UPDATE", newData: { data: null, key: "slides", keys: [slideId], subkey: "globalGroup" }, oldData: { id: $activeShow?.id }, location: { page: "show", id: "show_key" } })

                history({ id: "UPDATE", newData: { data: newName, key: "slides", keys: [slideId], subkey: "group" }, oldData: { id: $activeShow?.id }, location: { page: "show", id: "show_key" } })
            })
        },
        layout: () => {
            const layoutId = $selected.data?.[0]?.id
            if (!layoutId) return

            history({ id: "UPDATE", newData: { key: "layouts", keys: [layoutId], subkey: "name", data: newName }, oldData: { id: $activeShow?.id }, location: { page: "show", id: "show_key" } })

            const projectId = $activeProject
            const project = $projects[projectId!]

            const showIndex = $activeShow?.index
            if (project?.shows?.[showIndex ?? -1]?.layout === layoutId) {
                projects.update((a) => {
                    if (a[projectId!]?.shows?.[showIndex!]) {
                        a[projectId!].shows[showIndex!].layoutInfo = { name: newName }
                    }
                    return a
                })
            }
        },
        chord: () => {
            let chord = $selected.data[0]
            let lines: Line[] = _show().slides([chord.slideId]).items([chord.itemIndex]).get("lines")[0][0]

            // create first
            if (!chord.chord) return

            let newLines = clone(lines)
            let chords = newLines[chord.index].chords
            if (!Array.isArray(chords)) chords = []
            chords.forEach((a, i: number) => {
                if (a.id === chord.chord.id) newLines[chord.index].chords![i].key = newName
            })

            _show()
                .slides([chord.slideId])
                .items([chord.itemIndex])
                .set({ key: "lines", values: [newLines] })
        },
        audio_channel: () => {
            const channelId = $selected.data?.[0]?.id
            if (!channelId) return
            audioRouting.update((c) => {
                const list = c?.channels || []
                const channel = list.find((m) => m.id === channelId)
                if (channel) {
                    channel.name = newName
                    delete channel.outputLink
                }
                return { ...c, channels: list, connections: c?.connections || [] }
            })
        },
        audio_effect: () => {
            let selectedPath = $selected.data?.[0]?.path
            effectsLibrary.update((a) => {
                let index = a.findIndex((a) => a.path === selectedPath)
                if (index > -1) a[index].name = newName
                return a
            })
        },
        bible_book: () => {
            const scriptureId = $drawerTabsData.scripture?.activeSubTab || ""
            const bookIndex = $selected.data[0]?.index - 1
            scripturesCache.update((a: any) => {
                if (!a[scriptureId]?.books?.[bookIndex]) return a

                const updated = clone(a[scriptureId])
                updated.books[bookIndex].customName = newName
                a[scriptureId] = updated
                return a
            })

            // update in drawer real time
            customScriptureBooks.update((a) => {
                if (!a[scriptureId]) a[scriptureId] = []
                a[scriptureId][bookIndex] = newName
                return a
            })
        },
        calendar: () => {
            const id = $selected.data?.[0]?.id
            renameCalendar(id, newName.trim())
        }
    }

    function rename() {
        // must be a new name
        if (newName?.trim() && newName !== groupName) {
            if ($selected.id && renameAction[$selected.id]) renameAction[$selected.id]()
        }

        activePopup.set(null)
        groupName = ""
        newName = ""
        selected.set({ id: null, data: [] })
    }

    let groupName = ""
    let newName = ""
</script>

{#if list.length > 1}
    <p><T id="popup.change_name" />:</p>
    <ul style="list-style-position: inside;margin-bottom: 20px;">
        {#each list as text}
            <li style="font-weight: bold;">{text}</li>
        {/each}
    </ul>
{/if}

<MaterialTextInput label="inputs.name" value={groupName} on:input={(e) => (newName = e.detail)} on:change={(e) => (newName = e.detail)} autoselect />

<MaterialButton variant="contained" style="margin-top: 20px;" icon="edit" on:click={rename}>
    <T id="actions.rename" />
</MaterialButton>
