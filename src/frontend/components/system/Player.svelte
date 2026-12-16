<script lang="ts">
    import { onDestroy } from "svelte"
    import { activeProject, activeShow, playerVideos, projects } from "../../stores"
    import Vimeo from "../drawer/player/Vimeo.svelte"
    import YouTube from "../drawer/player/YouTube.svelte"
    import { _show } from "../helpers/shows"
    import { videoSync } from "../media/video/videoSync"

    export let id: string
    export let outputId = ""
    export let preview = false
    export let mirror = false

    let data: { type: "youtube" | "vimeo"; id: string; name?: string; startAt?: number; sourceUrl?: string } | null = null
    $: if (!$playerVideos[id]) getProjectData()
    function getProjectData() {
        const showMedia = _show($activeShow?.id || "").get("media")?.[id]
        if ((showMedia as any)?.data) data = (showMedia as any).data
        else if (showMedia?.type === "youtube" || showMedia?.type === "vimeo") data = { type: showMedia.type, id: showMedia.id || showMedia.path || id, name: showMedia.name }
        else data = $projects[$activeProject || ""]?.shows.find((a) => (typeof $activeShow?.index === "number" ? a.index === $activeShow?.index : a.id === id))?.data || null
    }

    $: video = $playerVideos[id] || data

    export let videoData = { muted: true, paused: false, loop: false, duration: 0 }
    export let videoTime = 0

    let lastVideoKey = ""
    $: if (video) {
        const playerData = video as typeof video & { startAt?: number }
        const startAt = Math.max(0, Math.floor(Number(playerData.startAt) || 0))
        const videoKey = `${video.type}:${video.id}:${startAt}`
        if (videoKey !== lastVideoKey) {
            lastVideoKey = videoKey
            videoTime = startAt
        }
    }

    // TODO: looping player videos does not work!

    let actualVideoTime = 0
    let lastLive: { time: number; at: number } | null = null

    let unsubscribe: (() => void) | null = null
    $: if (id && outputId) {
        unsubscribe?.()
        actualVideoTime = 0
        lastLive = null
        unsubscribe = videoSync(id, outputId, (data) => {
            if (!video) return

            if (data.currentTime !== undefined) {
                if (data.isLive) {
                    const now = performance.now()
                    if (lastLive) {
                        const expected = lastLive.time + (data.paused ? 0 : (now - lastLive.at) / 1000)
                        if (Math.abs(data.currentTime - expected) > 1.5) videoTime = data.currentTime
                    }
                    lastLive = { time: data.currentTime, at: now }
                } else if (Math.abs(actualVideoTime - data.currentTime) > (data.paused ? 0.5 : 2)) {
                    // update video time if significant difference
                    videoTime = data.currentTime
                }
            }

            if (videoData.loop !== data.loop) videoData.loop = data.loop
            if (videoData.paused !== data.paused) videoData.paused = data.paused
            if (videoData.muted !== data.muted) videoData.muted = data.muted
        })
    }

    onDestroy(() => {
        unsubscribe?.()
    })
</script>

{#if video?.type === "youtube"}
    {#key video.id}
        <YouTube id={video.id} bind:videoData bind:videoTime bind:actualVideoTime {preview} {mirror} on:loaded on:ended />
    {/key}
{:else if video?.type === "vimeo"}
    {#key video.id}
        <Vimeo id={video.id} bind:videoData bind:videoTime bind:actualVideoTime {preview} {mirror} on:loaded />
    {/key}
{/if}
