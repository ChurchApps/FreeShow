<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import type { ProjectShowRef } from "../../../../types/Projects"
    import { activeFocus, activeProject, outputs, projects } from "../../../stores"
    import Icon from "../../helpers/Icon.svelte"
    import { getActiveOutputs } from "../../helpers/output"
    import T from "../../helpers/T.svelte"
    import Loader from "../../main/Loader.svelte"
    import Preview from "../../output/preview/Preview.svelte"
    import Center from "../../system/Center.svelte"
    import { getAllProjectItems } from "./focus"
    import FocusItem from "./FocusItem.svelte"

    const SLIDE_WIDTH = 180
    const ACTIVE_WIDTH = 360

    $: projectId = $activeProject || ""
    $: project = $projects[projectId]

    let listElem: HTMLElement | undefined
    let horizontalScrollRaf: number | null = null
    let horizontalTargetScroll: number | null = null
    let settleTimeout: ReturnType<typeof setTimeout> | null = null
    let lastHorizontalKey = ""

    $: outputId = getActiveOutputs($outputs, true, true, true)[0] || ""
    $: output = $outputs[outputId]
    $: outputShowId = output?.out?.slide?.id
    $: outputShowProjectIndex = output?.out?.slide?.projectIndex
    $: outputIndex = output?.out?.slide?.index

    $: if (outputShowId !== undefined || outputIndex !== undefined) scrollToActive()

    function scrollToActive() {
        if (!listElem || !outputShowId) return

        const index = outputShowProjectIndex !== undefined ? outputShowProjectIndex : (project?.shows || []).findIndex((item) => item.id === outputShowId)
        if (index < 0) return

        const slideIndex = outputIndex || 0
        const id = "id_" + getId(outputShowId) + "_" + index
        const key = `${id}_${slideIndex}`
        if (key === lastHorizontalKey) return
        lastHorizontalKey = key

        function updateTarget() {
            if (!listElem) return false
            const elem = listElem.querySelector("#" + id) as HTMLElement
            const container = listElem.closest(".focus-horizontal-center") as HTMLElement | null
            if (!elem || !container) return false
            horizontalTargetScroll = Math.max(0, (elem.offsetLeft || 0) + slideIndex * SLIDE_WIDTH + ACTIVE_WIDTH / 2 - container.clientWidth / 2)
            return true
        }

        requestAnimationFrame(() =>
            requestAnimationFrame(() => {
                if (!updateTarget()) return

                // Re-measure once after the 0.2s slide width transition settles
                if (settleTimeout) clearTimeout(settleTimeout)
                settleTimeout = setTimeout(() => {
                    if (`${id}_${slideIndex}` === lastHorizontalKey) updateTarget()
                }, 220)

                if (horizontalScrollRaf !== null) return
                const step = () => {
                    if (horizontalTargetScroll === null || !listElem) {
                        horizontalScrollRaf = null
                        return
                    }
                    const c = listElem.closest(".focus-horizontal-center") as HTMLElement | null
                    if (!c) {
                        horizontalScrollRaf = null
                        return
                    }
                    const diff = horizontalTargetScroll - c.scrollLeft
                    if (Math.abs(diff) < 1) {
                        c.scrollLeft = horizontalTargetScroll
                        horizontalScrollRaf = null
                        return
                    }
                    c.scrollLeft += diff * 0.25
                    horizontalScrollRaf = requestAnimationFrame(step)
                }
                horizontalScrollRaf = requestAnimationFrame(step)
            })
        )
    }

    function handleKeydown(e: KeyboardEvent) {
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable))) {
            e.preventDefault()
        }
    }

    function handleWheel(e: WheelEvent) {
        cancelAutoScroll()
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            const container = e.currentTarget as HTMLElement
            const multiplier = e.altKey ? 4 : 1
            container.scrollLeft += e.deltaY * multiplier
            e.preventDefault()
        }
    }

    function cancelAutoScroll() {
        horizontalTargetScroll = null
        if (settleTimeout) {
            clearTimeout(settleTimeout)
            settleTimeout = null
        }
        if (horizontalScrollRaf !== null) {
            cancelAnimationFrame(horizontalScrollRaf)
            horizontalScrollRaf = null
        }
    }

    function handleScroll(e: Event) {
        if (horizontalScrollRaf !== null || !listElem || !project?.shows) return
        const container = e.currentTarget as HTMLElement
        const center = container.scrollLeft + container.clientWidth / 2
        const items = Array.from(listElem.querySelectorAll(".focusId")) as HTMLElement[]

        let focusedId = ""
        for (const a of items) {
            if (a.offsetLeft <= center && center <= a.offsetLeft + a.offsetWidth) {
                focusedId = a.id
                break
            }
        }
        if (!focusedId) return

        const index = Number(focusedId.split("_")[2])
        const projectItem = project.shows[index]
        if (!projectItem || $activeFocus.index === index) return

        activeFocus.set({ id: projectItem.id, index, type: projectItem.type })
    }

    onDestroy(cancelAutoScroll)

    function getId(text: string) {
        if (typeof text !== "string") return ""
        return text.replace(/[^a-zA-Z0-9]+/g, "")
    }

    // don't refresh list unless order changes
    let projectsItemsList: ProjectShowRef[] = []
    onMount(() => {
        updateProjectItemsList()
        setTimeout(() => {
            lastHorizontalKey = ""
            scrollToActive()
        }, 100)
    })
    $: projectItems = (project?.shows || []).map((a) => a.id || a.name).join(",")
    $: if (projectItems) updateProjectItemsList()
    function updateProjectItemsList() {
        projectsItemsList = project?.shows || []
    }
