// SONG ORDER
// Arrange the sections of a song by a short code, e.g. "VPCVPCC" or "V1 C V2 C V3 C".
// A letter is a group (V = verse, C = chorus...), an optional number picks a specific one (V2 = the second verse).
// A letter without a number takes the next one of that group in turn, so "VCVC" is the same as "V1 C V2 C".

export type LabeledSection = { type: string; text: string }

/** default letters, the "shortcut" of a global group is also accepted */
export const SONG_ORDER_CODES: { [code: string]: string } = {
    I: "intro",
    V: "verse",
    P: "pre_chorus",
    C: "chorus",
    B: "bridge",
    T: "tag",
    O: "outro",
    E: "outro" // ending
}

export type SongBlock = {
    type: string
    number: number
    /** the sections of the block, a header section with the sections that follow it */
    parts: LabeledSection[]
}

/** group sections the same way as they become slides: a section with a header takes the following sections without a header as children */
export function getSongBlocks(labeled: LabeledSection[], isHeader: (line: string) => boolean): SongBlock[] {
    const blocks: (SongBlock & { key: string; explicit: number })[] = []
    let activeBlock: (typeof blocks)[number] | null = null

    labeled.forEach((section) => {
        const firstLine = section.text.trim().split("\n")[0]?.trim() || ""
        const hasHeader = isHeader(firstLine)
        const onlyHeader = hasHeader && section.text.trim().split("\n").filter(Boolean).length === 1

        if (activeBlock && !hasHeader) {
            activeBlock.parts.push(section)
            activeBlock.key += "\n\n" + section.text.trim()
            return
        }

        const block = { type: section.type, number: 0, parts: [section], key: hasHeader ? getBody(section.text) : section.text.trim(), explicit: hasHeader ? getHeaderNumber(firstLine) : 0 }
        blocks.push(block)
        activeBlock = hasHeader && !onlyHeader ? block : null
    })

    // number each distinct block of the same group (identical text is the same block)
    const numbered: { [type: string]: { key: string; number: number }[] } = {}
    blocks.forEach((block) => {
        const list = numbered[block.type] || (numbered[block.type] = [])
        const same = list.find((a) => a.key === block.key)
        if (block.explicit) block.number = block.explicit
        else if (same) block.number = same.number
        else block.number = Math.max(0, ...list.map((a) => a.number)) + 1
        if (!same || block.explicit) list.push({ key: block.key, number: block.number })
    })

    return blocks.map(({ type, number, parts }) => ({ type, number, parts }))
}

function getBody(text: string) {
    return text.trim().split("\n").slice(1).join("\n").trim()
}

/** "[Verse 2]" -> 2 */
function getHeaderNumber(line: string) {
    const match = line.replace(/[xх]\d+\s*$/i, "").match(/(\d+)\s*[\]:]?\s*$/)
    return match ? Number(match[1]) : 0
}

export type SongOrderToken = { code: string; type: string; number: number | null }

export function parseSongOrder(order: string, codes: { [code: string]: string } = SONG_ORDER_CODES) {
    const tokens: SongOrderToken[] = []
    const unknown: string[] = []

    const regex = /([A-Za-z])\s*(\d*)/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(order || "")) !== null) {
        const code = match[1].toUpperCase()
        const type = codes[code]
        if (!type) {
            unknown.push(match[0].trim())
            continue
        }
        tokens.push({ code: code + match[2], type, number: match[2] ? Number(match[2]) : null })
    }

    return { tokens, unknown }
}

/** returns the sections in the new order, or the original sections if there is no order */
export function applySongOrder(labeled: LabeledSection[], order: string, isHeader: (line: string) => boolean, codes: { [code: string]: string } = SONG_ORDER_CODES) {
    const { tokens, unknown } = parseSongOrder(order, codes)
    if (!tokens.length) return { labeled, missing: [] as string[], unknown }

    const blocks = getSongBlocks(labeled, isHeader)

    // distinct blocks per group, ordered by number
    const available: { [type: string]: SongBlock[] } = {}
    blocks.forEach((block) => {
        const list = available[block.type] || (available[block.type] = [])
        if (!list.find((a) => a.number === block.number)) list.push(block)
    })
    Object.values(available).forEach((list) => list.sort((a, b) => a.number - b.number))

    const missing: string[] = []
    const lastUsed: { [type: string]: number } = {}
    const ordered: LabeledSection[] = []

    tokens.forEach((token) => {
        const list = available[token.type] || []

        let block: SongBlock | undefined
        if (token.number !== null) {
            block = list.find((a) => a.number === token.number)
        } else if (list.length) {
            // next one in turn, starting over after the last
            const previousIndex = list.findIndex((a) => a.number === lastUsed[token.type])
            block = list[(previousIndex + 1) % list.length]
        }

        if (!block) {
            missing.push(token.code)
            return
        }

        lastUsed[token.type] = block.number
        ordered.push(...block.parts.map((a) => ({ ...a })))
    })

    if (!ordered.length) return { labeled, missing, unknown }
    return { labeled: ordered, missing, unknown }
}

/** short codes of the sections in a song, e.g. ["V1", "V2", "C"] */
export function getAvailableCodes(labeled: LabeledSection[], isHeader: (line: string) => boolean, codes: { [code: string]: string } = SONG_ORDER_CODES) {
    const blocks = getSongBlocks(labeled, isHeader)
    const result: { code: string; type: string; number: number; text: string }[] = []

    blocks.forEach((block) => {
        if (result.find((a) => a.type === block.type && a.number === block.number)) return
        const letter = Object.keys(codes).find((code) => codes[code] === block.type)
        if (!letter) return

        const text = block.parts.map((a) => a.text).join("\n\n")
        result.push({ code: letter, type: block.type, number: block.number, text })
    })

    // only add numbers if there are more of the same group
    return result.map((a) => ({ ...a, code: result.filter((b) => b.type === a.type).length > 1 ? a.code + a.number : a.code }))
}
