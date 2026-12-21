<script lang="ts">
    import { onDestroy } from "svelte"
    import { getSelectedHeader, labelSelectedLines } from "../../converters/labelLines"
    import { groups } from "../../stores"
    import { translateText } from "../../utils/language"

    /** the textarea to label lines in */
    export let textarea: HTMLTextAreaElement | null = null

    const DEFAULT_ORDER = ["intro", "verse", "pre_chorus", "chorus", "bridge", "tag", "outro", "break"]

    $: options = Object.entries($groups)
        .map(([id, group]: [string, any]) => ({ id, name: group.default ? translateText("groups." + group.name) : group.name || id, color: group.color || "" }))
        .filter((a) => a.name)
        .sort((a, b) => {
            const ia = DEFAULT_ORDER.indexOf(a.id)
            const ib = DEFAULT_ORDER.indexOf(b.id)
            if (ia < 0 && ib < 0) return a.name.localeCompare(b.name)
            if (ia < 0) return 1
            if (ib < 0) return -1
            return ia - ib
        })

    let visible = false
    let x = 0
    let y = 0
    let currentHeader = ""
    let popupEl: HTMLDivElement

    // EVENTS

    let listening: HTMLTextAreaElement | null = null
    $: listen(textarea)
    function listen(elem: HTMLTextAreaElement | null) {
        if (listening === elem) return
        unlisten()
        listening = elem
        if (!elem) return

        elem.addEventListener("mouseup", update)
        elem.addEventListener("keyup", update)
        elem.addEventListener("select", update)
        elem.addEventListener("input", hide)
        elem.addEventListener("scroll", update)
        elem.addEventListener("blur", hide)
        elem.addEventListener("keydown", keydown)
    }
    function unlisten() {
        if (!listening) return
        listening.removeEventListener("mouseup", update)
        listening.removeEventListener("keyup", update)
        listening.removeEventListener("select", update)
        listening.removeEventListener("input", hide)
        listening.removeEventListener("scroll", update)
        listening.removeEventListener("blur", hide)
        listening.removeEventListener("keydown", keydown)
        listening = null
    }
    onDestroy(unlisten)

    function hide() {
        visible = false
    }

    function keydown(e: KeyboardEvent) {
        if (e.key === "Escape" && visible) {
            e.stopPropagation()
            hide()
        }
    }

    // wait for the selection to be updated
    function update() {
        requestAnimationFrame(() => {
            const elem = textarea
            if (!elem || elem.disabled || document.activeElement !== elem) return hide()

            const start = elem.selectionStart
            const end = elem.selectionEnd
            const selected = elem.value.slice(start, end)
            if (start === end || !selected.trim()) return hide()

            currentHeader = getSelectedHeader(elem.value, start, end)
            position(elem, start)
            visible = true
        })
    }

    // POSITION

    function position(elem: HTMLTextAreaElement, start: number) {
        const rect = elem.getBoundingClientRect()
        const caretTop = getCaretTop(elem, start) - elem.scrollTop

        const width = popupEl?.offsetWidth || 140
        const height = popupEl?.offsetHeight || 300

        // by the side of the text box, or inside its right edge if there is no room
        x = rect.right + 8
        if (x + width > window.innerWidth - 8) x = rect.right - width - 20

        y = rect.top + Math.max(0, caretTop)
        y = Math.min(y, rect.bottom - 20, window.innerHeight - height - 8)
        y = Math.max(8, y)
    }

    // copy the text box into a hidden element to find where a character is displayed
    function getCaretTop(elem: HTMLTextAreaElement, index: number) {
        const style = window.getComputedStyle(elem)
        const mirror = document.createElement("div")
        const properties = ["boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "textTransform", "wordSpacing", "wordBreak", "overflowWrap", "tabSize"]
        properties.forEach((key) => (mirror.style[key] = style[key]))
        mirror.style.position = "absolute"
        mirror.style.visibility = "hidden"
        mirror.style.whiteSpace = "pre-wrap"
        mirror.style.top = "0"
        mirror.style.left = "-9999px"
        // scrollbar
        mirror.style.width = elem.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth) + "px"

        mirror.textContent = elem.value.slice(0, index)
        const marker = document.createElement("span")
        marker.textContent = "\u200b"
        mirror.appendChild(marker)

        document.body.appendChild(mirror)
        const top = marker.offsetTop
        mirror.remove()
        return top
    }

    // LABEL

    function label(name: string) {
        const elem = textarea
        if (!elem) return

        const result = labelSelectedLines(elem.value, elem.selectionStart, elem.selectionEnd, name ? `[${name}]` : "")
        hide()
        if (!result) return

        elem.focus()
        elem.setSelectionRange(result.from, result.to)
        // keeps the native undo history
        const inserted = document.execCommand("insertText", false, result.insert)
        if (!inserted || elem.value !== result.text) {
            elem.value = result.text
            elem.dispatchEvent(new Event("input", { bubbles: true }))
        }
        elem.setSelectionRange(result.cursor, result.cursor)
    }

    function portal(node: HTMLElement) {
        document.body.appendChild(node)
        return { destroy: () => node.remove() }
    }
</script>

<div class="labels" class:visible bind:this={popupEl} use:portal style="left: {x}px;top: {y}px;" on:mousedown|preventDefault>
    <p>{translateText("create_show.label_lines")}</p>
    {#each options as option}
        {@const active = currentHeader.toLowerCase() === `[${option.name}]`.toLowerCase()}
        <button class:active on:click={() => label(option.name)} style="--color: {option.color || 'var(--secondary)'};">
            <span class="dot" />
            {option.name}
        </button>
    {/each}
    {#if currentHeader}
        <button class="remove" on:click={() => label("")}>{translateText("create_show.remove_label")}</button>
    {/if}
</div>

<style>
    .labels {
        position: fixed;
        z-index: 5000;
        display: flex;
        flex-direction: column;
        visibility: hidden;
        pointer-events: none;
        min-width: 130px;
        max-height: calc(100vh - 16px);
        overflow-y: auto;
        padding: 4px;

        background-color: var(--primary-darker);
        border: 1px solid var(--primary-lighter);
        border-radius: 6px;
        box-shadow: 0 4px 14px rgb(0 0 0 / 0.4);
        font-size: 0.9em;
    }
    .labels.visible {
        visibility: visible;
        pointer-events: auto;
    }

    p {
        padding: 2px 8px 4px;
        font-size: 0.8em;
        opacity: 0.6;
    }

    button {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 5px 8px;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--text);
        font-family: inherit;
        font-size: inherit;
        text-align: start;
        cursor: pointer;
    }
    button:hover {
        background-color: var(--hover);
    }
    button.active {
        background-color: var(--primary-lighter);
    }

    .dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        flex-shrink: 0;
        background-color: var(--color);
    }

    button.remove {
        margin-top: 4px;
        border-top: 1px solid var(--primary-lighter);
        border-radius: 0 0 4px 4px;
        opacity: 0.7;
    }
</style>
