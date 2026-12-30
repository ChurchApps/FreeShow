<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import type { MediaStyle } from "../../../../types/Main"
    import type { Resolution } from "../../../../types/Settings"
    import type { MediaType, ShowType } from "../../../../types/Show"
    import { outputs, styles } from "../../../stores"
    import { videoExtensions } from "../../../values/extensions"
    import { cropImageToBase64, encodeFilePath, getExtension, isLocalFile } from "../../helpers/media"
    import { getResolution } from "../../helpers/output"
    import Camera from "../../output/Camera.svelte"
    import { getStyleResolution } from "../../slide/getStyleResolution"
    import Capture from "../live/Capture.svelte"
    import NdiStream from "../live/NDIStream.svelte"
    import OmtStream from "../live/OMTStream.svelte"
    import VdoNinjaStream from "../live/VDONinjaStream.svelte"

    export let name = ""
    export let path: string
    export let thumbnailPath = ""
    export let loadFullImage = false
    export let cameraGroup = ""
    export let mediaStyle: MediaStyle = {}
    export let type: null | MediaType | ShowType = null
    export let hover = false
    export let loaded = false
    export let resolution: Resolution | null = null
    export let duration = 0
    export let getDuration = false
    export let ghost = false
    export let videoElem: HTMLVideoElement | null = null
    let videoBlurElem: HTMLVideoElement | null = null

    $: if (path) loaded = false

    let width = 0
    let height = 0
    let mainElem: HTMLDivElement | null = null

    let resizeObserver: ResizeObserver | null = null
    onMount(() => {
        if (!mainElem) return

        resizeObserver = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const { width: w, height: h } = entry.contentRect
                if (width !== w || height !== h) {
                    width = w
                    height = h
                }
            }
        })
        resizeObserver.observe(mainElem)
    })
    onDestroy(() => {
        if (resizeObserver && mainElem) resizeObserver.unobserve(mainElem)

        const cleanupVideo = (el: HTMLVideoElement | null | undefined) => {
            if (!el) return
            try {
                el.pause()
                el.removeAttribute("src")
                el.load()
            } catch (e) {
                console.error("Error cleaning up video element in MediaLoader:", e)
            }
        }
        cleanupVideo(videoElem)
        cleanupVideo(videoBlurElem)
    })

    // type
    $: if (!type && path) {
        const extension = getExtension(path)
        if (videoExtensions.includes(extension)) type = "video"
    }

    $: customResolution = resolution || getResolution(null, { $outputs, $styles })

    $: if (mediaStyle.speed && videoElem) videoElem.playbackRate = Number(mediaStyle.speed || 0)
    $: if (type === "camera" && videoElem) {
        if (hover) videoElem.play()?.catch(() => {})
        else videoElem.pause()
    }

    $: if (!videoElem) duration = 0
    function getCurrentDuration() {
        if (!videoElem) return

        const videoDuration = videoElem.duration
        if (!Number.isFinite(videoDuration) || videoDuration <= 0) {
            duration = 0
            return
        }

        duration = videoDuration

        // set video time
        if (hover || !useOriginal) return
        videoElem.currentTime = videoDuration / 2
    }

    // retry on error
    let retryCount = 0
    const MAX_RETRIES = 3
    $: if (path || thumbnailPath) retryCount = 0
    function reload() {
        if (ghost || croppingActive) return

        if (retryCount > MAX_RETRIES || isLocalFile(path)) {
            loaded = true
            return
        }
        loaded = false

        let time = 500 * (retryCount + 1)
        setTimeout(() => {
            retryCount++
        }, time)
    }

    $: useOriginal = hover || loadFullImage || retryCount > MAX_RETRIES || !thumbnailPath

    // get duration
    $: if (getDuration && type === "video" && thumbnailPath) getVideoDuration()
    function getVideoDuration() {
        if (ghost) return

        setTimeout(() => {
            let video = document.createElement("video")
            video.onloadeddata = () => {
                const loadedDuration = video.duration
                duration = Number.isFinite(loadedDuration) ? loadedDuration : 0
                // video.pause()
                video.src = ""
            }
            video.src = encodeFilePath(path)
        }, 20)
    }

    $: mediaStyleString = `pointer-events: none;position: absolute;width: 100%;height: 100%;filter: ${mediaStyle.filter || ""};object-fit: ${mediaStyle.fit === "blur" ? "contain" : mediaStyle.fit || "contain"};object-position: ${mediaStyle.fit === "cover" ? mediaStyle.fitOptions?.fitPosition || "center" : "center"};transform: scale(${mediaStyle.flipped ? "-1" : "1"}, ${mediaStyle.flippedY ? "-1" : "1"});mix-blend-mode: ${mediaStyle.blend || "normal"};`
    const getBlurStyle = (mediaStyle: MediaStyle) => `filter: ${mediaStyle.filter || ""} blur(4px) opacity(0.3);object-fit: cover;pointer-events: none;position: absolute;width: 100%;height: 100%;transform: scale(${mediaStyle.flipped ? "-1" : "1"}, ${mediaStyle.flippedY ? "-1" : "1"});`

    let readyToLoad = false
    onMount(() => {
        // sometimes the img elem loaded before "loaded" was set to false, causing it to load twice!
        readyToLoad = true
    })

    let croppedImage = ""
    $: croppingActive = mediaStyle.cropping?.bottom || mediaStyle.cropping?.left || mediaStyle.cropping?.top || mediaStyle.cropping?.right
    $: if (croppingActive) cropImage()
    async function cropImage() {
        croppedImage = await cropImageToBase64(path, mediaStyle.cropping)
        if (croppedImage) useOriginal = true
    }
