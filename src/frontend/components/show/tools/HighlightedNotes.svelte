<script lang="ts">
    import { createEventDispatcher, onDestroy, onMount } from "svelte"
    import { translateText } from "../../../utils/language"
    import { groups } from "../../../stores"
    import { getGlobalGroup } from "../../helpers/show"

    export let value: string
    export let placeholder = ""
    export let disabled = false
    export let lines = 4
    export let autofocus = false

    const dispatch = createEventDispatcher()
    let timeout: NodeJS.Timeout | null = null
    let backdropEl: HTMLDivElement | undefined
    let scrollEl: HTMLDivElement | undefined
    let textareaEl: HTMLTextAreaElement | undefined
    let resizeObserver: ResizeObserver | null = null
    let syncFrame = 0
    let lastScrollbarWidth = -1
    let lastScrollbarHeight = -1
    let lastScrollLeft = -1
    let lastScrollTop = -1
    let lastSyncedValue: string | undefined
    let lastSyncedStyle: string | undefined

    function syncScrollbarGutter() {
        const bd = backdropEl
        const ta = textareaEl
        if (!bd || !ta) return
        const scrollbarWidth = Math.max(0, ta.offsetWidth - ta.clientWidth)
        const scrollbarHeight = Math.max(0, ta.offsetHeight - ta.clientHeight)
        if (scrollbarWidth !== lastScrollbarWidth) {
            lastScrollbarWidth = scrollbarWidth
            bd.style.setProperty("inset-inline-end", `${scrollbarWidth}px`)
        }
        if (scrollbarHeight !== lastScrollbarHeight) {
            lastScrollbarHeight = scrollbarHeight
            bd.style.setProperty("bottom", `${scrollbarHeight}px`)
        }
    }

    function syncScroll() {
        const sc = scrollEl
        const ta = textareaEl
        if (!sc || !ta) return
        const scrollLeft = ta.scrollLeft
        const scrollTop = ta.scrollTop
        if (scrollLeft !== lastScrollLeft || scrollTop !== lastScrollTop) {
            lastScrollLeft = scrollLeft
            lastScrollTop = scrollTop
            sc.style.setProperty("transform", `translate3d(${-scrollLeft}px, ${-scrollTop}px, 0)`)
        }
    }

    function syncLayout() {
        syncScrollbarGutter()
        syncScroll()
    }

    function scheduleSyncLayout() {
        if (syncFrame) return
        syncFrame = requestAnimationFrame(() => {
            syncFrame = 0
            syncLayout()
        })
    }

    onMount(() => {
        syncLayout()
        scheduleSyncLayout()

        if (typeof ResizeObserver !== "undefined" && textareaEl) {
            resizeObserver = new ResizeObserver(scheduleSyncLayout)
            resizeObserver.observe(textareaEl)
        }
    })

    onDestroy(() => {
        if (timeout) clearTimeout(timeout)
        if (syncFrame) cancelAnimationFrame(syncFrame)
        resizeObserver?.disconnect()
        resizeObserver = null
    })

    function input() {
        syncScroll()
        scheduleSyncLayout()
        if (timeout) return
        timeout = setTimeout(() => {
            dispatch("edit", value)
            timeout = null
        }, 100)
    }

    function change() {
        syncLayout()
        setTimeout(() => dispatch("change", value))
    }

    $: highlightedText = getHighlighted(value, $groups)
    $: if (textareaEl && (value !== lastSyncedValue || $$props.style !== lastSyncedStyle)) {
        lastSyncedValue = value
        lastSyncedStyle = $$props.style
        scheduleSyncLayout()
    }

    function getHighlighted(val: string, currentGroups: any) {
        if (!val) return ""
        const normalized = val.replace(/\r\n?/g, "\n")
        let escaped = normalized.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

        // Highlight brackets [] and curly braces {} with faded brackets and colored inner text
        escaped = escaped.replace(/(\[)([^\[\]\n]*)(\])|(\{)([^\{\}\n]*)(\})/g, (_match, openSq, innerSq, closeSq, openCurly, innerCurly, closeCurly) => {
            const openSymbol = openSq || openCurly
            const innerText = openSq ? innerSq : innerCurly
            const closeSymbol = closeSq || closeCurly
            const decodedInner = innerText.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
            const groupId = getGlobalGroup(decodedInner)
            const color = groupId && currentGroups[groupId]?.color
            if (color) {
                return `<span class="bracket-symbol">${openSymbol}</span><span class="bracket-content" style="color: ${color} !important;">${innerText}</span><span class="bracket-symbol">${closeSymbol}</span>`
            }
            return `<span class="bracket-symbol">${openSymbol}</span><span class="bracket-content">${innerText}</span><span class="bracket-symbol">${closeSymbol}</span>`
        })

        if (normalized.endsWith("\n")) {
            escaped += "\u200b"
        }
        return escaped
    }
