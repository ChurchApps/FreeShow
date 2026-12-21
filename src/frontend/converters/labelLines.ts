// LABEL LINES
// Put the selected lines of a lyrics text into their own section with a group header, e.g. "[Chorus]".

const isHeaderLine = (line: string) => /^\s*\[[^\]]+\]\s*$/.test(line)

/** the full lines covered by a selection */
export function getSelectedLines(text: string, start: number, end: number) {
    if (end < start) [start, end] = [end, start]
    // a selection ending at the start of a line does not include that line
    if (end > start && text[end - 1] === "\n") end--

    const from = text.lastIndexOf("\n", start - 1) + 1
    let to = text.indexOf("\n", end)
    if (to < 0) to = text.length

    return { from, to }
}

/** the header used for the selected lines (or the header just above them) */
export function getSelectedHeader(text: string, start: number, end: number) {
    const { from, to } = getSelectedLines(text, start, end)
    const lines = text.slice(from, to).split("\n")
    const first = lines.find((line) => line.trim())
    if (first && isHeaderLine(first)) return first.trim()

    const previousLine =
        text
            .slice(0, Math.max(0, from - 1))
            .split("\n")
            .pop() || ""
    if (from > 0 && isHeaderLine(previousLine)) return previousLine.trim()
    return ""
}

/**
 * returns the replacement for the selected lines, with an empty line around the new section.
 * header: e.g. "[Chorus]", or "" to remove the label
 */
export function labelSelectedLines(text: string, start: number, end: number, header: string) {
    let { from, to } = getSelectedLines(text, start, end)

    // replace the existing header just above
    const previousLine =
        text
            .slice(0, Math.max(0, from - 1))
            .split("\n")
            .pop() || ""
    if (from > 0 && isHeaderLine(previousLine)) from -= previousLine.length + 1

    // other headers in the selection are replaced as well
    const lines = text
        .slice(from, to)
        .split("\n")
        .filter((line) => !isHeaderLine(line))
    while (lines.length && !lines[0].trim()) lines.shift()
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    if (!lines.length) return null

    let insert = (header ? header + "\n" : "") + lines.join("\n")

    // separate from the text before & after with an empty line
    const before = text.slice(0, from)
    if (before.length && !before.endsWith("\n\n")) insert = (before.endsWith("\n") ? "\n" : "\n\n") + insert
    const after = text.slice(to)
    if (after.length && !after.startsWith("\n\n")) insert += after.startsWith("\n") ? "\n" : "\n\n"

    return { from, to, insert, text: before + insert + after, cursor: from + insert.length }
}
