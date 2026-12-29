<script lang="ts">
    import { untrack } from "svelte"
    import type { ClickEvent } from "../../../types/Main"
    import { AudioPlayer } from "../../audio/audioPlayer"
    import { activeEdit, activeFocus, activePage, activeProject, activeShow, categories, editingProjectTemplate, effects, focusMode, globalTags, media, notFound, outLocked, outputs, overlayCategories, overlays, playerVideos, playingAudio, projects, projectTemplates, refreshEditSlide, shows, showsCache, special, styles, textCache } from "../../stores"
    import { translateText } from "../../utils/language"
    import { getAccess } from "../../utils/profile"
    import { customIconsColors } from "../../values/customIcons"
    import { outputtedColors } from "../helpers/activeOutput"
    import { history, historyAwait } from "../helpers/history"
    import Icon from "../helpers/Icon.svelte"
    import { encodeFilePath, getExtension, getFileName, getMedia, getMediaLayerType, getMediaStyle, getMediaType, getVideoDuration, mediaSize, removeExtension } from "../helpers/media"
    import { getActiveOutputs, setOutput } from "../helpers/output"
    import { loadShows } from "../helpers/setShow"
    import { checkName, getLayoutRef } from "../helpers/show"
    import { playPdf, swichProjectItem, updateOut } from "../helpers/showActions"
    import T from "../helpers/T.svelte"
    import { joinTime, secondsToTime } from "../helpers/time"
    import { clearSlide } from "../output/clear"
    import { getTextSnippet, highlightText } from "../quicksearch/searchHighlight"
    import HiddenInput from "./HiddenInput.svelte"
    import MaterialButton from "./MaterialButton.svelte"

    interface Props {
        id: string
        show: any // ShowList | ShowRef
        data?: null | string
        index?: null | number
        isFirst?: boolean
        isProject?: boolean
        match?: null | number
        searchValue?: string
        icon?: boolean
        class?: string
        style?: string
    }
    let { id, show, data = null, index = null, isFirst = false, isProject = false, match = null, searchValue = "", icon = false, class: className, style = "" }: Props = $props()

    const type = $derived(show.type || "show")
    const isPlayerMissing = () => type === "player" && !$playerVideos[id] && !show.data?.id
    const newName: string = $derived.by(() => {
        if (type === "show") return $shows[show.id]?.name || ""
        if (type === "overlay") return $overlays[show.id]?.name || ""
        if (type === "effect") return $effects[show.id]?.name || ""
        if (type === "player") return (isPlayerMissing() ? id : $playerVideos[id]?.name || show.data?.name || show.data?.id) || ""
        if (type === "show_placeholder") return editActive ? show.name || "" : getTemplateName()
        if (show.name === null && (type === "image" || type === "video")) return removeExtension(getFileName(id))
        return show.name || ""
    })

    // the duration is only visible in the project, and the number only in the drawer
    const showDuration = $derived(isProject ? Number($shows[show.id]?.quickAccess?.duration || show.scheduleLength || 0) : 0)
    const showNumber = $derived(isProject ? "" : show.quickAccess?.number || show.meta?.number || "")

    let profile = getAccess("shows")
    const readOnly = $derived(profile.global === "read" || profile[show.category] === "read")

    // search
    // excerpt of the matching lyrics
    const snippet = $derived(!isProject && match !== null && searchValue.length > 2 ? getTextSnippet($textCache[id] || "", searchValue, show.name) : "")

    function setNotFound(id: string) {
        notFound.update((a) => {
            a.show.push(id)
            return a
        })
    }

    // WIP similar to focus.ts
    const iconData = $derived.by((): { id: string | null; custom?: boolean; subicon?: string } => {
        if (!icon) return { id: null }

        if (type === "show") {
            if ($shows[show.id]?.private) return { id: "private" }

            const category = $shows[show.id]?.category && $categories[$shows[show.id].category || ""]
            if (category) return { id: category.icon || null, custom: true }

            const referenceType = $showsCache[show.id]?.reference?.type
            if (referenceType === "scripture") return { id: "scripture", custom: true }
            if (referenceType === "calendar") return { id: "event", custom: true }
            return { id: "noIcon" }
        }

        if (type === "audio") return { id: "music" }

        if (type === "overlay") {
            const category = $overlays[show.id]?.category && $overlayCategories[$overlays[show.id].category || ""]
            if (category) return { id: category.icon || null, custom: true, subicon: "overlays" }
            return { id: "overlays" }
        }

        if (type === "effect") return { id: "effects" }
        if (type === "player" && ($playerVideos[id]?.type === "website" || show.data?.type === "website")) return { id: "web" }

        return { id: type }
    })
    const iconProps = $derived.by(() => {
        const iconId = iconData.id
        if (show.played) return { id: "check", custom: false, box: iconId === "ppt" ? 50 : 24, color: "#97ff95" }
        return { id: iconId || (show.locked ? "locked" : "noIcon"), custom: !!iconData.custom, box: iconId === "ppt" ? 50 : 24, color: customIconsColors[iconId || ""] || "" }
    })

    const isActive = $derived.by(() => {
        const selectedItem = $focusMode ? $activeFocus : $activeShow
        return index !== null ? selectedItem?.index === index : selectedItem?.id === id
    })

    // WIP partly duplicate of openShow() in show.ts
    let editActive: boolean | string = $state(false)
    function click(e: ClickEvent) {
        const { ctrl, shift, target } = e.detail
        if (editActive || ctrl || shift || isActive || target.closest("input")) return

        // set active show
        let pos = index
        if (index === null && $activeProject !== null) {
            let i = $projects[$activeProject]?.shows?.findIndex((p) => p.id === id) ?? -1
            if (i > -1) pos = i
        }

        let newShow: any = { id, type }

        if ($focusMode) {
            let inProject = $projects[$activeProject || ""]?.shows?.find((p) => p.id === id)
            if (inProject) {
                let focusData: any = { id, index: pos ?? undefined, type }
                if (type === "player") focusData.data = show.data
                activeFocus.set(focusData)
                return
            } else {
                focusMode.set(false)
            }
        }

        if (pos !== null) {
            newShow.index = pos
            if (type === "audio") newShow.name = show.name
            else if (type === "player") newShow.data = show.data
            else if (type === "show") {
                // async waiting for show to load
                setTimeout(async () => {
                    // preload show (so the layout can be changed)
                    await loadShows([id])
                    if ($showsCache[id]) swichProjectItem(pos, id)
                })
            }
        }

        activeShow.set(newShow)

        if (type === "image" || type === "video") activeEdit.set({ id, type: "media", items: [] })
        else if ($activeEdit.id) activeEdit.set({ type: "show", slide: 0, items: [], showId: $activeShow?.id })

        if ($activePage === "edit") refreshEditSlide.set(true)
    }

    async function doubleClick(e: ClickEvent) {
        if (type === "show_placeholder") return
        if (editActive || $outLocked || e.detail.target.closest("input")) return

        let outputId: string = getActiveOutputs($outputs, false, true, true)[0]
        let currentOutput = $outputs[outputId] || {}

        if (type === "show" && $showsCache[id]?.settings && $showsCache[id].layouts[$showsCache[id].settings.activeLayout]?.slides?.length) {
            let layoutRef = getLayoutRef()
            let firstEnabledIndex = layoutRef.findIndex((a) => !a.data.disabled)
            updateOut("active", firstEnabledIndex, layoutRef, !e.detail.alt)

            let slide = currentOutput.out?.slide || null
            if (slide?.id === id && slide?.index === firstEnabledIndex && slide?.layout === $showsCache[id].settings.activeLayout) return

            setOutput("slide", { id, layout: $showsCache[id].settings.activeLayout, index: firstEnabledIndex })
        } else if (type === "image" || type === "video") {
            const located = await getMedia(id)
            if (!located) return

            const outputStyle = $styles[currentOutput.style || ""]
            const mediaData = $media[located.path] || $media[id] || located.data || {}
            const mediaStyle = getMediaStyle(mediaData, outputStyle)

            const videoType = getMediaLayerType(located.path, mediaStyle)
            const shouldLoop = typeof show.loop === "boolean" ? show.loop : videoType === "background"
            const shouldBeMuted = typeof show.muted === "boolean" ? show.muted : videoType === "background"

            const isStandalone = videoType === "foreground" || (videoType !== "background" && (type === "image" || !shouldLoop))
            if (isStandalone) clearSlide(true)

            const out = { path: located.path, muted: shouldBeMuted, loop: shouldLoop, startAt: 0, type, ...mediaStyle, fit: mediaData.fit || "", isStandalone }

            setOutput("background", out)
        } else if (type === "pdf") {
            await playPdf({ id, type: "pdf", name: show.name }, false, false, 0)
        } else if (type === "audio") AudioPlayer.start(id, { name: show.name })
        else if (type === "overlay") setOutput("overlays", show.id, false, "", true)
        else if (type === "effect") setOutput("effects", show.id, false, "", true)
        else if (type === "player") setOutput("background", { id, type: "player" })
    }

    function rename(e: any) {
        if (readOnly) return

        const value = e.detail.value.trim()

        if (type === "show_placeholder") {
            const projectId = $editingProjectTemplate
            if (!projectId) return

            const project = $projectTemplates[projectId]
            if (!project?.shows || index === null || !project.shows[index]) return

            const newShows = [...project.shows]
            newShows[index] = { ...newShows[index], name: value }

            history({ id: "UPDATE", newData: { key: "shows", data: newShows }, oldData: { id: projectId }, location: { page: "show", id: "project_template" } })
            return
        }

        const name = checkName(value, id)
        historyAwait([id], { id: "SHOWS", newData: { data: [{ id, show: { name } }], replace: true }, location: { page: "drawer" } })
    }

    const activeOutput = $derived.by(() => {
        const color = $outputtedColors.get(id) ?? null
        if (!color || !show.layoutInfo?.name) return color

        // only highlight if the set layout is outputted
        const outputId = getActiveOutputs($outputs, true, true, true)[0]
        const selectedLayoutId = Object.entries($showsCache[id]?.layouts || {}).find(([_id, a]) => a.name === show.layoutInfo.name)?.[0]
        return $outputs[outputId]?.out?.slide?.layout === selectedLayoutId ? color : null
    })

    const buttonClass = $derived(`context ${className ?? ""}${readOnly ? "_readonly" : ""}`)
    const buttonStyle = $derived(`font-weight: normal;--outline-color: ${activeOutput || "var(--secondary)"};${isProject && $notFound.show?.includes(id) ? "background-color: rgb(255 0 0 / 0.2);" : ""}${style || ""}`)

    let thumbnailPath: string | null = $state("")
    let duration = $state(0)
    const isMedia = $derived(type === "image" || type === "video" || type === "player")
    function getMediaStyleString() {
        const mediaStyle = isMedia ? getMediaStyle($media[id], undefined) : {} // , $styles[getFirstActiveOutput($outputs)?.style || ""]
        return `pointer-events: none;filter: ${mediaStyle.filter || ""};transform: scale(${mediaStyle.flipped ? "-1" : "1"}, ${mediaStyle.flippedY ? "-1" : "1"});`
    }
    $effect.pre(() => {
        if (isPlayerMissing()) untrack(() => setNotFound(id))

        if (id && isMedia) untrack(getThumbnail)
        else {
            thumbnailPath = ""
            duration = 0
        }
    })
    async function getThumbnail() {
        thumbnailPath = ""
        duration = 0

        if (type === "player") {
            const player = $playerVideos[id] || show.data
            if (player?.type === "website") {
                thumbnailPath = player.thumbnail || ""
                return
            }
            if (player?.type === "youtube") {
                thumbnailPath = `https://i.ytimg.com/vi/${player.id}/sddefault.jpg`
                return
            }
            if (player?.type === "vimeo") {
                thumbnailPath = `https://vumbnail.com/${player.id}_medium.jpg`
                return
            }
            return
        }

        const media = await getMedia(id, mediaSize.small)
        if (media) thumbnailPath = media.thumbnail || media.altPath || media.path

        // online videos (Pixabay) might not have a thumbnail ready
        if (getMediaType(getExtension(thumbnailPath)) === "video") thumbnailPath = ""

        if (type === "video") {
            duration = await getVideoDuration(id)
        }
    }

    // placeholder title with index
    // $: showTemplateName = type === "show_placeholder" ? `${translateText("new.placeholder: formats.show")} ${index !== null ? ($editingProjectTemplate ? $projectTemplates[$editingProjectTemplate] : $projects[$activeProject || ""])?.shows?.reduce((c, show, i) => (show.type === "show_placeholder" && i < index ? c + 1 : c), 1) : ""}` : ""
    function getTemplateName() {
        const placeholderShowName = show.data?.showId ? $shows[show.data.showId]?.name || "" : ""
        return (show.name && show.name !== "—" ? show.name : translateText("new.placeholder")) + (placeholderShowName ? ` (${placeholderShowName})` : "")
    }
