<script lang="ts">
    import { uid } from "uid"
    import type { Selected } from "../../../types/Main"
    import { activePopup, localeDirection, selected, theme, themes } from "../../stores"
    import { triggerClickOnEnterSpace } from "../../utils/clickable"
    import { customIcons } from "../../values/customIcons"
    import icons from "../../values/icons"
    import { fadeColor, hexToHSL, hslToHex } from "./color"

    interface Props {
        id: string
        color?: string
        title?: string
        size?: number
        white?: boolean
        right?: boolean
        fill?: boolean
        custom?: boolean
        select?: boolean
        selectData?: Selected | null
        box?: number
        gradient?: boolean
        boxed?: boolean
        gradientColor?: string | null
        class?: string
        style?: string
        [key: string]: any
    }
    let { id, color = "", title = "", size = 1, white = false, right = false, fill = false, custom = false, select = false, selectData = null, box = 24, gradient = false, boxed = false, gradientColor = null, class: className, style = "" }: Props = $props()

    const width = $derived(size * (boxed ? 1.2 : 1) + "rem")
    const iconColor = $derived(boxed && !color ? "#ffffff" : color)
    const svgStyle = $derived(`${style || ""};${iconColor ? `color: ${iconColor};` : ""}${boxed ? `background-color: ${fadeColor(iconColor, 0.3)};` : ""}min-width: ${width};${boxed ? `min-height: ${width};` : ""}`)

    const iconsToBeFlipped = ["back"] // Add more icons that need to be flipped horizontally if needed
    const flip = $derived(iconsToBeFlipped.includes(id) && $localeDirection === "rtl")

    // one html string is a lot faster than separate blocks, as there can be hundreds of icons
    const content = $derived.by(() => {
        const icon = (custom || !icons[id] ? customIcons[id] : icons[id]) || icons.noIcon
        return white ? icon : getGradientIcon(icon)
    })

    let gradientId = ""
    function getGradientIcon(icon: string) {
        if (!gradientId) gradientId = `icon-gradient-${uid(5)}`

        const baseColor = gradientColor || (gradient ? "#e800f0" : $themes[$theme]?.colors?.secondary || "#f0008c")
        const hsl = hexToHSL(baseColor)

        // smaller change
        let colorStart = hslToHex(hsl.h, hsl.s, Math.min(hsl.l + 6, 100)) // lighter
        let colorEnd = hslToHex(hsl.h, hsl.s, Math.max(hsl.l - 6, 0)) // darker
        if (gradient) {
            colorStart = hslToHex(gradientColor ? hsl.h : 340, hsl.s, Math.min(hsl.l + 15, 100))
            colorEnd = hslToHex(gradientColor ? hsl.h : 270, hsl.s, Math.max(hsl.l - 30, 0))
        }

        const stops = `<stop offset="0%" stop-color="${colorStart}"></stop><stop offset="50%" stop-color="${baseColor}"></stop><stop offset="100%" stop-color="${colorEnd}"></stop>`
        return `<defs><linearGradient id="${gradientId}" x1="0%" y1="0%" x2="100%" y2="100%">${stops}</linearGradient></defs><g fill="url(#${gradientId})">${icon}</g>`
    }

    const click = () => {
        if (!select) return

        if (selectData && !$selected.data.includes(selectData.data[0])) selected.set(selectData)
        activePopup.set("icon")
    }
</script>

{#if select}
    <svg class={className} class:flip class:white class:right class:fill class:select class:boxed on:click={click} on:keydown={triggerClickOnEnterSpace} tabindex={0} role="button" style={svgStyle} {width} height={width} viewBox="0 0 {box} {box}" data-title={title}>
        {@html content}
    </svg>
{:else}
    <svg class={className} class:flip class:white class:right class:fill class:boxed style={svgStyle} {width} height={width} viewBox="0 0 {box} {box}" data-title={title}>
        {@html content}
    </svg>
{/if}

<style>
    svg {
        fill: var(--secondary);
    }

    svg.select {
        cursor: pointer;
    }

    svg.select:hover {
        background-color: var(--hover);
    }

    svg.white {
        /* fill: var(--secondary-text); */
        fill: currentColor;
    }

    svg.right {
        margin-inline-end: 0.5em;
    }

    svg.fill {
        width: 100%;
        height: 100%;
    }

    svg.flip {
        transform: scaleX(-1);
    }

    svg.boxed {
        padding: 0.2em;
        border-radius: 0.3em;
    }
</style>
