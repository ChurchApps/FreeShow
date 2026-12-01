<script lang="ts">
    import { createEventDispatcher, onDestroy } from "svelte"
    import { CameraBinding } from "../../media/cameraManager"
    import { media } from "../../stores"
    import { getCropState } from "../helpers/cropping"
    import { getMediaStyle } from "../helpers/media"

    export let id: string
    export let groupId: string
    export let preview = false
    export let videoElem: HTMLVideoElement | undefined = undefined

    let dispatch = createEventDispatcher()
    const binding = new CameraBinding()

    $: if (id && videoElem && (id !== binding.currentId || !videoElem.srcObject)) {
        binding.update(videoElem, id, {
            groupId,
            preview,
            onLoaded: () => dispatch("loaded", true)
        })
    }

    onDestroy(() => binding.destroy(videoElem, preview))

    $: mediaStyle = getMediaStyle($media[id], undefined)
    $: cropState = getCropState(mediaStyle.cropping, false, mediaStyle.style)
    $: cameraStyleString = `${cropState.mediaCropGeometry}object-fit: ${cropState.cropHasValues ? (mediaStyle.fit === "cover" ? "cover" : "fill") : (mediaStyle.fit || "contain")};filter: ${mediaStyle.filter};transform: scale(${mediaStyle.flipped ? "-1" : "1"}, ${mediaStyle.flippedY ? "-1" : "1"});`
</script>

<div class="mediaContainer" style={cropState.mediaContainerStyle}>
    <video class={$$props.class} bind:this={videoElem} data-source="{groupId}/{id}" style={cameraStyleString}>
        <track kind="captions" />
    </video>
</div>

<style>
    video {
        width: 100%;
        height: 100%;
        object-fit: contain;
        /* -webkit-transform: scaleX(-1);
    transform: scaleX(-1); */
    }
</style>
