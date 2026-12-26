<script lang="ts">
    import { uid } from "uid"
    import { activePopup, activeShow, alertMessage, cachedShowsData, fullColors, globalGroupViewEnabled, groups, selected, showsCache, templates } from "../../../stores"
    import { createKeydownHandler } from "../../../utils/clickable"
    import { newToast } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { getAccess, isGroupHidden } from "../../../utils/profile"
    import { sortByName } from "../../helpers/array"
    import { hexToRgb } from "../../helpers/color"
    import { ondrop } from "../../helpers/drop"
    import { history } from "../../helpers/history"
    import Icon from "../../helpers/Icon.svelte"
    import { _show } from "../../helpers/shows"
    import T from "../../helpers/T.svelte"
    import FloatingInputs from "../../input/FloatingInputs.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import Center from "../../system/Center.svelte"
    import SelectElem from "../../system/SelectElem.svelte"
    import Arrangement from "./Arrangement.svelte"
    import { getDuplicateGroups, getSlideGroups, mergeDuplicateGroups } from "./groups"

    $: showId = $activeShow?.id || ""
    $: allShowGroups = getSlideGroups(showId, $showsCache, $cachedShowsData)
    $: showGroups = allShowGroups.filter((a) => a.group !== ".")

    $: currentShow = $showsCache[showId]
    $: hasGroups = Object.values(currentShow?.slides || {}).some((a) => a?.group && a.group !== ".")
    $: duplicateGroups = getDuplicateGroups(currentShow?.slides, showGroups)

    $: layoutSlides = currentShow?.layouts?.[_show().get("settings.activeLayout")]?.slides || []
    function countGroupsInLayout(slideId) {
        let count = layoutSlides.reduce((count, slide) => (slide.id === slideId ? count + 1 : count), 0)
        return count
    }

    $: globalGroups = Object.entries($groups)
        .filter(([id]) => !isGroupHidden(id))
        .map(([id, group]) => {
            let name = group.name
            if (group.default) name = translateText(`groups.${group.name}`)
            return { id, group: name, color: group.color || null, globalGroup: id, settings: {}, notes: "", items: [] }
        })

    $: sortedGroups = sortByName(globalGroups, "group")

    let profile = getAccess("shows")
    $: isLocked = currentShow?.locked || profile.global === "read" || profile[currentShow?.category || ""] === "read"

    $: displayGlobalGroups = $globalGroupViewEnabled
    $: if (showId) updateGroupView()
    function updateGroupView() {
        displayGlobalGroups = !allShowGroups.length ? true : $globalGroupViewEnabled
    }
</script>

