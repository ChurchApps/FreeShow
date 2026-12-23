<script lang="ts">
    import type { Output } from "../../../types/Output"
    import type { LayoutRef } from "../../../types/Show"
    import { activeEdit, activeFocus, activePage, activePopup, activeShow, focusMode, outLocked, playerVideos, popupData, showsCache } from "../../stores"
    import Icon from "../helpers/Icon.svelte"
    import { refreshOut, setOutput } from "../helpers/output"
    import { OutputHelper } from "../helpers/OutputHelper"
    import { getLayoutRef } from "../helpers/show"
    import { checkActionTrigger, updateOut } from "../helpers/showActions"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import { clearSlide } from "./clear"

    export let currentOutput: Output
    export let ref: (LayoutRef | { temp: boolean; items: any; id: string })[]
    export let linesIndex: null | number
    export let maxLines: null | number

    $: outSlide = currentOutput?.out?.slide
    $: length = ref?.length || 0

    // transition
    $: slideData = $showsCache && outSlide && outSlide.id !== "temp" ? getLayoutRef(outSlide.id)[outSlide.index!]?.data : null
    $: customTransition = slideData ? slideData.transition || slideData.mediaTransition : null

    $: layoutLength = [$activeShow, getLayoutRef("active", $showsCache).length][1]

    // NEW

    $: isEdit = $activePage === "edit"

    // overlay
    $: currentOverlay = isEdit ? $activeEdit.id || "" : $activeShow?.type === "overlay" ? $activeShow.id : ""
    $: activeOverlayIds = currentOutput?.out?.overlays || []
    $: overlayActive = activeOverlayIds.includes(currentOverlay)

    // audio
    // $: currentAudio = isEdit ? $activeEdit.id || "" : $activeShow?.type === "audio" ? $activeShow.id : ""
    // $: activeAudioIds = Object.keys($playingAudio)
    // $: audioActive = activeAudioIds.includes(currentAudio)

    // media
    // type === "player", pdf, etc.
    // $: currentMedia = isEdit ? $activeEdit.id || "" : $activeShow?.type === "video" || $activeShow?.type === "image" ? $activeShow.id : ""
    // $: activeMediaId = currentOutput?.out?.background
    // $: mediaActive = activeMediaId && activeMediaId === currentMedia

    $: activeItem = $focusMode && $activeFocus?.id ? $activeFocus : $activeShow

    // website
    $: currentWebsite = !isEdit && activeItem?.type === "player" && $playerVideos[activeItem.id]?.type === "website" ? activeItem.id : ""
    $: websiteActive = !!(currentWebsite && currentOutput?.out?.background?.id === currentWebsite)

    // slide
    $: currentShow = (activeItem?.type || "show") === "show" ? activeItem : null
    $: showActive = outSlide?.id && outSlide.id === currentShow?.id && outSlide.layout === $showsCache[currentShow?.id || ""]?.settings?.activeLayout
    $: slideActive = showActive && (isEdit ? outSlide?.index === $activeEdit.slide : true)

    // PLAY OR REFRESH
    $: shouldRefresh = !!(overlayActive || slideActive || websiteActive) // || audioActive || mediaActive
    $: shouldPlay = !!(currentOverlay || currentShow || currentWebsite) // || currentAudio || currentMedia

    function playCurrent(e: any) {
        if (currentOverlay) {
            setOutput("overlays", currentOverlay, true)
            return
        }

        // if (currentAudio) {
        // not working in edit...
        //     const name = removeExtension(getFileName(currentAudio))
        //     AudioPlayer.start(currentAudio, { name })
        //     return
        // }

        // if (currentMedia) {
        //     // WIP play media (see VideoShow.svelte)
        //     // setOutput("background", { path: currentMedia, ...mediaStyle })
        //     return
        // }

        if (currentWebsite) {
            clearSlide(true)
            setOutput("background", { id: currentWebsite, type: "player", muted: false, loop: false, startAt: 0, isStandalone: true })
            return
        }

        if (!currentShow || !$showsCache[currentShow.id]?.settings) return

        const layout = $showsCache[currentShow.id].settings.activeLayout
        const layoutRef = getLayoutRef(currentShow.id)
        let firstEnabledIndex = layoutRef.findIndex((a) => !a.data.disabled)
        if (firstEnabledIndex < 0) firstEnabledIndex = 0
        const index = isEdit ? $activeEdit.slide || 0 : firstEnabledIndex

        checkActionTrigger(layoutRef[index]?.data, index)
        setOutput("slide", { id: currentShow.id, layout, index })

        updateOut(currentShow.id, index, layoutRef, !e.altKey)
    }
</script>

<span class="group">
    <MaterialButton title="preview._previous_slide [Arrow Left]" disabled={$outLocked || outSlide?.id === "temp" || (outSlide ? (outSlide.index || 0) < 1 && (linesIndex || 0) < 1 : !layoutLength)} on:click={() => OutputHelper.advanceOutputs("previous")}>
        <Icon id="previous" size={1.2} />
    </MaterialButton>
    <MaterialButton title="preview._next_slide [Arrow Right]" disabled={$outLocked || outSlide?.id === "temp" || (outSlide ? (outSlide.index || 0) + 1 >= length && (linesIndex || 0) + 1 >= (maxLines || 0) : !layoutLength)} on:click={() => OutputHelper.advanceOutputs("next")}>
        <Icon id="next" size={1.2} />
    </MaterialButton>

    {#if shouldRefresh}
        <MaterialButton title="preview._update [Ctrl+R]" disabled={$outLocked} on:click={() => refreshOut()}>
            <Icon id="refresh" size={1.1} />
        </MaterialButton>
    {:else}
        <MaterialButton title="preview._start [Space]" disabled={$outLocked || !shouldPlay || ($activePage === "edit" && ($activeEdit.type === "template" || $activeEdit.type === "effect"))} on:click={playCurrent}>
            <Icon id="play" size={1.2} white />
        </MaterialButton>
    {/if}

    <MaterialButton title={($outLocked ? "preview._unlock" : "preview._lock") + " [Ctrl+L]"} on:click={() => outLocked.set(!$outLocked)} red={$outLocked}>
        <Icon id={$outLocked ? "locked" : "unlocked"} size={1.1} white={$outLocked} />
    </MaterialButton>
    <MaterialButton
        title="popup.transition"
        on:click={() => {
            popupData.set({})
            activePopup.set("transition")
        }}
    >
        <Icon size={1.2} id="transition" white={!!customTransition} />
    </MaterialButton>
</span>

<style>
    .group {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
    }
    .group :global(button) {
        flex-grow: 1;
        /* height: 40px; */

        padding: 0.4em 0.8em !important;
    }
</style>
