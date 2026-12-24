<script lang="ts">
    import type { MediaStyle } from "../../../../types/Main"
    import type { Styles } from "../../../../types/Settings"
    import type { OutBackground, Transition } from "../../../../types/Show"
    import { media, outputs, playerVideos, special } from "../../../stores"
    import type { IntroState } from "../../../utils/crossfade"
    import BmdStream from "../../drawer/live/BMDStream.svelte"
    import NdiStream from "../../drawer/live/NDIStream.svelte"
    import OmtStream from "../../drawer/live/OMTStream.svelte"
    import VdoNinjaStream from "../../drawer/live/VDONinjaStream.svelte"
    import { getMediaStyle } from "../../helpers/media"
    import Player from "../../system/Player.svelte"
    import Camera from "../Camera.svelte"
    import OutputTransition from "../transitions/OutputTransition.svelte"
    import WebsiteMirror from "../WebsiteMirror.svelte"
    import Window from "../Window.svelte"
    import Media from "./Media.svelte"
    import { mediaLayersEnabled } from "./mediaLayers"

    export let outputId = ""

    export let data: OutBackground
    export let transition: Transition
    export let fadingOut = false
    export let currentStyle: Styles | null = null
    export let animationStyle = ""
    export let mirror = false
    export let introState: IntroState = "auto"

    $: id = data.path || data.id || ""

    let type = "media"
    $: type = data.type || "media"
    $: if (type === "video" || type === "image") type = "media"

    // the worker can composite it only when the page changes nothing but its opacity
    $: fadeOnly = [transition?.in?.type || transition?.type, transition?.out?.type || transition?.type].every((t) => !t || t === "fade" || t === "none")
    $: layerable = $mediaLayersEnabled && !mirror && !!outputId && fadeOnly && !animationStyle && !$outputs[outputId]?.transparent

    let mediaStyle: MediaStyle = {}
    $: if (data && currentStyle) mediaStyle = getMediaStyle($media[id], currentStyle) // { ...$media[id], ...data }
</script>

<OutputTransition {transition} inTransition={transition.in} outTransition={transition.out} {introState} on:outrostart={() => (fadingOut = true)} on:outrostart>
    {#if type === "media"}
        <!-- on:ended={videoEnded} -->
        <Media {outputId} path={id} {data} {animationStyle} {mirror} {mediaStyle} {fadingOut} {layerable} on:loaded />
    {:else if type === "screen"}
        <Window {id} class="media" style="width: 100%;height: 100%;" on:loaded />
    {:else if type === "ndi"}
        {#key id}
            <NdiStream screen={{ id, name: "" }} background outputBackground {mirror} {outputId} on:loaded />
        {/key}
    {:else if type === "omt"}
        {#key id}
            <OmtStream screen={{ id, name: "" }} background outputBackground {mirror} {outputId} on:loaded />
        {/key}
    {:else if type === "blackmagic"}
        <BmdStream screen={{ id, name: "" }} background outputBackground {mirror} {outputId} on:loaded />
    {:else if type === "vdo"}
        {#key id}
            <VdoNinjaStream screen={{ id, name: "" }} background outputBackground {outputId} on:loaded />
        {/key}
    {:else if type === "camera"}
        <Camera {id} groupId={data.cameraGroup || ""} class="media" style="width: 100%;height: 100%;" on:loaded />
    {:else if type === "player" && $playerVideos[id]?.type === "website"}
        {#key id}
            <WebsiteMirror {id} fit={mediaStyle.fit} on:loaded />
        {/key}
    {:else if type === "player"}
        <!-- prevent showing controls in output -->
        {#if $special.hideCursor || $playerVideos[id]?.type !== "youtube"}<div class="overlay" />{/if}
        <!-- on:ended={videoEnded} -->
        <Player {outputId} {id} {mirror} on:loaded />
    {/if}
</OutputTransition>

<style>
    /* div :global(.media) {
        max-width: 100%;
        max-height: 100%;
    } */

    .overlay {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: transparent;
        z-index: 1;
    }
</style>
