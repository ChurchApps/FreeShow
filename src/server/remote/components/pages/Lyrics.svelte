<script lang="ts">
    import { onDestroy } from "svelte"
    import { getGroupName } from "../../../common/util/show"
    import { GetLayout } from "../../util/output"
    import { send } from "../../util/socket"
    import { _set, activeShow, activeTab, outLayout, outShow, outSlide } from "../../util/stores"

    $: layout = $outShow ? GetLayout($outShow, $outLayout) : null
    $: _set("layout", layout)

    $: slides = $outShow?.slides || {}

    // highlight the tapped slide right away, until the app reports the new output
    let tappedIndex: number | null = null
    let tappedTimeout: any = null
    $: resetTapped($outSlide, $outShow)
    function resetTapped(..._: any[]) {
        clearTimeout(tappedTimeout)
        tappedIndex = null
    }
    onDestroy(() => clearTimeout(tappedTimeout))

    $: activeIndex = tappedIndex ?? $outSlide

    function click(e: any, index: number) {
        // scripture has no show to select from (only current & next), so navigate by click position
        if (!$outShow?.id) {
            if (e.clientX < window.innerWidth / 3) send("API:previous_slide")
            else send("API:next_slide")
            return
        }

        if (index === activeIndex) {
            // reveal lines if it exists
            const revealExists = slides[layout?.[index]?.id || ""]?.items?.find((item) => item.lineReveal || item.clickReveal)
            if (revealExists) send("API:next_slide")
            return
        }

        clearTimeout(tappedTimeout)
        tappedIndex = index
        // go back to the actual slide if nothing changed (e.g. output is locked)
        tappedTimeout = setTimeout(resetTapped, 2000)

        send("API:index_select_slide", { showId: $outShow.id, layoutId: $outLayout, index })
    }

    let lyricsScroll: any
    // auto scroll
    // WIP this does not work
    $: {
        if (lyricsScroll && outSlide !== null && $activeTab === "lyrics") {
            let offset = lyricsScroll.children[$outSlide || 0]?.offsetTop - lyricsScroll.offsetTop - 5
            lyricsScroll.scrollTo(0, offset - 50)
        }
    }

    function getName(group: string, layoutSlideId: string, index: number) {
        const name = $activeShow ? getGroupName({ show: $activeShow, showId: $activeShow?.id || "" }, layoutSlideId, group, index, true) : ""
        return name || "—"
    }
</script>

<div bind:this={lyricsScroll} class="lyrics">
    {#each layout || [] as layoutSlide, i (layoutSlide.id ? `${layoutSlide.id}-${i}` : `layout-${i}`)}
        {#if !layoutSlide.disabled}
            <span class="slide" class:active={activeIndex === i} role="button" tabindex="0" on:click={(e) => click(e, i)} on:keydown={(e) => e.key === "Enter" && click(e, i)}>
                <span class="group" style="opacity: 0.6;font-size: 0.8em;display: flex;justify-content: center;position: relative;">
                    <span style="left: 8px;position: absolute;">{i + 1}</span>
                    <span>{slides[layoutSlide.id]?.group === null ? "" : getName(slides[layoutSlide.id]?.group || "", layoutSlide.id, i)}</span>
                </span>
                {#each slides[layoutSlide.id]?.items || [] as item, itemIndex (item.id ? `${layoutSlide.id}-item-${item.id}` : `${layoutSlide.id}-item-${i}-${itemIndex}`)}
                    {#if item.lines}
                        <div class="lyric">
                            {#each item.lines as line, lineIndex (line.id ? `${layoutSlide.id}-line-${line.id}` : `${layoutSlide.id}-line-${i}-${lineIndex}`)}
                                <div class="break">
                                    {#each line.text || [] as text, textIndex (text.id ? `${layoutSlide.id}-text-${text.id}` : `${layoutSlide.id}-text-${i}-${textIndex}`)}
                                        <span>{@html text.value}</span>
                                    {/each}
                                </div>
                            {/each}
                        </div>
                    {:else}
                        <span style="opacity: 0.5;">—</span>
                    {/if}
                {/each}
            </span>
        {/if}
    {/each}
</div>

<style>
    .lyrics {
        flex: 1;
        display: flex;
        flex-direction: column;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 10px;
        scroll-behavior: smooth;
        /* FreeShow UI scrollbar */
        scrollbar-width: thin; /* Firefox */
        scrollbar-color: rgb(255 255 255 / 0.3) rgb(255 255 255 / 0.05);
    }
    .lyrics::-webkit-scrollbar {
        width: 8px;
        height: 8px;
    }
    .lyrics::-webkit-scrollbar-track,
    .lyrics::-webkit-scrollbar-corner {
        background: rgb(255 255 255 / 0.05);
    }
    .lyrics::-webkit-scrollbar-thumb {
        background: rgb(255 255 255 / 0.3);
        border-radius: 8px;
    }
    .lyrics::-webkit-scrollbar-thumb:hover {
        background: rgb(255 255 255 / 0.5);
    }
    .slide {
        padding: 5px;
        border: 2px solid transparent;
        border-radius: 4px;
        cursor: pointer;
    }
    .slide:active {
        background-color: var(--focus);
    }
    .slide.active {
        background-color: rgb(0 0 0 / 0.6);
        border-color: var(--secondary);
        box-shadow: inset 6px 0 0 var(--secondary);
    }
    .lyric {
        font-size: 1.1em;
        text-align: center;
        line-height: 1.6;
        margin: 0.45rem 0; /* gap between lyric blocks */
    }
    .lyric .break {
        margin-bottom: 0.25rem; /* gap between lines inside a lyric block */
    }
</style>
