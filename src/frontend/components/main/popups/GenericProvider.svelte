<script lang="ts">
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain } from "../../../IPC/main"
    import { activePopup, alertMessage, popupData, providerConnections } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import T from "../../helpers/T.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialDropdown from "../../inputs/MaterialDropdown.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"

    type ProviderPreset = {
        value: string
        label: string
        endpoint: string
        authType?: "bearer" | "oauth2_pkce"
    }

    const PRESETS: ProviderPreset[] = [
        { value: "", label: "Custom", endpoint: "", authType: "bearer" }
        // Add preset providers here as they implement the Service Provider API:
        // { value: "example", label: "Example Provider", endpoint: "https://api.example.com/freeshow/v1", authType: "oauth2_pkce" }
    ]

    const existing = $popupData.config || null
    let selectedPreset = PRESETS.find((p) => p.endpoint && p.endpoint === existing?.endpoint)?.value || ""
    let endpoint = existing?.endpoint || ""
    let apiKey = ""
    let connecting = false

    $: preset = PRESETS.find((p) => p.value === selectedPreset)
    $: isOAuthPreset = preset?.authType === "oauth2_pkce"
    $: canConnect = /^https?:\/\//i.test(endpoint.trim())

    function selectPreset(value: string) {
        selectedPreset = value
        const match = PRESETS.find((p) => p.value === value)
        endpoint = match?.endpoint || ""
        apiKey = ""
    }

    async function connect() {
        if (!canConnect) return

        connecting = true
        const result = await requestMain(Main.GENERIC_PROVIDER_SET_CONFIG, { endpoint, apiKey: isOAuthPreset ? undefined : apiKey })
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

{#if PRESETS.length > 1}
    <MaterialDropdown label="Provider preset" options={PRESETS} value={selectedPreset} on:change={(e) => selectPreset(e.detail)} />
{/if}

{#if !selectedPreset}
    <MaterialTextInput label="Endpoint URL" placeholder="https://api.myprovider.com/freeshow/v1" value={endpoint} on:input={(e) => (endpoint = e.detail)} />
{/if}

{#if !isOAuthPreset}
    <MaterialTextInput label="API key (optional)" type="password" placeholder={existing?.hasApiKey ? "••••••••" : ""} value={apiKey} on:input={(e) => (apiKey = e.detail)} />
{/if}

<MaterialButton variant="contained" icon="login" style="margin-top: 20px;flex: 1;" disabled={connecting || !canConnect} on:click={connect}>
    <T id="settings.connect_to" replace={[preset?.value ? preset.label : translateText("popup.generic_provider")]} />
</MaterialButton>
