<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import { audioRouting, os, timers } from "../../../stores"
    import { newToast } from "../../../utils/common"
    import { translateText } from "../../../utils/language"
    import { _getVariableValue, getDynamicValue } from "../../edit/scripts/itemHelpers"
    import { clone, sortByName } from "../../helpers/array"
    import { getDynamicIds, getVariablesIds } from "../../helpers/showActions"
    import MaterialDropdown from "../../inputs/MaterialDropdown.svelte"
    import MaterialNumberInput from "../../inputs/MaterialNumberInput.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"

    export let input: { [key: string]: string }
    export let isAction = false
    export let updater = 0

    $: elementOptionsList = isAction ? [...conditionValues.element.filter((a) => a.value !== "text"), { value: "computerName", label: translateText("settings.device_name"), data: $os.name }] : conditionValues.element
    $: elementId = input.element ?? elementOptionsList[0]?.value
    $: operatorOptions = customOperators[elementId] ? customOperators[elementId] : conditionValues.operator
    $: operatorId = input.operator ? input.operator : operatorOptions[0]?.value

    const conditionValues = {
        element: [
            { value: "text", label: translateText("edit.text") },
            { value: "timer", label: translateText("items.timer") },
            { value: "variable", label: translateText("items.variable") },
            { value: "dynamicValue", label: translateText("actions.dynamic_value") },
            { value: "volume", label: translateText("media.volume") }
        ],
        operator: [
            { value: "is", label: translateText("conditions.is") },
            { value: "isNot", label: translateText("conditions.is_not") },
            { value: "has", label: translateText("conditions.has") },
            { value: "hasNot", label: translateText("conditions.has_not") }
        ],
        data: [{ value: "value", label: translateText("conditions.value") }] // { id: "state" }
    }
    const numberOperators = [
        { value: "isAbove", label: translateText("conditions.is_above") },
        { value: "isBelow", label: translateText("conditions.is_below") }
    ]

    // WIP time_hours/video_time etc. should be treated as number like timer, instead of string

    const customOperators = {
        timer: [
            { value: "isRunning", label: translateText("conditions.is_running") },
            ...clone(numberOperators), //
            { value: "is", label: translateText("conditions.is") },
            { value: "isNot", label: translateText("conditions.is_not") }
        ],
        // text: [{ value: "has_text", name: translateText("conditions.has_text") }, ...conditions.operator],
        variable: [
            ...clone(conditionValues.operator),
            // only valid for values that can be converted into a valid number
            ...clone(numberOperators)
        ],
        dynamicValue: [
            ...clone(conditionValues.operator),
            // only valid for values that can be converted into a valid number
            ...clone(numberOperators)
        ],
        volume: [
            { value: "isAbove", label: translateText("conditions.is_above") },
            { value: "isBelow", label: translateText("conditions.is_below") },
            { value: "is", label: translateText("conditions.is") },
            { value: "isNot", label: translateText("conditions.is_not") }
        ]
    }
    const customData = {
        timer: [{ value: "seconds", label: translateText("conditions.seconds") }]
    }
    const noData: string[] = ["isRunning"] // ["has_text"]

    $: channelNodesList = ($audioRouting?.channels || [{ id: "main", name: translateText("audio.main") }]).map((c) => ({
        value: c.id,
        label: c.name || (c.id === "main" ? translateText("audio.main") : c.id)
    }))

    $: elementOptions = {
        timer: [{ value: "", label: translateText("stage.first_active_timer") }, ...convertToOptions($timers)],
        variable: getVariables(updater, input.index),
        // , text.includes("{scripture") ? "scripture" : null
        dynamicValue: getDynamicIds(true).map((a) => ({ value: a, label: a, data: getDynamicValue(a)?.toString().slice(0, 30) || "" })),
        volume: channelNodesList
    }
    export function convertToOptions(object) {
        const options = Object.keys(object).map((id) => ({ value: id, label: object[id].name }))
        return sortByName(options, "label")
    }

    function getVariables(_updater = 0, index: any = 0) {
        const variablesList = getVariablesIds()

        return variablesList.map((id) => {
            let name = id.replace("$", "").replace("variable_set_", "Set: ").replaceAll("__", ": ").replaceAll("_", " ")
            name = name[0].toUpperCase() + name.slice(1)
            const val = _getVariableValue(id)
            const preview = Array.isArray(val) ? val[Number(index ?? 0)] : val
            return { value: id, label: name, data: preview?.toString().slice(0, 30) || "" }
        })
    }

    // UPDATE

    const dispatch = createEventDispatcher()
    function setValue(conditionId: string, e: any) {
        if (conditionId === "value" && e.detail === "empty") {
            newToast("Did you mean to leave as empty/blank value?")
        }

        dispatch("change", { key: conditionId, value: e.detail })

        // auto fill in Computer name
        if (conditionId === "element" && e.detail === "computerName" && $os.name) {
            dispatch("change", { key: "value", value: $os.name })
        }
    }
</script>

<div class="box">
    {#each Object.entries(conditionValues) as [conditionId, condition]}
        {#if (conditionId === "element" || input.element) && (conditionId !== "data" || !noData.includes(operatorId))}
            {@const options = conditionId === "element" ? elementOptionsList : conditionId === "operator" ? operatorOptions : conditionId === "data" && customData[elementId] ? customData[elementId] : condition}
            {@const value = options.find((a) => a.value === input[conditionId]) || options[0]}
            {@const label = conditionId === "operator" ? "actions.mode" : conditionId === "data" ? "variables.value" : "sort.type"}

            {#if conditionId !== "data" || options.length > 1}
                <MaterialDropdown {label} {options} value={conditionId === "element" ? input[conditionId] : value?.value} on:change={(e) => setValue(conditionId, e)} />
            {/if}

            {#if conditionId === "element" && input.element && elementOptions[value.value]}
                <MaterialDropdown label="tools.item" options={elementOptions[value.value]} value={input.elementId} on:change={(e) => setValue("elementId", e)} />

                {#if input.element === "variable" && input.elementId?.includes("__")}
                    <!-- 0 = active -->
                    <MaterialNumberInput label="variables.number" value={Number(input.index ?? 0)} on:change={(e) => setValue("index", e)} />
                {/if}
            {/if}

            {#if conditionId === "data"}
                {#if value.value === "value"}
                    <MaterialTextInput label="variables.value" placeholder={input.element === "volume" ? "-60 → 0" : translateText("conditions.empty")} value={typeof input.value === "string" ? input.value : ""} on:change={(e) => setValue("value", e)} />
                {:else if value.value === "seconds"}
                    <MaterialNumberInput label="timer.seconds" value={typeof input.seconds === "number" ? input.seconds : 0} max={800000} on:change={(e) => setValue("seconds", e)} />
                {/if}
            {/if}
        {/if}
    {/each}
</div>

<style>
    .box {
        display: flex;
        flex-direction: column;

        min-width: 220px;
    }
</style>
