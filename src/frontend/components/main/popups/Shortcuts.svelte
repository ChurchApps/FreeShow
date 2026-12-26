<script lang="ts">
    import { onMount } from "svelte"
    import { activePopup, os } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { save } from "../../../utils/save"
    import { eventToKeybind, formatKeybind, formatKeybindHint, getDefaultKeybind, getKeybind, getKeybindConflicts, keybindLayout, setCustomKeybinds } from "../../../utils/shortcuts"
    import HRule from "../../input/HRule.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"

    type KeybindEntry = { id: string; hint?: string; hideOnDarwin?: boolean; fixed?: boolean }

    const keybindEntries = keybindLayout.filter((item): item is KeybindEntry => "id" in item)
    const editableKeybinds = keybindEntries.filter((entry) => !entry.fixed)

    function getInitialBindings() {
        const initial: Record<string, string> = {}
        keybindEntries.forEach(({ id }) => {
            initial[id] = getKeybind(id)
        })
        return initial
    }

    let bindings = getInitialBindings()
    let recording: string | null = null
    let suppressKeys = false
    const pressedKeys = new Set<string>()
    $: conflicts = getKeybindConflicts(bindings)
    $: saveDisabled = recording !== null || conflicts.size > 0

    function startRecording(id: string, e: MouseEvent) {
        ;(e.currentTarget as HTMLElement)?.blur()
        recording = id
    }

    function getKeyId(e: KeyboardEvent) {
        return e.code || e.key
    }

    function keyCapture(e: KeyboardEvent, down: boolean) {
        if (!recording && !suppressKeys) return

        const keyId = getKeyId(e)
        if (down) pressedKeys.add(keyId)
        else pressedKeys.delete(keyId)

        e.preventDefault()
        e.stopImmediatePropagation()
        if (!down) {
            if (!pressedKeys.size) suppressKeys = false
            return
        }
        if (!recording || e.repeat) return

        const binding = eventToKeybind(e)
        if (!binding) return

        bindings = { ...bindings, [recording]: binding }
        recording = null
        suppressKeys = true
        ;(document.activeElement as HTMLElement)?.blur()
    }

    function keydownCapture(e: KeyboardEvent) {
        keyCapture(e, true)
    }

    function keyupCapture(e: KeyboardEvent) {
        keyCapture(e, false)
    }

    function clearPressedKeys() {
        pressedKeys.clear()
        suppressKeys = false
    }

    onMount(() => {
        window.addEventListener("keydown", keydownCapture, true)
        window.addEventListener("keyup", keyupCapture, true)
        window.addEventListener("blur", clearPressedKeys)
        return () => {
            window.removeEventListener("keydown", keydownCapture, true)
            window.removeEventListener("keyup", keyupCapture, true)
            window.removeEventListener("blur", clearPressedKeys)
        }
    })

    function resetAll() {
        const defaults: Record<string, string> = {}
        keybindEntries.forEach(({ id }) => {
            defaults[id] = getDefaultKeybind(id)
        })
        bindings = defaults
        recording = null
        clearPressedKeys()
    }

    function saveKeybinds() {
        if (saveDisabled) return

        const custom: Record<string, string> = {}
        editableKeybinds.forEach(({ id }) => {
            const binding = bindings[id]
            if (binding && binding !== getDefaultKeybind(id)) custom[id] = binding
        })

        setCustomKeybinds(custom)
        recording = null
        save()
        activePopup.set(null)
    }
</script>

<main>
    {#each keybindLayout as item}
        {#if "separator" in item}
            <HRule title={item.separator.includes(".") ? translateText(item.separator) : ""} />
        {:else if !("hideOnDarwin" in item && item.hideOnDarwin && $os.platform === "darwin")}
            {@const id = item.id}
            {@const hint = "hint" in item ? item.hint : undefined}
            {@const fixed = "fixed" in item && item.fixed}
            <div class:conflict={conflicts.has(id)}>
                <p>{translateText(id)}</p>
                {#if fixed}
                    <span class="shortcut fixed" class:conflict={conflicts.has(id)} title={conflicts.has(id) ? translateText("actions.keybind_conflict") : ""}>
                        {hint ? formatKeybindHint(hint, $os.platform) : formatKeybind(bindings[id], $os.platform)}
                    </span>
                {:else}
                    <button type="button" class="shortcut" class:recording={recording === id} class:conflict={conflicts.has(id)} title={conflicts.has(id) ? translateText("actions.keybind_conflict") : translateText("actions.keybind_record")} aria-label="{translateText(id)}: {translateText(conflicts.has(id) ? 'actions.keybind_conflict' : 'actions.keybind_record')}" on:click={(e) => startRecording(id, e)}>
                        {#if recording === id}
                            {translateText("actions.keybind_record")}
                        {:else if hint && !bindings[id]}
                            {formatKeybindHint(hint, $os.platform)}
                        {:else}
                            {formatKeybind(bindings[id], $os.platform)}
                        {/if}
                    </button>
                {/if}
            </div>
        {/if}
    {/each}

    <footer>
        {#if conflicts.size}
            <p class="conflict-warning">{translateText("actions.keybind_conflict")}</p>
        {/if}
        <div class="buttons">
            <MaterialButton variant="outlined" on:click={resetAll}>{translateText("actions.keybind_reset_all")}</MaterialButton>
            <MaterialButton variant="contained" disabled={saveDisabled} on:click={saveKeybinds}>{translateText("actions.save")}</MaterialButton>
        </div>
    </footer>
</main>

<style>
    main {
        display: flex;
        flex-direction: column;
        gap: 5px;
    }

    main > div {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        padding-inline-start: 10px;
    }
    main > div:nth-child(odd) {
        background-color: rgb(0 0 20 / 0.08);
    }

    .shortcut {
        background-color: var(--primary-darker);
        border: 2px solid var(--primary-lighter);
        border-radius: 3px;
        color: var(--text);
        font-family: inherit;

        font-size: 0.9em;
        text-align: center;
        text-transform: uppercase;

        padding: 4px 10px;
        min-width: 160px;

        cursor: pointer;
        transition:
            border-color 0.15s,
            background-color 0.15s,
            color 0.15s;
    }
    button.shortcut:hover {
        border-color: var(--secondary);
    }
    .shortcut:focus-visible {
        outline: 2px solid var(--secondary);
        outline-offset: 2px;
    }
    .shortcut.recording {
        border-color: var(--secondary);
        color: var(--secondary);
        text-transform: none;
    }

    .shortcut.fixed {
        cursor: default;
    }

    main > div.conflict {
        background-color: rgb(255 0 100 / 0.18);
    }
    .shortcut.conflict {
        border-color: #ff4d6d;
        background-color: rgb(255 0 80 / 0.2);
        color: #ff91a6;
    }

    footer {
        display: flex;
        flex-direction: column;
        gap: 10px;
        margin-top: 15px;
    }
    .buttons {
        display: flex;
        justify-content: flex-end;
        gap: 10px;
    }
    .conflict-warning {
        margin: 0;
        color: #ff91a6;
        font-size: 0.85em;
    }
</style>