</script>

<div id="show_{id}" class="main" class:isProject class:played={show.played}>
    <MaterialButton on:click={click} on:dblclick={doubleClick} {isActive} showOutline={activeOutput !== null || !!$playingAudio[id]} class={buttonClass} style={buttonStyle} tab>
        <div class="row" style={type === "show_placeholder" ? "font-style: italic;" : ""}>
            <span class="cell" style={isProject ? `width: 100%;max-width: ${show.layoutInfo?.name || show.scheduleLength ? 92 : 100}%;` : `width: 75%;min-width: 120px;max-width: calc(100% ${showNumber ? "- var(--number-width)" : ""} - var(--modified-width, 0px));`}>
                <div class="icon" class:isMedia style="position: relative;">
                    {#if type === "show_placeholder"}
                        <Icon id="swap" white right />
                    {:else if thumbnailPath}
                        <img class="thumbnail" src={encodeFilePath(thumbnailPath)} alt="thumbnail" style={getMediaStyleString()} />
                    {:else if icon || show.locked}
                        <Icon id={iconProps.id} custom={iconProps.custom} box={iconProps.box} color={iconProps.color} white right={!isMedia} boxed={!show.locked} />
                    {/if}

                    {#if duration || iconData.subicon}
                        {#if duration}
                            <span class="duration">{joinTime(secondsToTime(duration))}</span>
                        {/if}
                        {#if iconData.subicon}
                            <Icon id={iconData.subicon} size={0.7} white style="position: absolute;bottom: -3px;right: 1px;opacity: 0.8;" />
                        {/if}
                    {/if}
                </div>

                <HiddenInput value={newName} id={index !== null ? "show_" + id + "#" + index : "show_drawer_" + id} on:edit={rename} bind:edit={editActive} allowEmpty={false} allowEdit={!readOnly && ((type === "show_placeholder" && !!$editingProjectTemplate) || !show.type || show.type === "show")} />

                {#if isProject && (show.layoutInfo?.name || showDuration)}
                    {#if show.layoutInfo?.name}
                        <span class="layout" style="opacity: 0.6;font-style: italic;font-size: 0.9em;">{show.layoutInfo.name}</span>
                    {/if}

                    {#if showDuration}
                        <span class="layout">{joinTime(secondsToTime(showDuration))}</span>
                    {/if}
                {:else if !isProject && match !== null && ($activeShow?.data?.searchInput ? $activeShow?.id === id : isFirst)}
                    <!-- shows drawer list -->
                    <span style="opacity: 0.4;font-size: 0.9em;padding: 0 10px;max-width: 40%;"><T id="tips.show_add_project" /></span>
                {/if}
            </span>

            {#if isProject && isActive}
                <span class="arrow">
                    <Icon id="next" white />
                </span>
            {:else if !isProject}
                <span class="cell">
                    <!-- tags -->
                    {#if $special.displayTags}
                        <span class="tags">
                            {#each $shows[show.id]?.quickAccess?.tags || [] as tagId}
                                {@const tag = $globalTags[tagId]}
                                {#if tag}
                                    <span class="tag" style="--color: {tag.color || 'white'};">
                                        <p style="margin: 0;">{tag.name || "—"}</p>
                                    </span>
                                {/if}
                            {/each}
                        </span>
                    {/if}

                    {#if showNumber || $special.displayTags}
                        <span class="number">{showNumber}</span>
                    {/if}

                    <span class="date">{data || ""}</span>
                </span>
            {/if}
        </div>

        {#if snippet}
            <p class="snippet">{@html highlightText(snippet, searchValue)}</p>
        {/if}
    </MaterialButton>

    {#if match !== null}
        <span class="match-indicator" data-title="{match}%">
            <span class="match-fill" style="width: {match}%;"></span>
        </span>
    {/if}
</div>

<style>
    .main {
        width: 100%;

        display: flex;
        flex-direction: column;
    }

    .main :global(button) {
        width: 100%;
        padding: 0.15em 0.8em;

        /* content under the name, like a search match snippet */
        flex-direction: column;
        align-items: stretch;
        gap: 0;
    }
    .main:not(.isProject) :global(button) {
        border-left: 0 !important;
    }

    .row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 5px;
        width: 100%;
    }

    .cell {
        display: flex;
        align-items: center;
        justify-content: space-between;

        max-width: 75%;
    }

    .cell .number,
    .cell .date {
        font-size: 0.9em;
        white-space: nowrap;
        text-align: right;
        color: var(--text);
        opacity: 0.75;
    }

    .cell .number {
        font-weight: 600;
        text-align: center;

        min-width: var(--number-width);
    }

    .cell .date {
        font-variant-numeric: tabular-nums;

        /* remove button padding & scrollbar width */
        min-width: calc(var(--modified-width) - 0.8em - 8px);
    }
    .main :global(button p) {
        margin: 3px 5px;
    }

    .main.played :global(button:not(.isActive)) {
        border-left: 4px double rgb(255 255 255 / 0.2) !important;
    }

    .layout {
        opacity: 0.8;
        font-size: 0.8em;
        padding-inline-start: 5px;
        white-space: nowrap;
        max-width: 45%;
    }

    .icon {
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .icon.isMedia {
        min-width: 35px;
        min-height: 35px;
        width: 35px;
        height: 35px;
        margin-right: 10px;
    }

    .thumbnail {
        width: 100%;
        height: 100%;
        object-fit: cover;
        border-radius: 4px;

        /* hide alt text */
        text-indent: 100%;
        white-space: nowrap;
        overflow: hidden;
    }
    .duration {
        position: absolute;
        bottom: 0;
        left: 50%;
        transform: translateX(-50%);

        font-family: monospace;
        font-size: 0.85em;

        padding: 0px 5px;
        border-radius: 2px;

        background-color: rgb(0 0 0 / 0.5);
        color: white;
    }

    .arrow {
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);

        opacity: 0.4;
        display: flex;
        align-items: center;
        justify-content: center;
    }

    /* tags */

    .tags {
        display: flex;
        gap: 5px;
        padding-left: 10px;
    }

    .tag {
        --color: white;

        display: flex;
        padding: 0px 5px;

        color: var(--color);
        font-weight: 600;

        border-radius: 20px;
        border: 2px solid var(--color);
    }

    /* search */

    .main p.snippet {
        font-size: 0.8em;
        opacity: 0.6;
        text-align: left;
        margin: -2px 5px 3px;
    }
    .main p.snippet :global(mark) {
        background: var(--secondary-opacity);
        color: inherit;
        padding: 0 2px;
        border-radius: 4px;
    }

    .match-indicator {
        position: relative;
        display: block;
        width: 100%;
        height: 2px;
        background: rgb(255 255 255 / 0.08);
        overflow: hidden;
    }
    .match-fill {
        display: block;
        height: 100%;
        background: var(--secondary-opacity);
    }
</style>
