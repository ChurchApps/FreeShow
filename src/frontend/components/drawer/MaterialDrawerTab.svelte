<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import type { SelectIds } from "../../../types/Main"
    import { actions, activeActionTagFilter, activeDrawerTab, activePlaylist, activeTimerTagFilter, activeVariableTagFilter, audioPlaylists, dictionary, drawerTabsData, outputs, selected, templates } from "../../stores"
    import { translateText } from "../../utils/language"
    import { customIconsColors } from "../../values/customIcons"
    import { getActionIcon } from "../actions/actions"
    import { clone } from "../helpers/array"
    import Icon from "../helpers/Icon.svelte"
    import { getFirstActiveOutput } from "../helpers/output"
    import { metadataDisplayValues } from "../helpers/show"
    import HiddenInput from "../inputs/HiddenInput.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import SelectElem from "../system/SelectElem.svelte"

    export let category: any

    $: id = category.id
    $: label = category.label
    $: icon = category.icon
    $: option = category.option
    $: action = category.action || ""
    $: template = category.template || ""
    $: metadata = category.metadata || ""
    $: count = category.count || 0
    $: readOnly = category.readOnly || false
    $: customIcon = category.customIcon || false
    $: boxedIcon = category.boxedIcon || false

    export let parentId = ""
    export let isSubmenu = false
    $: submenu = category.submenu || {}

    export let active: string

    $: submenuActive = isSubmenu ? (active === "actions" ? $activeActionTagFilter.includes(id) : active === "variables" ? $activeVariableTagFilter.includes(id) : active === "timer" ? $activeTimerTagFilter.includes(id) : false) : false
    $: isActive = submenuActive || active === id

    $: output = getFirstActiveOutput($outputs)
    $: showOutline = drawerId === "scripture" ? (output?.out?.slide as any)?.categoryId === id : drawerId === "audio" ? $activePlaylist?.id === id : false

    $: drawerId = $activeDrawerTab
    $: selectId = `category_${drawerId}${drawerId === "scripture" ? "___" + icon : ""}` as SelectIds

    const dispatch = createEventDispatcher()
    function click(e: any) {
        const { ctrl, shift } = e.detail
        if (ctrl) return

        if (category.openTrigger) category.openTrigger(id, shift)
        if (shift) return

        drawerTabsData.update((a) => {
            if (!a[drawerId]) a[drawerId] = { enabled: true, activeSubTab: null }

            a[drawerId].activeSubTab = parentId || id
            if (isSubmenu) a[drawerId].activeSubmenu = id
            else delete a[drawerId].activeSubmenu

            return a
        })
    }

    function dblclick() {
        if (category.onDoubleClick) category.onDoubleClick()
    }

    function rename(e: any) {
        dispatch("rename", { id, value: e.detail.value })
    }

    const defaultFolders = ["all", "unlabeled", "number", "favourites", "effects_library", "effects", "online", "inputs", "metronome"]
    const tabsWithCategories = ["shows", "media", "audio", "overlays", "templates", "scripture"]

    $: noEdit = !tabsWithCategories.includes(drawerId) || defaultFolders.includes(id)
    $: className = noEdit ? "" : $audioPlaylists[id] ? "context #playlist" : `context #category_${drawerId}_button${readOnly ? "_readonly" : ""}`

    // drag and drop audio playlists
    $: draggable = !!(drawerId === "audio" && $audioPlaylists[id])
    $: canDropTag = isSubmenu && ((parentId === "actions" && $selected.id === "action") || (parentId === "timer" && $selected.id === "global_timer") || (parentId === "variables" && $selected.id === "variable"))

    // SUB MENU

    $: openedSubmenus = $drawerTabsData[drawerId]?.openedSubmenus || []
    $: submenuOpened = openedSubmenus.includes(id)

    function openSubMenu() {
        drawerTabsData.update((a) => {
            if (!a[drawerId]) return a
            let opened = clone(openedSubmenus)

            let existingIndex = opened.findIndex((menuId) => menuId === id) ?? -1
            if (existingIndex < 0) opened.push(id)
            else {
                opened.splice(existingIndex, 1)
                delete a[drawerId].activeSubmenu
                if (category.openTrigger) category.openTrigger(id)
            }

            a[drawerId].openedSubmenus = opened
            return a
        })
    }
