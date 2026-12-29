<script lang="ts">
    import { createEventDispatcher, onMount, untrack } from "svelte"
    import { activeEdit, activePage, activeProject, activeRename, dictionary, projectView } from "../../stores"
    import { translateText } from "../../utils/language"
    import { listenToWindow } from "../../utils/sharedEvents"

    interface Props {
        value?: string
        style?: string
        id: string
        allowEmpty?: boolean
        allowEdit?: boolean
        edit?: boolean | string
    }
    let { value = "", style = "", id, allowEmpty = true, allowEdit = true, edit = $bindable(false) }: Props = $props()

    let nameElem: HTMLParagraphElement | undefined = $state()
    let inputElem: HTMLInputElement | undefined = $state()
    let prevVal = $state("")
    const name = $derived(edit ? value.replaceAll("  ", " ") : value.trim() || prevVal)
    const click = (e: any) => {
        if (e.target === nameElem) {
            //  || e.target.closest(".contextMenu")
            activeRename.set(id)
            prevVal = name
            setTimeout(() => inputElem?.focus(), 10)
        } else if (e.target !== inputElem) {
            cancelEdit()
        }
    }

    let initiallyEmpty = false
    let previousId = ""
    $effect.pre(() => {
        if (id && id !== previousId) {
            previousId = id
            initiallyEmpty = !untrack(() => name)
        }

        if ($activeRename === id) {
            edit = id
            setTimeout(() => inputElem?.focus(), 10)
        } else if ($activeRename === null) edit = false
    })

    const HOLD_TIME = 700

    let timeout: NodeJS.Timeout | null = null
    function mousedown(e: any) {
        if (e.target === nameElem && allowEdit) {
            timeout = setTimeout(() => {
                click(e)
            }, HOLD_TIME)

            return
        }

        if (e.target.closest("input") || e.target.closest(".edit") || e.target.closest(".contextMenu")) return

        cancelEdit()
    }

    function stopTimeout() {
        if (timeout) clearTimeout(timeout)
    }

    function keydown(e) {
        if (e.key === "Enter" || e.key === "Tab") {
            if ($activeRename?.includes("project_") && $activeProject === $activeRename.slice($activeRename.indexOf("_") + 1)) {
                setTimeout(() => projectView.set(false), 20)
            }

            cancelEdit()
            return
        }
    }

    const dispatch = createEventDispatcher()
    function change(e: any) {
        let value = (e.target?.value || "").trim()
        if (allowEmpty || value.length) dispatch("edit", { value, id })

        if (!initiallyEmpty || id.includes("category")) return

        let objectId = id.slice(id.indexOf("_") + 1)
        // open editor if no name (probably just created)
        if (id.includes("template") || id.includes("overlay") || id.includes("effect") || id.startsWith("scene")) {
            let type: any = id.slice(0, id.indexOf("_"))
            activeEdit.set({ type, id: objectId, items: [] })
            activePage.set("edit")
        }
    }

    const editingActive = $derived(edit === id && allowEdit)
    function cancelEdit() {
        if (!edit && $activeRename === null) return

        // check if active rename actually exists anywhere
        const renameIsActive = !!document.querySelector(".edit.nocontext._rename.name")
        // can only be canceled by itself or any rename elem if it's not actually active
        if (renameIsActive && !editingActive) return

        edit = false
        activeRename.set(null)
    }

    function selectText(elem: HTMLInputElement) {
        setTimeout(() => elem.select(), 10)
    }

    onMount(() => listenToWindow({ mousedown, mouseup: stopTimeout, dragstart: stopTimeout, keydown }))
</script>

{#if editingActive}
    <input
        bind:this={inputElem}
        use:selectText
        value={name}
        on:change={change}
        on:keydown={(e) => {
            // stop space from triggering other keydown events
            if (e.key === " ") e.stopPropagation()
        }}
        class="edit nocontext _rename name"
    />
{:else}
    <p {id} {style} bind:this={nameElem} class="_rename" class:unnamed={!name.length}>
        {name.length ? name : translateText("main.unnamed", $dictionary)}
    </p>
{/if}

<style>
    p.unnamed {
        opacity: 0.5;
        font-style: italic;
    }

    p {
        margin: 5px;
        width: 100%;
        text-align: start;
        /* cursor: text; */
    }
    input {
        padding: 5px;
        font-weight: inherit;
        font-size: inherit;
        background-color: var(--hover);
        color: inherit;
        border: none;
        width: 100%;
        min-width: 80px;
    }
</style>
