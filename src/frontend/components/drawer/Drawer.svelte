<script lang="ts">
    import { onDestroy } from "svelte"
    import type { DrawerTabIds } from "../../../types/Tabs"
    import { activeDrawerTab, activeEdit, activeFocus, activePage, activePopup, activeProject, activeShow, activeTriggerFunction, dictionary, drawer, drawerOpenedInEdit, drawerTabsData, focusMode, labelsDisabled, mediaOptions, os, previousShow, projects, quickTextCache, scriptureSettings, selected, showsCache } from "../../stores"
    import { DEFAULT_DRAWER_HEIGHT, DEFAULT_WIDTH, MENU_BAR_HEIGHT } from "../../utils/common"
    import { startResizing, stopResizing } from "../../utils/cursor"
    import { translateText } from "../../utils/language"
    import { getAccess } from "../../utils/profile"
    import { getKeybind, matchesKeybind, shouldOpenReplace } from "../../utils/shortcuts"
    import { isTypingTarget } from "../../utils/shortcutsHelper"
    import { drawerTabs } from "../../values/tabs"
    import Content from "../drawer/Content.svelte"
    import Navigation from "../drawer/Navigation.svelte"
    import { keysToID } from "../helpers/array"
    import { history } from "../helpers/history"
    import { setDrawerTabData } from "../helpers/historyHelpers"
    import Icon from "../helpers/Icon.svelte"
    import { selectTextOnFocus } from "../helpers/inputActions"
    import { setOutput } from "../helpers/output"
    import { loadShows } from "../helpers/setShow"
    import { getLayoutRef } from "../helpers/show"
    import { updateOut } from "../helpers/showActions"
    import T from "../helpers/T.svelte"
    import Button from "../inputs/Button.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import Resizeable from "../system/Resizeable.svelte"
    import Info from "./info/Info.svelte"

    const minHeight = 40
    const topHeight = 40
    let maxHeight = window.innerHeight - topHeight - ($os.platform === "win32" ? MENU_BAR_HEIGHT - 0.3 : 0)
    $: height = $drawer.height

    let move = false
    let mouse: null | { x: number; y: number; offsetY: number } = null
    function mousedown(e: any) {
        if (e.target.closest(".search")) return

        startResizing("ns-resize")

        maxHeight = window.innerHeight - topHeight - ($os.platform === "win32" ? MENU_BAR_HEIGHT - 0.3 : 0)
        mouse = {
            x: e.clientX,
            y: e.clientY,
            offsetY: window.innerHeight - height - e.clientY
        }
    }

    // open drawer if autoclosed
    $: if ($activePage === "show" && $drawer.autoclosed) setTimeout(() => drawer.set({ height: $drawer.stored ?? DEFAULT_DRAWER_HEIGHT, stored: null }), 100)

    let animFrame: number | null = null
    function mousemove(e: any) {
        if (!mouse) return

        if ($selected?.id || $selected?.data?.length) selected.set({ id: null, data: [] })

        if (animFrame) return
        animFrame = requestAnimationFrame(() => {
            animFrame = null
            if (!mouse) return

            const newHeight = getHeight(window.innerHeight - e.clientY - mouse.offsetY)
            if (newHeight !== $drawer.height) {
                drawer.set({ height: newHeight, stored: null })

                const isClosed = newHeight <= minHeight
                if (isClosed) drawerOpenedInEdit.set(false)
                else if ($activePage === "edit") drawerOpenedInEdit.set(true)
            }
        })
    }

    function getHeight(height: number) {
        if (height < minHeight * 2) return minHeight
        if (height > maxHeight) return maxHeight
        move = true
        return height
    }

    $: storeHeight = $drawer.stored
    function click(e: any) {
        if ((height > minHeight && e?.target?.closest("button")) || move || e?.target instanceof HTMLInputElement) {
            move = false
            return
        }

        if (height > minHeight) {
            // close drawer
            if (e === null || e?.target.classList.contains("top") || e?.target?.closest("#" + $activeDrawerTab)) closeDrawer()
            drawerOpenedInEdit.set(false)
            return
        }

        // open drawer
        drawer.set({ height: storeHeight === null || storeHeight < DEFAULT_DRAWER_HEIGHT ? DEFAULT_DRAWER_HEIGHT : storeHeight, stored: null })
        if ($activePage === "edit") drawerOpenedInEdit.set(true)

        // if drawer is closed when searching, set category to "all"
        if (e === null && ["shows", "overlays", "templates", "media", "audio"].includes($activeDrawerTab)) {
            if ($activeDrawerTab === "media") mediaOptions.update((a) => ({ ...a, view: "all" }))
            setDrawerTabData($activeDrawerTab, "all")
        }
    }

    function closeDrawer() {
        drawer.set({ height: minHeight, stored: height })
        drawerOpenedInEdit.set(false)
    }

    function mouseup(e: any) {
        if (!e.target.closest("input") && !e.target.closest(".contextMenu") && !searchValue.length) searchActive = false

        if (animFrame) {
            cancelAnimationFrame(animFrame)
            animFrame = null
        }
        if (mouse) {
            stopResizing()
            mouse = null
        }
        if (!e.target.closest(".top")) move = false
    }

    onDestroy(() => {
        if (animFrame) cancelAnimationFrame(animFrame)
        if (mouse) stopResizing()
    })

    $: activeTab = $activeDrawerTab
    function openDrawerTab(tab: { id: string; name: string; icon: string }) {
        const newId = tab.id as DrawerTabIds
        if ($activeDrawerTab === newId) return

        // open visually immediately
        activeTab = newId

        // allow click event first
        setTimeout(() => {
            activeDrawerTab.set(newId)

            // remove focus for search function to work
            setTimeout(() => (document.activeElement as any)?.blur(), 10)
        }, 10)
    }

    let searchValue = ""
    $: if ($activeDrawerTab) searchValue = ""
    // single space normalization for search input
    const removeWhitespace = (v: string) => v.trim().replace(/\s+/g, " ")
    $: searchValue = removeWhitespace(searchValue) + (searchValue.endsWith(" ") ? " " : "")
    function search() {
        if (storeHeight === null && $drawer.height > minHeight) return

        click(null)
        // if ($activeDrawerTab === "shows") {
        // }
    }

    let firstMatch: null | any = null
    let searchElem: HTMLInputElement | undefined
    async function keydown(e: KeyboardEvent) {
        const mainSearch = matchesKeybind(e, "main.search")
        const toggleDrawer = matchesKeybind(e, "actions.toggle_drawer")
        if ((e.shiftKey || e.altKey) && !mainSearch && !toggleDrawer) return

        if (mainSearch) {
            if (isTypingTarget(document.activeElement) && e.key.length === 1 && !e.ctrlKey && !e.metaKey) return
            const sharesReplace = shouldOpenReplace() && getKeybind("actions.find_replace") === getKeybind("main.search")
            if ($activePopup === "show" || sharesReplace) return
            focusSearch()

            // auto change to "Shows" tab, when closed on a "Media" tab, as commonly people don't change back after adding backgrounds
            // (not really needed as we have Quick search)
            const isClosed = $drawer.height <= minHeight
            const mediaTab = ["media", "audio"].includes($activeDrawerTab)
            if (isClosed && mediaTab) {
                activeDrawerTab.set("shows")
                setDrawerTabData("shows", "all")
            }
        } else if (toggleDrawer && !isTypingTarget(document.activeElement)) {
            // when sharing the default shortcut with duplicate, only toggle when nothing is selected
            const sharesDuplicate = getKeybind("actions.duplicate") === getKeybind("actions.toggle_drawer")
            if (!sharesDuplicate || (!$selected?.id && !$activeEdit.items.length)) click(null)
        } else if (e.key === "Enter") {
            if (document.activeElement !== searchElem || !searchValue.trim().length || !firstMatch) return
            if ($activeDrawerTab !== "shows") return

            let match = $activeShow?.data?.searchInput === true ? { id: $activeShow.id } : firstMatch

            // create from search
            if (match === "SEARCH_CREATE") {
                const name = searchValue.trim()
                quickTextCache.set({ name: name[0]?.toUpperCase() + name.slice(1), text: "", fromSearch: true })
                activePopup.set("show")
                return
            }

            if (!$activeProject) {
                // open the show
                if ($focusMode) activeFocus.set({ id: match.id, type: "show" })
                else activeShow.set({ id: match.id, type: "show" })
                return
            }

            // play
            if (e.ctrlKey || e.metaKey) {
                const showId = match.id
                await loadShows([showId])
                if (!$showsCache[showId]) return

                let layoutRef = getLayoutRef(showId)
                let firstEnabledIndex = layoutRef.findIndex((a) => !a.data.disabled)
                if (firstEnabledIndex === -1) return

                updateOut("active", firstEnabledIndex, layoutRef)
                setOutput("slide", { id: showId, layout: $showsCache[showId].settings.activeLayout, index: firstEnabledIndex })
                return
            }

            searchElem.select()
            const currentIndex = $focusMode ? $activeFocus?.index : $activeShow?.index
            let newIndex = (currentIndex ?? $projects[$activeProject]?.shows?.length - 1) + 1
            if ($activePage === "show") history({ id: "UPDATE", newData: { key: "shows", index: newIndex, data: { id: match.id } }, oldData: { id: $activeProject }, location: { page: "show", id: "project_ref" } })
            if ($focusMode) activeFocus.set({ ...match, index: newIndex, type: "show" })
            else activeShow.set({ ...match, index: newIndex })
            searchValue = ""
        }
    }

    function searchKeydown(e: KeyboardEvent) {
        if (e.key === "Escape") {
            searchActive = false
            searchValue = ""
        }
    }

    $: if ($activeShow?.type === undefined || $activeShow?.type === "show") previousShow.set(JSON.stringify($activeShow))

    $: tabs = keysToID(drawerTabs)

    let searchActive = false
    $: if (searchActive) {
        setTimeout(() => {
            searchElem?.focus()
        }, 10)
    }
    $: if ($activeTriggerFunction === "drawer_search") focusSearch()
    function focusSearch() {
        searchActive = false
        setTimeout(() => (searchActive = true))
    }

    const hiddenInFocusMode = ["templates", "calendar"]
