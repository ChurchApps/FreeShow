<script lang="ts">
    import { activePopup, providerConnections } from "../../stores"
    import T from "../helpers/T.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"

    $: connected = $providerConnections.churchtools === true
</script>

<MaterialButton on:click={() => activePopup.set(connected ? "churchtools_config" : "churchtools_connect")} style={`flex: 1;${connected ? "border-bottom: 2px solid var(--connected) !important;" : ""}`} icon={connected ? "settings" : "login"}>
    {#if connected}
        <T id="settings.churchtools_connected_settings" />
    {:else}
        <T id="settings.connect_to" replace={["ChurchTools"]} />
    {/if}
</MaterialButton>
