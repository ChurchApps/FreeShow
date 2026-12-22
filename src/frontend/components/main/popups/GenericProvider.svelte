<script lang="ts">
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain } from "../../../IPC/main"
    import { activePopup, alertMessage, popupData, providerConnections } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import T from "../../helpers/T.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"

    const existing = $popupData.config || null
    let endpoint = existing?.endpoint || ""
    let apiKey = ""
    let connecting = false

    $: canConnect = /^https?:\/\//i.test(endpoint.trim())

    async function connect() {
        if (!canConnect) return

        connecting = true
        const result = await requestMain(Main.GENERIC_PROVIDER_SET_CONFIG, { endpoint, apiKey })
        connecting = false

        if (!result?.success) {
            alertMessage.set("Could not connect to the provider:<br>" + (result?.error || "Unknown error"))
            activePopup.set("alert")
            return
        }

        providerConnections.update((a) => ({ ...a, generic: true }))
        await $popupData.onSave?.(result.config)
        activePopup.set(null)
    }
</script>

<MaterialTextInput label="Endpoint URL" placeholder="https://api.myprovider.com/freeshow/v1" value={endpoint} on:input={(e) => (endpoint = e.detail)} />
<MaterialTextInput label="API key (optional)" type="password" placeholder={existing?.hasApiKey ? "••••••••" : ""} value={apiKey} on:input={(e) => (apiKey = e.detail)} />

<MaterialButton variant="contained" icon="login" style="margin-top: 20px;flex: 1;" disabled={connecting || !canConnect} on:click={connect}>
    <T id="settings.connect_to" replace={[translateText("popup.generic_provider")]} />
</MaterialButton>