</script>

<SelectElem style="width: 100%;" id={selectId} selectable={!noEdit || canDropTag} {draggable} borders="center" trigger="column" data={id}>
    <MaterialButton class={className} style="width: 100%;font-weight: normal;padding: 0.2em {boxedIcon ? 0.64 : 0.8}em;" {isActive} {showOutline} on:click={click} on:dblclick={dblclick} tab>
        <div style="max-width: 85%;{boxedIcon ? 'gap: 9px;' : ''}" data-title={translateText(label, $dictionary)}>
            <Icon id={icon} size={isSubmenu ? 0.85 : 1} color={isSubmenu ? category.color : boxedIcon ? customIconsColors[icon] || "" : ""} white custom={customIcon} boxed={isSubmenu || boxedIcon} />

            {#if noEdit || isSubmenu}
                <p style="margin: {isSubmenu ? 3 : 5}px;">
                    {#if label}
                        {translateText(label, $dictionary)}
                    {:else}
                        <span style="opacity: 0.5;font-style: italic;pointer-events: none;">{translateText("main.unnamed", $dictionary)}</span>
                    {/if}
                </p>
            {:else}
                <HiddenInput value={translateText(label, $dictionary)} id="category_{drawerId}_{id}" on:edit={rename} />
            {/if}
        </div>

        <div class="icons">
            {#if option}
                <span style="padding: 0 2px;{option.style}" data-title={translateText(option.title, $dictionary)}>
                    <Icon id={option.icon} size={0.8} white />
                </span>
            {/if}
            {#if metadata}
                <span style="padding: 0 2px;" data-title={translateText(`tools.metadata: <b>${metadataDisplayValues.find((a) => a.id === metadata)?.name}</b>`, $dictionary)}>
                    <Icon id="info" size={0.8} white />
                </span>
            {/if}
            {#if template && $templates[template]}
                <span style="padding: 0 2px;" data-title={translateText(`info.template: <b>${$templates[template].name}</b>`, $dictionary)}>
                    <Icon id="templates" size={0.8} white />
                </span>
            {/if}
            {#if action && $actions[action]}
                <span style="padding: 0 2px;" data-title={translateText(`popup.action: <b>${$actions[action].name}</b>`, $dictionary)}>
                    <Icon id={getActionIcon(action)} size={0.8} white />
                </span>
            {/if}

            {#if count}
                <span class="count" style={translateText(label, $dictionary).length > 25 ? "min-width: 10px;" : ""}>{count}</span>
            {/if}
        </div>

        <!-- SUB MENU -->
        {#if !isSubmenu && submenu?.options?.length}
            <MaterialButton on:click={openSubMenu} style="border-left: 1px solid var(--primary-lighter);padding: 0.8em;position: absolute;right: 0;">
                {#if submenuOpened}
                    <Icon id="arrow_down" size={1.4} />
                {:else}
                    <Icon id="arrow_right" size={1.4} white />
                {/if}
            </MaterialButton>
        {/if}
    </MaterialButton>
</SelectElem>

{#if !isSubmenu && submenuOpened && submenu?.options?.length}
    <div class="submenus">
        {#each submenu.options as option}
            <svelte:self parentId={id} category={option} {active} isSubmenu />
        {/each}
    </div>
{/if}

<style>
    div {
        display: flex;
        align-items: center;
        gap: 10px;

        width: 100%;
    }

    div :global(input) {
        padding: 6.5px;
    }

    .count {
        opacity: 0.5;
        font-size: 0.8em;
        min-width: 28px;
        text-align: end;
    }

    .icons {
        display: flex;
        align-items: center;
        gap: 0;
        width: auto;

        opacity: 0.8;
    }

    .submenus {
        border-top: 1px solid var(--primary-lighter);
        box-shadow: inset 0 6px 5px -6px rgb(0 0 0 / 0.4);

        /* margin-left: 20px; */
        border-inline-start: 8px solid var(--primary-darkest);

        display: flex;
        flex-direction: column;
        gap: 0;
    }
</style>
