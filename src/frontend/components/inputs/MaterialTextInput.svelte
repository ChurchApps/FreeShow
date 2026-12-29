<script lang="ts">
    import { createEventDispatcher } from "svelte"
    import { translateText } from "../../utils/language"
    import Icon from "../helpers/Icon.svelte"
    import MaterialButton from "./MaterialButton.svelte"
    import { dictionary } from "../../stores"
    import { pasteText } from "../helpers/caretHelper"

    export let value: string
    export let type = "text"
    export let defaultValue: string | null = null
    export let autofill = ""
    export let label: string

    export let id = ""
    export let title = ""
    export let placeholder = ""

    export let center = false
    export let disabled = false
    export let autofocus = false
    export let autoselect = false
    export let pasteBtn = false
    export let noLabel = false

    const dispatch = createEventDispatcher()

    function select(elem: HTMLInputElement) {
        if (autoselect) elem.select()
    }

    function blurOnEnter(elem: HTMLInputElement) {
        const handler = (e: KeyboardEvent) => {
            if (e.key === "Enter") setTimeout(() => elem?.blur())
        }

        elem.addEventListener("keydown", handler)

        return {
            destroy() {
                elem.removeEventListener("keydown", handler)
            }
        }
    }

    function input(e: Event) {
        value = (e.target as HTMLInputElement).value
        dispatch("input", value)
    }

    function change(e: Event) {
        const value = (e.target as HTMLInputElement).value
        dispatch("change", value)
    }

    function updateValue(value: string | null) {
        dispatch("change", value)
        dispatch("input", value)
    }

    // RESET

    let resetFromValue: string | null = null
    function reset() {
        resetFromValue = value
        updateValue(defaultValue)
        setTimeout(() => {
            resetFromValue = null
        }, 3000)
    }

    function undoReset() {
        updateValue(resetFromValue)
        resetFromValue = null
    }

    let showText = false
</script>

<div class="textfield {center ? 'centered' : ''} {disabled ? 'disabled' : ''}" class:noLabel data-title={translateText(title)} style={$$props.style || null}>
    <div class="background" />

    {#if type === "password" && !showText}
        <input bind:value type="password" {id} {placeholder} {disabled} {autofocus} use:select use:blurOnEnter class="input edit" on:input={input} on:change={change} on:keydown />
    {:else}
        <input bind:value type="text" {id} {placeholder} {disabled} {autofocus} use:select use:blurOnEnter class="input edit" on:input={input} on:change={change} on:keydown />
    {/if}

    <label for={id}>{@html translateText(label, $dictionary)}</label>

    <span class="underline" />

    <div class="remove">
        {#if autofill}
            <MaterialButton on:click={() => updateValue(autofill)} title="meta.autofill" white>
                <Icon id="autofill" white />
            </MaterialButton>
        {/if}

        {#if defaultValue !== null}
            {#if value !== defaultValue}
                <MaterialButton on:click={reset} title="actions.reset" white>
                    <Icon id="reset" white />
                </MaterialButton>
            {:else if resetFromValue !== null}
                <MaterialButton on:click={undoReset} title="actions.undo" white>
                    <Icon id="undo" white />
                </MaterialButton>
            {/if}
        {/if}

        {#if type === "password" && !disabled && (!pasteBtn || value)}
            <MaterialButton
                on:click={(e) => {
                    showText = !showText
                    const input = e.detail.target?.closest(".textfield")?.querySelector("input")
                    if (input) input.focus()
                }}
                title={showText ? "" : ""}
                white
            >
                <Icon id={showText ? "eye" : "hide"} white />
            </MaterialButton>
        {:else if pasteBtn && !value && !disabled}
            <MaterialButton
                on:click={(e) => {
                    const textInput = e.detail.target?.closest(".textfield")?.querySelector("input")
                    pasteText(textInput)
                    if (textInput) textInput.focus()
                }}
                title="actions.paste"
                white
            >
                <Icon id="paste" white />
            </MaterialButton>
        {/if}
    </div>
</div>

<style>
    .textfield {
        position: relative;
        width: 100%;
        color: var(--text);

        border-bottom: 1.2px solid var(--primary-lighter);

        height: 50px;
    }
    .textfield.noLabel {
        height: auto;
    }

    .textfield.centered {
        text-align: center;
    }

    .background {
        position: absolute;
        inset: 0;
        background-color: var(--primary-darkest);
        border-radius: 4px 4px 0 0;
        z-index: 0;
    }

    .textfield .input {
        position: relative;
        z-index: 1;
        width: 100%;
        border: none;
        outline: none;
        background: transparent;
        font-size: 1rem;
        padding: 1.25rem 0.75rem 0.5rem;
        color: var(--text);
        font-family: inherit;
    }
    .textfield.noLabel .input {
        padding: 0.4rem 0.5rem;
    }

    .input::placeholder {
        color: var(--text);
        opacity: 0.3;

        transition: 0.1s opacity ease;
    }
    .input:not(:focus)::placeholder {
        opacity: 0;
    }
    .textfield.noLabel .input:not(:focus)::placeholder {
        opacity: 0.3;
    }

    .input:disabled {
        color: var(--text);
        opacity: 0.3;
        cursor: not-allowed;
    }

    /* Label base */
    label {
        position: absolute;
        left: 0.75rem;
        top: 0.75rem;
        font-size: 1.1rem;
        color: var(--text);
        opacity: 0.8;
        transition: all 0.2s ease;
        pointer-events: none;
        z-index: 1;
    }

    /* Float label if focused or has content */
    .input:focus + label,
    .input:not(:placeholder-shown) + label {
        top: 0.25rem;
        font-size: 0.75rem;
        color: var(--secondary);
        font-weight: 500;
        opacity: 1;
    }

    /* Underline animation on focus */
    .underline {
        position: absolute;
        bottom: 0;
        left: 0;
        height: 1.2px;
        width: 100%;
        background-color: var(--secondary);
        transform: scaleX(0);
        transition: transform 0.2s ease;
        transform-origin: left;
        z-index: 2;
    }

    .input:focus ~ .underline {
        transform: scaleX(1);
    }

    .textfield.disabled label {
        color: var(--text);
        opacity: 0.35;
    }
    .textfield.disabled .underline {
        color: var(--text);
        opacity: 0.3;
    }

    .textfield:not(:has(.input:focus)):not(:has(.remove:hover)) .input:not(:disabled):hover {
        background-color: var(--hover);
    }

    .remove {
        position: absolute;
        top: 50%;
        right: 4px;
        transform: translateY(-50%);

        display: flex;
        align-items: center;
        z-index: 2;
    }
    .remove :global(button) {
        padding: 0.75rem;
    }
</style>
