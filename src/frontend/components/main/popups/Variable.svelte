<script lang="ts">
    import { onDestroy } from "svelte"
    import { uid } from "uid"
    import { activePopup, drawerTabsData, selected, variables } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { clone } from "../../helpers/array"
    import DragItemWrapper from "../../helpers/DragItemWrapper.svelte"
    import { createDragReorder } from "../../helpers/dragReorder"
    import { createStore, updateStore } from "../../helpers/historyStores"
    import Icon from "../../helpers/Icon.svelte"
    import T from "../../helpers/T.svelte"
    import HRule from "../../input/HRule.svelte"
    import InputRow from "../../input/InputRow.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialMultiChoice from "../../inputs/MaterialMultiChoice.svelte"
    import MaterialNumberInput from "../../inputs/MaterialNumberInput.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"
    import MaterialToggleSwitch from "../../inputs/MaterialToggleSwitch.svelte"

    let chosenType = ""
    const types = [
        { id: "number", name: translateText("variables.number"), icon: "number" },
        { id: "random_number", name: translateText("variables.random_number"), icon: "unknown" },
        { id: "text", name: translateText("variables.text"), icon: "text" },
        { id: "text_set", name: translateText("variables.text_set"), icon: "increase_text" }
    ]

    const DEFAULT_VARIABLE = {
        name: "",
        type: "number"
    }

    let existing: boolean = $selected.id === "variable" && $selected.data[0]?.id
    let variableId = existing ? $selected.data[0].id : uid()
    let currentVariable = clone($variables[variableId] || DEFAULT_VARIABLE)
    let created = !existing

    function updateValue(e: any, key: string) {
        let value = e?.target?.value ?? e
        if (value === undefined) return

        // update current number if default is changed
        if (key === "default" && Number(currentVariable.number || 0) === Number(currentVariable.default || 0)) currentVariable.number = Number(value)

        if (key === "minValue") {
            if (Number(currentVariable.default || 0) < value) updateValue(value, "default")
            if (max < value) updateValue(value, "maxValue")
        }
        if (key === "maxValue") {
            if (Number(currentVariable.default || 0) > value) updateValue(value, "default")
            if (min > value) updateValue(value, "minValue")
        }

        // can't have the same name as existing
        if (key === "name") {
            let existing
            do {
                existing = Object.entries($variables).find(([id, a]) => id !== variableId && value.toLowerCase() === a.name.toLowerCase())
                if (existing) value += " 2"
            } while (existing)
        }

        currentVariable[key] = value

        if (key === "type") return

        if (existing) {
            updateStore("variables", variableId, currentVariable)
        } else {
            // set tag
            if ($drawerTabsData.functions?.activeSubTab === "variables" && $drawerTabsData.functions?.activeSubmenu) {
                currentVariable.tags = [$drawerTabsData.functions?.activeSubmenu]
            }

            createStore("variables", currentVariable, variableId)
            existing = true
        }
    }

    function updateSet(index: number, e: any, key: string) {
        let value = e?.target?.value ?? e
        if (typeof value !== "number" && !value) return

        if (!currentVariable.sets) currentVariable.sets = []
        if (!currentVariable.sets[index]) currentVariable.sets[index] = clone(DEFAULT_SET)

        currentVariable.sets[index][key] = value

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function toggleSetDisabled(index: number) {
        if (!currentVariable.sets?.[index]) return

        currentVariable.sets[index].disabled = !currentVariable.sets[index].disabled
        currentVariable = currentVariable

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function duplicateSet(index: number) {
        if (!currentVariable.sets?.[index]) return

        const variable = clone(currentVariable.sets[index])
        variable.name += " 2"

        currentVariable.sets.splice(index + 1, 0, variable)
        currentVariable = currentVariable

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function removeSet(index: number) {
        if (!currentVariable.sets?.[index]) return

        currentVariable.sets.splice(index, 1)
        currentVariable = currentVariable

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    const minAbsolute = -10000000
    const maxAbsolute = 10000000
    const minDefault = 0
    const maxDefault = 1000
    $: console.log(currentVariable.minValue)
    $: min = Number(currentVariable.minValue ?? minDefault)
    $: max = Number(currentVariable.maxValue ?? maxDefault)

    const DEFAULT_SET: { name: string; minValue?: number; maxValue?: number; disabled?: boolean } = { name: "", minValue: 1, maxValue: 1000 }

    // TEXT SET

    function addTextSet() {
        if (!currentVariable.textSets) currentVariable.textSets = [{}]
        currentVariable.textSets.push({})
        currentVariable = currentVariable

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    const dragReorderSets = createDragReorder((fromIndices, toIndex) => {
        currentVariable.textSets = dragReorderSets.getReorderedList(currentVariable.textSets || [], fromIndices, toIndex)
        currentVariable = currentVariable
        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    })
    const EMPTY_TEXT_SET = [{}]
    const { dragOverIndex: dragOverSetIndex, draggedIndices: draggedSetIndices } = dragReorderSets
    $: displayTextSets = dragReorderSets.getReorderedList(currentVariable.textSets?.length ? currentVariable.textSets : EMPTY_TEXT_SET, $draggedSetIndices, $dragOverSetIndex)

    const dragReorderKeys = createDragReorder((fromIndices, toIndex) => {
        currentVariable.textSetKeys = dragReorderKeys.getReorderedList(currentVariable.textSetKeys || [], fromIndices, toIndex)
        currentVariable = currentVariable
        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    })
    const { dragOverIndex: dragOverKeyIndex, draggedIndices: draggedKeyIndices } = dragReorderKeys
    $: displayKeys = dragReorderKeys.getReorderedList(currentVariable.textSetKeys?.length ? currentVariable.textSetKeys : [""], $draggedKeyIndices, $dragOverKeyIndex)

    function removeTextSet(index: number) {
        if (currentVariable.textSets?.[index] === undefined) return

        currentVariable.textSets.splice(index, 1)
        currentVariable = currentVariable

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function addTextSetVariable() {
        if (!currentVariable.textSetKeys) currentVariable.textSetKeys = [""]
        currentVariable.textSetKeys.push("")
        currentVariable = currentVariable

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function removeTextSetVariable(index: number) {
        if (currentVariable.textSetKeys?.[index] === undefined) return

        currentVariable.textSetKeys.splice(index, 1)
        currentVariable = currentVariable

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function updateTextSetVariableName(index: number, e: any) {
        if (!currentVariable.textSetKeys) currentVariable.textSetKeys = [""]

        let value = e.detail || ""
        while (currentVariable.textSetKeys.find((name, i) => i !== index && name === value)) value += " 2"
        currentVariable.textSetKeys[index] = value

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }
    function textSetKeydown(e: any) {
        if (e.key === "Tab" && e.target?.value) {
            addTextSetVariable()
        }
    }

    function updateTextSetValue(index: number, name: string, e: any) {
        if (!currentVariable.textSets) currentVariable.textSets = [{}]

        if (!currentVariable.textSets[index]) currentVariable.textSets[index] = {}
        const value = e.detail || ""
        currentVariable.textSets[index][name] = value

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    $: hasTextSetValues = !!currentVariable.textSets?.some((set) => Object.values(set || {}).some((v) => v?.length))

    let previousTextSets: { [key: string]: string }[] | null = null
    let revertTimeout: NodeJS.Timeout | null = null
    onDestroy(() => {
        if (revertTimeout) clearTimeout(revertTimeout)
    })

    function resetTextSetValues() {
        if (!currentVariable.textSets) return

        previousTextSets = clone(currentVariable.textSets)
        if (revertTimeout) clearTimeout(revertTimeout)
        revertTimeout = setTimeout(() => {
            previousTextSets = null
            revertTimeout = null
        }, 5000)

        currentVariable.textSets = currentVariable.textSets.map(() => ({}))

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function revertTextSetValues() {
        if (!previousTextSets) return

        currentVariable.textSets = previousTextSets
        previousTextSets = null
        if (revertTimeout) {
            clearTimeout(revertTimeout)
            revertTimeout = null
        }

        variables.update((a) => {
            a[variableId] = currentVariable
            return a
        })
    }

    function nameKeydown(e: any) {
        if (currentVariable.type === "text" && e.key === "Enter" && e.target?.value) {
            activePopup.set(null)
        }
    }

    let showMoreRN = false
</script>

{#if !existing && !chosenType}
    <MaterialMultiChoice
        options={types}
        on:click={(e) => {
            chosenType = e.detail
            updateValue(chosenType, "type")
        }}
    />
{:else}
    {#if !existing}
        <MaterialButton class="popup-back" icon="back" iconSize={1.3} title="actions.back" on:click={() => (chosenType = "")} />
    {/if}

    <MaterialTextInput label="inputs.name" style="margin-bottom: 10px;" disabled={!created && !!currentVariable.name} value={currentVariable.name} on:change={(e) => updateValue(e.detail, "name")} autofocus={!currentVariable.name} on:keydown={nameKeydown} />

    {#if currentVariable.type === "number"}
        <MaterialNumberInput label="variables.default_value" value={currentVariable.default || 0} step={1} {min} {max} on:change={(e) => updateValue(e.detail, "default")} />
        <InputRow>
            <MaterialNumberInput label="variables.minimum" value={currentVariable.minValue ?? minDefault} step={1} min={minAbsolute} max={maxAbsolute} on:change={(e) => updateValue(e.detail, "minValue")} />
            <MaterialNumberInput label="variables.maximum" value={currentVariable.maxValue ?? maxDefault} step={1} min={minAbsolute} max={maxAbsolute} on:change={(e) => updateValue(e.detail, "maxValue")} />
        </InputRow>

        <!-- WIP custom step sizes "1,8:2,10:2" ?? -->
    {:else if currentVariable.type === "random_number"}
        <MaterialButton class="popup-options {showMoreRN ? 'active' : ''}" icon="options" iconSize={1.3} title={showMoreRN ? "actions.close" : "create_show.more_options"} on:click={() => (showMoreRN = !showMoreRN)} white />

        {#if showMoreRN}
            <MaterialToggleSwitch label="edit.each_number_once" checked={currentVariable.eachNumberOnce} defaultValue={false} on:change={(e) => updateValue(e.detail, "eachNumberOnce")} />

            <InputRow>
                <MaterialToggleSwitch label="popup.animate" checked={currentVariable.animate} defaultValue={false} style="flex: 1;" on:change={(e) => updateValue(e.detail, "animate")} />
                {#if currentVariable.animate}
                    <MaterialToggleSwitch label="edit.towards_result" checked={currentVariable.animateTowardsResult} defaultValue={false} style="flex: 1;" on:change={(e) => updateValue(e.detail, "animateTowardsResult")} />
                {/if}
            </InputRow>
            {#if currentVariable.animate}
                <InputRow>
                    <MaterialNumberInput label="transition.duration (s)" value={currentVariable.animationDuration ?? 3} step={0.1} min={0.1} max={10} defaultValue={3} on:change={(e) => updateValue(e.detail, "animationDuration")} />
                </InputRow>
            {/if}

            <HRule />
        {/if}

        {#each currentVariable.sets || [DEFAULT_SET] as set, i}
            {@const isDisabled = set.disabled ?? false}

            <InputRow style="border-radius: 4px;overflow: hidden;">
                {#if (currentVariable.sets?.length || 0) > 1}
                    <span style="background-color: var(--primary-darker);font-weight: bold;font-size: 0.8em;display: flex;align-items: center;padding: 0 10px;{isDisabled ? 'opacity: 0.5;' : ''}"><span style="color: var(--secondary);display: flex;align-items: center;">#</span>{i + 1}</span>
                    <MaterialTextInput label="inputs.name" style="flex: 2;" value={set.name} disabled={isDisabled} on:change={(e) => updateSet(i, e.detail, "name")} autofocus={!!currentVariable.name && !set.name} />
                {/if}

                <!-- WIP no negative numbers at the moment -->
                <MaterialNumberInput label="variables.minimum" style="flex: 1;" value={set.minValue ?? DEFAULT_SET.minValue} step={1} min={0} max={maxAbsolute} disabled={isDisabled} on:change={(e) => updateSet(i, e.detail, "minValue")} />
                <MaterialNumberInput label="variables.maximum" style="flex: 1;" value={set.maxValue ?? DEFAULT_SET.maxValue} step={1} min={0} max={maxAbsolute} disabled={isDisabled} on:change={(e) => updateSet(i, e.detail, "maxValue")} />
                <!-- {#if i > 0 && i === (currentVariable.sets?.length || 0) - 1} -->
                {#if (currentVariable.sets?.length || 1) > 1}
                    <MaterialButton title="actions.{isDisabled ? 'enable' : 'disable'}" on:click={() => toggleSetDisabled(i)}>
                        <Icon id={isDisabled ? "hide" : "eye"} white={isDisabled} />
                    </MaterialButton>
                    <MaterialButton icon="duplicate" title="actions.duplicate" on:click={() => duplicateSet(i)} />
                    <MaterialButton icon="delete" title="actions.delete" on:click={() => removeSet(i)} red />
                {/if}
            </InputRow>
        {/each}

        <!-- {#if (currentVariable.sets?.length || 0) < 2 || currentVariable.sets?.[currentVariable.sets?.length - 1]?.name} -->
        <MaterialButton
            variant="outlined"
            icon="add"
            on:click={() => {
                if (!currentVariable.sets) updateSet(0, DEFAULT_SET.minValue, "minValue")
                updateSet(currentVariable.sets?.length || 0, DEFAULT_SET.minValue, "minValue")
            }}
        >
            <T id="variables.add_set" />
        </MaterialButton>
        <!-- {/if} -->

        {#if currentVariable.setLog?.length}
            <HRule title="popup.history" />

            <div class="log" style="overflow: auto;max-height: 250px;">
                {#each currentVariable.setLog as log}
                    <InputRow style="border-radius: 4px;overflow: hidden;background-color: var(--primary-darker);border-bottom: 1px solid var(--primary-lighter);">
                        {#if (currentVariable.sets?.length || 0) > 1}<p style="width: 30%;min-width: initial;padding: 6px 10px;">{log.name}</p>{/if}
                        <p style="border-left: 1px solid var(--primary-lighter);padding: 6px 10px;">{log.number}</p>
                    </InputRow>
                {/each}
            </div>
        {/if}
    {:else if currentVariable.type === "text_set"}
        {#if previousTextSets}
            <MaterialButton class="popup-options" icon="undo" iconSize={1.1} title="actions.undo" on:click={revertTextSetValues} white />
        {:else}
            <MaterialButton class="popup-options" icon="reset" iconSize={1.1} title="actions.reset" disabled={!hasTextSetValues} on:click={resetTextSetValues} white />
        {/if}

        {#each displayTextSets as textSet, i (textSet)}
            {@const isSetPlaceholder = $dragOverSetIndex !== null && $draggedSetIndices.some((dIdx) => textSet === currentVariable.textSets?.[dIdx])}

            <DragItemWrapper index={i} controller={dragReorderSets} isPlaceholder={isSetPlaceholder} handleOnly>
                <div class="text_set" style={i === 0 ? "" : "margin-top: 10px;"} class:active={(currentVariable.textSets?.length ?? 1) > 1 && (currentVariable.activeTextSet ?? 0) === i}>
                    <div style="border-bottom: 1px solid var(--primary-lighter);display: flex;align-items: center;justify-content: space-between;" class="part">
                        <span style="display: flex;align-items: center;">
                            {#if (currentVariable.textSets?.length || 0) > 1}
                                <span class="drag_handle" style="display: flex;align-items: center;cursor: grab;opacity: 0.6;padding-right: 6px;">
                                    <Icon id="drag_dots" white />
                                </span>
                            {/if}
                            <span style="color: var(--secondary);">#</span>{i + 1}
                        </span>

                        {#if i > 0}
                            <MaterialButton style="padding: 5px;" title="actions.remove" on:click={() => removeTextSet(i)}>
                                <Icon id="close" white />
                            </MaterialButton>
                        {/if}
                    </div>

                    {#each displayKeys as key, keyIndex (keyIndex)}
                        {@const isKeyPlaceholder = $dragOverKeyIndex !== null && $draggedKeyIndices.some((dIdx) => key === currentVariable.textSetKeys?.[dIdx])}

                        <DragItemWrapper index={keyIndex} controller={dragReorderKeys} isPlaceholder={isKeyPlaceholder} handleOnly>
                            <InputRow>
                                {#if (currentVariable.textSetKeys?.length ?? 1) > 1 && i === 0}
                                    <span class="drag_handle" style="display: flex;align-items: center;cursor: grab;opacity: 0.6;padding: 0 4px;background-color: var(--primary-darkest);border-bottom: 1.2px solid var(--primary-lighter);">
                                        <Icon id="drag_dots" size={0.9} white />
                                    </span>
                                {/if}

                                {#if i === 0}
                                    <MaterialTextInput label="inputs.name" disabled={!!(key && textSet?.[key]) || i > 0} value={key} on:input={(e) => updateTextSetVariableName(keyIndex, e)} on:keydown={textSetKeydown} />
                                {:else}
                                    <p style="width: 50%;display: flex;align-items: center;padding: 0 10px;border-bottom: 1px solid var(--primary-lighter);">{key}</p>
                                {/if}

                                <MaterialTextInput label="variables.value" disabled={!key} value={textSet[key] || ""} on:change={(e) => updateTextSetValue(i, key, e)} />

                                {#if (currentVariable.textSetKeys?.length ?? 1) > 1 && i === 0}
                                    <MaterialButton icon="delete" title="actions.remove" on:click={() => removeTextSetVariable(keyIndex)} />
                                {/if}
                            </InputRow>
                        </DragItemWrapper>
                    {/each}

                    {#if i === 0}
                        <MaterialButton style="width: 100%;" icon="add" disabled={!currentVariable.textSetKeys?.length || currentVariable.textSetKeys.find((a) => !a) === ""} on:click={addTextSetVariable}>
                            <T id="new.variable" />
                        </MaterialButton>
                    {/if}
                </div>
            </DragItemWrapper>
        {/each}

        <MaterialButton variant="outlined" style="margin-top: 10px;width: 100%;" icon="add" disabled={!currentVariable.textSets?.length} on:click={addTextSet}>
            <T id="variables.add_set" />
        </MaterialButton>
    {/if}
{/if}

<style>
    /* text set */

    .text_set {
        flex: 1;
        min-height: unset;

        position: relative;

        background-color: var(--primary-darker);
        border: 1px solid var(--primary-lighter);

        border-radius: 8px;
        overflow: hidden;
    }
    .text_set.active {
        border: 2px solid var(--secondary) !important;
    }

    .part {
        width: 100%;
        min-height: 27px;
        padding: 3px;
        /* justify-content: center; */
        font-size: 0.8em;
        font-weight: bold;
    }
</style>
