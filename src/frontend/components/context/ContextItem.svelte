<script lang="ts">
    import { AudioPlayer } from "../../audio/audioPlayer"
    import { cameraManager } from "../../media/cameraManager"
    import { getLinkedItemStatus } from "../edit/scripts/itemHelpers"
    import {
        actions,
        activeEdit,
        activePage,
        activeProject,
        activeRecording,
        activeShow,
        categories,
        colorbars,
        dictionary,
        disabledServers,
        drawerTabsData,
        effects,
        effectsLibrary,
        events,
        forceClock,
        globalTags,
        livePrepare,
        media,
        mediaFolders,
        mediaOptions,
        os,
        outputs,
        overlayCategories,
        overlays,
        projects,
        redoHistory,
        scenes,
        scriptures,
        selected,
        shows,
        showsCache,
        slideDeleteHighlight,
        slidesOptions,
        special,
        spellcheck,
        stageShows,
        styles,
        templateCategories,
        timers,
        topContextActive,
        undoHistory
    } from "../../stores"
    import { translateText } from "../../utils/language"
    import { closeContextMenu } from "../../utils/shortcuts"
    import { isOutputRecording } from "../drawer/live/recorder"
    import { keysToID } from "../helpers/array"
    import Icon from "../helpers/Icon.svelte"
    import { getExtension, getMediaType } from "../helpers/media"
    import { getLayoutRef, getSlideHighlightIndexes } from "../helpers/show"
    import { _show } from "../helpers/shows"
    import T from "../helpers/T.svelte"
    import { type ContextMenuItem, contextMenuItems } from "./contextMenus"
    import { menuClick } from "./menuClick"

    export let contextElem: HTMLDivElement | null = null
    export let topBar = false
    export let id: string
    export let menu: ContextMenuItem = contextMenuItems[id]
    export let disabled = false
    export let highlighted = false
    export let group = false

    let hide = false
    let enabled: boolean = menu?.enabled ? true : false
    let customTitle: string = ""

    // "Copy to all slides"
    const checkLinkedItem = (key: keyof ReturnType<typeof getLinkedItemStatus>) => {
        if (!getLinkedItemStatus(Number(contextElem?.id?.slice(1)))[key]) hide = true
    }

    const conditions = {
        // media views (online tabs)
        media_view_grid: () => ($mediaOptions.mode === "grid" ? (enabled = true) : ""),
        media_view_list: () => ($mediaOptions.mode === "list" ? (enabled = true) : ""),
        media_type_all: () => (($mediaOptions.view || "all") === "all" ? (enabled = true) : ""),
        media_type_image: () => ($mediaOptions.view === "image" ? (enabled = true) : ""),
        media_type_video: () => ($mediaOptions.view === "video" ? (enabled = true) : ""),
        // slide views
        view_grid: () => ($slidesOptions.mode === "grid" ? (enabled = true) : ""),
        view_simple: () => ($slidesOptions.mode === "simple" ? (enabled = true) : ""),
        view_groups: () => {
            if ($slidesOptions.mode === "groups") enabled = true
            else if (!getLayoutRef().some((a) => a.type === "child")) disabled = true
        },
        view_grouped: () => {
            if ($slidesOptions.mode === "grouped") enabled = true
            else if (!getLayoutRef().some((a) => a.type === "child")) disabled = true
        },
        view_list: () => ($slidesOptions.mode === "list" ? (enabled = true) : ""),
        view_lyrics: () => ($slidesOptions.mode === "lyrics" ? (enabled = true) : ""),

        rename: () => {
            if ($selected.id === "show" || $selected.id === "show_drawer") {
                disabled = !!$shows[$selected.data[0]?.id]?.locked // hide
            }
        },
        delete: () => {
            if ($selected.id === "show" || $selected.id === "show_drawer") {
                hide = !!$selected.data?.length && $selected.data?.every((a) => !!$shows[a?.id]?.locked)
            } else if (contextElem?.classList.contains("#output_screen") || contextElem?.classList.contains("#output_screen_stage")) {
                const output = $outputs[contextElem.id]
                // disable if currently Live streaming
                if (output?.rtmpData?.streaming || output?.webrtcData?.streaming) disabled = true
            }
        },
        private: () => {
            let show = $shows[$selected.data[0]?.id]
            if (!show) return

            enabled = !!show.private
            disabled = !!(!enabled && show.locked) // hide
        },
        use_as_archive: () => {
            const categoryStores = {
                category_shows: () => $categories,
                category_overlays: () => $overlayCategories,
                category_templates: () => $templateCategories
            }

            const isArchive = !!categoryStores[$selected.id || ""]?.()[$selected.data[0]]?.isArchive
            enabled = isArchive
        },
        archive: () => {
            const projectId = $selected.data?.[0]?.id
            let project = $projects[projectId]
            enabled = !!project?.archived
        },
        edit: () => {
            if ($selected.id !== "show_drawer" || !$shows[$selected.data[0]?.id]?.locked) return
            disabled = !!$shows[$selected.data[0].id].locked
        },
        change_style: () => {
            let outputId = contextElem?.id || ""
            const styleId = $outputs[outputId]?.style || ""
            const stageId = $outputs[outputId]?.stageOutput || ""

            if (stageId) {
                menu.label = "stage.stage_layout"
                menu.icon = "stage"
                if (!$stageShows[stageId]) disabled = true
                menu.label += `: ${stageId ? ($stageShows[stageId] ? $stageShows[stageId].name || "main.unnamed" : "error.not_found") : "main.none"}`
                return
            }

            menu.label = "edit.style"
            menu.icon = "styles"
            // if (!$styles[styleId]) disabled = true
            menu.label += `: ${styleId ? ($styles[styleId] ? $styles[styleId].name || "main.unnamed" : "error.not_found") : "main.none"}`
        },
        edit_style: () => {
            let outputId = contextElem?.id || ""
            const styleId = $outputs[outputId]?.style || ""
            const stageId = $outputs[outputId]?.stageOutput || ""

            if (stageId) {
                menu.label = "menu.edit"
                if (!$stageShows[stageId]) disabled = true
                menu.label += `: ${stageId ? ($stageShows[stageId] ? $stageShows[stageId].name || "main.unnamed" : "error.not_found") : "main.none"}`
                return
            }

            menu.label = "menu.edit"
            if (!$styles[styleId]) disabled = true
            menu.label += `: ${styleId ? ($styles[styleId] ? $styles[styleId].name || "main.unnamed" : "error.not_found") : "main.none"}`
        },
        lock_group: () => {
            if ($selected.id !== "group") return

            const slideId = $selected.data?.[0]?.id
            const show = $showsCache[$activeShow?.id || ""]
            const isLocked = show?.slides?.[slideId]?.locked || false
            enabled = isLocked
        },
        disable: () => {
            let isEnabled = false
            if ($selected.id === "slide" && $activeShow) {
                let ref = getLayoutRef()
                isEnabled = ref[$selected.data[0]?.index]?.data?.disabled || false
            } else if ($selected.id === "stage") {
                isEnabled = $stageShows[$selected.data[0]?.id]?.disabled || false
            } else if ($selected.id === "action") {
                let action = $actions[$selected.data[0]?.id] || {}
                if (!action.customActivation) hide = true
                else isEnabled = action.enabled === false
            }

            enabled = isEnabled
            menu.label = isEnabled ? "actions.enable" : "actions.disable"
        },
        hide: () => {
            let isHidden = false
            if (contextElem?.classList.value.includes("#effect_item")) {
                const effectId = $activeEdit.id || ""
                const effect = $effects[effectId]
                const idxStr = contextElem.dataset.index ?? contextElem.id?.replace(/^#/, "")
                const index = idxStr !== undefined ? Number(idxStr) : -1
                if (index >= 0 && effect?.items?.[index]?.hidden) isHidden = true
            } else if (contextElem?.classList.value.includes("#scene_overlay")) {
                const sceneId = $activeEdit.id || ""
                const scene = $scenes[sceneId]
                const overlayId = contextElem.dataset.overlayId || $selected.data?.[0]?.id || ""
                if (overlayId && scene?.content?.hiddenOverlays?.includes(overlayId)) isHidden = true
            }

            enabled = isHidden
            if (menu) menu.label = isHidden ? "profile.show" : "profile.hide"
        },
        display_tags: () => {
            enabled = $special.displayTags
            hide = !Object.keys($globalTags).length
        },
        move_connections: () => {
            hide = $disabledServers.stage === true
        },
        slide_transition: () => {
            if ($selected.id === "slide" && $activeShow) {
                let ref = getLayoutRef()
                enabled = !!(ref[$selected.data[0]?.index]?.data?.transition || false)
            }
        },
        transition: () => {
            if ($activeShow && $showsCache[$activeShow.id] && $activeEdit.items.length) {
                let ref = getLayoutRef()
                let slideId = ref[$activeEdit.slide || 0]?.id
                let item = $showsCache[$activeShow.id].slides?.[slideId]?.items?.[$activeEdit.items[0]] || {}
                enabled = item.actions?.transition
                console.log(item)
                // console.log($activeShow, $activeEdit)

                // $showsCache[$activeShow.id].slides?.[$activeEdit.]?.
                // let ref = getLayoutRef()
                // enabled = ref[$selected.data[0]?.index]?.data?.transition || false
            }
        },
        make_unique: () => {
            if ($selected.id !== "slide" || !$selected.data?.length) return

            hide = isNotMultiGroupSlide($selected.data, true)
        },
        remove_group: () => {
            if ($selected.id !== "slide" || !$selected.data?.length) return

            hide = isNotMultiGroupSlide($selected.data)
        },
        remove: () => {
            if ($selected.id !== "show" || _show($selected.data[0]?.id).get("private") !== true) return
            disabled = true
        },
        undo: () => {
            if (!$undoHistory.length) disabled = true
        },
        redo: () => {
            if (!$redoHistory.length) disabled = true
        },

        text_copy: () => {
            // $spellcheck?.suggestions ||
            if (!window.getSelection()?.toString()) hide = true
        },
        text_cut: () => {
            // $spellcheck?.suggestions ||
            if (!window.getSelection()?.toString()) hide = true
        },
        text_paste: () => {
            setTimeout(() => {
                if ($spellcheck?.suggestions) hide = true
            }, 20)
        },
        text_select_all: () => {
            setTimeout(() => {
                if ($spellcheck?.suggestions) hide = true
            }, 20)
        },
        insert_virtual_break: () => {
            if (window.getSelection()?.toString() || ($activeEdit.type || "show") !== "show" || $activePage !== "edit") hide = true
        },

        // arrange items
        copy_item_to_all: () => checkLinkedItem("hasOtherSlides"),
        copy_item_to_following: () => checkLinkedItem("hasFollowingSlides"),
        delete_item_from_other: () => checkLinkedItem("hasLinkedOther"),
        delete_item_from_following: () => checkLinkedItem("hasLinkedFollowing"),

        createSlideshow: () => {
            hide = $selected.id !== "media" || $selected.data.length < 2
        },
        play: () => {
            if ($selected.id === "global_timer") {
                let timer = $timers[$selected.data[0]?.id]
                if (timer?.type !== "counter") disabled = true
            }
        },
        play_no_audio: () => {
            let path = $selected.data[0]?.path || $selected.data[0]?.id
            const type = getMediaType(getExtension(path))
            if (type !== "video") hide = true
        },
        play_no_filters: () => {
            let path = $selected.data[0]?.path || $selected.data[0]?.id
            if (!path || !$media[path]?.filter) disabled = true
        },
        delete_all: () => {
            if (!contextElem?.classList.value.includes("#event")) return

            let group = $events[contextElem.id].group
            if (group && Object.entries($events).find(([id, event]) => id !== contextElem.id && event.group === group)) return

            disabled = true
        },
        favourite: () => {
            if ($selected.id?.includes("category_scripture")) {
                let id = $selected.data[0]
                enabled = !!$scriptures[id]?.favorite
            } else {
                let path = $selected.data[0]?.path || $selected.data[0]?.id
                enabled = !!$media[path]?.favourite
            }
        },
        effects_library_add: () => {
            let path = $selected.data[0]?.path || $selected.data[0]?.id
            if (path) {
                const duration = AudioPlayer.getDurationSync(path)
                const isEffect = AudioPlayer.getAudioType(path, duration) === "effect"
                // don't show if not an effect
                if (!isEffect) {
                    hide = true
                    return
                }
            }

            let existing = $effectsLibrary.find((a) => a.path === path)
            if (path && existing) enabled = true
            else enabled = false

            menu.label = enabled ? "media.effects_library_remove" : "media.effects_library_add"
        },
        startup_activate: () => {
            const startupCameras = cameraManager.getStartupCameras()
            const camId = $selected.data[0]?.id
            enabled = camId && startupCameras.includes(camId)
        },
        lock_to_output: () => {
            let id = $selected.data[0]
            if ($overlays[id]?.displayDuration) disabled = true
            else if ($overlays[id]?.locked) enabled = true
        },
        display_duration: () => {
            const subTab = $drawerTabsData.overlays?.activeSubTab
            let id = $selected.data[0]
            if (subTab === "effects") {
                if ($effects[id]?.displayDuration) enabled = true
            } else {
                if ($overlays[id]?.locked) disabled = true
                else if ($overlays[id]?.displayDuration) enabled = true
            }
        },
        toggle_output: () => {
            let outputId = contextElem?.id || ""
            disabled = !!$outputs[outputId]?.invisible
        },
        move_to_front: () => {
            let previewOutputs = keysToID($outputs).filter((a) => a.enabled) //  && !a.invisible
            // WIP check currently selected against the other outputs...
            if (previewOutputs.length !== 2) {
                disabled = false
                return
            }

            let outputId = contextElem?.id || ""
            if ($outputs[outputId]?.invisible) {
                disabled = true
                return
            }

            const alwaysOnTopState = [...new Set(previewOutputs.map((out) => out?.alwaysOnTop ?? true))]

            // disable if all outputs have different states!
            disabled = alwaysOnTopState.length === previewOutputs.length
        },
        hide_from_preview: () => {
            let isEnabled = false
            let outputId = contextElem?.id || ""
            if ($outputs[outputId]?.hideFromPreview) isEnabled = true

            enabled = isEnabled
            menu.label = isEnabled ? "context.enable_preview" : "context.hide_from_preview"
        },
        test_pattern: () => {
            const outputId = contextElem?.id || ""
            enabled = !!$colorbars[outputId]
        },
        live_prepare: () => {
            const outputId = contextElem?.id || ""
            enabled = !!$livePrepare[outputId]
        },
        place_under_slide: () => {
            let id = $selected.data[0]
            if ($overlays[id]?.placeUnderSlide || $effects[id]?.placeUnderSlide) enabled = true
        },
        toggle_clock: () => {
            if ($forceClock) enabled = true
        },
        recording: () => {
            const previewElem = contextElem?.closest?.(".outputPreview") as HTMLElement | null
            const outputId = (previewElem && $outputs[previewElem.id] ? previewElem.id : "") || (contextElem?.id && $outputs[contextElem.id] ? contextElem.id : "")
            const isRec = outputId ? !!$activeRecording?.outputs?.[outputId] : isOutputRecording()
            menu.label = isRec ? "actions.stop_recording" : "actions.start_recording"
            menu.icon = isRec ? "stop" : "record"
        },
        mark_played: () => {
            const projectId = $activeProject
            const index = $selected.data[0]?.index
            if (!projectId || index === undefined) return

            const show = $projects[projectId]?.shows?.[index]
            const isPlayed = !!show?.played

            menu.label = `actions.mark_${isPlayed ? "not_" : ""}played`
            menu.icon = isPlayed ? "remove" : "check"
            menu.iconColor = isPlayed ? "var(--secondary)" : "var(--text)"
            enabled = isPlayed
        },
        // bind_item: () => {
        //     if (item is bound) enabled = true
        // }

        category_action: () => {
            const categoryId = $selected.data[0]
            enabled = !!$categories[categoryId]?.action
        },
        category_template: () => {
            const categoryId = $selected.data[0]
            enabled = !!$categories[categoryId]?.template
        },
        metadata_display: () => {
            const categoryId = $selected.data[0]
            enabled = !!$categories[categoryId]?.metadata
        },

        // Media type
        type_default: () => {
            const folderId = $selected.data[0]
            if (!folderId) return
            const folder = $mediaFolders[folderId]
            enabled = !folder?.mediaType
        },
        type_background: () => {
            const folderId = $selected.data[0]
            if (!folderId) return
            const folder = $mediaFolders[folderId]
            enabled = folder?.mediaType === "background"
        },
        type_foreground: () => {
            const folderId = $selected.data[0]
            if (!folderId) return
            const folder = $mediaFolders[folderId]
            enabled = folder?.mediaType === "foreground"
        }
    }

    function isNotMultiGroupSlide(data: { index: number }[], unique = false) {
        if (!Array.isArray(data)) return false

        const ref = getLayoutRef()
        const getParentId = (index: number) => ref[index]?.parent?.id || ref[index]?.id

        // check that only one group is selected
        if (unique && data.length > 1) {
            const firstGroupId = getParentId(data[0].index)
            if (!data.every(({ index }) => getParentId(index) === firstGroupId)) return true
            // same group might be selected multiple places (check by index instead?)
        }

        return data.every(({ index }) => {
            const currentSlideId = getParentId(index)
            if (!currentSlideId) return true

            const show = $showsCache[$activeShow?.id || ""]

            // if parent slide and has children, don't hide
            const isParent = ref[index]?.type === "parent"
            if (!unique && isParent && (show.slides[currentSlideId]?.children || []).length) {
                // hide if group is set to "None"
                return show.slides[currentSlideId].group === "."
            }

            const currentSlideInstances = Object.values(show.layouts)
                .map((a) => a.slides)
                .flat()
                .filter((b) => b.id === currentSlideId)

            // hide if there is just one instance of the slide group across all layouts
            return currentSlideInstances.length < 2
        })
    }

    if (conditions[id]) conditions[id]()

    function contextItemClick() {
        if (disabled) return

        slideDeleteHighlight.set(null)

        let actionItem: HTMLElement | null = contextElem?.classList.contains("_" + id) ? contextElem : contextElem?.querySelector("._" + id) || null
        let sel = $selected

        menuClick(id, enabled, menu, contextElem, actionItem, sel)

        // don't hide context menu
        const keepOpen = ["uppercase", "lowercase", "capitalize", "trim"] // "dynamic_values" (caret position is lost)
        if (keepOpen.includes(id)) return
        const keepOpenToggle = ["enabled_drawer_tabs", "tag_set", "tag_filter", "media_tag_set", "media_tag_filter", "player_tag_set", "player_tag_filter", "action_tag_set", "action_tag_filter", "variable_tag_set", "variable_tag_filter", "timer_tag_set", "timer_tag_filter", "bind_slide", "bind_item", "bind_effect", "bind_scene"]
        if (keepOpenToggle.includes(id)) {
            enabled = !enabled
            return
        }

        if (topBar) topContextActive.set(false)
        else closeContextMenu()
    }

    // highlight interactable content (in this case what slides are being deleted/removed)
    function updateHighlight(active = true) {
        if (!active || disabled || hide) {
            if (id === "remove_group" || id === "delete_slide" || id === "delete_group" || id === "delete") {
                slideDeleteHighlight.set(null)
            }
            return
        }

        if (id === "remove_group" || id === "delete_slide" || id === "delete_group" || (id === "delete" && $selected.id === "slide")) {
            const indexes = getSlideHighlightIndexes(id, $selected)
            const color = menu?.iconColor || menu?.color || "#ff5454"
            const icon = id.includes("remove") ? "remove" : menu?.icon || "delete"

            slideDeleteHighlight.set(indexes.length ? { indexes, color: color, icon: icon } : null)
        }
    }
    $: if (highlighted) updateHighlight(true)

    function keydown(e: KeyboardEvent) {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            contextItemClick()
        }
    }

    let shortcut = ""
    $: shortcut = getShortcuts(menu?.shortcuts)
    function getShortcuts(shortcuts: string[] | undefined) {
        if (!shortcuts?.length) return ""

        let s = shortcuts[0]
        if ($os.platform === "darwin") s = s.replaceAll("Ctrl", "Cmd").replaceAll("Alt", "Option")

        return s
    }

    $: customStyle = id === "uppercase" ? "text-transform: uppercase;" : id === "lowercase" ? "text-transform: lowercase;" : ""
