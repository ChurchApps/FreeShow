<script lang="ts">
    import { createEventDispatcher, onDestroy, onMount } from "svelte"
    import { vdoNinjaManager } from "../../../media/vdoNinjaManager"
    import { media, outputs } from "../../../stores"
    import { getCropState } from "../../helpers/cropping"
    import { getMediaStyle } from "../../helpers/media"
    import { findMatchingOut } from "../../helpers/output"
    import SelectElem from "../../system/SelectElem.svelte"
    import Card from "../Card.svelte"

    export let screen: { id: string; name: string }
    export let background = false
    export let outputBackground = false
    export let outputId = ""
    export let showPlayOnHover = true
    export let style = ""

    let videoElem: HTMLVideoElement | undefined
    let loaded = false
    let activeId = ""
    let attachedTrackCount = 0

    const dispatch = createEventDispatcher()

    function attachStream(stream: MediaStream) {
        if (!videoElem) return
        const trackCount = stream.getTracks().length
        if (videoElem.srcObject !== stream || trackCount !== attachedTrackCount || (stream.getVideoTracks().length > 0 && videoElem.readyState === 0)) {
            attachedTrackCount = trackCount
            videoElem.srcObject = null
            videoElem.srcObject = stream
        }
        videoElem.muted = true
        videoElem.play().catch(() => {})
        if (stream.getVideoTracks().length > 0 && !loaded) {
            loaded = true
            dispatch("loaded", true)
        }
    }

    async function connect(id: string) {
        if (!id) return
        if (activeId && activeId !== id) {
            vdoNinjaManager.unsubscribeStream(activeId, attachStream)
        }
        activeId = id
        loaded = false

        try {
            const stream = await vdoNinjaManager.subscribeStream(id, attachStream)
            attachStream(stream)
        } catch (err) {
            console.error("VDO.Ninja stream error:", err)
        }
    }

    onMount(() => {
        if (screen?.id) connect(screen.id)
    })

    $: if (videoElem && screen?.id && screen.id !== activeId) {
        connect(screen.id)
    }

    onDestroy(() => {
        if (activeId) {
            vdoNinjaManager.unsubscribeStream(activeId, attachStream)
            activeId = ""
        }
        if (videoElem) {
            videoElem.srcObject = null
        }
    })

    $: mediaStyle = getMediaStyle($media[screen?.id], undefined)
    $: cropState = getCropState(mediaStyle.cropping, false, mediaStyle.style)
    $: computedStyle =
        style ||
        `${cropState.mediaCropGeometry}object-fit: ${cropState.cropHasValues ? (mediaStyle.fit === "cover" ? "cover" : "fill") : mediaStyle.fit || "contain"};filter: ${mediaStyle.filter};transform: scale(${mediaStyle.flipped ? "-1" : "1"}, ${mediaStyle.flippedY ? "-1" : "1"});`
</script>

{#if background}
    <div class="mediaContainer" class:outputBackground data-output={outputId} style={cropState.mediaContainerStyle}>
        <video bind:this={videoElem} autoplay playsinline muted style={computedStyle} on:loadeddata={() => (loaded = true)}>
            <track kind="captions" />
        </video>
    </div>
{:else}
    <Card outlineColor={findMatchingOut(screen.id, $outputs)} active={findMatchingOut(screen.id, $outputs) !== null} on:click title={screen.name} label={screen.name} {loaded} icon="vdo" white {showPlayOnHover}>
        <SelectElem style="display: flex;width: 100%;height: 100%;" id="vdo" data={{ id: screen.id, type: "vdo", name: screen.name }} draggable>
            <video class="preview" bind:this={videoElem} autoplay playsinline muted style={computedStyle} on:loadeddata={() => (loaded = true)}>
                <track kind="captions" />
            </video>
        </SelectElem>
    </Card>
{/if}

<style>
    .mediaContainer {
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
    }

    video {
        width: 100%;
        height: 100%;
        object-fit: contain;
        background-color: black;
    }

    video.preview {
        aspect-ratio: 16/9;
    }
</style>
