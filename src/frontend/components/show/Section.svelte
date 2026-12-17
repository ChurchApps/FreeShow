<script lang="ts">
    import { actions, activeProject, activeShow, editingProjectTemplate, projects, projectTemplates, special } from "../../stores"
    import { translateText } from "../../utils/language"
    import { getActionIcon, runAction } from "../actions/actions"
    import { keysToID, sortByName } from "../helpers/array"
    import Icon from "../helpers/Icon.svelte"
    import FloatingInputs from "../input/FloatingInputs.svelte"
    import InputRow from "../input/InputRow.svelte"
    import Title from "../input/Title.svelte"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialDropdown from "../inputs/MaterialDropdown.svelte"
    import MaterialTimePicker from "../inputs/MaterialTimePicker.svelte"
    import TextInput from "../inputs/TextInput.svelte"
    import Tip from "../main/Tip.svelte"
    import Notes from "./tools/Notes.svelte"

    export let section: any

    $: isTemplate = !!$editingProjectTemplate
    $: projectId = isTemplate ? $editingProjectTemplate : $activeProject
    $: currentProject = isTemplate ? $projectTemplates[projectId || ""] : $projects[projectId || ""]

    let note = ""
    $: if ($activeShow !== null || section) updateNote()

    function updateNote() {
        note = currentProject?.shows?.[section.index]?.notes || section?.notes || ""
    }

    function edit(e: any) {
        if (section.notes === e.detail || !projectId) return
        ;(isTemplate ? projectTemplates : projects).update((a) => {
            if (!a[projectId!]?.shows) return a
            let index = a[projectId!].shows.findIndex((a) => a.id === section.id)
            if (index >= 0) a[projectId!].shows[index].notes = e.detail
            a[projectId!].modified = Date.now()
            return a
        })
    }

    function updateName(e: any) {
        updateSection("name", e.target.value || "")
    }

    function updateSection(key: string, value: any) {
        if (!projectId) return
        ;(isTemplate ? projectTemplates : projects).update((a) => {
            if (!a[projectId!]?.shows) return a
            let index = a[projectId!].shows.findIndex((a) => a.id === section.id)
            if (index >= 0) a[projectId!].shows[index][key] = value
            a[projectId!].modified = Date.now()
            return a
        })
    }

    function keydown(e: KeyboardEvent) {
        if (e.key !== "Enter") return
        ;(document.activeElement as any)?.blur()
    }

    $: actionOptions = sortByName(keysToID($actions)).map((a) => ({ value: a.id, label: a.name }))

    function updateTrigger(e: any) {
        special.update((a) => {
            a.sectionTriggerAction = e.detail
            return a
        })
    }

    function updateTriggerLocal(e: any) {
        let actionId = e.detail
        updateSectionData("settings", { ...sectionSettings, triggerAction: actionId })
    }

    function updateTriggerTime(e: any) {
        let actionId = e.detail
        updateSectionData("settings", { ...sectionSettings, timeEndedAction: actionId })
    }

    function updateSectionData(key: string, value: any) {
        ;(isTemplate ? projectTemplates : projects).update((a) => {
            if (!a[projectId!]?.shows?.[section.index]) return a
            const currentData = a[projectId!].shows[section.index].data || {}
            a[projectId!].shows[section.index].data = { ...currentData, [key]: value }
            a[projectId!].modified = Date.now()
            return a
        })
    }

    let settingsOpened = false

    $: sectionUpdated = currentProject?.shows?.[section.index] || section || {}
    $: sectionSettings = sectionUpdated.data?.settings || {}
    $: localAction = sectionSettings.triggerAction || ""
    $: timeEndedAction = sectionSettings.timeEndedAction || ""

    $: currentActionId = localAction || $special.sectionTriggerAction
    $: currentAction = currentActionId ? { ...$actions[currentActionId], id: currentActionId } : null

    $: isLocked = !!currentProject?.sectionsLocked
</script>

{#if settingsOpened}
    <div class="settings">
        <Title label="popup.action" icon="actions" />
        <Tip type="info" value="settings.section_trigger_action" style="justify-content: left;" bottom={10} />

        <InputRow>
            <MaterialDropdown label="groups.global" disabled={localAction && $actions[localAction]} options={actionOptions} value={$special.sectionTriggerAction} on:change={updateTrigger} allowEmpty />
            <MaterialDropdown label="groups.current" options={actionOptions} value={localAction} on:change={updateTriggerLocal} allowEmpty />
        </InputRow>

        {#if sectionUpdated.data?.time}
            <Tip type="info" value="actions.activate_timer_ending" style="justify-content: left;padding-top: 10px;" bottom={10} />

            <InputRow>
                <MaterialDropdown label="items.timer" options={actionOptions} value={timeEndedAction} on:change={updateTriggerTime} allowEmpty />
            </InputRow>
        {/if}
    </div>
{:else}
    {#key section}
        <InputRow>
            <h4 id="sectionTitle" class:empty={!sectionUpdated.name} style="flex: 6;border-bottom: 1.2px solid {sectionUpdated.color || 'var(--primary-lighter)'};">
                <TextInput value={sectionUpdated.name || ""} placeholder={translateText("main.unnamed")} disabled={isLocked} on:input={updateName} on:keydown={keydown} />
            </h4>
            <!-- WIP suggest titles based on previous titles? (maybe not needed as we have project templates) -->

            <MaterialTimePicker label="calendar.time" value={sectionUpdated.data?.time} disabled={isLocked} style="flex: 1;height: 100%;" on:change={(e) => updateSectionData("time", e.detail)} />
        </InputRow>

        <Notes value={note} disabled={isLocked} on:edit={edit} />
    {/key}
{/if}

{#if currentAction && !settingsOpened}
    <FloatingInputs side="left" onlyOne>
        <MaterialButton title="actions.run_action" on:click={() => runAction(currentAction, { source: "section" })}>
            <Icon id={getActionIcon(currentActionId)} />
            {currentAction.name}
        </MaterialButton>
    </FloatingInputs>
{/if}

<FloatingInputs round>
    <MaterialButton isActive={settingsOpened} title="menu.settings" on:click={() => (settingsOpened = !settingsOpened)}>
        <Icon size={1.1} id="options" white={!settingsOpened} />
    </MaterialButton>
</FloatingInputs>

<style>
    h4 {
        font-size: 2em;
    }

    h4 :global(input) {
        background-color: var(--primary-darkest);
    }
    /* ::placeholder opacity does not work for some reason */
    h4.empty :global(input::placeholder) {
        color: rgb(255 255 255 / 0.4);
    }

    .settings {
        margin: 10px;
        padding: 10px;

        /* flex: 1; */
        margin-block-end: auto;
        border: 1px solid var(--primary-lighter);
        border-radius: 8px;
    }
</style>
