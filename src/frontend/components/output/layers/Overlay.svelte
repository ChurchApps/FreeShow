<script lang="ts">
    import { onDestroy } from "svelte"
    import type { Item, Transition } from "../../../../types/Show"
    import { shouldItemBeShown } from "../../edit/scripts/itemHelpers"
    import { clone } from "../../helpers/array"
    import Textbox from "../../slide/Textbox.svelte"
    import SlideItemTransition from "../transitions/SlideItemTransition.svelte"

    export let outputId: string
    export let isClearing = false

    export let id: string = ""
    export let overlay: { items: Item[]; [key: string]: any }
    export let mirror = false
    export let preview = false
    export let transition: Transition
    export let styleIdOverride = ""

    $: transitionEnabled = !!((transition.type !== "none" && transition.duration) || transition.in || transition.out)

    let currentItems: Item[] = []
    let show = false
    // new key each time, or Svelte 5 brings back the previous items that are still fading out
    let showVersion = 0

    $: if (overlay?.items !== undefined && JSON.stringify(overlay.items) !== JSON.stringify(currentItems)) updateItems()

    // WIP similar to SlideContent.svelte
    let timeout: NodeJS.Timeout | null = null
    function updateItems() {
        show = false

        // wait for previous items to start fading out (svelte will keep them until the transition is done!)
        if (timeout) clearTimeout(timeout)
        timeout = setTimeout(() => {
            currentItems = clone(overlay.items || [])
            showVersion++
            show = true
        })
    }

    const showItemRef = { outputId, type: "default" }
    let conditionsUpdater = 0
    let isMic = false
    $: isMic = JSON.stringify(currentItems.map((a) => a?.conditions) || "").includes('"element":"volume"')

    let updaterInterval: NodeJS.Timeout
    $: {
        clearInterval(updaterInterval)
        updaterInterval = setInterval(
            () => {
                if (isClearing || !Array.isArray(currentItems)) return
                if (currentItems.find((a) => a?.conditions)) conditionsUpdater++
            },
            isMic ? 100 : 300
        )
    }
    onDestroy(() => clearInterval(updaterInterval))
</script>

{#key show && showVersion}
    {#each currentItems as item}
        {#if show && shouldItemBeShown(item, (item.type || "text") === "text" ? [] : currentItems, showItemRef, conditionsUpdater)}
            {@const itemTransitionEnabled = (!mirror || preview) && transitionEnabled}

            <SlideItemTransition transitionEnabled={itemTransitionEnabled} {isClearing} {preview} globalTransition={transition} {item} let:customItem>
                <Textbox item={customItem} ref={{ type: "overlay", id }} {mirror} {preview} {outputId} {styleIdOverride} updateDynamicValues={!isClearing} />
            </SlideItemTransition>
        {/if}
    {/each}
{/key}
