// Estimates how much space text takes on a slide. Kept free of store imports so it can be unit tested.
// Widths are counted in "half width" units: a Latin letter is about half as wide as its font size, while
// Chinese, Japanese & Korean characters (and their punctuation) are about as wide as the font size.

const WIDE_CHAR = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/
const SPACE = /\s/

export const charWidth = (char: string) => (WIDE_CHAR.test(char) ? 2 : 1)
export const textWidth = (text: string) => Array.from(text).reduce((sum, char) => sum + charWidth(char), 0)

/** words are kept together, but wide characters can break anywhere (like in a browser) */
export function getBreakableParts(text: string) {
    const parts: string[] = []
    let word = ""
    for (const char of Array.from(text)) {
        if (SPACE.test(char)) {
            if (word) parts.push(word)
            word = ""
        } else if (WIDE_CHAR.test(char)) {
            if (word) parts.push(word)
            parts.push(char)
            word = ""
        } else word += char
    }
    if (word) parts.push(word)
    return parts
}

/**
 * continue wrapping text from the current position of a line
 * returns how many new lines were started, and how much of the last line is used
 */
export function wrapText(text: string, lineWidth: number, startWidth = 0) {
    let newLines = 0
    let width = startWidth
    let previousWide = false

    for (const part of getBreakableParts(text)) {
        const isWide = WIDE_CHAR.test(part)
        const partWidth = textWidth(part)
        // no space between wide characters, or between a word and a wide character
        const gap = width > 0 && !isWide && !previousWide ? 1 : 0

        if (width === 0) {
            width = partWidth
        } else if (width + gap + partWidth <= lineWidth) {
            width += gap + partWidth
        } else {
            newLines++
            width = partWidth
        }
        // a word longer than a line breaks over multiple lines
        while (width > lineWidth) {
            newLines++
            width -= lineWidth
        }
        previousWide = isWide
    }

    return { newLines, width }
}
