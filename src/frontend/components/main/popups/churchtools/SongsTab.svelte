<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import Icon from "../../../helpers/Icon.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"
    import MaterialCheckbox from "../../../inputs/MaterialCheckbox.svelte"
    import StatusChip from "./StatusChip.svelte"
    import { translateText } from "../../../../utils/language"
    import { getSafeChurchToolsLinkUrl, parseChurchToolsYouTubeLink } from "../../../../converters/churchtoolsLinks"
    import { findExistingShowByName, getSelectedArrangement, getSongDetailParts, getSongStatus } from "./status"
    import type { SongMatch } from "./previewTypes"

    export let songs: SongMatch[] = []
    export let excluded: Set<number> = new Set()
    export let enabled = true

    const dispatch = createEventDispatcher()
</script>

{#if !enabled}
    <div class="disabled-note">
        <Icon id="info" size={1} white />
        <span>{translateText("churchtools.songs_disabled_hint")}</span>
    </div>
{/if}

{#if songs.length}
    <div class="songs-list">
        {#each songs as song, index (song.churchToolsSong?.id ?? index)}
            {@const status = getSongStatus(song)}
            {@const arrangement = getSelectedArrangement(song)}
            {@const details = getSongDetailParts(song)}
            {@const selected = enabled && !excluded.has(index) && song.import !== false}
            {@const existingName = song.freeShowShowName || song.matched?.freeShowShowName}
            {@const nameConflict = !existingName && !status.skipped ? findExistingShowByName(song.churchToolsSong?.name || "") : null}
            <div class="song-card" class:excluded={!selected}>
                <MaterialCheckbox bare checked={selected} disabled={!enabled} label={song.churchToolsSong?.name || translateText("churchtools.unknown_song")} ariaLabel={song.churchToolsSong?.name || translateText("churchtools.unknown_song")} on:change={() => dispatch("toggle", index)} />

                <div class="song-content">
                    <div class="song-header">
                        <span class="song-name">{song.churchToolsSong?.name || translateText("churchtools.unknown_song")}</span>
                        <StatusChip text={status.text} tone={status.tone} icon={status.icon} title={status.title} />
                    </div>

                    {#if details.length}
                        <div class="song-details">
                            {#each details as detail, detailIndex (detailIndex)}
                                <span>{detail}</span>
                            {/each}
                        </div>
                    {/if}

                    {#if existingName}
                        <div class="match-target">
                            <Icon id="check" size={0.8} white />
                            <span>{translateText("churchtools.match_target")}: {existingName}</span>
                        </div>
                    {/if}

                    {#if nameConflict}
                        <p class="name-conflict"><Icon id="warning" size={0.8} white /> {translateText("churchtools.name_conflict", null, [nameConflict.name])}</p>
                    {/if}

                    {#if arrangement?.links?.length}
                        <div class="song-links">
                            {#each arrangement.links as link}
                                {@const url = link.fileUrl || link.filename || ""}
                                {@const safeUrl = getSafeChurchToolsLinkUrl(url)}
                                {@const youtubeLink = parseChurchToolsYouTubeLink(url, link.name || song.churchToolsSong?.name || "")}
                                {#if safeUrl}
                                    <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                                        <Icon id={youtubeLink ? "movie" : "web"} size={0.85} white />
                                        <span>{youtubeLink ? "YouTube" : translateText("churchtools.link")} · {link.name || link.filename || safeUrl}</span>
                                    </a>
                                {:else}
                                    <span class="unsupported-link">
                                        <Icon id="warning" size={0.85} white />
                                        {translateText("churchtools.link_not_supported")} · {link.name || link.filename || url}
                                    </span>
                                {/if}
                            {/each}
                        </div>
                    {/if}
                </div>
            </div>
        {/each}
    </div>

    <div class="batch-actions">
        <MaterialButton variant="text" small disabled={!enabled} on:click={() => dispatch("select-all", true)}>
            <Icon id="check" size={1} />
            {translateText("actions.select_all")}
        </MaterialButton>
        <MaterialButton variant="text" small disabled={!enabled} on:click={() => dispatch("select-all", false)}>
            <Icon id="close" size={1} />
            {translateText("actions.deselect_all")}
        </MaterialButton>
    </div>
{:else}
    <div class="empty-state">
        <Icon id="music" size={2.2} white />
        <p>{translateText("churchtools.songs_empty")}</p>
    </div>
{/if}

<style>
    .disabled-note {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 7px;
        background: var(--primary-darker);
        color: var(--secondary-text);
        font-size: 12.5px;
        opacity: 0.75;
    }

    .songs-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
    }

    .song-card {
        display: flex;
        align-items: flex-start;
        gap: 11px;
        padding: 10px 12px;
        border: 1px solid var(--primary-lighter);
        border-radius: 9px;
        background: var(--primary-darker);
        transition:
            border-color 0.12s ease,
            opacity 0.12s ease;
    }

    .song-card:hover {
        border-color: var(--secondary);
    }

    .song-card.excluded {
        opacity: 0.5;
    }

    .song-content {
        display: flex;
        flex-direction: column;
        gap: 5px;
        flex: 1;
        min-width: 0;
    }

    .song-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
    }

    .song-name {
        min-width: 0;
        font-size: 14px;
        font-weight: 550;
        line-height: 1.35;
        overflow-wrap: anywhere;
    }

    .song-card.excluded .song-name {
        text-decoration: line-through;
    }

    .song-details {
        display: flex;
        flex-wrap: wrap;
        gap: 3px 12px;
        color: var(--secondary-text);
        font-size: 12px;
        opacity: 0.62;
    }

    .match-target {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        color: var(--success);
        font-size: 12px;
        opacity: 0.9;
    }

    .name-conflict {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        margin: 0;
        color: var(--warning);
        font-size: 12px;
        opacity: 0.9;
    }

    .song-links {
        display: flex;
        flex-direction: column;
        gap: 3px;
        font-size: 12px;
    }

    .song-links a,
    .unsupported-link {
        display: inline-flex;
        align-items: flex-start;
        gap: 5px;
        min-width: 0;
        color: var(--secondary-text);
        text-decoration: none;
        opacity: 0.72;
        overflow-wrap: anywhere;
    }

    .song-links a:hover {
        opacity: 1;
        text-decoration: underline;
    }

    .unsupported-link {
        color: var(--warning);
    }

    .batch-actions {
        display: flex;
        gap: 4px;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid var(--primary-lighter);
    }

    .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 10px;
        padding: 40px 20px;
        text-align: center;
        opacity: 0.65;
    }

    .empty-state p {
        margin: 0;
    }
</style>
