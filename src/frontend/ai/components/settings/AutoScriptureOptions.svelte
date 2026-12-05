<script lang="ts">
    import { keysToID } from "../../../components/helpers/array"
    import { setDrawerTabData } from "../../../components/helpers/historyHelpers"
    import T from "../../../components/helpers/T.svelte"
    import Title from "../../../components/input/Title.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import MaterialDropdown from "../../../components/inputs/MaterialDropdown.svelte"
    import Loader from "../../../components/main/Loader.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import { activePopup, ai, drawerTabsData, scriptures } from "../../../stores"
    import { newToast } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { downloadBibleContentToLocal, type DownloadBibleProgress } from "../../scripture/downloadLocalBible"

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
    // detection only ever runs against whichever local Bible is the active Scripture drawer tab - this
    // picker lets that be set directly, from any Bible already known to FreeShow (the same list the
    // Scripture drawer itself shows: same $scriptures store), instead of requiring a separate trip
    // through that drawer. Picking one that's still API-backed downloads its full text first and
    // upgrades that same entry to local in place, rather than creating a separate copy.

    $: bibleOptions = keysToID($scriptures)
        .filter((a) => !a.collection)
        .sort((a, b) => (a.customName || a.name).localeCompare(b.customName || b.name))
        .map((a) => ({ value: a.id, label: a.customName || a.name, data: a.api ? translateText("ai.needs_download") : "" }))

    $: activeBibleId = $drawerTabsData?.scripture?.activeSubTab || ""

    let downloading = false
    let downloadProgress: DownloadBibleProgress | null = null

    async function selectDetectionBible(id: string) {
        const entry = $scriptures[id]
        if (!entry?.api) {
            setDrawerTabData("scripture", id)
            return
        }

        downloading = true
        downloadProgress = null
        try {
            await downloadBibleContentToLocal(id, (progress) => (downloadProgress = progress))
            setDrawerTabData("scripture", id)
            newToast("ai.scripture_downloaded")
        } catch (err) {
            console.error("Failed to download Bible for detection:", err)
            newToast("error.bible_api")
        } finally {
            downloading = false
            downloadProgress = null
        }
    }

    function openImportScripture() {
        activePopup.set("import_scripture")
    }
</script>

<Title label="tabs.scripture" icon="scripture" />

<MaterialDropdown label="ai.auto_present" options={confidenceOptions} value={settings.confidence || "ask"} on:change={(e) => updateValue("confidence", e.detail)} />

{#if settings.confidence === "off"}
    <Tip type="info" value="ai.shadow_mode_info" top={10} />
{/if}

{#if bibleOptions.length}
    <MaterialDropdown label="ai.detection_bible" options={bibleOptions} value={activeBibleId} disabled={downloading} on:change={(e) => selectDetectionBible(e.detail)} />

    {#if downloading}
        <div class="downloading">
            <Loader size={0.8} />
            {#if downloadProgress}
                {downloadProgress.completedBooks}/{downloadProgress.totalBooks}
            {/if}
        </div>
    {/if}
{:else}
    <Tip type="warning" value="ai.no_local_bible" top={10} bottom={10} />
{/if}

<MaterialButton variant="outlined" icon="scripture" style="width: 100%;" on:click={openImportScripture} title="popup.import_scripture">
    <T id="popup.import_scripture" />
</MaterialButton>

<style>
    .downloading {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 0;
        font-size: 0.85em;
        opacity: 0.8;
    }
</style>
