<script lang="ts">
    import { effects, fullColors, overlays, playerVideos, scenes, templates } from "../../stores"
    import { getAccess } from "../../utils/profile"
    import { getContrast } from "../helpers/color"
    import Icon from "../helpers/Icon.svelte"
    import T from "../helpers/T.svelte"
    import HiddenInput from "../inputs/HiddenInput.svelte"

    export let label: string
    export let count = 0
    export let renameId = ""
    export let title = ""
    export let icon: null | string = null
    export let color: null | string = null
    export let white = false
    export let mode: "grid" | "list" | "lyrics" = "grid"

    // RENAME!! (duplicate of NavigationButton.svelte)

    const nameCategories = {
        overlay: (c: { name: string; id: string }) => {
            if (getAccess("overlays").global === "read" || getAccess("overlays")[c.id] === "read") return
            overlays.update((a) => setName(a, c, true))
        },
        template: (c: { name: string; id: string }) => {
            if (getAccess("templates").global === "read" || getAccess("templates")[c.id] === "read") return
            templates.update((a) => setName(a, c, true))
        },
        scene: (c: { name: string; id: string }) => {
            if (getAccess("scenes").global === "read" || getAccess("scenes")[c.id] === "read") return
            scenes.update((a) => setName(a, c, true))
        },
        effect: (c: { name: string; id: string }) => {
            if (getAccess("overlays").global === "read" || getAccess("overlays")[c.id] === "read") return
            effects.update((a) => setName(a, c))
        },
        player: (c: { name: string; id: string }) => playerVideos.update((a) => setName(a, c))
    }
    const setName = (a: any, { name, id }: any, modify: boolean = false) => {
        if (!a[id]) return a

        a[id].name = name

        if (modify) a[id].modified = Date.now()
        return a
    }

    function changeName(e: any, categoryId: string) {
        let idSplit = categoryId.split("_")
        let id: string = idSplit[0]
        let elemId: string = idSplit[1]

        if (nameCategories[id]) nameCategories[id]({ name: e.detail.value, id: elemId })
        else console.log("Trying to rename unadded type: " + id)
    }

    let editActive = false
</script>

<div class="label" class:alignRight={icon} class:padding={!renameId} data-title={title} class:list={mode !== "grid"} style={$fullColors ? `background-color: ${color};color: ${getContrast(color || "")};` : mode !== "list" ? `border-bottom: 2px solid ${color};` : ""}>
    {#if icon}
        <Icon id={icon} class="icon" style={icon === "protected" ? "opacity: 0.6;" : ""} size={icon === "protected" ? 0.6 : 1} {white} />
    {/if}

    {#if renameId}
        <HiddenInput value={label} id={renameId} on:edit={(e) => changeName(e, renameId)} bind:edit={editActive} />
    {:else}
        <span class="title" style={count ? "margin-inline-end: 14px;" : ""}>
            {#if label}
                {label}
            {:else}
                <span style="opacity: 0.5;font-style: italic;"><T id="main.unnamed" /></span>
            {/if}
            {#if count}<span style="opacity: 0.6;font-size: 0.75em;position: absolute;inset-inline-end: 6px;top: 50%;transform: translateY(-50%);">{count}</span>{/if}
        </span>
    {/if}
</div>

<style>
    .label {
        position: relative;
        display: flex;
        align-items: center;
        background-color: var(--primary-darkest);

        font-size: 0.8em;
        /* font-weight: bold; */

        height: 25px;
        flex: 1;

        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;

        width: 100%;
        text-align: center;
    }

    /* edit input */
    .padding {
        padding: 4px 5px;
        padding-bottom: 3px;
    }
    div.label:not(.padding) :global(.icon) {
        margin-inline-start: 3px;
    }
    .label :global(input) {
        padding: 6px;
    }
    div.label.alignRight :global(p),
    div.label.alignRight :global(input) {
        margin-inline-start: 20px;
    }
    div.label :global(p),
    div.label :global(input) {
        text-align: center;
    }

    div.label.list {
        height: 100%;
        font-size: inherit;
        padding: 4px 16px;
        background-color: var(--primary);
    }

    div.label :global(.icon) {
        position: absolute;
    }

    div.label .title {
        width: 100%;
        margin: 0 5px;
        text-align: center;
        overflow-x: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;

        /* display: flex;
        align-items: center; / * baseline * /
        justify-content: space-between;
        gap: 5px; */
    }
    div.label.alignRight .title {
        margin: 0;
        margin-inline-start: 24px;
    }
    div.label.list .title {
        text-align: start;
        padding: 0 10px;
    }
    /* renamable labels (HiddenInput) line up like the plain list titles */
    div.label.list :global(p),
    div.label.list :global(input) {
        text-align: start;
        padding: 0 10px;
    }
</style>
