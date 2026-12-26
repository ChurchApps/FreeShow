<script lang="ts">
    import { uid } from "uid"
    import type { SlideData } from "../../../../types/Show"
    import { fullColors, selected, showsCache } from "../../../stores"
    import { newToast } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { areObjectsEqual, clone, keysToID, sortByName } from "../../helpers/array"
    import { hexToRgb } from "../../helpers/color"
    import { history } from "../../helpers/history"
    import Icon from "../../helpers/Icon.svelte"
    import T from "../../helpers/T.svelte"
    import MaterialDropdown from "../../inputs/MaterialDropdown.svelte"
    import Center from "../../system/Center.svelte"
    import { addLayout, setActiveLayout } from "../layouts"
    import { insertGroups, moveGroup, removeGroup } from "./arrangement"

    export let showId: string
    export let showGroups: { id: string; group: string }[] = [] // names here include the group number
    export let isLocked = false

    $: currentShow = $showsCache[showId]
    $: layouts = currentShow?.layouts || {}
    $: activeLayout = currentShow?.settings?.activeLayout || ""
    $: layoutId = layouts[activeLayout] ? activeLayout : Object.keys(layouts)[0] || ""
    $: layout = layouts[layoutId]
    $: layoutOptions = sortByName(keysToID(layouts)).map((a) => ({ value: a.id, label: a.name }))
    // "index" is the position in the layout, which can have entries without a slide
    $: groups = (layout?.slides || []).map((a, index) => ({ index, id: a?.id, slide: currentShow?.slides?.[a?.id] })).filter((a) => a.slide)

    // the groups are empty for a moment when changing arrangement, keep the names until they are updated
    let groupNames: { [key: string]: string } = {}
    $: if (showGroups.length) groupNames = Object.fromEntries(showGroups.map((a) => [a.id, a.group]))

    let listElem: HTMLElement | undefined
    let dragIndex: number | null = null
    let dropPos: number | null = null // position in "groups"

    function update(newLayout: SlideData[], newSlides = currentShow.slides, newMedia = currentShow.media || {}) {
        if (isLocked || !layout || areObjectsEqual(layout.slides, newLayout)) return
        // "slide" also keeps any active output on the correct slide
        history({ id: "slide", newData: clone({ slides: newSlides, layout: newLayout, media: newMedia }), location: { page: "show", show: { id: showId }, layout: layoutId } })
    }

    function remove(index: number) {
        update(removeGroup(layout.slides, index))
    }

    // DRAG & DROP

    function dragstart(e: DragEvent, index: number) {
        // clear any selection, so this can't be dropped as something else
        selected.set({ id: null, data: [] })
        dragIndex = index
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"
    }

    function canDrop(e: DragEvent) {
        if (isLocked || !layout) return false
        if (dragIndex !== null) return true
        // groups can still be selected when dragging in files or links
        if (e.dataTransfer?.types.some((type) => type === "Files" || type === "text/uri-list")) return false
        return $selected.id === "group" || $selected.id === "global_group"
    }

    function dragover(e: DragEvent) {
        if (!canDrop(e)) return

        e.preventDefault()
        const rows = Array.from(listElem?.querySelectorAll(".group") || [])
        const pos = rows.findIndex((row) => {
            const { top, height } = row.getBoundingClientRect()
            return e.clientY < top + height / 2
        })
        dropPos = pos < 0 ? rows.length : pos
    }

    function dragleave(e: DragEvent) {
        if (!listElem?.contains(e.relatedTarget as Node)) dropPos = null
    }

    function drop(e: DragEvent) {
        if (dropPos === null || !layout) return
        e.preventDefault()

        const index = groups[dropPos]?.index ?? layout.slides.length
        const from = dragIndex
        endDrag()

        if (from !== null) update(moveGroup(layout.slides, from, index))
        else if ($selected.id === "group") addGroups(index)
        else addNewGroups(index)
    }

    function addGroups(index: number) {
        const ids: string[] = $selected.data.map((a) => a.id).filter((id) => currentShow.slides[id])
        const unlocked = ids.filter((id) => !currentShow.slides[id].locked)
        if (unlocked.length < ids.length) newToast("output.state_locked")

        update(
            insertGroups(
                layout.slides,
                unlocked.map((id) => ({ id })),
                index
            )
        )
    }

    // global groups, or slides dragged from another show (these include layout data & media)
    function addNewGroups(index: number) {
        const newSlides = clone(currentShow.slides)
        const newMedia = clone(currentShow.media || {})
        const newLayout: SlideData[] = []

        $selected.data.forEach(({ slide, layoutData, media }) => {
            if (!slide) return

            const id = uid()
            newSlides[id] = clone(slide)
            delete newSlides[id].id
            Object.assign(newMedia, media)
            newLayout.push({ ...layoutData, id })
        })

        update(insertGroups(layout.slides, newLayout, index), newSlides, newMedia)
    }

    function endDrag() {
        dragIndex = null
        dropPos = null
    }
