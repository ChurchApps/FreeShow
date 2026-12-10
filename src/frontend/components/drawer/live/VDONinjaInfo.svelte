<script lang="ts">
    import { generateVdoRoom, getVdoInviteUrl, sanitizeVdoRoom, vdoNinjaManager } from "../../../media/vdoNinjaManager"
    import { special } from "../../../stores"
    import Icon from "../../helpers/Icon.svelte"
    import InputRow from "../../input/InputRow.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"

    export let optionsOpen = false

    $: room = $special.vdoNinjaRoom || ""
    $: inviteUrl = room.trim() ? getVdoInviteUrl(room.trim()) : ""

    let copied = false

    function setRoom(value: string) {
        const clean = sanitizeVdoRoom(value)
        special.update((a) => {
            a.vdoNinjaRoom = clean
            return a
        })
        if (clean) vdoNinjaManager.connectRoom(clean).catch(() => {})
    }

    function regenerateRoom() {
        setRoom(generateVdoRoom())
    }

    function copyInvite() {
        if (!inviteUrl) return
        navigator.clipboard?.writeText(inviteUrl)
        copied = true
        setTimeout(() => (copied = false), 2000)
    }
</script>

<div class="scroll">
    {#if optionsOpen}
        <InputRow>
            <MaterialTextInput label="Room ID" value={room} on:change={(e) => setRoom(e.detail)} />
            <MaterialButton variant="outlined" on:click={regenerateRoom} title="Generate new room ID">
                <Icon id="refresh" size={0.9} white />
            </MaterialButton>
        </InputRow>
    {:else}
        <InputRow>
            <MaterialTextInput label="URL" value={inviteUrl} disabled />
            <MaterialButton variant="outlined" on:click={copyInvite} disabled={!inviteUrl} title={copied ? "Copied!" : "Copy URL"}>
                <Icon id={copied ? "check" : "copy"} size={0.9} white />
            </MaterialButton>
        </InputRow>
    {/if}
</div>

<style>
    .scroll {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px;
        flex: 1;
        overflow-y: auto;
        overflow-x: hidden;
    }
</style>
