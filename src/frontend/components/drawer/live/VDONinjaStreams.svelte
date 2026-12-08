<script lang="ts">
    import { createEventDispatcher, onDestroy, onMount } from "svelte"
    import { generateVdoRoom, sanitizeVdoRoom, vdoNinjaManager } from "../../../media/vdoNinjaManager"
    import { special } from "../../../stores"
    import T from "../../helpers/T.svelte"
    import Center from "../../system/Center.svelte"
    import VDONinjaStream from "./VDONinjaStream.svelte"

    export let showPlayOnHover = true

    const { roomStreams, connectionState, currentRoom } = vdoNinjaManager
    console.log("Connecting to room:", $currentRoom)

    onMount(() => {
        vdoNinjaManager.setDrawerActive(true)
        let room = sanitizeVdoRoom($special.vdoNinjaRoom || "")
        if (!room || room !== $special.vdoNinjaRoom) {
            if (!room) room = generateVdoRoom()
            special.update((a) => {
                a.vdoNinjaRoom = room
                return a
            })
        }
        if ($connectionState === "disconnected") {
            vdoNinjaManager.connectRoom(room).catch(() => {})
        }
    })

    onDestroy(() => {
        vdoNinjaManager.setDrawerActive(false)
    })

    const dispatch = createEventDispatcher()
    function click(event: any, screen: { name: string; id: string }) {
        dispatch("click", { event, screen })
    }
</script>

{#if $roomStreams.length}
    {#each $roomStreams as stream (stream.id)}
        <VDONinjaStream screen={{ id: stream.id, name: stream.name }} on:click={(e) => click(e.detail || e, { id: stream.id, name: stream.name })} {showPlayOnHover} />
    {/each}
{:else}
    <Center faded>
        {#if $connectionState === "connected"}
            <T id="empty.general" />
            <!-- Connected to <b>{$currentRoom}</b> -->
        {:else if $connectionState === "connecting"}
            <T id="remote.loading" />
            <!-- Connecting... -->
        {:else}
            <T id="empty.general" />
        {/if}
    </Center>
{/if}
