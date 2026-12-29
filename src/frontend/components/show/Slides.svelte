<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { activeEdit, activeFocus, activePage, activePopup, alertMessage, cachedShowsData, categories, focusMode, groups, lessonsLoaded, notFound, outLocked, outputs, outputSlideCache, showsCache, slidesOptions, special, templates } from "../../stores"
    import { hasNewerUpdate, wait } from "../../utils/common"
    import { getAccess } from "../../utils/profile"
    import { videoExtensions } from "../../values/extensions"
    import { customActionActivation } from "../actions/actions"
    import { loadCustomFonts } from "../helpers/fonts"
    import { history } from "../helpers/history"
    import { encodeFilePath, getExtension } from "../helpers/media"
    import { getActiveOutputs, refreshOut, setOutput } from "../helpers/output"
    import { getCachedShow } from "../helpers/show"
    import { checkActionTrigger, getFewestOutputLines, getFewestOutputLinesReveal, getItemWithMostLines, updateOut } from "../helpers/showActions"
    import { _show } from "../helpers/shows"
    import T from "../helpers/T.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import Loader from "../main/Loader.svelte"
    import SkeletonSlide from "../slide/SkeletonSlide.svelte"
    import Slide from "../slide/Slide.svelte"
    import Autoscroll from "../system/Autoscroll.svelte"
    import Center from "../system/Center.svelte"
    import DropArea from "../system/DropArea.svelte"
    import ShowHeader from "./ShowHeader.svelte"

    export let showId: string
    export let layout = ""
    export let projectIndex = -1

    $: currentShow = $showsCache[showId]
    $: activeLayout = layout || $showsCache[showId]?.settings?.activeLayout
    $: layoutSlides = currentShow ? getCachedShow(showId, activeLayout, $cachedShowsData)?.layout || [] : []

    let hasMounted = false
    let isDestroyed = false
    onMount(() => {
        // don't double render all slides on first load because of cachedShowsData update
        setTimeout(() => (hasMounted = true), 80)

        // custom fonts
        loadCustomFonts(currentShow?.settings?.customFonts || [])
    })

    onDestroy(() => {
        isDestroyed = true
        if (timeout && typeof timeout !== "boolean") clearTimeout(timeout)
        if (templateTimeout) clearTimeout(templateTimeout)
        if (loadingTimeout) clearTimeout(loadingTimeout)
        if (lessonsTimeout) clearTimeout(lessonsTimeout)
        if (nextScrollTimeout) clearTimeout(nextScrollTimeout)
    })

    // fix broken media
    $: if (showId) fixBrokenMedia()
    function fixBrokenMedia() {
        if (!currentShow) return

        // don't update all shows if there is nothing to fix
        const hasBrokenMedia = Object.values(currentShow.layouts || {}).some((layout) => Array.isArray(layout.slides) && layout.slides.some((slide) => slide?.background && !currentShow.media?.[slide.background]))
        if (!hasBrokenMedia) return

        showsCache.update((a) => {
            if (!a[showId]) return a
            Object.entries(currentShow.layouts || {}).forEach(([layoutId, layout]) => {
                if (Array.isArray(layout.slides)) {
                    layout.slides.forEach((slide, i) => {
                        if (!slide) return
                        let backgroundId = slide.background
                        if (backgroundId && !currentShow.media[backgroundId]) {
                            if (a[showId].layouts?.[layoutId]?.slides?.[i]) {
                                delete a[showId].layouts[layoutId].slides[i].background
                            }
                        }
                    })
                }
            })
            return a
        })
    }

    let shouldSkipSmooth = 0
    $: if (showId) {
        offset = 0
        shouldSkipSmooth++
    }

    let scrollElem: HTMLElement | undefined
    let offset = -1
    $: setTimeout(() => updateOffset({ $outputs, showId }))
    async function updateOffset(_updater: any) {
        if (!scrollElem) return
        if (await hasNewerUpdate("SHOWS_SCROLL_OFFSET", 10)) return

        let output = $outputs[activeOutputs[0]]
        if (output?.out?.slide && showId === output.out.slide.id && activeLayout === output.out.slide.layout) {
            let columns = mode === "grid" || mode === "grouped" ? ($slidesOptions.columns > 2 ? $slidesOptions.columns : 0) : 1
            let index = Math.max(0, (output.out.slide.index || 0) - columns)
            const slideElems = scrollElem?.querySelectorAll(".grid > .main")
            offset = ((slideElems?.[index] as HTMLElement)?.offsetTop || 5) - 5
        }
    }

    let nextScrollTimeout: NodeJS.Timeout | null = null
    let disableAutoScroll = false
    function slideClick(e: any, index: number) {
        // TODO: duplicate function of "preview:126 - updateOut"
        if ($outLocked || e.ctrlKey || e.metaKey || e.shiftKey) return

        customActionActivation("slide_click")

        let slideRef = _show(showId).layouts([activeLayout]).ref()[0] || []

        let data = slideRef[index]?.data
        checkActionTrigger(data, index)
        // allow custom actions to trigger first
        setTimeout(() => {
            // get line
            let outputId = getActiveOutputs($outputs, true, true, true)[0]
            let currentOutput = $outputs[outputId] || {}
            let outSlide = currentOutput.out?.slide || null
            let amountOfLinesToShow = getFewestOutputLines()
            let showSlide = _show(showId).slides([slideRef[index]?.id]).get()?.[0]
            let line = 0
            if (outSlide && outSlide.id === showId && outSlide.layout === activeLayout && outSlide.index === index && amountOfLinesToShow > 0) {
                line = (outSlide.line || 0) + amountOfLinesToShow

                let slideLines = showSlide ? getItemWithMostLines(showSlide) : 0
                // loop back to line start
                if (line >= slideLines) line = 0
            }

            // get item click reveal
            const clickRevealItems = Array.isArray(showSlide?.items) ? showSlide.items.filter((a) => a?.clickReveal) : []
            const isRevealed = clickRevealItems.length ? !!outSlide?.itemClickReveal : true
            let itemClickReveal = false
            if (outSlide && outSlide.id === showId && outSlide.layout === activeLayout && outSlide.index === index && clickRevealItems.length) {
                // WIP this does not toggle on click
                itemClickReveal = true
            }

            // get lines reveal
            const linesRevealItems = Array.isArray(showSlide?.items) ? showSlide.items.filter((a) => a?.lineReveal) : []
            let revealCount = outSlide?.revealCount ?? 0
            if (outSlide && outSlide.id === showId && outSlide.layout === activeLayout && outSlide.index === index && linesRevealItems.length && isRevealed) {
                revealCount++

                // loop back to start
                let maxLines = getItemWithMostLines({ items: linesRevealItems })
                if (revealCount > maxLines) revealCount = 0
            } else revealCount = 0

            setOutput("slide", { id: showId, layout: activeLayout, index, line, revealCount, itemClickReveal })
            updateOut(showId, index, slideRef, !e.altKey)
        })

        // set to active in focus mode
        if ($focusMode) {
            activeFocus.set({ id: showId, index: projectIndex, type: "show" })
            return
        }

        // don't auto scroll if clicking with mouse!
        disableAutoScroll = true
        if (nextScrollTimeout) return
        nextScrollTimeout = setTimeout(() => {
            nextScrollTimeout = null
            disableAutoScroll = false
        }, 500)
    }

    // disable slides that is after end (only visual)
    let endIndex: null | number = null
    $: {
        if (layoutSlides.length) {
            let index = layoutSlides.findIndex((a) => a.end === true && a.disabled !== true)
            if (index >= 0) endIndex = index
            else endIndex = null
        } else endIndex = null
    }

    $: gridMode = mode === "grid" || mode === "simple" || mode === "groups" || mode === "grouped"

    // apply any group templates whenever a new slide group is added/updated
    let previousTemplateSignature = ""
    $: if (showId && loaded) {
        const templateSignature = layoutSlides
            .map((layoutSlide) => {
                const slide = currentShow?.slides?.[layoutSlide.id]
                const slideTemplate = slide?.settings?.template
                const groupTemplate = slide?.globalGroup && $groups[slide.globalGroup]?.template
                return slideTemplate || groupTemplate || ""
            })
            .join("|")

        if (templateSignature && templateSignature !== previousTemplateSignature) scheduleTemplateUpdate()
        previousTemplateSignature = templateSignature
    }

    // update show by its template
    $: if (showId && loaded) scheduleTemplateUpdate()
    let templateTimeout: NodeJS.Timeout | null = null
    function scheduleTemplateUpdate() {
        if (templateTimeout) clearTimeout(templateTimeout)
        templateTimeout = setTimeout(updateTemplate, 100)
    }
    function updateTemplate() {
        if (!loaded) return

        let currentTemplate = currentShow?.settings?.template || ""
        let createItems = false

        // override with category template if any
        const categoryTemplate = $categories[currentShow?.category || ""]?.template || ""
        if (categoryTemplate && $templates[categoryTemplate]) {
            currentTemplate = categoryTemplate
            createItems = true
        }

        history({ id: "TEMPLATE", save: false, newData: { id: currentTemplate, data: { createItems } }, location: { page: "show" } })
    }

    $: if (showId && $special.capitalize_words) capitalizeWords()
    function capitalizeWords() {
        if (isDestroyed || !showId) return
        // keep letters and spaces
        // const regEx = /[^a-zA-Z\s]+/

        let capitalized = false
        let slides = _show(showId).get("slides") || {}
        Object.keys(slides).forEach((slideId) => {
            let slide = slides[slideId]
            if (!Array.isArray(slide?.items)) return

            slide.items.forEach((item) => {
                if (!Array.isArray(item?.lines)) return

                item.lines.forEach((line) => {
                    if (!Array.isArray(line?.text)) return

                    line.text.forEach((text) => {
                        let newValue = capitalize(text.value)
                        if (text.value !== newValue) capitalized = true
                        text.value = newValue
                    })
                })
            })
        })

        if (!capitalized) return

        showsCache.update((a) => {
            a[showId].slides = slides
            return a
        })

        function capitalize(value: string) {
            $special.capitalize_words.split(",").forEach((word) => {
                let newWord = word.trim()
                if (!newWord.length) return

                // match whole words, respecting Unicode letters (accented characters)
                const regEx = new RegExp(`(?<!\\p{L})${newWord.toLowerCase()}(?!\\p{L})`, "giu")
                value = value.replace(regEx, (match) => {
                    // always capitalize: newWord.charAt(0).toUpperCase() + newWord.slice(1)
                    // use the input case styling (meaning all uppercase/lowercase also works)
                    // but don't change anything if the text is already fully uppercase
                    return match === match.toUpperCase() ? match : newWord
                })
            })

            return value
        }
    }

    let altTimeout: NodeJS.Timeout | null = null
    let altTemp = false
    let altKeyPressed = false
    function keydown(e: KeyboardEvent) {
        if (!e.altKey && altTimeout) clearTimeout(altTimeout)

        if (e.altKey) {
            if (altTemp) return
            altTemp = true
            // e.preventDefault()

            // only activate alt preview hide after a little time (still works instantly)
            altTimeout = setTimeout(() => {
                if (altTemp && document.hasFocus()) altKeyPressed = true
            }, 300)
        }
    }
    function keyup(e) {
        if (e.altKey) return

        altTemp = false
        altKeyPressed = false
    }
    function blurred() {
        altTemp = false
        altKeyPressed = false
    }

    $: activeOutputs = getActiveOutputs($outputs, false, true)

    let activeSlides: any[] = []
    $: {
        activeSlides = []
        activeOutputs.forEach((a) => {
            let currentOutput = $outputs[a]
            if (!currentOutput || currentOutput.stageOutput) return

            // let currentStyle = $styles[currentOutput?.style || ""] || {}
            let outSlide = currentOutput.out?.slide || $outputSlideCache[a] || {}

            if (activeSlides[outSlide.index] || outSlide.id !== showId || outSlide.layout !== activeLayout) return
            if (projectIndex !== -1 && outSlide.projectIndex !== undefined && outSlide.projectIndex !== projectIndex) return

            let ref = outSlide?.id === "temp" ? [{ temp: true, items: outSlide.tempItems, id: "" }] : _show(outSlide.id).layouts([outSlide.layout]).ref()[0] || []
            let showSlide = outSlide.index !== undefined ? _show(outSlide.id).slides([ref[outSlide.index]?.id]).get()?.[0] : null

            // get progress of current line division
            // let amountOfLinesToShow: number = currentStyle.lines !== undefined ? Number(currentStyle.lines) : 0
            let amountOfLinesToShow: number = getFewestOutputLines($outputs)
            let lineIndex = 0
            let maxLines = 0
            if (amountOfLinesToShow > 0) {
                let slideLines = showSlide ? getItemWithMostLines(showSlide) : null

                maxLines = slideLines && amountOfLinesToShow < slideLines ? Math.ceil(slideLines / amountOfLinesToShow) : 0

                let outputLine = amountOfLinesToShow && outSlide ? outSlide.line || 0 : null
                let linesPercentage = slideLines && outputLine !== null ? outputLine / slideLines : 0
                lineIndex = maxLines !== null ? Math.floor(maxLines * linesPercentage) : 0

                if (!maxLines) maxLines = 1
            }

            // lines reveal
            const linesRevealItems = (showSlide?.items || []).filter((a) => a?.lineReveal)
            if (linesRevealItems.length) {
                lineIndex = getFewestOutputLinesReveal($outputs) - 1
                maxLines = getItemWithMostLines({ items: linesRevealItems })
            }

            activeSlides[outSlide.index] = {
                color: $outputs[a].color,
                line: lineIndex,
                maxLines,
                cached: !currentOutput.out?.slide,
                clickRevealed: !!currentOutput.out?.slide?.itemClickReveal
            }
        })
    }

    let profile = getAccess("shows")
    $: isLocked = currentShow?.locked || profile.global === "read" || profile[currentShow?.category || ""] === "read"

    function createSlide() {
        if (isLocked) return

        history({ id: "SLIDES" })
        activeEdit.set({ type: "show", slide: 0, items: [] })
        activePage.set("edit")
    }

    // lazy loader

    let lazyLoader = 1
    let timeout: NodeJS.Timeout | true | null = null
    let loaded = false

    // reset loading when changing view modes
    $: if (showId || activeLayout) loaded = false

    $: if (!loaded && !lazyLoading && layoutSlides?.length) {
        lazyLoading = true
        lazyLoader = 0
        startLazyLoader()
    }

    $: isLessons = currentShow?.reference?.type === "lessons"
    // let showLessonsAlert: boolean = false
    let lessonsFailed = 0
    // let currentTries: number = 0
    let lessonsTimeout: NodeJS.Timeout | null = null

    $: if (isLessons && $lessonsLoaded) startLazyLoader()

    let lazyLoading = false
    function startLazyLoader() {
        if (isDestroyed || !layoutSlides || timeout) return

        if (lazyLoader >= layoutSlides.length) {
            loaded = true
            lazyLoading = false

            return
        }

        // check that media has loaded
        if (isLessons) {
            timeout = true
            if (lessonsTimeout) clearTimeout(lessonsTimeout)

            let count = $lessonsLoaded[showId]
            if (count === undefined) {
                lessonsTimeout = setTimeout(async () => {
                    // might already be done (check first slide)
                    let mediaId = layoutSlides[lazyLoader]?.background
                    let mediaPath = currentShow.media?.[mediaId]?.path || ""
                    let exists = await checkImage(mediaPath)

                    if (exists) {
                        // it exists before it's fully downloaded
                        if (lazyLoader > 0) await wait(1000)

                        lazyLoader = layoutSlides.length
                        loaded = true
                        lazyLoading = false

                        return
                    }

                    // could not load
                    lazyLoader++
                    lessonsFailed++
                    startLazyLoader()
                }, 800)

                timeout = null
                return
            }

            let downloaded = count.finished + count.failed

            // ensure media is loaded before initializing cache loading
            lazyLoader = downloaded
            lessonsFailed = count.failed

            if (downloaded < layoutSlides.length) {
                alertMessage.set(`Please wait! Downloading Lessons.church media ${downloaded + 1}/${layoutSlides.length} ...`)
                activePopup.set("alert")
            } else {
                if (lessonsFailed) alertMessage.set(`Something went wrong!<br>Could not get ${count.failed} files of total ${layoutSlides.length}!<br><br>The files might have expired, but you can try importing again`)
                else alertMessage.set(`Downloaded ${layoutSlides.length} files!`)
                activePopup.set("alert")

                loaded = true
                lazyLoading = false
                lessonsLoaded.set({})
            }

            timeout = null
            return
        }

        timeout = setTimeout(next, 50)

        function next() {
            if (isDestroyed) return

            // start small (e.g. 4) and double each step up to a max batch size of 32 (or 128 in focusMode)
            const currentBatch = lazyLoader === 0 ? 4 : Math.min($focusMode ? 128 : 32, lazyLoader * 2)
            lazyLoader += currentBatch
            if (timeout && typeof timeout !== "boolean") clearTimeout(timeout)
            timeout = null
            startLazyLoader()
        }
    }

    function checkImage(src: string) {
        let isVideo = videoExtensions.includes(getExtension(src))
        let media: HTMLImageElement | HTMLVideoElement = new Image()
        if (isVideo) media = document.createElement("video")

        return new Promise((resolve) => {
            let hasLoaded = false
            if (isVideo) media.onloadeddata = onLoaded
            else media.onload = onLoaded

            media.onerror = () => {
                if (hasLoaded) return
                resolve(false)
            }

            media.src = encodeFilePath(src)

            function onLoaded() {
                hasLoaded = true
                resolve(true)
            }
        })
    }

    let loading = false
    $: if (showId) startLoading()
    $: if ($notFound.show?.includes(showId)) loading = false
    let loadingTimeout: NodeJS.Timeout | null = null
    function startLoading() {
        loading = true
        if (loadingTimeout) clearTimeout(loadingTimeout)
        loadingTimeout = setTimeout(() => {
            loading = false
        }, 8000)
    }

    $: mode = isLessons ? "grid" : $slidesOptions.mode