</script>

<div class="main" style="aspect-ratio: {customResolution.width}/{customResolution.height};" bind:this={mainElem}>
    {#key path}
        {#if type === "camera"}
            <div bind:clientWidth={width} bind:clientHeight={height} style="height: 100%;">
                <Camera id={path} groupId={cameraGroup} class="media" style="{getStyleResolution({ width: videoElem?.videoWidth || 0, height: videoElem?.videoHeight || 0 }, width, height, 'cover')};" bind:videoElem preview />
            </div>
        {:else if type === "screen"}
            <Capture screen={{ id: path, name }} streams={[]} background />
        {:else if type === "ndi"}
            <NdiStream screen={{ id: path, name }} background />
        {:else if type === "omt"}
            <OmtStream screen={{ id: path, name }} background />
        {:else if type === "vdo"}
            <VdoNinjaStream screen={{ id: path, name }} background />
        {:else if readyToLoad}
            {#if ghost && !thumbnailPath}
                <!-- show nothing if ghost without thumbnail -->
            {:else if type !== "video" || (thumbnailPath && retryCount <= MAX_RETRIES)}
                {#key retryCount}
                    {#if mediaStyle.fit === "blur"}
                        <img src={type !== "video" && useOriginal ? (croppingActive ? croppedImage : encodeFilePath(path)) : encodeFilePath(thumbnailPath)} alt={name} style={getBlurStyle(mediaStyle)} loading="lazy" class:loading={!loaded} class="hideError" />
                    {/if}
                    <img src={type !== "video" && useOriginal ? (croppingActive ? croppedImage : encodeFilePath(path)) : encodeFilePath(thumbnailPath)} alt={name} style={mediaStyleString} loading="lazy" class:loading={!loaded} class:hideError={ghost} on:error={reload} on:load={() => (loaded = true)} />
                {/key}
            {/if}
            {#if type === "video" && useOriginal && !ghost}
                {#if mediaStyle.fit === "blur"}
                    <video bind:this={videoBlurElem} style={getBlurStyle(mediaStyle)} src={encodeFilePath(path)} muted>
                        <track kind="captions" />
                    </video>
                {/if}
                <video style={mediaStyleString} bind:this={videoElem} on:error={reload} src={encodeFilePath(path)} on:canplaythrough={getCurrentDuration} muted>
                    <track kind="captions" />
                </video>
            {/if}
        {/if}
    {/key}
</div>

<style>
    .main {
        width: 100%;
        height: 100%;
        position: relative;
        display: flex;
        justify-content: center;
        align-items: center;

        overflow: hidden;
    }

    img {
        line-break: anywhere;
    }

    img.loading {
        opacity: 0;
        position: absolute;
        pointer-events: none;
    }

    img.hideError {
        color: transparent;
    }

    /* canvas,
  .main :global(img) {
    width: 100%;
    height: 100%;
    object-fit: cover;
  } */
</style>
