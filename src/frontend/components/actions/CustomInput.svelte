<script lang="ts">
    import { createEventDispatcher, onMount } from "svelte"
    import { Main } from "../../../types/IPC/Main"
    import { requestMain } from "../../IPC/main"
    import { AudioMicrophone } from "../../audio/audioMicrophone"
    import { dbToGain, gainToDb, MIN_DB } from "../../audio/dBUtils"
    import { AudioRoutingManager } from "../../audio/routing/audioRoutingManager"
    import { cameraManager } from "../../media/cameraManager"
    import { actions, activePopup, audioPlaylists, audioRouting, audioStreams, effects, effectsLibrary, groups, interactions, outputs, overlays, popupData, projects, scenes, shows, stageShows, styles, templates, timers, variables } from "../../stores"
    import { translateText } from "../../utils/language"
    import { obsGetScenes } from "../../utils/obsTalk"
    import MetronomeInputs from "../drawer/audio/MetronomeInputs.svelte"
    import T from "../helpers/T.svelte"
    import { keysToID, sortByName } from "../helpers/array"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialDropdown from "../inputs/MaterialDropdown.svelte"
    import MaterialNumberInput from "../inputs/MaterialNumberInput.svelte"
    import MaterialTextInput from "../inputs/MaterialTextInput.svelte"
    import { getGlobalGroupName } from "../show/tools/groups"
    import ChooseEmitter from "./ChooseEmitter.svelte"
    import MidiValues from "./MidiValues.svelte"
    import RestValues from "./RestValues.svelte"
    import ChooseStyle from "./specific/ChooseStyle.svelte"
    import VariableInputs from "./specific/VariableInputs.svelte"

    export let inputId: string
    export let value
    export let actionId: string
    export let actionIndex = 0
    export let mainId = ""
    export let list = false

    onMount(() => {
        // set default
        if (inputId === "metronome" && !value) updateValue("", { tempo: 120, beats: 4 })
        else if ((inputId === "index" || inputId === "disable_slide") && value?.index === undefined) updateValue("index", 0)
        else if (inputId === "volume" && value?.volume === undefined) updateValue("volume", 1)
    })

    let dispatch = createEventDispatcher()
    function updateValue(key: string, e) {
        let newValue = e?.detail ?? e?.target?.value ?? e
        if (key) value = { ...value, [key]: newValue }
        else value = newValue

        dispatch("change", value)
    }

    const stateOptions = [
        { value: "", label: "Toggle" },
        { value: "off", label: "Off" },
        { value: "on", label: "On" }
    ]
    function textStateChange(e: any) {
        let value = e.detail

        if (value === "off") value = false
        else if (value === "on") value = true
        else value = undefined

        updateValue("value", { detail: value })
    }

    $: if (list && (actionId === "start_show" || actionId === "id_select_show") && !value?.id) openSelectShow()
    function openSelectShow() {
        popupData.set({ ...$popupData, action: "select_show", revert: $activePopup === "edit_event" ? "edit_event" : "action", active: value?.id, actionIndex })
        activePopup.set("select_show")
    }

    let cameras: { label: string; id: string; groupId: string }[] = []
    if (inputId === "camera") getCameras()
    async function getCameras() {
        const cameraList = await cameraManager.getCamerasList()
        cameras = sortByName(cameraList).map((a) => ({ label: a.name, id: a.id, groupId: a.group }))
    }

    let microphones: { name: string; id: string }[] = []
    if (inputId === "microphone") getMicrophones()
    async function getMicrophones() {
        const micList = (await AudioMicrophone.getList()) || []
        microphones = sortByName(micList.map((a) => ({ name: a.label || a.deviceId, id: a.deviceId })))
    }

    let screens: { name: string; id: string }[] = []
    if (inputId === "screen") getScreens()
    async function getScreens() {
        let screenList = (await requestMain(Main.GET_SCREENS)) || []
        let windowList = (await requestMain(Main.GET_WINDOWS)) || []
        // screens = sortByName(screensList)
        screens = [...screenList, ...windowList]
    }

    let obsScenes: string[] = []
    if (inputId === "obs_scene") obsGetScenes().then((s) => (obsScenes = s))

    function convertToOptions(a) {
        const options = Object.keys(a).map((id) => ({ value: id, label: a[id].name }))
        return sortByName(options, "label")
    }

    const getOptions = {
        id_select_project: () => convertToOptions($projects),
        id_select_group: () =>
            sortByName(
                Object.keys($groups).map((id) => ({ value: id, label: getGlobalGroupName(id) })),
                "label"
            ),
        clear_overlay: () => [...convertToOptions($overlays), ...convertToOptions($effects)],
        id_start_effect: () => convertToOptions($effects),
        start_scene: () => convertToOptions($scenes),
        id_select_overlay: () => convertToOptions($overlays),
        id_select_stage_layout: () => convertToOptions($stageShows),
        normal_outputs: () => [{ value: "", label: translateText("actions.all_outputs") }, ...sortByName(keysToID($outputs).filter((a) => !a.stageOutput)).map((a) => ({ value: a.id, label: a.name }), "label")],
        output_lock: () => [{ value: "", label: translateText("preview.lock") }, { value: "all", label: translateText("actions.all_outputs") }, ...getOptions.normal_outputs().slice(1)],
        stage_outputs: () => [{ value: "", label: translateText("actions.all_outputs") }, ...sortByName(keysToID($outputs).filter((a) => a.stageOutput)).map((a) => ({ value: a.id, label: a.name }), "label")],
        start_audio_stream: () => convertToOptions($audioStreams),
        audio_channels: () => {
            const config = AudioRoutingManager.sortChannels($audioRouting || { channels: [{ id: "main", name: translateText("audio.main") }], connections: [] })
            return (config?.channels || [{ id: "main", name: translateText("audio.main") }]).map((c) => ({
                value: c.id,
                label: c.name || c.id
            }))
        },
        start_playlist: () => convertToOptions($audioPlaylists),
        start_audio_effect: () => $effectsLibrary.map((a) => ({ value: a.path, label: a.name })),
        id_select_output_style: () => [{ value: null, label: "—" }, ...convertToOptions($styles)],
        change_output_style: () => convertToOptions($styles),
        id_start_timer: () => convertToOptions($timers),
        variable: () => convertToOptions($variables), // .map((a) => ({...a, type: $variables[a.id]?.type}))
        // remove actions that is set to run this action to prevent loops
        run_action: () => convertToOptions($actions).filter((a) => a.label && a.value !== mainId && $actions[a.value]?.actionValues?.run_action?.id !== mainId),
        set_template: () => convertToOptions($templates),
        toggle_output: () => convertToOptions($outputs),
        mute_output: () => sortByName(keysToID($outputs).filter((a) => !a.stageOutput)).map((a) => ({ value: a.id, label: a.name }), "label"),
        unmute_output: () => sortByName(keysToID($outputs).filter((a) => !a.stageOutput)).map((a) => ({ value: a.id, label: a.name }), "label"),
        interactions: () => convertToOptions($interactions),
        start_webrtc_stream: () => [{ value: "", label: translateText("actions.all_outputs") }, ...getOutputsWithKey("webrtc")],
        stop_webrtc_stream: () => [{ value: "", label: translateText("actions.all_outputs") }, ...getOutputsWithKey("webrtc")],
        start_rtmp_stream: () => [{ value: "", label: translateText("actions.all_outputs") }, ...getOutputsWithKey("rtmp")],
        stop_rtmp_stream: () => [{ value: "", label: translateText("actions.all_outputs") }, ...getOutputsWithKey("rtmp")],
        start_output_recording: () => convertToOptions($outputs),
        stop_output_recording: () => [{ value: "", label: translateText("actions.all_outputs") }, ...convertToOptions($outputs)]
    }

    function getOutputsWithKey(key: string) {
        return sortByName(keysToID($outputs))
            .filter((a) => a[key])
            .map((a) => ({ value: a.id, label: a.name }), "label")
    }

    $: options = getOptions[actionId]?.() || []
