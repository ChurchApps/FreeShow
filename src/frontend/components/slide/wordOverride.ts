import { get } from "svelte/store"
import type { TemplateStyleOverride } from "../../../types/Show"
import { globalRegexes } from "../../stores"
import { TemplateHelper } from "../../utils/templates"

// split the rendered text so template rules can restyle matching chunks
export function applyStyleOverrides(baseLines: any[], overrides: TemplateStyleOverride[]) {
    const rules = overrides
        .map((override) => ({ override, regex: buildOverrideRegex(override) }))
        .filter((entry): entry is { override: TemplateStyleOverride; regex: RegExp } => entry.regex !== null)

    if (!rules.length) return baseLines

    return baseLines.map((line) => {
        if (!Array.isArray(line?.text)) return line

        const segments = line.text.map((segment) => ({ ...segment }))
        const segmentRanges: { segment: any; start: number; end: number; disabled: boolean }[] = []
        let fullText = ""

        for (const segment of segments) {
            const text = segment?.value ? String(segment.value) : ""
            const start = fullText.length
            const disabled = Boolean(segment?.customType?.includes("disableTemplate") && !segment?.customType?.includes("_jw"))
            segmentRanges.push({ segment, start, end: start + text.length, disabled })
            fullText += text
        }

        if (!fullText) return { ...line, text: segments }

        const matches = findMatches(fullText, rules)
        if (!matches.length) return { ...line, text: segments }

        const points = [...new Set([...segmentRanges.flatMap((r) => [r.start, r.end]), ...matches.flatMap((m) => [m.start, m.end])])].sort((a, b) => a - b)
        const nextSegments: any[] = []

        for (const range of segmentRanges) {
            if (range.start === range.end || range.disabled) {
                nextSegments.push(range.segment)
                continue
            }

            for (let i = 0; i < points.length - 1; i++) {
                const start = points[i]
                const end = points[i + 1]
                if (end <= range.start) continue
                if (start >= range.end) break

                const value = fullText.slice(start, end)
                const applied = matches.filter((m) => m.start <= start && m.end >= end)
                if (!applied.length) {
                    nextSegments.push({ ...range.segment, value })
                } else {
                    const style = applied.reduce((acc, m) => mergeOverrideStyles(acc, m.override), range.segment.style)
                    nextSegments.push({ ...range.segment, value, style, baseStyle: range.segment.style })
                }
            }
        }

        return { ...line, text: nextSegments }
    })
}

function findMatches(text: string, rules: { override: TemplateStyleOverride; regex: RegExp }[]) {
    const matches: { start: number; end: number; override: TemplateStyleOverride }[] = []

    for (const { override, regex } of rules) {
        const matcher = new RegExp(regex.source, regex.flags)
        let match: RegExpExecArray | null

        while ((match = matcher.exec(text)) !== null) {
            if (!match[0]) {
                matcher.lastIndex += 1
                continue
            }
            matches.push({ start: match.index, end: match.index + match[0].length, override })
        }
    }

    return matches
}

function buildOverrideRegex(override: TemplateStyleOverride) {
    const raw = ((override.globalRegex ? get(globalRegexes)[override.globalRegex]?.value : override.pattern) || "").trim()
    if (!raw) return null

    if (raw.startsWith("/") && raw.lastIndexOf("/") > 0) {
        const lastSlash = raw.lastIndexOf("/")
        const body = raw.slice(1, lastSlash)
        if (!body) return null

        const flagSource = raw.slice(lastSlash + 1)
        const flags = flagSource ? (flagSource.includes("g") ? flagSource : `${flagSource}g`) : "g"
        try {
            return new RegExp(body, flags)
        } catch (error) {
            console.warn("Template style override regex failed", error)
            return null
        }
    }

    const safe = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    return new RegExp(safe, "gi")
}

function mergeOverrideStyles(baseStyle: string, override: TemplateStyleOverride) {
    if (!override.templateId) return baseStyle || ""

    const _template = new TemplateHelper(override.templateId)
    const templateStyle = _template.getTextStyle()

    if (!templateStyle) return baseStyle || ""

    // Parse both styles into objects
    const baseProps = parseStyleString(baseStyle || "")
    const templateProps = parseStyleString(templateStyle)

    // Merge: base properties + template override properties
    // Template properties (color, font-weight, font-style, etc.) override base
    const merged = { ...baseProps, ...templateProps }

    // IMPORTANT: Remove font-size from merged result since it will be set separately by fontSizePart
    // This prevents duplicate font-size declarations in the final style string
    delete merged["font-size"]

    // If template defines a font-size, treat it as percentage (e.g. 100 = 100% of base size)
    // If not defined, default to 1 (100% of base size)
    let fontSizePercentage = 1
    if (templateProps["font-size"] !== undefined) {
        fontSizePercentage = (parseInt(templateProps["font-size"]) || 100) / 100
        if (fontSizePercentage > 2) fontSizePercentage = 1 // likely grow to fit or default px
    }

    // Convert back to CSS string with !important for color and font-style to ensure they override
    let result =
        Object.entries(merged)
            .map(([key, value]) => {
                // Add !important to style overrides that might be getting overridden
                if (key === "color" || key === "font-style" || key === "font-weight") {
                    return `${key}:${value} !important`
                }
                return `${key}:${value}`
            })
            .join(";") + (Object.keys(merged).length ? ";" : "")

    result += `font-size: calc(var(--base-font-size) * ${fontSizePercentage}) !important;`

    return result
}

function parseStyleString(styleString: string): Record<string, string> {
    const result: Record<string, string> = {}
    if (typeof styleString !== "string") return result

    // Split by semicolon and parse each property
    styleString.split(";").forEach((declaration) => {
        const colonIndex = declaration.indexOf(":")
        if (colonIndex === -1) return

        const property = declaration.slice(0, colonIndex).trim()
        const value = declaration.slice(colonIndex + 1).trim()

        if (property && value) {
            result[property] = value
        }
    })

    return result
}
