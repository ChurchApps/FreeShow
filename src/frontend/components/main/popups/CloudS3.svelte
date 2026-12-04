<script lang="ts">
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain } from "../../../IPC/main"
    import { activePopup, alertMessage, cloudSyncData, popupData } from "../../../stores"
    import { setupCloudSync } from "../../../utils/cloudSync"
    import T from "../../helpers/T.svelte"
    import InputRow from "../../input/InputRow.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"

    type S3Form = { endpoint?: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string }

    const existingConfig = $popupData.config || null
    const existingBucket = existingConfig ? (existingConfig.prefix ? `${existingConfig.bucket}/${existingConfig.prefix}` : existingConfig.bucket) : ""
    let form: S3Form = { endpoint: existingConfig?.endpoint || "", region: existingConfig?.region || "", bucket: existingBucket, accessKeyId: existingConfig?.accessKeyId || "", secretAccessKey: "" }
    let connecting = false

    $: canConnect = !!form.bucket.trim() && !!form.accessKeyId.trim() && (!!existingConfig || !!form.secretAccessKey.trim())

    function updateForm(key: keyof S3Form, value: any) {
        form = { ...form, [key]: value }
    }

    async function connect() {
        if (!canConnect) return

        connecting = true
        const result = await requestMain(Main.S3_SYNC_SET_CONFIG, form)
        connecting = false

        if (!result?.success) {
            alertMessage.set("Could not connect to the S3 storage:<br>" + (result?.error || "Unknown error"))
            activePopup.set("alert")
            return
        }

        const previousLocation = $cloudSyncData.team?.id
        const newLocation = form.bucket.trim().replace(/^\/+|\/+$/g, "")
        const s3SyncEnabled = !!$cloudSyncData.enabled && $cloudSyncData.id === "s3"

        await $popupData.onSave?.()
        activePopup.set(null)

        if (!s3SyncEnabled || previousLocation !== newLocation) {
            cloudSyncData.update((a) => ({ ...a, enabled: true, id: "s3" }))
            setupCloudSync(false, "s3")
        }
    }
</script>

<MaterialTextInput label="Endpoint URL" placeholder="https://s3.amazonaws.com" value={form.endpoint || ""} on:input={(e) => updateForm("endpoint", e.detail)} />

<InputRow>
    <MaterialTextInput label="Bucket" placeholder="my-bucket/folder" style="flex: 2;" value={form.bucket} on:input={(e) => updateForm("bucket", e.detail)} />
    <MaterialTextInput label="Region" placeholder="us-east-1" style="flex: 1;" value={form.region} on:input={(e) => updateForm("region", e.detail)} />
</InputRow>

<InputRow>
    <MaterialTextInput label="Access key ID" value={form.accessKeyId} on:input={(e) => updateForm("accessKeyId", e.detail)} />
    <MaterialTextInput label="Secret access key" type="password" value={form.secretAccessKey} on:input={(e) => updateForm("secretAccessKey", e.detail)} />
</InputRow>

<MaterialButton variant="contained" icon="login" style="margin-top: 20px;flex: 1;" disabled={connecting || !canConnect} on:click={connect}>
    <T id="settings.connect_to" replace={["S3"]} />
</MaterialButton>
