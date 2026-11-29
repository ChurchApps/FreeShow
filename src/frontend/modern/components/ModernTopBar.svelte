<script lang="ts">
    import { activeEdit, activePage, activeProfile, activeProject, activeShow, activeStage, dictionary, os, outputDisplay, outputs, profiles, projects, quickSearchActive, saved, settingsTab, shows, showsCache, special, stageShows } from "../../stores"
    import { translateText } from "../../utils/language"
    import { toggleOutputs } from "../../components/helpers/output"
    import { getEditDisabled, openPage } from "../../components/main/navigation"
    import Icon from "../../components/helpers/Icon.svelte"
    import Button from "./ui/Button.svelte"
    import Kbd from "./ui/Kbd.svelte"

    const pages = [
        { id: "show" as const, icon: "show", key: 1 },
        { id: "edit" as const, icon: "edit", key: 2 },
        { id: "stage" as const, icon: "stage", key: 3 },
        { id: "draw" as const, icon: "draw", key: 4 },
        { id: "settings" as const, icon: "settings", key: 5 }
    ]

    $: profile = $profiles[$activeProfile || ""]
    $: editDisabled = getEditDisabled($activeEdit, $activeShow, $shows, profile)
    $: profileName = $activeProfile === null ? translateText("profile.admin", $dictionary) : profile?.name || ""
    $: profileInitial = profileName ? profileName.charAt(0).toUpperCase() : "A"

    $: physicalOutputWindows = Object.values($outputs).filter((a) => a.enabled && !a.invisible)
    $: outputDisabled = (!$outputDisplay && !physicalOutputWindows.length) || disableClick
    $: live = $outputDisplay

    // the store reads happen inside getContext, so list them to make the statement reactive
    $: context = getContext($activePage, $activeProject, $activeShow, $settingsTab, $activeStage, $projects, $shows, $showsCache, $stageShows)
    $: shortcut = $os.platform === "darwin" ? "⌘G" : "Ctrl G"

    let confirm = false
    let disableClick = false
    let cancelConfirmTimeout: NodeJS.Timeout | null = null

    function getContext(..._dependencies: any[]) {
        if ($activePage === "settings") return translateText(`settings.${$settingsTab}`, $dictionary)
        if ($activePage === "stage") return $stageShows[$activeStage.id || ""]?.name || ""
        if ($activePage === "draw") return ""

        const projectName = $activeProject ? $projects[$activeProject]?.name : ""
        const showId = $activeShow?.id || ""
        const showName = $activeShow?.name || $showsCache[showId]?.name || $shows[showId]?.name || ""
        return [projectName, showName].filter(Boolean).join("  ›  ")
    }

    function pageTitle(id: string) {
        const key = pages.find((a) => a.id === id)?.key
        return `${translateText(`menu._title_${id}`, $dictionary)}${$special.numberKeys ? "" : ` [${key}]`}`
    }

    function toggleOutput(e: MouseEvent) {
        if (cancelConfirmTimeout) clearTimeout(cancelConfirmTimeout)

        const forceKey = e?.ctrlKey || e?.metaKey

        if (!$outputDisplay || confirm) {
            if (confirm) {
                // prevent displaying just after close
                disableClick = true
                setTimeout(() => (disableClick = false), 800)
            }

            confirm = false
            toggleOutputs(null, { force: forceKey })
            return
        }

        if (forceKey) return

        confirm = true
        cancelConfirmTimeout = setTimeout(() => {
            confirm = false
        }, 1800)
    }

    function openProfileSettings() {
        settingsTab.set("profiles")
        activePage.set("settings")
    }
</script>

