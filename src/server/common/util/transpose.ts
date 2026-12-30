// https://github.com/ChurchApps/FreeShow/pull/1551

const SHARP_SCALE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const FLAT_SCALE = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]

const ENHARMONIC: Record<string, string> = {
    "E#": "F",
    "B#": "C",
    Cb: "B",
    Fb: "E"
}

const FLAT_MAJOR = new Set([1, 3, 5, 6, 8, 10]) // Db, Eb, F, Gb, Ab, Bb
const FLAT_MINOR = new Set([0, 2, 3, 5, 7, 10]) // Cm, Dm, Ebm, Fm, Gm, Bbm
const CHORD_IN_BRACKETS = /\[([A-G][b#♭♯]?(?:maj|min|m|aug|dim|sus|add|[b#♭♯]|\d|\(|\)|\/[A-G][b#♭♯]?)*)\]/g

function isSectionLabel(content: string): boolean {
    return content.length > 8 || /[a-z]{4,}/i.test(content.replace(/^[A-G][b#♭♯]?(maj|min|aug|dim|sus|add)/i, ""))
}

function parseChord(chord: string) {
    const match = chord.trim().match(/^([A-G][b#♭♯]?)(.*)$/)
    if (!match) return null
    let root = match[1].replace(/♭/g, "b").replace(/♯/g, "#")
    if (ENHARMONIC[root]) root = ENHARMONIC[root]
    const rest = match[2]
    const lower = rest.trim().toLowerCase()
    const isMinor = (lower.startsWith("m") && !lower.startsWith("maj")) || lower.startsWith("min")
    return { root, rest, isMinor }
}

function noteIndex(root: string): number {
    const i = SHARP_SCALE.indexOf(root)
    return i !== -1 ? i : FLAT_SCALE.indexOf(root)
}

export function shouldPreferSharps(key: string, step: number): boolean {
    const parsed = parseChord(key)
    if (!parsed) return step >= 0
    const i = noteIndex(parsed.root)
    if (i === -1) return step >= 0
    const target = (((i + step) % 12) + 12) % 12
    return parsed.isMinor ? !FLAT_MINOR.has(target) : !FLAT_MAJOR.has(target)
}

function transposeChord(chord: string, step: number, preferSharps = true): string {
    const parsed = parseChord(chord)
    if (!parsed) return chord
    const i = noteIndex(parsed.root)
    if (i === -1) return chord
    const scale = preferSharps ? SHARP_SCALE : FLAT_SCALE
    return scale[(((i + step) % 12) + 12) % 12] + parsed.rest
}

export function transposeFullChord(chord: string, step: number, preferSharps = true): string {
    if (!chord.includes("/")) return transposeChord(chord, step, preferSharps)
    const [main, bass] = chord.split("/")
    return transposeChord(main, step, preferSharps) + "/" + transposeChord(bass, step, preferSharps)
}

export function detectKey(chords: string[]): string | null {
    const counts: Record<string, number> = {}
    chords.forEach((raw, idx) => {
        const parsed = parseChord(raw.split("/")[0])
        if (!parsed) return
        const key = parsed.root + (parsed.isMinor ? "m" : "")
        counts[key] = (counts[key] || 0) + (idx === 0 || idx === chords.length - 1 ? 1.5 : 1)
    })
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null
}

export function hasChords(text: string): boolean {
    const matches = text.match(CHORD_IN_BRACKETS)
    return !!matches && matches.some((match) => !isSectionLabel(match.slice(1, -1)))
}