</script>

<svelte:window on:keydown={handleKeydown} />

<div class="focus-horizontal-layout">
    <div class="focus-top">
        <Preview />
    </div>

    <div class="focus-horizontal-center" on:wheel={handleWheel} on:pointerdown={cancelAutoScroll} on:touchstart={cancelAutoScroll} on:scroll={handleScroll}>
        {#await getAllProjectItems(projectsItemsList)}
            <Center>
                <Loader />
            </Center>
        {:then list}
            {#if list.length}
                <div class="list" bind:this={listElem}>
                    {#each list as item, i}
                        <div id={"id_" + getId(item.id) + "_" + i} class="focusId" class:focused={$activeFocus.id === item.id} class:outputted={outputShowId && item.id === outputShowId}>
                            <div class="name" style={item.color ? `border-bottom: 2px solid ${item.color}` : ""}>
                                <span class="sticky-label">
                                    <Icon id={item.icon || "noIcon"} custom={(item.type || "show") === "show"} white={$activeFocus.id !== item.id} right />
                                    <p>{item.name}</p>
                                </span>
                            </div>

                            <div class="focus-content">
                                <FocusItem show={{ ...item, index: i }} />
                            </div>
                        </div>
                    {/each}
                </div>
            {:else}
                <Center faded>
                    <T id="empty.general" />
                </Center>
            {/if}
        {/await}
    </div>
</div>

<style>
    .focus-horizontal-layout {
        display: flex;
        flex-direction: column;
        flex: 1;
        width: 100%;
        height: 100%;
        overflow: hidden;
    }

    .focus-top {
        flex: 1;
        min-height: 0;
        width: 100%;
        background-color: var(--primary-darkest);
        border-bottom: 2px solid var(--primary-lighter);
        overflow: hidden;
        display: flex;
        flex-direction: column;
    }

    .focus-top :global(#previewArea) {
        height: 100%;
        width: 100%;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        position: relative;
    }

    .focus-top :global(#previewArea .top) {
        flex: 1;
        min-height: 0;
        align-self: center;
        max-width: 100%;
        display: flex;
        justify-content: center;
        align-items: center;
        overflow: hidden;
    }

    .focus-top :global(#previewArea .top .multipleOutputs) {
        height: 100%;
        width: 100%;
        display: flex;
        flex-wrap: nowrap;
        justify-content: center;
        align-items: center;
        gap: 6px;
        overflow: hidden;
    }

    .focus-top :global(#previewArea .top .outputPreview) {
        flex: 0 1 auto;
        height: 100%;
        min-width: 0;
        display: flex;
        align-items: center;
        justify-content: center;
    }

    .focus-top :global(#previewArea .top .previewOutput) {
        height: 100%;
        width: auto;
        max-height: 100%;
        max-width: 100%;
    }

    .focus-top :global(#previewArea .section) {
        position: absolute;
        right: 8px;
        bottom: 8px;
        width: fit-content;
        min-width: min(360px, calc(100% - 16px));
        max-width: calc(100% - 16px);
        z-index: 20;
        margin: 0;
    }

    .focus-top :global(#previewArea .section.clear-btns) {
        bottom: 52px;
    }

    .focus-horizontal-center {
        position: relative;
        flex: 0 0 auto;
        height: fit-content;
        min-height: 0;
        background-color: var(--primary-darker);
        overflow-x: auto;
        overflow-y: hidden;
        scroll-behavior: auto;
    }

    .list {
        display: flex;
        flex-direction: row;
        align-items: stretch;
        width: max-content;
    }

    .focusId {
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        border-right: 1px solid var(--primary-lighter);
        content-visibility: auto;
        contain-intrinsic-size: auto 200px;
    }

    .name {
        width: 100%;
        background-color: var(--primary-darkest);
        border-bottom: 2px solid var(--primary-lighter);
        padding: 4px 8px;
        font-weight: 600;
        display: flex;
        align-items: center;
        white-space: nowrap;
    }

    .focusId.outputted .name {
        border-bottom-color: var(--secondary);
    }

    .focusId.focused .name :global(svg) {
        fill: var(--secondary);
    }

    .sticky-label {
        position: sticky;
        left: 8px;
        display: inline-flex;
        align-items: center;
        white-space: nowrap;
    }

    .focus-content {
        flex: 1;
        min-height: 242px;
        display: flex;
        align-items: flex-end;
        overflow: hidden;
        contain: layout style;
    }

    .focus-content :global(.notes) {
        align-self: flex-start;
        white-space: normal;
        word-break: break-word;
        max-width: 240px;
    }

    .list :global(.grid) {
        flex-wrap: nowrap;
        width: max-content;
        align-items: flex-end;
    }

    .list :global(.grid > *) {
        width: 180px !important;
        min-width: 180px !important;
        max-width: 180px !important;
        flex: 0 0 180px !important;
        transition:
            width 0.12s cubic-bezier(0.2, 0, 0, 1),
            min-width 0.12s cubic-bezier(0.2, 0, 0, 1),
            max-width 0.12s cubic-bezier(0.2, 0, 0, 1),
            flex-basis 0.12s cubic-bezier(0.2, 0, 0, 1);
    }

    .list :global(.grid > .active) {
        width: 360px !important;
        min-width: 360px !important;
        max-width: 360px !important;
        flex: 0 0 360px !important;
    }
</style>