</script>

{#if inputId === "output_style" || value?.outputStyle || value?.styleOutputs}
    <!-- deprecated -->
    <ChooseStyle value={value || {}} on:change={(e) => updateValue("", e)} />
{:else if inputId === "change_output_style"}
    <MaterialDropdown label="stage.output" options={getOptions.normal_outputs()} value={value?.outputId || ""} on:change={(e) => updateValue("outputId", e.detail)} />
    <MaterialDropdown label="edit.style" options={getOptions.change_output_style()} value={value?.styleId} on:change={(e) => updateValue("styleId", e.detail)} allowEmpty />
{:else if inputId === "stage_output_layout"}
    <MaterialDropdown label="stage.output" options={getOptions.stage_outputs()} value={value?.outputId || ""} on:change={(e) => updateValue("outputId", e.detail)} />
    <MaterialDropdown label="stage.stage_layout" options={getOptions.id_select_stage_layout()} value={value?.stageLayoutId} on:change={(e) => updateValue("stageLayoutId", e.detail)} />
{:else if inputId === "camera"}
    <MaterialDropdown
        label="items.camera"
        options={cameras.map((a) => ({ value: a.id, label: a.label }))}
        value={value?.id}
        on:change={(e) => {
            const cam = cameras.find((a) => a.id === e.detail)
            updateValue("", cam)
        }}
    />
{:else if inputId === "microphone"}
    <MaterialDropdown
        label="settings.device"
        options={microphones.map((a) => ({ value: a.id, label: a.name }))}
        value={value?.id}
        on:change={(e) => {
            const mic = microphones.find((a) => a.id === e.detail)
            updateValue("", mic)
        }}
    />
{:else if inputId === "screen"}
    <MaterialDropdown
        label="items.screen"
        options={screens.map((a) => ({ value: a.id, label: a.name }))}
        value={value?.id}
        on:change={(e) => {
            const screen = screens.find((a) => a.id === e.detail)
            updateValue("", screen)
        }}
    />
{:else if inputId === "midi"}
    <!-- deprecated -->
    <MidiValues value={value?.midi || {}} type="output" on:change={(e) => updateValue("midi", e)} />
{:else if inputId === "metronome"}
    <MetronomeInputs values={value || { tempo: 120, beats: 4 }} on:change={(e) => updateValue("", e)} action />
{:else if inputId === "variable"}
    <VariableInputs {value} on:update={(e) => updateValue(e.detail?.key, e.detail?.value)} />
{:else if inputId === "toggle_action"}
    <MaterialDropdown label="popup.action" options={getOptions.run_action()} value={value?.id} on:change={(e) => updateValue("id", e.detail)} />
    <MaterialDropdown label="variables.value" options={stateOptions} value={typeof value?.value === "boolean" ? (value.value ? "on" : "off") : ""} on:change={textStateChange} />
{:else if inputId === "toggle_output"}
    <MaterialDropdown label="stage.output" options={getOptions.toggle_output()} value={value?.id} on:change={(e) => updateValue("id", e.detail)} />
    <MaterialDropdown label="variables.value" options={stateOptions} value={typeof value?.value === "boolean" ? (value.value ? "on" : "off") : ""} on:change={textStateChange} />
{:else if inputId === "toggle_channel_recording" || inputId === "mute"}
    <MaterialDropdown label="audio.channel" options={getOptions.audio_channels()} value={value?.id || "main"} on:change={(e) => updateValue("id", e.detail)} />
    <MaterialDropdown label="variables.value" options={stateOptions} value={typeof value?.value === "boolean" ? (value.value ? "on" : "off") : ""} on:change={textStateChange} />
{:else if inputId === "rest"}
    <!-- deprecated -->
    <RestValues value={value || {}} on:change={(e) => updateValue("", e)} />
{:else if inputId === "emitter"}
    <ChooseEmitter value={value || {}} on:change={(e) => updateValue("", e)} />
{:else if inputId === "start_show"}
    <MaterialButton variant="outlined" style="width: 100%;" on:click={openSelectShow}>
        {#if value?.id}
            {$shows[value.id]?.name || "—"}
        {:else}
            <T id="popup.select_show" />
        {/if}
    </MaterialButton>
{:else if inputId === "draw_zoom"}
    <MaterialNumberInput label="edit.size" value={value?.size || 100} min={1} max={2000} step={10} defaultValue={100} on:change={(e) => updateValue("size", e)} />
    <MaterialNumberInput label="edit.x (%)" value={value?.x ?? 50} max={100} defaultValue={50} on:change={(e) => updateValue("x", e)} />
    <MaterialNumberInput label="edit.y (%)" value={value?.y ?? 50} max={100} defaultValue={50} on:change={(e) => updateValue("y", e)} />
{:else if inputId === "audio_effects"}
    <MaterialDropdown label="actions.start_audio_effect" options={getOptions.start_audio_effect()} value={value?.path} on:change={(e) => updateValue("path", e.detail)} />
{:else if inputId === "number"}
    <!-- action wait (seconds) -->
    <MaterialNumberInput label="timer.seconds" value={value?.number || 0} step={0.5} on:change={(e) => updateValue("number", e)} />
{:else if inputId === "seconds"}
    <MaterialNumberInput label="timer.seconds" value={value?.seconds || 0} on:change={(e) => updateValue("seconds", e)} />
{:else if inputId === "index"}
    <!-- run by index -->
    <MaterialNumberInput label="variables.value" value={value?.index || 0} on:change={(e) => updateValue("index", e)} />
{:else if inputId === "obs_scene"}
    <MaterialDropdown label="Scene" options={obsScenes.map((s) => ({ value: s, label: s }))} value={value?.id} on:change={(e) => updateValue("id", e.detail)} />
{:else if inputId === "strval"}
    <!-- run by name -->
    <MaterialTextInput label="inputs.name" value={value?.value || ""} on:change={(e) => updateValue("value", e)} />
{:else if inputId === "numval"}
    <MaterialNumberInput label="variables.value" value={value?.value || 0} on:change={(e) => updateValue("value", e)} />
{:else if inputId === "percentage"}
    <MaterialNumberInput label="variables.value" value={(value?.value ?? 1) * 100} min={-1000} on:change={(e) => updateValue("value", e.detail / 100)} />
{:else if inputId === "toggle"}
    <MaterialDropdown label="variables.value" options={stateOptions} value={typeof value?.value === "boolean" ? (value.value ? "on" : "off") : ""} on:change={textStateChange} />
{:else if inputId === "disable_slide"}
    <MaterialDropdown label="formats.show" options={[{ value: "", label: translateText("actions.active_show") }, ...convertToOptions($shows)]} value={value?.showId || ""} on:change={(e) => updateValue("showId", e.detail)} />
    <MaterialNumberInput label="edit.slide_index" value={value?.index ?? 0} on:change={(e) => updateValue("index", e)} />
    <MaterialDropdown label="variables.value" options={stateOptions} value={typeof value?.value === "boolean" ? (value.value ? "on" : "off") : ""} on:change={textStateChange} />
{:else if inputId === "output_lock"}
    <MaterialDropdown label="stage.output" options={getOptions.output_lock()} value={value?.outputId || ""} on:change={(e) => updateValue("outputId", e.detail)} />
    <MaterialDropdown label="variables.value" options={stateOptions} value={typeof value?.value === "boolean" ? (value.value ? "on" : "off") : ""} on:change={textStateChange} />
{:else if inputId === "interactions"}
    <MaterialDropdown label="tabs.interactions" options={getOptions.interactions()} value={value?.id} on:change={(e) => updateValue("id", e.detail)} />
{:else if inputId === "id"}
    {#if options.length || getOptions[actionId]}
        <MaterialDropdown label="variables.value" {options} value={value?.id} on:change={(e) => updateValue("id", e.detail)} />
    {/if}
{:else if inputId === "volume"}
    <MaterialDropdown label="audio.channel" options={getOptions.audio_channels()} value={value?.channelId || "main"} on:change={(e) => updateValue("channelId", e.detail)} />

    {@const rawVolume = Number(value?.volume ?? 1)}
    {@const volumeValue = rawVolume > 5 ? rawVolume / 100 : rawVolume}
    {@const dbValue = Math.max(MIN_DB, Math.min(6, gainToDb(volumeValue)))}
    <MaterialNumberInput label="media.volume (dB)" value={Number(dbValue.toFixed(1))} min={MIN_DB} max={6} step={0.5} defaultValue={0} on:change={(e) => updateValue("volume", dbToGain(e.detail))} showSlider />
{:else if inputId === "transition"}
    <!-- transition -->
{:else if inputId === "variable"}
    <!-- variable -->
{/if}