<header class="topbar">
    <div class="start">
        <div class="brand" data-title="FreeShow">
            <img src="./icon.png" alt="FreeShow" draggable={false} />
        </div>
        <span class="wordmark">FreeShow</span>

        {#if !$saved}
            <span class="unsaved" data-title={translateText("main.unsaved", $dictionary)} />
        {/if}

        <nav class="tabs" aria-label="Main navigation">
            {#each pages as page}
                <Button class="tab" variant="ghost" size="sm" active={$activePage === page.id} disabled={page.id === "edit" && editDisabled} title={pageTitle(page.id)} on:click={() => openPage(page.id)}>
                    <Icon id={page.icon} size={1.05} white />
                    <span class="tabLabel">{translateText(`menu.${page.id}`, $dictionary)}</span>
                </Button>
            {/each}
        </nav>

        {#if context}
            <span class="context" data-title={context}>{context}</span>
        {/if}
    </div>

    <div class="actions">
        <button class="search" type="button" on:click={() => quickSearchActive.set(true)}>
            <Icon id="search" size={0.95} white />
            <span class="searchLabel">{translateText("main.quick_search", $dictionary)}</span>
            <Kbd>{shortcut}</Kbd>
        </button>

        {#if live}
            <span class="onAir" data-title={translateText("menu._title_display_stop", $dictionary)}>
                <span class="liveDot" />
                {translateText("main.on_air", $dictionary)}
            </span>
        {/if}

        <Button class="present" variant={live ? "danger" : "primary"} size="md" disabled={outputDisabled} title={confirm ? "menu.again_confirm" : live ? "menu._title_display_stop" : "menu._title_display"} on:click={(event) => toggleOutput(event.detail)}>
            <Icon id={live ? "cancelDisplay" : "display"} size={1.05} white />
            <span class="presentLabel">{live ? (confirm ? translateText("menu.again_confirm", $dictionary) : translateText("media.stop", $dictionary)) : translateText("menu._title_display", $dictionary)}</span>
        </Button>

        <button class="avatar" type="button" data-title={translateText("profile.change_profile", $dictionary)} on:click={openProfileSettings}>
            {#if $activeProfile === null}
                <Icon id="admin" size={1.05} white />
            {:else}
                {profileInitial}
            {/if}
        </button>
    </div>
</header>

<style>
    .topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;

        height: var(--ui-topbar);
        min-height: var(--ui-topbar);
        padding: 0 10px;

        background: var(--ui-chrome);
        border-bottom: 1px solid var(--ui-border);

        z-index: 30;
        -webkit-app-region: drag;
    }

    .topbar :global(button) {
        -webkit-app-region: no-drag;
    }

    .start,
    .actions {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
    }

    .actions {
        position: relative;
        padding-inline-start: 12px;
    }
    .actions::before {
        content: "";
        width: 1px;
        height: 18px;
        margin-inline-end: 2px;
        background: var(--ui-border);
        flex-shrink: 0;
    }

    .brand {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        flex-shrink: 0;
        border-radius: 6px;
        overflow: hidden;
    }
    .brand img {
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    .wordmark {
        margin-inline-end: 4px;

        font-family: var(--ui-font);
        font-size: var(--ui-fs-lg);
        font-weight: var(--ui-weight-strong);
        letter-spacing: 0;
        color: var(--ui-text);
        white-space: nowrap;
    }

    /* flat toolbar tabs, separated from the brand by a hairline */
    .tabs {
        display: flex;
        align-items: center;
        gap: 1px;
        margin-inline-start: 2px;
        padding-inline-start: 10px;
        border-inline-start: 1px solid var(--ui-border);
    }

    :global(.topbar .tab) {
        position: relative;
        height: 28px !important;
        padding: 0 9px !important;
        border-radius: var(--ui-radius-sm);
        color: var(--ui-muted);
        gap: 6px;
        font-family: var(--ui-font);
        font-size: var(--ui-fs-md);
        font-weight: var(--ui-weight);
        letter-spacing: 0;
    }

    :global(.topbar .tab:hover) {
        color: var(--ui-text);
    }
    :global(.topbar .tab.active) {
        color: var(--ui-text);
        background: var(--ui-hover);
        box-shadow: inset 0 -2px 0 var(--ui-accent);
    }
    :global(.topbar .tab.active svg) {
        fill: var(--ui-accent);
    }

    .context {
        margin-inline-start: 4px;
        padding-inline-start: 12px;
        font-size: var(--ui-fs-md);
        font-weight: var(--ui-weight);
        color: var(--ui-muted);
        border-inline-start: 1px solid var(--ui-border);

        max-width: 32ch;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .unsaved {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--ui-accent);
        flex-shrink: 0;
    }

    .search {
        display: flex;
        align-items: center;
        gap: 7px;

        height: 28px;
        min-width: 150px;
        padding: 0 5px 0 9px;

        font-family: inherit;
        font-size: var(--ui-fs-md);
        color: var(--ui-muted);

        background: var(--ui-panel-deep);
        border: 1px solid var(--ui-border);
        border-radius: var(--ui-radius-sm);

        cursor: pointer;
        transition:
            border-color var(--ui-transition),
            color var(--ui-transition);
    }
    .search:hover {
        border-color: var(--ui-border-strong);
        color: var(--ui-text);
    }
    .search :global(svg) {
        opacity: 0.5;
    }
    .searchLabel {
        flex: 1;
        min-width: 0;
        text-align: start;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .onAir {
        display: inline-flex;
        align-items: center;
        gap: 5px;

        height: 22px;
        padding: 0 8px;

        font-family: var(--ui-font);
        font-size: var(--ui-fs-xs);
        font-weight: var(--ui-weight-strong);
        letter-spacing: 0.1em;
        text-transform: uppercase;
        color: var(--ui-live);
        white-space: nowrap;

        background: var(--ui-live-soft);
        border: 1px solid color-mix(in srgb, var(--ui-live) 32%, transparent);
        border-radius: var(--ui-radius-xs);
    }

    .liveDot {
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--ui-live);
        animation: pulse 1.8s ease-in-out infinite;
    }

    @keyframes pulse {
        0%,
        100% {
            opacity: 1;
        }
        50% {
            opacity: 0.35;
        }
    }

    .avatar {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;

        width: 26px;
        height: 26px;
        padding: 0;

        font-family: inherit;
        font-size: var(--ui-fs-sm);
        font-weight: var(--ui-weight-strong);
        color: var(--ui-text);

        background: var(--ui-panel-deep);
        border: 1px solid var(--ui-border);
        border-radius: 50%;

        cursor: pointer;
        transition: background var(--ui-transition);
    }
    .avatar:hover {
        background: var(--ui-hover);
    }

    @media screen and (max-width: 1120px) {
        .context {
            display: none;
        }
        .wordmark {
            display: none;
        }
    }

    @media screen and (max-width: 1000px) {
        :global(.topbar .tabLabel) {
            display: none;
        }
        :global(.topbar .tab) {
            width: 28px;
            padding: 0;
        }
        .search {
            min-width: 28px;
        }
        .searchLabel {
            display: none;
        }
    }

    @media screen and (max-width: 720px) {
        .topbar {
            gap: 8px;
            padding: 0 8px;
        }
        .brand {
            display: none;
        }
        :global(.topbar .presentLabel) {
            display: none;
        }
        :global(.topbar .present) {
            width: 30px;
            min-width: 30px;
            padding: 0;
        }
        .avatar {
            display: none;
        }
    }
</style>
