<script lang="ts">
    import { onMount } from "svelte"
    import type { EngineStatus } from "../../../../types/ai/Ai"
    import { Main } from "../../../../types/IPC/Main"
    import T from "../../../components/helpers/T.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import Loader from "../../../components/main/Loader.svelte"
    import Tip from "../../../components/main/Tip.svelte"
    import { requestMain } from "../../../IPC/main"
    import { mediaDownloads } from "../../../stores"
    import { newToast } from "../../../utils/common"

    // shared by the local engines that download one model folder: "nemotron" and "parakeet"
    export let engine = "nemotron"

    // STATUS

    let status: EngineStatus | null = null
    async function getStatus() {
        const result = await requestMain(Main.AI_GET_STATUS, { engineId: engine })
        status = result?.[engine] || null
        if (status?.error && status.error !== "The local model is missing") newToast(status.error)
    }

    onMount(() => {
        getStatus()
    })

    let shownEngine = engine
    $: if (engine !== shownEngine) {
        shownEngine = engine
        status = null
        getStatus()
    }

    // DOWNLOADS

    // the whole multi-file download reports under one stable key, the engine id
    $: modelDownload = $mediaDownloads.get(engine)
    $: isModelDownloading = modelDownloadStarted || modelDownload?.status === "downloading"

    function getPercent(download: { progress: number; total: number } | undefined) {
        if (!download?.total) return ""
        return ` ${Math.min(100, Math.floor((download.progress / download.total) * 100))}%`
    }

    // NEMOTRON MODEL

    let modelDownloadStarted = false
    async function downloadModel() {
        if (isModelDownloading) return
        modelDownloadStarted = true

        await requestMain(Main.AI_SETUP, { action: "download", engineId: engine }, undefined, 60 * 60 * 1000)
        modelDownloadStarted = false

        getStatus()
    }

    // function cancelDownload() {
    //     sendMain(Main.AI_SETUP, { action: "cancel", engineId: "nemotron" })
    //     modelDownloadStarted = false
    // }

    // function deleteModel() {
    //     sendMain(Main.AI_SETUP, { action: "delete", engineId: "nemotron" })
    //     setTimeout(getStatus, 200)
    // }
</script>

{#if !status}
    <div style="display: flex;justify-content: center;padding: 10px;">
        <Loader />
    </div>
{:else if status.unsupported}
    <Tip type="warning" value={status.error} />
{:else if !status.ready}
    <MaterialButton variant="outlined" icon="download" disabled={isModelDownloading} style="flex: 1;" on:click={downloadModel}>
        <T id="cloud.replace" />{getPercent(modelDownload)}
    </MaterialButton>

    <!-- {#if isModelDownloading}
            <MaterialButton variant="outlined" icon="close" title="actions.cancel" on:click={cancelDownload} />
        {/if} -->
{/if}
