import type { Item } from "../../../../types/Show"
import { getStyles } from "../../helpers/style"

export const tokens = ["{slide_text-1}", "{slide_text}", "{slide_text+1}"]

export function inspectSlots(items: Item[], readText: (item: Item) => string) {
    const values = items.map(readText)
    const indices = tokens.map((token) => values.findIndex((value) => value.trim() === token))
    const reserved = values.map((value) => tokens.some((token) => value.includes(token)))
    return { indices, reserved, valid: indices.every((index) => index >= 0 && (items[index].type || "text") === "text" && items[index].lines?.length === 1) && reserved.filter(Boolean).length === tokens.length }
}

export function starterBoxes({ width, height } = { width: 1920, height: 1080 }): Item[] {
    return tokens.map((value, i) => ({
        type: "text",
        style: `top: ${Math.round(height * (i * 0.3 + 0.07))}px;left: ${Math.round(width * 0.05)}px;width: ${Math.round(width * 0.9)}px;height: ${Math.round(height * 0.26)}px;opacity: ${i === 1 ? 1 : 0.45};`,
        align: "",
        textFit: "shrinkToFit",
        lines: [{ align: "", text: [{ value, style: `font-size: ${Math.round(height * (i === 1 ? 0.085 : 0.062))}px;line-height: 1.3em;` }] }]
    }))
}

type LyricPart = { source: Item; text: string }

// Imported bilingual slides use two vertically ordered text boxes. Only infer
// a pair when both placement and typography agree, without reading notes.
function bilingualPair(parts: LyricPart[]) {
    if (parts.length !== 2) return null
    const [upper, lower] = parts
        .map(({ source, text }) => {
            const run = source.lines?.flatMap((line) => line.text).find((run) => run?.value.trim())
            const styles = getStyles(run?.style)
            return { text, top: getStyles(source.style).top, size: styles["font-size"], weight: styles["font-weight"] }
        })
        .sort((a, b) => parseFloat(a.top) - parseFloat(b.top))
    if (![upper.top, lower.top, upper.size, lower.size].every((value) => value?.endsWith("px"))) return null
    if (!(parseFloat(upper.top) < parseFloat(lower.top)) || upper.weight !== "bold" || lower.weight !== "normal") return null
    const ratio = parseFloat(lower.size) / parseFloat(upper.size)
    return ratio > 0 && ratio < 1 ? { upper, lower, ratio } : null
}

export function lyricBox(box: Item, parts: LyricPart[]): Item {
    const line = box.lines![0]
    const style = line.text.find((run) => run.value.trim())?.style || ""
    const linesFor = (text: string, runStyle: string) => text.split(/<br\s*\/?>/i).map((value) => ({ align: line.align, text: [{ style: runStyle, baseStyle: style, value }] }))
    const result = { ...box, autoFontSize: undefined }
    const pair = bilingualPair(parts)
    if (!pair) {
        const text = parts
            .map((part) => part.text)
            .reverse()
            .join("<br><br>")
        return { ...result, lines: linesFor(text, style) }
    }

    // Textbox sets --base-font-size after fitting. Scale both languages together
    // and let any explicit weight on the destination template take precedence.
    const original = `font-weight: ${pair.upper.weight};${style}`
    const translation = `font-weight: ${pair.lower.weight};${style};font-size: calc(var(--base-font-size) * ${pair.ratio}) !important;`
    return { ...result, lines: [...linesFor(pair.upper.text, original), ...linesFor(pair.lower.text, translation)] }
}

type Ref = { id: string; data?: { disabled?: boolean; end?: boolean; bindings?: string[] } }
export function carouselWindow(refs: Ref[], index: number, show: string, layout: string, bound: (bindings?: string[]) => boolean) {
    function lookup(step: number) {
        let i = index
        do {
            if (step && refs[step > 0 ? i : i - 1]?.data?.end) return null
            i += step
            const ref = refs[i]
            if (!ref) return null
            if (!ref.data?.disabled && bound(ref.data?.bindings)) return { id: ref.id, index: i, key: JSON.stringify([show, layout, i, ref.id]) }
        } while (step)
        return null
    }
    return [-1, 0, 1].map(lookup)
}

export interface Lyric {
    key: string
    index: number
    id: string
    slot: number
    layer: number
    sources: Item[]
    item: Item
}
export interface Carousel {
    scope: string
    index: number
    lyrics: Lyric[]
}

// Retire only nodes from the last target, never exits left over from an interruption.
export function motionWindow<T extends { key: string }>(previous: T[], next: T[]) {
    const keys = new Set(next.map((node) => node.key))
    return [...next, ...previous.filter((node) => !keys.has(node.key))]
}

export function travel(centers: Map<number, number>, slot: number, direction: number) {
    const center = centers.get(slot)
    if (center === undefined) return 0
    const ahead = centers.get(slot + direction)
    if (ahead !== undefined) return ahead - center
    const behind = centers.get(slot - direction)
    return behind === undefined ? 0 : center - behind
}