</script>

<div class="paper" class:disabled>
    <textarea bind:this={textareaEl} placeholder={placeholder || translateText("empty.text...")} class="edit {$$props.class}" rows={lines} style={$$props.style || ""} bind:value on:input={input} on:change={change} on:paste={scheduleSyncLayout} on:keydown on:keyup={syncScroll} on:click={syncScroll} on:mouseup={syncScroll} on:select={syncScroll} on:scroll={syncLayout} {disabled} {autofocus} />
    <div class="backdrop" bind:this={backdropEl} aria-hidden="true">
        <div class="highlight-scroll" bind:this={scrollEl}>
            <div class="highlight-overlay" style={$$props.style || ""}>{@html highlightedText}</div>
        </div>
    </div>
</div>

<style>
    .paper {
        display: flex;
        flex: 1;
        height: 100%;
        overflow: hidden;
        position: relative;
    }

    .paper.disabled .backdrop {
        opacity: 0.5;
    }

    .backdrop {
        position: absolute;
        top: 0;
        bottom: 0;
        inset-inline-start: 0;
        inset-inline-end: 0;
        pointer-events: none;
        overflow: hidden;
        z-index: 2;
    }

    .highlight-scroll {
        width: 100%;
        min-height: 100%;
        will-change: transform;
    }

    .highlight-overlay,
    .edit {
        font-family: inherit;
        font-size: inherit;
        font-weight: normal;
        font-style: normal;
        font-stretch: normal;
        font-kerning: none;
        font-variant-ligatures: none;
        text-rendering: auto;
        line-height: 1.35;
        letter-spacing: normal;
        word-spacing: normal;
        text-align: start;
        text-indent: 0;
        text-transform: none;
        text-shadow: none;
        tab-size: 8;
        white-space: pre-wrap;
        overflow-wrap: break-word;
        word-wrap: break-word;
        word-break: normal;
        hyphens: none;
        padding: 10px;
        margin: 0;
        border: 0;
        box-sizing: border-box;
    }

    .highlight-overlay {
        min-height: 100%;
        width: 100%;
        color: inherit;
    }

    .edit {
        position: relative;
        z-index: 1;
        height: 100%;
        width: 100%;
        outline: none;
        color: transparent;
        -webkit-text-fill-color: transparent;
        caret-color: var(--text, white);
        background-color: transparent;
        resize: none;
        overflow-y: auto;
        overflow-x: hidden;
        scrollbar-gutter: stable;
        user-select: text;
    }

    .edit::selection {
        background-color: var(--secondary-opacity) !important;
        color: transparent;
        -webkit-text-fill-color: transparent;
    }

    :global(body.unfocused) .edit::selection {
        background-color: rgb(128 128 128 / 0.4) !important;
        color: transparent;
        -webkit-text-fill-color: transparent;
    }

    textarea::placeholder {
        color: var(--text, white);
        -webkit-text-fill-color: var(--text, white);
        opacity: 0.5;
    }

    textarea:disabled {
        opacity: 0.5;
    }

    .highlight-overlay :global(.bracket-symbol) {
        color: var(--text, white);
        opacity: 0.4;
    }

    .highlight-overlay :global(.bracket-content) {
        color: var(--secondary, #3a97f9) !important;
        font-weight: normal;
    }
</style>
