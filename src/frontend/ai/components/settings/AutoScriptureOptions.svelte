<script lang="ts">
    import type { CustomBibleListContent } from "json-bible/lib/api/ApiBible"
    import { customBibleData, getApiBiblesList } from "../../../components/drawer/bible/scripture"
    import { keysToID } from "../../../components/helpers/array"
    import { setDrawerTabData } from "../../../components/helpers/historyHelpers"
    import T from "../../../components/helpers/T.svelte"
    import Title from "../../../components/input/Title.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import MaterialDropdown from "../../../components/inputs/MaterialDropdown.svelte"
    import MaterialTextInput from "../../../components/inputs/MaterialTextInput.svelte"
    import Loader from "../../../components/main/Loader.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import { ai, drawerTabsData, scriptures } from "../../../stores"
    import { newToast } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { downloadBibleToLocal, type DownloadBibleProgress } from "../../scripture/downloadLocalBible"

    $: settings = $ai.scripture || {}

    function updateValue(key: string, value: any) {
        ai.update((a) => {
            if (!a.scripture) a.scripture = {}
            a.scripture[key] = value
            return a
        })
    }

    const confidenceOptions = [
        { value: "off", label: translateText("ai.confidence_off") },
        { value: "ask", label: translateText("ai.confidence_ask") },
        { value: "highest", label: translateText("ai.confidence_highest"), data: "> 95%" },
        { value: "high", label: translateText("ai.confidence_high"), data: "> 75%" },
        { value: "medium", label: translateText("ai.confidence_medium"), data: "> 50%" }
    ]

    // DETECTION BIBLE
    // detection only ever runs against whichever local Bible is the active Scripture drawer tab -
    // this picker lets that be set directly instead of requiring a trip through the Scripture drawer

    $: localBibles = keysToID($scriptures).filter((a) => !a.api && !a.collection)
    $: localBibleOptions = localBibles.map((a) => ({ value: a.id, label: a.customName || a.name }))
    $: activeBibleId = $drawerTabsData?.scripture?.activeSubTab || ""

    function selectDetectionBible(id: string) {
        setDrawerTabData("scripture", id)
    }

    // DOWNLOAD A TRANSLATION FOR OFFLINE/LOCAL DETECTION

    let showDownloadList = false
    let availableBibles: CustomBibleListContent[] = []
    let loadingList = false
    let searchValue = ""
    let downloadingKey = ""
    let downloadProgress: DownloadBibleProgress | null = null

    async function openDownloadList() {
        showDownloadList = true
        if (availableBibles.length || loadingList) return

        loadingList = true
        try {
            const list = await getApiBiblesList()
            availableBibles = list.map((a) => customBibleData(a)).sort((a, b) => a.name.localeCompare(b.name))
        } catch (err) {
            console.error("Error loading Bible list:", err)
            newToast("error.bible_api")
        } finally {
            loadingList = false
        }
    }

    $: filteredBibles = searchValue.trim().length < 2 ? availableBibles : availableBibles.filter((a) => a.name.toLowerCase().includes(searchValue.toLowerCase()))

    async function download(bible: CustomBibleListContent) {
        if (downloadingKey) return

        downloadingKey = bible.sourceKey
        downloadProgress = null

        try {
            const id = await downloadBibleToLocal(bible, (progress) => (downloadProgress = progress))
            selectDetectionBible(id)
            showDownloadList = false
            newToast("ai.scripture_downloaded")
        } catch (err) {
            console.error("Failed to download Bible for detection:", err)
            newToast("error.bible_api")
        } finally {
            downloadingKey = ""
            downloadProgress = null
        }
    }
</script>

<Title label="tabs.scripture" icon="scripture" />

<MaterialDropdown label="ai.auto_present" options={confidenceOptions} value={settings.confidence || "ask"} on:change={(e) => updateValue("confidence", e.detail)} />

{#if settings.confidence === "off"}
    <Tip type="info" value="ai.shadow_mode_info" top={10} />
{/if}

{#if localBibleOptions.length}
    <MaterialDropdown label="ai.detection_bible" options={localBibleOptions} value={activeBibleId} on:change={(e) => selectDetectionBible(e.detail)} />
{:else}
    <Tip type="warning" value="ai.no_local_bible" top={10} bottom={10} />
{/if}

{#if !showDownloadList}
    <MaterialButton variant="outlined" icon="download" style="width: 100%;" on:click={openDownloadList}>
        <T id="ai.download_bible" />
    </MaterialButton>
{:else}
    <div class="downloadList">
        <MaterialTextInput label="main.search" value={searchValue} on:input={(e) => (searchValue = e.detail)} autofocus />

        {#if loadingList}
            <Loader />
        {:else}
            <div class="list">
                {#each filteredBibles as bible}
                    <div class="bibleRow">
                        <span class="name">{bible.name}</span>

                        {#if downloadingKey === bible.sourceKey}
                            <span class="progress">
                                <Loader size={0.8} />
                                {#if downloadProgress}
                                    {downloadProgress.completedBooks}/{downloadProgress.totalBooks}
                                {/if}
                            </span>
                        {:else}
                            <MaterialButton icon="download" disabled={!!downloadingKey} on:click={() => download(bible)} title="ai.download_bible" />
                        {/if}
                    </div>
                {/each}
            </div>
        {/if}

        <MaterialButton variant="outlined" style="width: 100%;margin-top: 10px;" on:click={() => (showDownloadList = false)}>
            <T id="actions.cancel" />
        </MaterialButton>
    </div>
{/if}

<style>
    .downloadList {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .list {
        display: flex;
        flex-direction: column;
        max-height: 40vh;
        overflow: auto;

        background-color: var(--primary-darker);
        border-radius: 8px;
    }

    .bibleRow {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 14px;
    }
    .bibleRow:not(:last-child) {
        border-bottom: 1px solid var(--primary-lighter);
    }

    .name {
        font-size: 0.95em;
    }

    .progress {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.8em;
        opacity: 0.7;
    }
</style>
