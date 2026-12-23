// Picks readable text colors for a background. Kept free of store imports so it can be unit tested.

export type RGB = { r: number; g: number; b: number }

export const WHITE = "#FFFFFF"
export const BLACK = "#000000"
// WCAG AA for normal text, slide text is large, but backgrounds are not one flat color
export const MIN_CONTRAST = 4.5

export function parseColor(value: string): RGB | null {
    value = (value || "").trim()

    const hex = value.match(/^#([\da-f]{3}|[\da-f]{6})([\da-f]{2})?$/i)?.[1]
    if (hex) {
        const full = hex.length === 3 ? [...hex].map((a) => a + a).join("") : hex
        return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16) }
    }

    // rgb(1, 2, 3) / rgba(1, 2, 3, 0.5) / rgb(1 2 3 / 0.5)
    const rgb = value.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i)
    if (rgb) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) }

    return null
}

/** the transparency of a color value (1 if it has none) */
export function getAlpha(value: string) {
    const hexAlpha = value.trim().match(/^#[\da-f]{6}([\da-f]{2})$/i)?.[1]
    if (hexAlpha) return Math.round((parseInt(hexAlpha, 16) / 255) * 100) / 100

    const alpha = value.match(/^rgba?\([^)]*?(?:,|\/)\s*([\d.]+)(%?)\s*\)$/i)
    if (alpha && (value.includes("/") || value.split(",").length === 4)) return alpha[2] ? Number(alpha[1]) / 100 : Number(alpha[1])
    return 1
}

const toHexPart = (value: number) =>
    Math.round(Math.max(0, Math.min(255, value)))
        .toString(16)
        .padStart(2, "0")
export const toHex = ({ r, g, b }: RGB) => `#${toHexPart(r)}${toHexPart(g)}${toHexPart(b)}`.toUpperCase()

function channel(value: number) {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}
export const luminance = ({ r, g, b }: RGB) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

export function contrastRatio(a: RGB, b: RGB) {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (light + 0.05) / (dark + 0.05)
}

export const isDark = (color: RGB) => contrastRatio(color, parseColor(WHITE)!) >= contrastRatio(color, parseColor(BLACK)!)

// HSL (h: 0-360, s & l: 0-1)

export function rgbToHsl({ r, g, b }: RGB) {
    r /= 255
    g /= 255
    b /= 255
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const l = (max + min) / 2
    if (max === min) return { h: 0, s: 0, l }

    const d = max - min
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    return { h: h * 60, s, l }
}

export function hslToRgb({ h, s, l }: { h: number; s: number; l: number }): RGB {
    h = (((h % 360) + 360) % 360) / 360
    if (!s) return { r: l * 255, g: l * 255, b: l * 255 }

    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    const hue = (t: number) => {
        if (t < 0) t += 1
        if (t > 1) t -= 1
        if (t < 1 / 6) return p + (q - p) * 6 * t
        if (t < 1 / 2) return q
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
        return p
    }
    return { r: hue(h + 1 / 3) * 255, g: hue(h) * 255, b: hue(h - 1 / 3) * 255 }
}

// BACKGROUND

/** average color of picture pixels (RGBA), "brightness" is the CSS filter value used on the picture */
export function getAverageColor(pixels: ArrayLike<number>, brightness = 1): RGB | null {
    let r = 0
    let g = 0
    let b = 0
    let count = 0
    for (let i = 0; i + 3 < pixels.length; i += 4) {
        const alpha = pixels[i + 3] / 255
        if (!alpha) continue
        r += pixels[i] * alpha
        g += pixels[i + 1] * alpha
        b += pixels[i + 2] * alpha
        count += alpha
    }
    if (!count) return null
    return { r: Math.min(255, (r / count) * brightness), g: Math.min(255, (g / count) * brightness), b: Math.min(255, (b / count) * brightness) }
}

