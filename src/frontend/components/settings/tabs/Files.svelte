<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import type { ContentProviderId } from "../../../../electron/contentProviders/base/types"
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain, sendMain } from "../../../IPC/main"
    import { activePopup, autosave, cloudSyncData, dataPath, driveData, driveKeys, popupData, providerConnections, saved, special, statusIndicator } from "../../../stores"
    import { changeTeam, setupCloudSync, socketDisconnect, syncWithCloud, updateCloudDeviceName } from "../../../utils/cloudSync"
    import { previousAutosave, startAutosave, wait } from "../../../utils/common"
    import { validateKeys } from "../../../utils/drive"
    import { translateText } from "../../../utils/language"
    import { save } from "../../../utils/save"
    import { convertAutosave } from "../../../values/autosave"
    import T from "../../helpers/T.svelte"
    import { getTimeFromInterval, joinTimeBig } from "../../helpers/time"
    import InputRow from "../../input/InputRow.svelte"
    import Title from "../../input/Title.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialDropdown from "../../inputs/MaterialDropdown.svelte"
    import MaterialMediaPicker from "../../inputs/MaterialFilePicker.svelte"
    import MaterialFolderPicker from "../../inputs/MaterialFolderPicker.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"
    import MaterialToggleSwitch from "../../inputs/MaterialToggleSwitch.svelte"
    import CloudSyncOptions from "./CloudSyncOptions.svelte"

    function updateSpecial(value, key) {
        special.update((a) => {
            if (!value) delete a[key]
            else a[key] = value

            return a
        })
    }

    const autosaveList = [
        { value: "never", label: translateText("settings.never") },
        { value: "2min", label: translateText("2 settings.minutes") },
        { value: "5min", label: translateText("5 settings.minutes") },
        { value: "10min", label: translateText("10 settings.minutes") },
        { value: "15min", label: translateText("15 settings.minutes") },
        { value: "30min", label: translateText("30 settings.minutes") },
        { value: "60min", label: translateText("60 settings.minutes") },
        { value: "120min", label: translateText("120 settings.minutes") }
    ]

    // NOTE: monthly is misspelled as "mothly"
    const autobackupList = [
        { value: "never", label: translateText("settings.never") },
        { value: "daily", label: translateText("interval.daily") },
        { value: "weekly", label: translateText("interval.weekly") },
        { value: "mothly", label: translateText("interval.mothly") }
    ]

    // RESET

    // function reset() {
    //     const customLocation = !!$special.customUserDataLocation
    //     if (customLocation) save(false, { backup: true, isAutoBackup: true })

    //     autosave.set("15min")
    //     special.update((a) => {
    //         delete a.autoBackup
    //         delete a.customUserDataLocation
    //         return a
    //     })

    //     requestMain(Main.DATA_PATH, undefined, (path) => {
    //         dataPath.set(path)
    //     })
    // }

    // get times
    let nextAutosave = 0
    let nextAutobackup = 0

    let updater: NodeJS.Timeout | null = null
    onMount(() => {
        checkTimes()
        updater = setInterval(checkTimes, 1000)
        loadS3Config()
    })
    onDestroy(() => {
        if (updater) clearInterval(updater)
    })
    function checkTimes() {
        const now = Date.now()

        // autosave
        const as = $autosave || "15min"
        if (previousAutosave && as !== "never") {
            const saveInterval = convertAutosave[as]
            nextAutosave = now - previousAutosave - saveInterval
        } else {
            nextAutosave = 0
        }

        // auto backup
        const interval = $special.autoBackup || "weekly"
        if (interval === "never" || $activePopup === "initialize") {
            nextAutobackup = 0
            return
        }
        if (nextAutobackup < 0) return
        const lastBackup = $special.autoBackupPrevious || 0
        const minTimeToBackup = getTimeFromInterval(interval)
        nextAutobackup = minTimeToBackup - (now - lastBackup)
        if (nextAutobackup < 0) nextAutobackup = -1
    }

    // CLOUD

    async function receiveKeysFile(e: any) {
        const path = e.detail
        if (!path) {
            driveKeys.set({})
            driveData.set({ mainFolderId: null, disabled: false, initializeMethod: null, disableUpload: false })
            return
        }

        const contents = ((await requestMain(Main.READ_FILE, { path })) || {}).content
        if (contents) validateKeys(contents)
    }

    $: validKeys = typeof $driveKeys === "object" && Object.keys($driveKeys).length

    function updateValue(e: any, key: string) {
        let value = e?.target?.value ?? e
        if (key === "mediaId" && !value) value = "default"
        if (!value) return

        // mainFolderId: It seems the character length is 33 for drive folders and 44 for files.
        driveData.update((a) => {
            a[key] = value
            return a
        })
    }

    function toggleData(checked: boolean, key, invert = false) {
        driveData.update((a) => {
            a[key] = invert ? !checked : checked
            return a
        })
    }

    function updateAutosave(e) {
        autosave.set(e.detail)
        startAutosave()
    }

    const infoStyle = "color: var(--text);opacity: 0.5;font-weight: normal;font-size: 0.8em;margin-left: 10px;"
    $: autosaveInfo = nextAutosave ? `<span style="${infoStyle}">${joinTimeBig(nextAutosave / 1000)}<span>` : ""
    $: autoBackupInfo = nextAutobackup ? `<span style="${infoStyle}">${joinTimeBig(nextAutobackup < 0 ? 0 : nextAutobackup / 1000)}<span>` : ""
    $: autoBackup = $special.autoBackup || "weekly"

    async function updateDataPath(e: any) {
        if (!$saved) {
            // save files first and backup just in case
            save(false, { backup: true, isAutoBackup: true })
            await wait(1500)
        }

        const oldPath = $dataPath
        const newPath = e.detail

        sendMain(Main.UPDATE_DATA_PATH, { newPath, oldPath })
        dataPath.set(newPath)

        sendMain(Main.REFRESH_SHOWS)
    }

    // CLOUD

    // active cloud sync provider
    $: providerId = $cloudSyncData.id || "churchApps"
    $: isProviderConnected = providerId === "churchApps" ? !!$providerConnections.churchApps : true
    $: activeProvider = $cloudSyncData.enabled && isProviderConnected ? providerId : ""
    $: churchAppsConnected = !!$providerConnections.churchApps && ($special.churchAppsCloudOnly || activeProvider === "churchApps")

    function updateCloudData(key: string, value: any) {
        cloudSyncData.update((a) => {
            a[key] = value
            return a
        })

        if (key === "deviceName") updateCloudDeviceName()
    }

    let disconnecting = false
    async function contentProviderConnect(providerId: ContentProviderId) {
        if (!$providerConnections[providerId]) {
            cloudSyncData.set({})
            special.update((a) => {
                a.churchAppsCloudOnly = true
                return a
            })

            sendMain(Main.PROVIDER_LOAD_SERVICES, { providerId, cloudOnly: true })
        } else {
            if (providerId === "churchApps" && !$special.churchAppsCloudOnly) {
                const enabled = activeProvider !== "churchApps"
                cloudSyncData.set({ enabled, id: "churchApps" })
                toggleSync(enabled)
                return
            }

            disconnecting = true
            await socketDisconnect()
            requestMain(Main.PROVIDER_DISCONNECT, { providerId }, (a) => {
                disconnecting = false
                if (!a?.success) return
                providerConnections.update((c) => {
                    c[providerId] = false
                    return c
                })
            })

            if ($cloudSyncData.id === providerId) cloudSyncData.set({})
        }
    }

    let resetValue = 0
    $: if ($activePopup) resetValue++
    function toggleSync(enabled: boolean, id: "churchApps" | "s3" = "churchApps") {
        if (enabled) {
            if (id === "s3") cloudSyncData.update((a) => ({ ...a, enabled: true, id: "s3" }))
            setupCloudSync(false, id)
        } else {
            updateCloudData("enabled", false)
        }
    }

    function syncNow() {
        syncWithCloud()
    }

    // S3
    let s3Config: { endpoint?: string; region: string; bucket: string; prefix?: string; accessKeyId: string; pathStyle?: boolean } | null = null
    async function loadS3Config() {
        s3Config = (await requestMain(Main.S3_SYNC_GET_CONFIG)) || null
    }
    function getS3Location(c: { bucket: string; prefix?: string } | null) {
        if (!c) return ""
        return c.prefix ? `${c.bucket}/${c.prefix}` : c.bucket
    }
    function openS3Setup() {
        popupData.set({ config: s3Config, onSave: loadS3Config })
        activePopup.set("cloud_s3")
    }
    async function disconnectS3() {
        await requestMain(Main.S3_SYNC_SET_CONFIG, null)
        if ($cloudSyncData.id === "s3") cloudSyncData.set({})
        s3Config = null
    }
