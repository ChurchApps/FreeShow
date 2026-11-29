// ----- FreeShow -----
// Theme values beyond color: the modern interface needs to know the scheme, the
// density and the radius, and it lets a theme override the semantic colors.
// One place applies them all so a theme reload is enough to update the layout.

import type { Themes } from "../../types/Settings"

export type ColorScheme = "dark" | "light"

const SCHEME_ATTRIBUTE = "data-scheme"
const DENSITY_ATTRIBUTE = "data-density"

const RADIUS_PROPERTIES = ["--ui-radius", "--ui-radius-sm", "--ui-radius-xs", "--ui-radius-lg"]
const COLOR_PROPERTIES: [string, keyof NonNullable<Themes["ui"]>][] = [
    ["--ui-selection", "selection"],
    ["--ui-live", "live"],
    ["--ui-standby", "standby"],
    ["--ui-danger", "danger"]
]

export function getThemeScheme(theme: Themes | undefined | null): ColorScheme {
    if (!theme) return "dark"

    const explicit = theme.ui?.scheme
    if (explicit === "light" || explicit === "dark") return explicit

    const rgb = parseColor(theme.colors?.primary || "")
    if (!rgb) return "dark"

    return relativeLuminance(rgb) > 0.5 ? "light" : "dark"
}

export function applyThemeScheme(theme: Themes | undefined | null) {
    document.documentElement.setAttribute(SCHEME_ATTRIBUTE, getThemeScheme(theme))
}

export function applyThemeUI(theme: Themes | undefined | null) {
    const root = document.documentElement
    const ui = theme?.ui

    root.setAttribute(DENSITY_ATTRIBUTE, ui?.density === "compact" ? "compact" : "comfortable")

    const radius = Number(ui?.radius)
    if (Number.isFinite(radius) && radius > 0) {
        root.style.setProperty("--ui-radius", `${radius}px`)
        root.style.setProperty("--ui-radius-sm", `${Math.round(radius * 0.7)}px`)
        root.style.setProperty("--ui-radius-xs", `${Math.round(radius * 0.45)}px`)
        root.style.setProperty("--ui-radius-lg", `${Math.round(radius * 1.4)}px`)
    } else {
        RADIUS_PROPERTIES.forEach((property) => root.style.removeProperty(property))
    }

    COLOR_PROPERTIES.forEach(([property, key]) => {
        const value = ui?.[key]
        if (typeof value === "string" && value) root.style.setProperty(property, value)
        else root.style.removeProperty(property)
    })
}

function parseColor(value: string): [number, number, number] | null {
    const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
    if (hex) {
        const digits = hex[1]
        if (digits.length === 3) {
            return [parseInt(digits[0] + digits[0], 16), parseInt(digits[1] + digits[1], 16), parseInt(digits[2] + digits[2], 16)]
        }
        return [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)]
    }

    const rgb = value.trim().match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i)
    if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]

    return null
}

function relativeLuminance([r, g, b]: [number, number, number]) {
    const channel = (value: number) => {
        const v = value / 255
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    }

    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}