/** the "brightness(0.7)" part of a CSS filter */
export function getFilterBrightness(filter = "") {
    const value = filter.match(/brightness\(\s*([\d.]+)(%?)\s*\)/)
    if (!value) return 1
    return value[2] ? Number(value[1]) / 100 : Number(value[1])
}

// TEXT COLOR

/** black or white, whichever is easiest to read */
export function getAutoTextColor(background: RGB | null) {
    if (!background) return WHITE
    return isDark(background) ? WHITE : BLACK
}

// colorful options that often work well, only the readable ones are suggested
const COLORFUL = ["#FFF4D6", "#FFD166", "#F4E04D", "#BDE0FE", "#B9F3C9", "#FFC8DD", "#5C3A16", "#1D3557", "#14452F", "#7A1E1E", "#4A2370"]

/**
 * readable text colors for a background: white & black first (if readable), then colors matching the background, then other colorful options
 * the background is the average color, so a bit more contrast than needed is good
 */
export function getTextColorSuggestions(background: RGB | null, max = 8) {
    const bg = background || parseColor(BLACK)!
    const { h, s } = rgbToHsl(bg)
    const dark = isDark(bg)

    // the same hue as the background (like chalk on a board), and the opposite hue
    const tinted = toHex(hslToRgb({ h, s: Math.min(0.7, Math.max(0.35, s)), l: dark ? 0.86 : 0.2 }))
    const opposite = toHex(hslToRgb({ h: h + 180, s: 0.75, l: dark ? 0.78 : 0.25 }))

    const candidates = [WHITE, BLACK, ...(s > 0.08 ? [tinted, opposite] : []), ...COLORFUL]
    const unique = [...new Set(candidates)]

    return unique
        .map((color) => ({ color, contrast: Math.round(contrastRatio(parseColor(color)!, bg) * 10) / 10 }))
        .filter((a) => a.contrast >= MIN_CONTRAST)
        .slice(0, max)
}

/** "auto" or a color value */
export function resolveTextColor(choice: string | undefined, background: RGB | null) {
    if (!choice || choice === "auto") return getAutoTextColor(background)
    return parseColor(choice) ? choice : getAutoTextColor(background)
}

// STYLES

/** a translucent box behind light text is dark, and light behind dark text */
export function getBoxColor(textColor: string) {
    const color = parseColor(textColor)
    const light = color ? !isDark(color) : true
    return light ? "rgb(0 0 0 / 0.35)" : "rgb(255 255 255 / 0.45)"
}

/** set the text color, keeping the transparency the old color had (used for less important text) */
export function setStyleColor(style: string, textColor: string, minimumTransparency = 0) {
    const rgb = parseColor(textColor)
    if (!rgb) return style

    // the last one is used
    const oldColor = [...style.matchAll(/(?:^|;)\s*color:\s*([^;]+)/gi)].at(-1)?.[1] || ""
    const alpha = Math.min(oldColor ? getAlpha(oldColor) : 1, 1 - minimumTransparency)
    const value = alpha < 1 ? `rgb(${Math.round(rgb.r)} ${Math.round(rgb.g)} ${Math.round(rgb.b)} / ${alpha})` : toHex(rgb)

    // a dark shadow behind dark text makes it blurry
    const removeShadow = isDark(rgb)
    const declarations = style
        .split(";")
        .map((a) => a.trim())
        .filter((a) => a && !/^color\s*:/i.test(a) && !(removeShadow && /^text-shadow\s*:/i.test(a)))
    if (removeShadow) declarations.push("text-shadow: none")
    declarations.push(`color: ${value}`)
    return declarations.join(";") + ";"
}

/** change the "background-color" of a text box to fit the text color (only if it already has a translucent one) */
export function setStyleBoxColor(style: string, textColor: string) {
    const current = style.match(/(?:^|;)\s*background-color:\s*([^;]+)/i)?.[1]
    if (!current || getAlpha(current) >= 1) return style
    return style.replace(/((?:^|;)\s*background-color:\s*)[^;]+/i, `$1${getBoxColor(textColor)}`)
}