</script>

<svelte:window on:mouseup={mouseup} on:mousemove={mousemove} on:keydown={keydown} />

<!-- <Resizeable id="drawer" side="bottom" minWidth={50}> -->
<section class="drawer" style="height: {height}px">
    <div
        class="top context #drawer_top"
        on:mousedown={mousedown}
        on:click={click}
        on:keydown={() => {
            // does not work and prevents search input keys
            // if (e.key === "Enter" || e.key === " ") {
            //     e.preventDefault()
            //     click(e)
            // }
        }}
    >
        <!-- role="button"
        tabindex="0" -->
        <span class="tabs">
            {#each tabs as tab, i}
                {#if $drawerTabsData[tab.id]?.enabled !== false && getAccess(tab.id).global !== "none" && (!$focusMode || !hiddenInFocusMode.includes(tab.id))}
                    <!-- overflow: unset; -->
                    <MaterialButton id={tab.id} style="border-radius: 0;border-bottom: 2px solid var(--primary);padding: 0.2em 0.8em;" class="context #drawer_top" title="<b>{tab.name.split('.')[0]}.{tab.name.split('.')[1]}</b>{tab.title ? `\n${tab.title}` : ''} [Ctrl+{i + 1}]" isActive={activeTab === tab.id} on:click={() => openDrawerTab(tab)} on:dblclick={closeDrawer}>
                        <Icon id={tab.icon} size={1.3} white={activeTab === tab.id} />
                        {#if !$labelsDisabled && !$focusMode}
                            <span><T id={tab.name} /></span>
                        {/if}
                    </MaterialButton>
                {/if}
            {/each}
        </span>

        <input bind:this={searchElem} class:hidden={!searchActive && !searchValue.length} class="search edit drawer_search" type="text" placeholder={translateText("main.search...", $dictionary)} bind:value={searchValue} on:input={search} on:keydown={searchKeydown} use:selectTextOnFocus />
        {#if !searchActive && !searchValue.length}
            <Button class="search" style="border-bottom: 2px solid var(--secondary);" on:click={() => (searchActive = true)} title={translateText("tabs.search_tip [Ctrl+F]", $dictionary)} bold={false}>
                <Icon id="search" size={1.4} white right={!$labelsDisabled && !$focusMode} />
                {#if !$labelsDisabled && !$focusMode}<p style="opacity: 0.8;font-size: 1.1em;"><T id="main.search" /></p>{/if}
            </Button>
        {:else}
            {#if $activeDrawerTab === "scripture"}
                <div class="clearSearch autocomplete">
                    <Icon id="autofill" white />
                </div>
                <div class="clearSearch options" on:mousedown|stopPropagation on:mouseup|stopPropagation>
                    <Button style="height: 100%;" title={translateText("edit.options", $dictionary)} on:click={() => activePopup.set("drawer_search_options")}>
                        <Icon id="options" white={!$scriptureSettings.enterSwapped} />
                    </Button>
                </div>
            {/if}
            <div class="clearSearch">
                <Button
                    style="height: 100%;"
                    title={translateText("clear.search", $dictionary)}
                    on:click={() => {
                        searchValue = ""
                        searchElem?.focus()
                    }}
                >
                    <Icon id="clear" white />
                </Button>
            </div>
        {/if}
    </div>

    <div class="content">
        <Resizeable id="leftPanelDrawer">
            <Navigation id={$activeDrawerTab} />
        </Resizeable>
        <Content id={$activeDrawerTab} bind:searchValue bind:firstMatch />
        <Resizeable id="rightPanelDrawer" let:width side="right">
            <div class="right" class:row={width > DEFAULT_WIDTH * 1.8}>
                <Info id={$activeDrawerTab} />
            </div>
        </Resizeable>
    </div>
</section>

<style>
    section {
        display: flex;
        flex-direction: column;
        width: 100%;
        height: 100px;
        z-index: 20;

        background-color: var(--primary);

        /* box-shadow: 0 -2px 14px rgb(0 0 0 / 0.12); */
    }

    .top {
        position: relative;
        height: 40px;
        display: flex;
        justify-content: space-between;
        padding-top: 4px;

        box-shadow: 0 -1.8px 8px rgb(0 0 0 / 0.2);
        z-index: 1;
    }
    .top::after {
        content: "";
        background-color: var(--primary-lighter);
        position: absolute;
        top: 0;
        width: 100%;
        height: 4px;
        cursor: ns-resize;
    }

    .top .tabs {
        display: flex;
        overflow-x: auto;
        overflow-y: hidden;
    }

    .search {
        background-color: rgb(0 0 0 / 0.2);
        color: var(--text);
        font-size: inherit;
        font-family: inherit;
        width: var(--navigation-width);
        min-width: var(--navigation-width);
        /* width: 50%; */
        padding: 0 8px;
        padding-right: 40px;
        border: none;
        border-radius: 4px;
        border-inline-start: 4px solid var(--primary-darker);
    }
    .search:active,
    .search:focus {
        outline: 2px solid var(--secondary);
        outline-offset: -2px;
    }
    .search::placeholder {
        color: inherit;
        opacity: 0.4;
    }

    .clearSearch {
        position: absolute;
        right: 0;
        height: calc(100% - 4px);
        z-index: 1;
    }
    .clearSearch.options {
        right: 40px;
    }
    .clearSearch.autocomplete {
        right: 90px;
        display: flex;
        align-items: center;
        opacity: 0.2;
        pointer-events: none;
    }

    .hidden {
        display: none;
    }

    .content {
        display: flex;
        height: calc(100% - 40px);
        justify-content: space-between;
    }

    .right {
        display: contents;
    }
    .right.row :global(.scroll.split) {
        flex-direction: row-reverse;
    }
    .right.row :global(.scroll.split .border) {
        border-inline-end: 2px solid var(--primary-lighter);
        overflow-y: auto;
    }
    /* scripture preview */
    .right.row :global(.scroll.split .zoomed) {
        flex: 1;
    }

    @media screen and (max-width: 750px) {
        .tabs span {
            display: none;
        }
    }
</style>