<div class="groups">
    <div class="groupsList">
        <div class="groupsScroll">
            <div class="main" style="{showGroups.length ? '' : 'height: 100%;'}{displayGlobalGroups ? 'width: 50%;' : ''}">
                {#if displayGlobalGroups}
                    <h4><T id="groups.current" /></h4>
                {/if}
                {#if showGroups.length}
                    {#each showGroups as slide}
                        {@const groupCount = countGroupsInLayout(slide.id)}
                        {@const rgb = hexToRgb(slide.color || "")}
                        {@const isBlack = rgb.r < 30 && rgb.g < 30 && rgb.b < 30}

                        <SelectElem id="group" data={{ id: slide.id }} draggable={!isLocked && !slide.locked}>
                            <!-- style="{$fullColors ? 'background-' : ''}color: {slide.color};{$fullColors && slide.color ? `color: ${getContrast(slide.color)};` : ''}" -->
                            <div
                                class="slide {isLocked ? '' : 'context #group'}"
                                role="button"
                                tabindex="0"
                                style="border-bottom: 2px solid {slide.color};{$fullColors || isBlack ? '' : `color: ${slide.color};`}"
                                on:click={(e) => {
                                    if (isLocked) {
                                        alertMessage.set(currentShow?.locked ? "show.locked" : "profile.locked")
                                        activePopup.set("alert")
                                        return
                                    }
                                    if (slide.locked) {
                                        newToast("output.state_locked")
                                        return
                                    }

                                    if (!e.ctrlKey && !e.metaKey) {
                                        selected.set({ id: "group", data: [{ id: slide.id }] })
                                        ondrop(null, "slide")
                                        selected.set({ id: null, data: [] })
                                    }
                                }}
                                on:keydown={createKeydownHandler((e) => {
                                    if (isLocked) {
                                        alertMessage.set(currentShow?.locked ? "show.locked" : "profile.locked")
                                        activePopup.set("alert")
                                        return
                                    }
                                    if (slide.locked) {
                                        newToast("output.state_locked")
                                        return
                                    }

                                    if (!e.ctrlKey && !e.metaKey) {
                                        selected.set({ id: "group", data: [{ id: slide.id }] })
                                        ondrop(null, "slide")
                                        selected.set({ id: null, data: [] })
                                    }
                                })}
                            >
                                <p data-title={slide.group}>
                                    {#if slide.locked}
                                        <span class="info template" data-title={translateText("output.state_locked")}><Icon id="lock" size={0.7} white /></span>
                                    {:else if $groups[slide.globalGroup]?.template}
                                        <span class="info template" data-title="{translateText('groups.group_template')}: <b>{$templates[$groups[slide.globalGroup].template || '']?.name || ''}</b>"><Icon id="templates" size={0.7} white /></span>
                                    {:else if displayGlobalGroups && $groups[slide.globalGroup]}
                                        <span class="info template" data-title={translateText("groups.global")}><Icon id="bind" size={0.6} white /></span>
                                    {/if}

                                    {slide.group === "." ? "" : slide.group || "—"}

                                    {#if groupCount > 1}<span class="info shortcut" style="opacity: 0.5;font-style: initial;">{groupCount}</span>{/if}
                                </p>
                            </div>
                        </SelectElem>
                    {/each}
                {:else}
                    <Center faded>
                        <T id="empty.groups" />
                    </Center>
                {/if}
            </div>

            {#if displayGlobalGroups}
                <div class="separator" />

                <div class="main" style={displayGlobalGroups ? "width: 50%;" : ""}>
                    <h4><T id="groups.global" /></h4>
                    {#if sortedGroups.length}
                        {#each sortedGroups as slide}
                            <SelectElem id="global_group" data={{ slide }} draggable>
                                <!-- style="{$fullColors ? 'background-' : ''}color: {slide.color};{$fullColors && slide.color ? `color: ${getContrast(slide.color)};` : ''}" -->
                                <div
                                    class="slide context #global_group"
                                    role="button"
                                    tabindex="0"
                                    style="border-bottom: 2px solid {slide.color};{$fullColors ? '' : `color: ${slide.color};`}"
                                    on:click={(e) => {
                                        if (isLocked) {
                                            alertMessage.set(currentShow?.locked ? "show.locked" : "profile.locked")
                                            activePopup.set("alert")
                                            return
                                        }

                                        if (!e.ctrlKey && !e.metaKey && $activeShow) {
                                            // , unique: true
                                            history({ id: "SLIDES", newData: { data: [{ ...slide, id: uid() }] } })
                                        }
                                    }}
                                    on:keydown={createKeydownHandler((e) => {
                                        if (isLocked) {
                                            alertMessage.set(currentShow?.locked ? "show.locked" : "profile.locked")
                                            activePopup.set("alert")
                                            return
                                        }

                                        if (!e.ctrlKey && !e.metaKey && $activeShow) {
                                            // , unique: true
                                            history({ id: "SLIDES", newData: { data: [{ ...slide, id: uid() }] } })
                                        }
                                    })}
                                >
                                    <p data-title={slide.group}>
                                        {#if $groups[slide.id]?.template}<span class="info template" data-title="{translateText('groups.group_template')}: <b>{$templates[$groups[slide.id].template || '']?.name || ''}</b>"><Icon id="templates" size={0.7} white /></span>{/if}

                                        {slide.group === "." ? "" : slide.group || "—"}

                                        {#if $groups[slide.id]?.shortcut}<span class="info shortcut">{$groups[slide.id].shortcut}</span>{/if}
                                    </p>
                                </div>
                            </SelectElem>
                        {/each}
                    {:else}
                        <Center faded>
                            <T id="empty.groups" />
                        </Center>
                    {/if}
                </div>
            {/if}
        </div>

        <FloatingInputs round={!(!isLocked && duplicateGroups.length)}>
            {#if !isLocked && duplicateGroups.length}
                <MaterialButton title="groups.merge_duplicated_groups" on:click={() => mergeDuplicateGroups(showId, duplicateGroups)}>
                    <Icon id="autofill" gradient />
                    <T id="groups.merge_duplicated_groups" />
                </MaterialButton>

                <div class="divider"></div>
            {/if}

            <MaterialButton isActive={displayGlobalGroups} title="groups.toggle_global_group" on:click={() => globalGroupViewEnabled.set(!$globalGroupViewEnabled)}>
                <Icon style={displayGlobalGroups ? "" : "opacity: 0.8;"} id="groups" white={!displayGlobalGroups} />
            </MaterialButton>
        </FloatingInputs>
    </div>

    {#if hasGroups && !currentShow?.reference}
        <Arrangement {showId} {showGroups} {isLocked} />
    {/if}
</div>

<style>
    .groups {
        height: 100%;
        overflow: hidden;

        display: flex;
        flex-direction: column;
    }

    .groupsList {
        flex: 1 1 50%;
        min-height: 0;
        position: relative;
    }

    .groupsScroll {
        position: relative;

        display: flex;
        align-items: flex-start;

        height: 100%;
        padding: 10px;

        overflow-y: auto;
    }

    .main {
        display: flex;
        flex-direction: column;

        width: 100%;

        /* two columns */
        /* justify-content: space-between;
        flex-wrap: wrap;
        align-content: flex-start; */

        gap: 3px;
        flex: 1;
        overflow-x: clip;
    }

    /* two columns */
    /* .main :global(.selectElem) {
        width: 47%;
    } */

    .slide {
        /* padding: 5px; */
        height: 25px;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 0.8em;
        font-weight: 600;
        background-color: var(--primary-darker);
        /* border-radius: 4px; */
        cursor: pointer;
        padding: 0 5px;
    }
    .slide:hover {
        filter: brightness(1.1);
    }

    .slide p {
        display: flex;
        align-items: center;
    }

    .info {
        position: absolute;
        background-color: var(--primary-darker);

        color: rgb(255 255 255 / 0.5);
        opacity: 0.8;
        font-style: italic;
        font-size: 0.8em;
    }
    .info.template {
        inset-inline-start: 5px;
        padding-inline-end: 5px;
        opacity: 0.5;
    }
    .info.shortcut {
        inset-inline-end: 5px;
        padding-inline-start: 5px;
    }

    h4 {
        overflow: visible;
        text-align: center;
        color: var(--text);

        font-size: 0.8em;
        opacity: 0.7;
        margin-bottom: 5px;
    }

    .separator {
        width: 1px;
        height: 100%;
        margin: 0 10px;
        background-color: var(--primary-lighter);
    }
</style>