</script>

<!-- TODO: tab enter not woring -->

<svelte:window on:keydown={keydown} on:keyup={keyup} on:mousedown={keyup} on:blur={blurred} />

<div class="main" class:padding={!$focusMode} style="display: contents;">
    <Autoscroll class={$focusMode || isLocked ? "" : "context #shows__close"} {offset} disabled={disableAutoScroll} {shouldSkipSmooth} bind:scrollElem style="display: flex;">
        <DropArea id="all_slides" selectChildren>
            <DropArea id="slides" hoverTimeout={0} selectChildren>
                {#if !$focusMode}
                    <ShowHeader {showId} hideOptions={!layoutSlides?.length} />
                {/if}

                {#if $showsCache[showId] === undefined}
                    <Center faded={!loading}>
                        {#if loading}
                            <Loader />
                        {:else}
                            <T id="error.no_show" />
                        {/if}
                    </Center>
                {:else}
                    <div class="grid" style={$focusMode ? "" : "padding-bottom: 60px;"}>
                        {#if layoutSlides.length}
                            {#each layoutSlides as slide, i}
                                {@const currentSlide = currentShow?.slides?.[slide.id] || (slide.id === "fake_empty" ? { group: null, color: null, settings: {}, notes: "", items: [] } : undefined)}

                                {#if mode === "grouped" && i > 0 && currentSlide?.group !== null}
                                    <div class="group-break" />
                                {/if}

                                {#if hasMounted && (loaded || i < lazyLoader)}
                                    {#if currentSlide && (mode === "grid" || mode === "groups" || mode === "grouped" || !slide.disabled) && (mode !== "groups" || currentSlide.group !== null || activeSlides[i] !== undefined)}
                                        <Slide {showId} slide={currentSlide} show={currentShow} {layoutSlides} layoutSlide={slide} index={i} color={slide.color} output={activeSlides[i]} active={activeSlides[i] !== undefined} {endIndex} list={!gridMode} columns={$slidesOptions.columns} icons {altKeyPressed} disableThumbnails={isLessons && !loaded} centerPreview on:click={(e) => slideClick(e, i)} />
                                    {/if}
                                {:else}
                                    <SkeletonSlide slide={currentSlide} index={i} color={slide.color} columns={$slidesOptions.columns} active={activeSlides[i] !== undefined} on:click={(e) => slideClick(e, i)} />
                                {/if}
                            {/each}
                        {:else if $focusMode}
                            <Center faded>
                                <T id="empty.slides" />
                            </Center>
                        {:else}
                            <Center absolute>
                                <span style="opacity: 0.5;font-size: 2em;margin-bottom: 10px;"><T id="empty.slides" /></span>

                                <MaterialButton variant="outlined" disabled={isLocked} icon="add" title="tooltip.project" style="justify-content: start;padding: 8px 14px;" on:click={createSlide}>
                                    <T id="new.slide" />
                                </MaterialButton>
                            </Center>
                        {/if}
                    </div>
                {/if}
            </DropArea>
        </DropArea>
    </Autoscroll>
</div>

<style>
    .grid {
        display: flex;
        flex-wrap: wrap;
        padding: 5px;
    }

    .group-break {
        flex-basis: 100%;
        height: 0;
    }
</style>
