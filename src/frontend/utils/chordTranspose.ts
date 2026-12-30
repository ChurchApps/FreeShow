import { get } from "svelte/store"
import { history } from "../components/helpers/history"
import { formatText } from "../components/show/formatTextEditor"
import { getPlainEditorText } from "../components/show/getTextEditor"
import { activeShow, showsCache } from "../stores"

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

function shouldPreferSharps(key: string, step: number): boolean {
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
    if (root === "E#" || root === "B#" || root === "Cb" || root === "Fb") {
        return ENHARMONIC[root]
    }
    if (preferSharps && FLAT_SCALE.includes(root)) return ENHARMONIC[root] || root
    if (!preferSharps && SHARP_SCALE.includes(root)) return ENHARMONIC[root] || root
    return root
}

function transposeChord(chord: string, step: number, preferSharps = true): string {
    const match = chord.match(/^([A-G][b#♭♯]?)(.*)$/)
    if (!match) return chord
    // eslint-disable-next-line prefer-const
    let [, root, rest] = match
    root = root.replace(/♭/g, "b").replace(/♯/g, "#")
    root = normalizeRoot(root, preferSharps)
    const scale = preferSharps ? SHARP_SCALE : FLAT_SCALE
    let i = scale.indexOf(root)
    if (i === -1 && ENHARMONIC[root]) {
        root = ENHARMONIC[root]
        i = scale.indexOf(root)
    }
    if (i === -1) return chord
    const newIndex = (((i + step) % 12) + 12) % 12
    return scale[newIndex] + rest
}

function transposeFullChord(chord: string, step: number, preferSharps = true): string {
    if (chord.includes("/")) {
        const [main, bass] = chord.split("/")
        return transposeChord(main, step, preferSharps) + "/" + transposeChord(bass, step, preferSharps)
    }
    return transposeChord(chord, step, preferSharps)
}

function detectKeyFromText(text: string): string | null {
    const counts: Record<string, number> = {}
    const chords: string[] = []
    text.replace(CHORD_IN_BRACKETS, (match, p1) => {
        if (!isSectionLabel(p1)) chords.push(p1)
        return match
    })
    if (!chords.length) return null
    chords.forEach((raw, idx) => {
        const main = raw.split("/")[0].trim()
        const match = main.match(/^([A-G][b#♭♯]?)(.*)$/)
        if (!match) return
        const root = match[1].replace(/♭/g, "b").replace(/♯/g, "#")
        const rest = match[2].trim().toLowerCase()
        const isMinor = (rest.startsWith("m") && !rest.startsWith("maj")) || rest.startsWith("min")
        const key = root + (isMinor ? "m" : "")
        const weight = idx === 0 || idx === chords.length - 1 ? 1.5 : 1
        counts[key] = (counts[key] || 0) + weight
    })
    const entries = Object.entries(counts)
    if (!entries.length) return null
    entries.sort((a, b) => b[1] - a[1])
    return entries[0][0]
}

export function transposeText(text: string, step: number, preferSharps?: boolean): string {
    const useSharps =
        preferSharps ??
        (() => {
            const detected = detectKeyFromText(text)
            return detected ? shouldPreferSharps(detected, step) : step >= 0
        })()
    return text.replace(CHORD_IN_BRACKETS, (match, p1) => {
        if (isSectionLabel(p1)) return match
        return "[" + transposeFullChord(p1, step, useSharps) + "]"
    })
}

export function transposeShow(showId: string, step: number, text?: string): void {
    const id = showId || get(activeShow)?.id || ""
    const sourceText = text ?? getPlainEditorText(id, !showId ? false : true)
    const metaKey = get(showsCache)[id]?.meta?.key?.trim()
    const key = metaKey || detectKeyFromText(sourceText)
    const preferSharps = key ? shouldPreferSharps(key, step) : step >= 0

    formatText(transposeText(sourceText, step, preferSharps), showId)
    transposeShowMetaKey(id, step, preferSharps, key || "")
}

function transposeShowMetaKey(showId: string = "", step: number, preferSharps: boolean = step >= 0, sourceKey: string = ""): void {
    const id = showId || get(activeShow)?.id || ""
    if (!id) return
    const meta = get(showsCache)[id]?.meta || {}
    const key = (sourceKey || meta.key || "").trim()
    if (!key) return

    const newKey = transposeChord(key, step, preferSharps)
    if (newKey === meta.key?.trim()) return

    const override = `show#${id}_meta`
    history({ id: "UPDATE", newData: { data: { ...meta, key: newKey }, key: "meta" }, oldData: { id }, location: { page: "show", id: "show_key", override } })
}
