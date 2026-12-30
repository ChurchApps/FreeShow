// https://github.com/ChurchApps/FreeShow/pull/1551

// Standard chromatic scale with sharps
const SHARP_SCALE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
// Standard chromatic scale with flats
const FLAT_SCALE = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]

// Map for enharmonic equivalents (including E#, B#, Cb, Fb)
const ENHARMONIC: Record<string, string> = {
    Db: "C#",
    Eb: "D#",
    Gb: "F#",
    Ab: "G#",
    Bb: "A#",
    "C#": "Db",
    "D#": "Eb",
    "F#": "Gb",
    "G#": "Ab",
    "A#": "Bb",
    "E#": "F",
    "B#": "C",
    Cb: "B",
    Fb: "E"
}

const FLAT_MAJOR_INDICES = new Set([1, 3, 5, 6, 8, 10]) // Db, Eb, F, Gb, Ab, Bb
const FLAT_MINOR_INDICES = new Set([0, 2, 3, 5, 7, 10]) // Cm, Dm, Ebm, Fm, Gm, Bbm

// Regex matches chords in brackets (including altered extensions like b5, #9, sus4, add9, slash bass)
const CHORD_IN_BRACKETS = /\[([A-G][b#♭♯]?(?:maj|min|m|aug|dim|sus|add|[b#♭♯]|\d|\(|\)|\/[A-G][b#♭♯]?)*)\]/g

function isSectionLabel(content: string): boolean {
    return content.length > 8 || /[a-z]{4,}/i.test(content.replace(/^[A-G][b#♭♯]?(maj|min|aug|dim|sus|add)/i, ""))
}

export function shouldPreferSharps(key: string, step: number): boolean {
    const match = key.trim().match(/^([A-G][b#♭♯]?)(.*)$/)
    if (!match) return step >= 0
    let root = match[1].replace(/♭/g, "b").replace(/♯/g, "#")
    if (ENHARMONIC[root] && (root === "E#" || root === "B#" || root === "Cb" || root === "Fb")) {
        root = ENHARMONIC[root]
    }
    const rest = match[2].trim().toLowerCase()
    const isMinor = (rest.startsWith("m") && !rest.startsWith("maj")) || rest.startsWith("min")

    let i = SHARP_SCALE.indexOf(root)
    if (i === -1) i = FLAT_SCALE.indexOf(root)
    if (i === -1) return step >= 0

    const targetIndex = (((i + step) % 12) + 12) % 12
    return isMinor ? !FLAT_MINOR_INDICES.has(targetIndex) : !FLAT_MAJOR_INDICES.has(targetIndex)
}

function normalizeRoot(root: string, preferSharps: boolean): string {
    // Normalize edge-case enharmonics first (E#, B#, Cb, Fb)
    if (root === "E#" || root === "B#" || root === "Cb" || root === "Fb") {
        return ENHARMONIC[root]
    }
    // Always convert to sharp or flat
    if (preferSharps && FLAT_SCALE.includes(root)) return ENHARMONIC[root] || root
    if (!preferSharps && SHARP_SCALE.includes(root)) return ENHARMONIC[root] || root
    return root
}

export function transposeChord(chord: string, step: number, preferSharps = true): string {
    // Accept both ASCII and Unicode flat/sharp symbols (b, #, ♭, ♯)
    const match = chord.match(/^([A-G][b#♭♯]?)(.*)$/)
    if (!match) return chord
    // eslint-disable-next-line prefer-const
    let [, root, rest] = match
    // Normalize any unicode flat/sharp to ASCII so our scales/enharmonic map match
    root = root.replace(/♭/g, "b").replace(/♯/g, "#")
    // Normalize to sharp or flat
    root = normalizeRoot(root, preferSharps)
    const scale = preferSharps ? SHARP_SCALE : FLAT_SCALE
    let i = scale.indexOf(root)
    // If not found, try enharmonic equivalent
    if (i === -1 && ENHARMONIC[root]) {
        root = ENHARMONIC[root]
        i = scale.indexOf(root)
    }
    if (i === -1) return chord
    const newIndex = (((i + step) % 12) + 12) % 12
    return scale[newIndex] + rest
}

export function transposeFullChord(chord: string, step: number, preferSharps = true): string {
    // Handles slash chords and chords with bass notes
    // e.g., Bm7/E, Am7/G, C#/G#, etc.
    if (chord.includes("/")) {
        const [main, bass] = chord.split("/")
        return transposeChord(main, step, preferSharps) + "/" + transposeChord(bass, step, preferSharps)
    }
    return transposeChord(chord, step, preferSharps)
}

export function detectKey(chords: string[]): string | null {
    if (!chords.length) return null
    const counts: Record<string, number> = {}
    chords.forEach((raw, idx) => {
        const main = raw.split("/")[0].trim()
        const match = main.match(/^([A-G][b#♭♯]?)(.*)$/)
        if (!match) return
        const root = match[1].replace(/♭/g, "b").replace(/♯/g, "#")
        const rest = match[2].trim().toLowerCase()
        const isMinor = (rest.startsWith("m") && !rest.startsWith("maj")) || rest.startsWith("min")
        const key = root + (isMinor ? "m" : "")
        // Weight first and last chords slightly higher as a tiebreaker
        const weight = idx === 0 || idx === chords.length - 1 ? 1.5 : 1
        counts[key] = (counts[key] || 0) + weight
    })
    const entries = Object.entries(counts)
    if (!entries.length) return null
    entries.sort((a, b) => b[1] - a[1])
    return entries[0][0]
}

export function hasChords(text: string): boolean {
    const matches = text.match(CHORD_IN_BRACKETS)
    if (!matches) return false
    return matches.some((match) => !isSectionLabel(match.slice(1, -1)))
}
