<script lang="ts">
    import { createEventDispatcher, onMount } from "svelte"
    import { Main } from "../../../../../types/IPC/Main"
    import { requestMain } from "../../../../IPC/main"
    import { translateText } from "../../../../utils/language"
    import { downloadBackgrounds, setBackgroundStyle } from "../../../../utils/backgrounds"
    import { newToast } from "../../../../utils/common"
    import { encodeFilePath, getFileName, loadThumbnail, removeExtension } from "../../../helpers/media"
    import T from "../../../helpers/T.svelte"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"

    export let value = ""

    const dispatch = createEventDispatcher()

    let files: string[] | null = null
    let complete = true
    let downloading = false

    onMount(async () => {
        const result = await requestMain(Main.STARTER_BACKGROUNDS, {})
        files = result?.files || []
        complete = result?.complete !== false
    })

    async function download() {
        downloading = true
        const result = await downloadBackgrounds()
        downloading = false

        files = result?.files || []
        complete = !!result?.complete
        if (!complete) newToast("media.backgrounds_error")
    }

    function select(path: string) {
        if (path === value) {
            dispatch("change", "")
            return
        }

        setBackgroundStyle(path)
        dispatch("change", path)
    }

    const getName = (path: string) => removeExtension(getFileName(path))
</script>

{#if files?.length}
    <div class="strip">
        {#each files as path (path)}
            <button type="button" class:active={path === value} data-title={getName(path)} aria-label={getName(path)} aria-pressed={path === value} on:click={() => select(path)}>
                {#await loadThumbnail(path) then thumbnail}
                    <img src={encodeFilePath(thumbnail || path)} alt={getName(path)} draggable="false" />
                {/await}
            </button>
        {/each}
    </div>
{/if}

{#if files && !complete}
    <MaterialButton variant="outlined" icon="download" title="media.backgrounds_tip" disabled={downloading} style="width: 100%;" on:click={download} small>
        {#if downloading}{translateText("media.downloading")}...{:else}<T id="media.get_backgrounds" />{/if}
    </MaterialButton>
{/if}

<style>
    .strip {
        /* scroll instead of making the popup wider */
        width: 0;
        min-width: 100%;

        display: flex;
        gap: 5px;
        padding: 6px;
        overflow-x: auto;
        background-color: var(--primary-darkest);
    }

    button {
        flex: 0 0 auto;
        width: 96px;
        height: 54px;
        padding: 0;
        border: none;
        border-radius: 4px;
        overflow: hidden;
        cursor: pointer;
        background-color: var(--primary-darker);
        outline-offset: -2px;
    }
    button:hover {
        filter: brightness(1.2);
    }
    button.active,
    button:focus-visible {
        outline: 2px solid var(--secondary);
    }

    img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
    }
</style>