</script>

<MaterialDropdown label="settings.autosave{autosaveInfo}" value={$autosave} defaultValue="15min" options={autosaveList} on:change={updateAutosave} />
<MaterialDropdown label="settings.auto_backup{autoBackupInfo}" value={autoBackup} defaultValue="weekly" options={autobackupList} on:change={(e) => updateSpecial(e.detail, "autoBackup")} />

<MaterialFolderPicker label="settings.data_location" value={$dataPath} on:change={updateDataPath} />

<!-- {#key refreshInput}
    <MaterialToggleSwitch label="settings.user_data_location" disabled={!$dataPath} checked={$special.customUserDataLocation || false} defaultValue={false} on:change={(e) => toggle(e.detail, "customUserDataLocation")} />
{/key} -->

<!-- Enable without cloud sync? (People with existing custom media management/drives should know to not enable this) -->
<!-- <MaterialToggleSwitch label="media.media_sync_folder" title="media.media_sync_folder_tip" style="width: 100%;" checked={$special.cloudSyncMediaFolder} on:change={mediaFolder} /> -->

<!-- cloud -->
<Title label="settings.cloud" icon="cloud" title="cloud.info" />

{#if activeProvider === "churchApps" || (!activeProvider && churchAppsConnected)}
    <InputRow>
        <MaterialButton disabled={disconnecting} on:click={() => contentProviderConnect("churchApps")} style="flex: 1;border-bottom: 2px solid var(--connected) !important;" icon="logout">
            <T id="settings.disconnect_from" replace={["ChurchApps"]} />
        </MaterialButton>
        {#if activeProvider === "churchApps"}
            <MaterialButton icon="cloud_sync" disabled={$statusIndicator === "syncing"} on:click={syncNow}>
                <T id="cloud.sync" />
            </MaterialButton>
        {/if}
    </InputRow>

    <InputRow arrow={activeProvider === "churchApps"}>
        <InputRow style="flex: 1;">
            {#key resetValue}
                <MaterialToggleSwitch label="cloud.enable_sync" data={activeProvider === "churchApps" ? $cloudSyncData?.team?.name : ""} checked={activeProvider === "churchApps"} style="flex: 1;" on:change={(e) => toggleSync(e.detail)} />
            {/key}

            {#if activeProvider === "churchApps" && ($cloudSyncData.team?.count || 0) > 1}
                <MaterialButton variant="outlined" icon="people" on:click={changeTeam}><T id="cloud.change_team" /></MaterialButton>
            {/if}
        </InputRow>

        <svelte:fragment slot="menu">
            <MaterialTextInput label="settings.device_name" value={$cloudSyncData.deviceName || ""} on:change={(e) => updateCloudData("deviceName", e.detail)} />

            <CloudSyncOptions />
        </svelte:fragment>
    </InputRow>
{:else if activeProvider === "s3" || (!activeProvider && s3Config)}
    <InputRow>
        <MaterialButton on:click={disconnectS3} style="flex: 1;border-bottom: 2px solid var(--connected) !important;" icon="logout">
            <T id="settings.disconnect_from" replace={[getS3Location(s3Config)]} />
        </MaterialButton>
        <MaterialButton icon="edit" title="titlebar.edit" on:click={openS3Setup} />
        {#if activeProvider === "s3"}
            <MaterialButton icon="cloud_sync" disabled={$statusIndicator === "syncing"} on:click={syncNow}>
                <T id="cloud.sync" />
            </MaterialButton>
        {/if}
    </InputRow>

    <InputRow arrow={activeProvider === "s3"}>
        {#key resetValue}
            <MaterialToggleSwitch label="cloud.enable_sync" data={getS3Location(s3Config)} checked={activeProvider === "s3"} style="flex: 1;" on:change={(e) => toggleSync(e.detail, "s3")} />
        {/key}

        <svelte:fragment slot="menu">
            <CloudSyncOptions />
        </svelte:fragment>
    </InputRow>
{:else}
    <InputRow>
        <MaterialButton on:click={() => contentProviderConnect("churchApps")} style="flex: 1;" icon="login">
            <T id="settings.connect_to" replace={["ChurchApps"]} />
        </MaterialButton>
    </InputRow>
    <InputRow>
        <MaterialButton on:click={openS3Setup} style="flex: 1;" icon="login">
            <T id="settings.connect_to" replace={["S3"]} />
        </MaterialButton>
    </InputRow>
{/if}

<!-- DEPRECATED: -->

{#if !$providerConnections.churchApps && validKeys}
    <MaterialMediaPicker label="Google API service account key" title="Import keys file" value="Update keys file" filter={{ name: "Key file", extensions: ["json"] }} icon="key" on:change={receiveKeysFile} allowEmpty />
    <MaterialToggleSwitch label="Disable uploading data" checked={$driveData.disableUpload} defaultValue={false} on:change={(e) => toggleData(e.detail, "disableUpload")} />

    <MaterialToggleSwitch label="cloud.enable" checked={!$driveData.disabled} defaultValue={true} on:change={(e) => toggleData(e.detail, "disabled", true)} />
    <MaterialTextInput label="Set main folder manually{$driveData?.mainFolderId ? `<span style="margin-left: 10px;font-size: 0.7em;opacity: 0.5;color: var(--text);">drive.google.com/drive/folders/</span>` : ''}" value={$driveData?.mainFolderId || ""} on:change={(e) => updateValue(e.detail, "mainFolderId")} />
{/if}