</script>

<div on:click={contextItemClick} on:mouseenter={() => updateHighlight(true)} on:mouseleave={() => updateHighlight(false)} class:enabled class:disabled class:hide class:highlighted class:group data-title={translateText(menu?.tooltip || "")} style="color: {menu?.color || 'unset'};font-weight: {menu?.color ? '500' : 'normal'};{menu?.style || ''}" tabindex={0} on:keydown={keydown} role="menuitem">
    <span class="item" data-title={group && !menu?.tooltip ? `${shortcut}` : customTitle || ""}>
        <!-- white={menu.icon !== "edit"} -->
        {#if menu?.icon}<Icon style="opacity: 0.7;color: {(topBar ? '' : menu.iconColor) || 'var(--text)'};" id={menu.icon} size={group ? 1.4 : 1} white />{/if}
        {#if enabled === true}<Icon id="check" style="fill: var(--text);" size={0.7} white />{/if}
        <p style="display: flex;align-items: center;gap: 5px;{customStyle}">
            {#if menu?.translate === false}
                {#if menu?.label}
                    {menu.label}
                {:else}
                    <span style="opacity: 0.5;font-style: italic;pointer-events: none;"><T id="main.unnamed" /></span>
                {/if}
            {:else}
                {#key menu}
                    <!-- <T id={menu?.label || id} /> -->
                    {translateText(menu?.label || id, $dictionary)}
                {/key}
            {/if}
            {#if menu?.external}
                <Icon id="launch" style="opacity: 0.8;" white />
            {/if}
        </p>
    </span>

    {#if shortcut && !group}
        <span style="opacity: 0.4;font-size: 0.8em;/*text-transform: uppercase;*/">{shortcut}</span>
    {/if}
</div>

<style>
    div {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 6px 16px;
        cursor: pointer;
    }
    div:hover:not(.disabled) {
        background-color: rgb(0 0 0 / 0.2);
    }

    div.disabled {
        opacity: 0.5;
        cursor: default;
    }

    div span.item {
        display: flex;
        align-items: center;
        gap: 15px;
    }

    p {
        max-width: 300px;
    }

    .enabled {
        color: var(--secondary);
        background-color: rgb(255 255 255 / 0.05);
    }

    .hide {
        display: none;
    }

    .highlighted {
        background-color: rgb(0 0 0 / 0.2);
        outline: 2px solid var(--secondary);
        outline-offset: -2px;
    }

    /* Group */

    div.group {
        flex: 1;
        font-size: 0.88em;
        padding: 0;
        gap: 0;

        min-width: 90px;
    }

    div.group span.item {
        flex-direction: column;
        padding: 6px;
        flex: 1;
        gap: 4px;
    }

    div.group:hover:not(.disabled) {
        background-color: initial;
        cursor: initial;
    }
    div.group:not(.disabled) span.item:hover {
        background-color: rgb(0 0 0 / 0.2);
        cursor: pointer;
    }
</style>
