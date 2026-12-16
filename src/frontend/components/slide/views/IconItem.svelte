<script lang="ts">
    import type { Item } from "../../../../types/Show"
    import { sanitizeSvg } from "../../../utils/sanitize"
    import Icon from "../../helpers/Icon.svelte"
    import { getStyles } from "../../helpers/style"

    export let item: Item
    export let ratio = 1

    $: shadow = getStyles(item?.style, true)?.["text-shadow"]
    $: dropShadowFilter = shadow ? `drop-shadow(${shadow})` : ""
    $: safeSvg = item.customSvg ? sanitizeSvg(item.customSvg) : ""
</script>

<div class="iconItem" style="display: contents;">
    {#if item.customSvg}
        <div class="customIcon" class:customColor={typeof item?.style === "string" && item.style.includes("color:") && !item.style.includes("color:;")} style={dropShadowFilter ? `filter: ${dropShadowFilter};` : ""}>
            {@html safeSvg}
        </div>
    {:else}
        <Icon style="zoom: {1 / ratio};{dropShadowFilter ? ` filter: ${dropShadowFilter};` : ''}" id={item.id || ""} fill white custom />
    {/if}
</div>

<style>
    .iconItem :global(svg) {
        position: absolute;
        top: 0;
        left: 0;
    }

    /* custom svg icon */

    .customIcon,
    .customIcon :global(svg) {
        width: 100%;
        height: 100%;
    }
    .customIcon.customColor :global(svg path) {
        fill: currentColor;
    }
</style>