</script>

<svelte:window on:dragend={endDrag} />

<div class="arrangement">
    <div class="select">
        <MaterialDropdown label="show.arrangement" options={layoutOptions} value={layoutId} class="context #layout" on:change={(e) => setActiveLayout(showId, e.detail)} addNew={isLocked || !groups.length ? "" : "show.new_arrangement"} on:new={(e) => addLayout(e.detail)} />
    </div>

    <div class="list" class:dropping={dropPos !== null} role="list" bind:this={listElem} on:dragover={dragover} on:dragleave={dragleave} on:drop={drop}>
        {#each groups as { id, slide, index }, i}
            {@const rgb = hexToRgb(slide.color || "")}
            {@const isBlack = rgb.r < 30 && rgb.g < 30 && rgb.b < 30}
            {@const canEdit = !isLocked && !slide.locked}
            {@const name = slide.group === "." ? "—" : groupNames[id] || slide.group || "—"}

            <div class="group" class:canEdit class:dragging={dragIndex === index} class:dropBefore={dropPos === i} class:dropAfter={dropPos === groups.length && i === groups.length - 1} role="listitem" style="border-bottom: 2px solid {slide.color || 'transparent'};{$fullColors || isBlack ? '' : `color: ${slide.color};`}" draggable={canEdit} on:dragstart={(e) => dragstart(e, index)}>
                <span class="number">{i + 1}</span>
                <p data-title={name}>{name}</p>

                {#if slide.locked}
                    <span class="end" data-title={translateText("output.state_locked")}><Icon id="lock" size={0.7} white /></span>
                {:else if canEdit && slide.group !== "."}
                    <button class="end" data-title={translateText("actions.remove_group")} aria-label={translateText("actions.remove_group")} on:click={() => remove(index)}>
                        <Icon id="close" size={0.7} white />
                    </button>
                {/if}
            </div>
        {:else}
            <Center faded>
                <T id="empty.arrangement" />
            </Center>
        {/each}
    </div>
</div>

<style>
    .arrangement {
        flex: 1 1 50%;
        min-height: 0;
        overflow-y: auto; /* the dropdown uses this to limit its height */

        display: flex;
        flex-direction: column;

        padding: 10px 0 0;
        border-top: 1px solid var(--primary-lighter);
    }

    .select {
        flex-shrink: 0;
        padding: 0 10px;
        margin-bottom: 5px;
    }

    .list {
        flex: 1;
        min-height: 0;

        display: flex;
        flex-direction: column;
        gap: 3px;

        padding: 3px 10px 10px;
        overflow-y: auto;
    }
    .list.dropping {
        background-color: rgb(255 255 255 / 0.04);
    }

    .group {
        position: relative;
        flex-shrink: 0;
        height: 25px;

        display: flex;
        align-items: center;
        justify-content: center;

        padding: 0 25px;
        font-size: 0.8em;
        font-weight: 600;
        background-color: var(--primary-darker);
    }
    .group.canEdit {
        cursor: grab;
    }
    .group.canEdit:hover {
        filter: brightness(1.1);
    }
    .group.dragging {
        opacity: 0.4;
    }

    /* drop position */
    .group.dropBefore::before,
    .group.dropAfter::after {
        content: "";
        position: absolute;
        inset-inline: 0;
        height: 3px;
        background-color: var(--secondary);
        pointer-events: none;
    }
    .group.dropBefore::before {
        top: -3px;
    }
    .group.dropAfter::after {
        bottom: -5px;
    }

    .number {
        position: absolute;
        inset-inline-start: 5px;
        color: var(--text);
        font-size: 0.8em;
        opacity: 0.4;
    }

    .end {
        position: absolute;
        inset-inline-end: 0;
        height: 100%;
        padding: 0 6px;

        display: flex;
        align-items: center;

        background: none;
        border: none;
        color: var(--text);
        opacity: 0.6;
    }
    .end :global(svg) {
        fill: currentColor;
    }
    button.end {
        cursor: pointer;
    }
    button.end:hover,
    button.end:focus-visible {
        opacity: 1;
    }
</style>
