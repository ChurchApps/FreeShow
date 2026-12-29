<script lang="ts">
    import { onDestroy } from "svelte"
    import { uid } from "uid"
    import type { Show } from "../../../types/Show"
    import { getQuickExample } from "../../converters/txt"
    import { activePopup, activeShow, showsCache, textEditZoom } from "../../stores"
    import { transposeText } from "../../utils/chordTranspose"
    import { newToast } from "../../utils/common"
    import { translateText } from "../../utils/language"
    import { getNormalizedKey } from "../../utils/shortcuts"
    import { clone } from "../helpers/array"
    import Icon from "../helpers/Icon.svelte"
    import FloatingInputs from "../input/FloatingInputs.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialZoom from "../inputs/MaterialZoom.svelte"
    import { formatText } from "./formatTextEditor"
    import { getPlainEditorText } from "./getTextEditor"
    import HighlightedNotes from "./tools/HighlightedNotes.svelte"

    export let currentShow: Show | undefined

    let text = ""
    $: updateText(currentShow, itemIndex)
    function updateText(show: Show | undefined, index: number) {
        if (!show) return

        if (session) {
            const isSameSource = session.showId === $activeShow?.id && session.itemIndex === index
            // keep the text (and cursor) while typing
            if (isSameSource && (pendingText !== null || show === session.show)) return

            endSession()
        }

        text = getPlainEditorText("", false, index)
    }

    // EDITING

    const SAVE_DELAY = 400
    let session: { id: string; showId: string; itemIndex: number; baseShow: Show; show: Show; savedText: string } | null = null
    let pendingText: string | null = null
    let saveTimeout: NodeJS.Timeout | undefined

    function edit(newText: string) {
        if (!session) {
            const showId = $activeShow?.id || ""
            const show = $showsCache[showId]
            if (!show) return

            session = { id: "text_edit_" + uid(), showId, itemIndex, baseShow: clone(show), show, savedText: text }
        }

        text = newText
        pendingText = newText

        // update the slides while typing
        clearTimeout(saveTimeout)
        saveTimeout = setTimeout(savePending, SAVE_DELAY)
    }

    function savePending() {
        clearTimeout(saveTimeout)
        if (!session || pendingText === null) return

        const newText = pendingText
        pendingText = null
        if (newText === session.savedText) return

        session.savedText = newText
        formatText(newText, session.showId, session.itemIndex, { baseShow: session.baseShow, override: session.id })
        session.show = $showsCache[session.showId]
    }

    function endSession() {
        savePending()
        session = null
    }

    function blur() {
        // after any "change" event
        setTimeout(() => {
            if (!session) return
            endSession()
            updateText(currentShow, itemIndex)
        })
    }

    onDestroy(endSession)

    $: hasLockedSlide = Object.values(currentShow?.slides || {}).some((a) => a?.locked)
    $: isLocked = currentShow?.locked || hasLockedSlide
    $: if (isLocked) newToast("output.state_locked")

    // item index
    let itemIndex = 0

    $: maxTextboxes = Object.values(currentShow?.slides || {}).reduce((max, slide) => {
        const count = (slide?.items || []).reduce((c, item) => c + ((item?.type || "text") === "text" || item?.lines ? 1 : 0), 0)
        return Math.max(max, count)
    }, 0)

    $: if (itemIndex > maxTextboxes) itemIndex = 0

    function increaseItemIndex() {
        if (itemIndex < maxTextboxes) itemIndex++
    }
    function decreaseItemIndex() {
        if (itemIndex > 0) itemIndex--
    }

    // Ctrl+F in shortcuts.ts does not get triggered when a text input is active, so we trigger from here as well
    function keydown(e: any) {
        if (e.shiftKey || e.altKey) return

        const ctrlKey = e.ctrlKey || e.metaKey ? getNormalizedKey(e) : ""

        if (ctrlKey === "f") activePopup.set("find_replace")
        // the shortcut saves right after this
        else if (ctrlKey === "s") savePending()
    }

    // transpose chords
    function transposeUp() {
        formatText(transposeText(text, 1))
    }
    function transposeDown() {
        formatText(transposeText(text, -1))
    }

    $: showHasChords = Object.values(currentShow?.slides || {}).some((a) => a?.items?.some((a) => a.lines?.some((a) => a.chords)))
</script>

<HighlightedNotes class="context #editbox_text" disabled={isLocked} style="padding: 30px;padding-bottom: 60px;scroll-padding-bottom: 60px;font-size: {$textEditZoom / 8}em;" placeholder={getQuickExample()} value={text} on:edit={(e) => edit(e.detail)} on:change={savePending} on:blur={blur} on:keydown={keydown} />

<FloatingInputs side="left">
    {#if showHasChords && itemIndex === 0}
        <MaterialButton on:click={transposeUp} title="edit.transpose_up">
            <Icon id="arrow_up" size={1.3} white />
        </MaterialButton>
        <MaterialButton on:click={transposeDown} title="edit.transpose_down">
            <Icon id="arrow_down" size={1.3} white />
        </MaterialButton>
    {/if}

    <MaterialZoom hidden={showHasChords && itemIndex === 0} columns={$textEditZoom / 10} min={0.5} max={2} defaultValue={1} addValue={-0.1} on:change={(e) => textEditZoom.set(e.detail * 10)} />
</FloatingInputs>

{#if maxTextboxes > 1}
    <FloatingInputs side="right">
        <MaterialButton disabled={itemIndex <= 0} on:click={decreaseItemIndex} title="media.previous">
            <Icon id="remove" size={1.1} white />
        </MaterialButton>
        <MaterialButton on:click={() => (itemIndex = 0)} title={itemIndex > 0 ? "actions.reset" : ""} style="min-width: 45px;">
            <span style="font-size: 0.85em;opacity: 0.8;font-weight: 500;">
                {itemIndex === 0 ? translateText("category.all") : `#${itemIndex}`}
            </span>
        </MaterialButton>
        <MaterialButton disabled={itemIndex >= maxTextboxes} on:click={increaseItemIndex} title="media.next">
            <Icon id="add" size={1.1} white />
        </MaterialButton>
    </FloatingInputs>
{/if}
