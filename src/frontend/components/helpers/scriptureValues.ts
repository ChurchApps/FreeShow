import type { Item } from "../../../types/Show"

const DEFAULT_VERSE_NUMBER_SIZE = 50
const FIRST_VERSE_NUMBER_SCALE = 1.2

export function getScriptureVerseNumberStyles(templateItems: Item[] | Item[][]) {
    const verseNumberStyles: string[] = []
    let baseStyle = ""
    const items = (templateItems as (Item | Item[])[]).flat() as Item[]

    // find any text object with {scripture_number} and get the style
    items.forEach((item) => {
        item.lines?.forEach((line) => {
            line.text?.forEach((textObj) => {
                for (let i = 0; i <= 4; i++) {
                    const numberValue = `{scripture${i === 0 ? "" : i}_number}`
                    if (textObj.value?.includes(numberValue)) verseNumberStyles[i] = textObj.style || ""
                }
                if (textObj.value?.includes("{scripture_text}")) {
                    const textStyle = textObj.style || ""
                    if (textStyle && (item.textFit || "none") === "none") baseStyle = textStyle
                }
            })
        })
    })

    return { verseNumberStyles, baseStyle }
}

function getFontSize(style: string | undefined): number | null {
    const match = style?.match(/font-size:\s*([\d.]+)px/)
    return match ? Number(match[1]) : null
}

export function getScriptureVerseNumberStyle(verseNumberStyles: string[], styleIndex: number, baseStyle: string, verseIndex: number, numberColor = "#919191"): string {
    const templateStyle = verseNumberStyles[styleIndex] || verseNumberStyles[0] || verseNumberStyles.find((style) => !!style) || `color: ${numberColor};text-shadow: none;`
    const templateSize = getFontSize(templateStyle) ?? getFontSize(baseStyle) ?? DEFAULT_VERSE_NUMBER_SIZE
    const size = templateSize * (verseIndex === 0 ? FIRST_VERSE_NUMBER_SCALE : 1)
    const separator = templateStyle.trim().endsWith(";") ? "" : ";"
    return `;${templateStyle}${separator}font-size: ${size}px;margin-right: 0.3em;`
}

// WIP duplicate of getScriptureSlidesNew section in scripture.ts
export function replaceScriptureValues(items: Item[], templateItems: Item[], customDynamicValues: { [key: string]: string | [string, string][] } = {}, numberColor = "#919191") {
    if (Object.keys(customDynamicValues).length) {
        const { verseNumberStyles, baseStyle } = getScriptureVerseNumberStyles(templateItems)

        // set custom dynamic values (scripture)
        let slideString = JSON.stringify(items)
        Object.keys(customDynamicValues).forEach((key) => {
            const value = customDynamicValues[key]
            if (typeof value === "string") {
                const escapedValue = JSON.stringify(value).slice(1, -1)
                slideString = slideString.replace(new RegExp(`{${key}}`, "g"), escapedValue)
            }
        })

        // remove style only values
        for (let i = 0; i <= 4; i++) {
            const numberValue = `{scripture${i === 0 ? "" : i}_number}`
            slideString = slideString.replaceAll(`${numberValue} `, "").replaceAll(numberValue, "")
        }

        items = JSON.parse(slideString)

        Object.keys(customDynamicValues).forEach((key) => {
            const value = customDynamicValues[key]
            if (Array.isArray(value)) {
                // verse content [number, text]
                items.forEach((item) => {
                    item.lines?.forEach((line) => {
                        const newTexts: { value: string; style: string; sourceDynamicKey?: string; customType?: string }[] = []
                        let insertAtPos = -1

                        // remove empty values (if {scripture_text})
                        if (line.text?.reduce((value, text) => (value += text.value), "")?.includes("_text}")) {
                            line.text = (line.text || []).filter((text) => text.value?.trim())
                        }

                        line.text?.forEach((text, i) => {
                            if (text.value?.includes(`{${key}}`)) {
                                insertAtPos = i
                                text.value = "" // remove original text
                                const style = text.style || ""

                                const bibleIndex = parseInt(key.replace(/\D/g, "")) || 0

                                value.forEach(([number, verseText], index) => {
                                    if (number && number !== "0") {
                                        const numberStyle = getScriptureVerseNumberStyle(verseNumberStyles, bibleIndex, baseStyle, index, numberColor)
                                        newTexts.push({ value: number, style: style + numberStyle, customType: "disableTemplate" })
                                    }

                                    // Add trailing space if there is a next item on the slide
                                    const nextItem = (value as [string, string][])[index + 1]
                                    const needsSpace = !!nextItem && !verseText.endsWith(" ") && !verseText.endsWith("\n") && !verseText.endsWith(">")
                                    let val = needsSpace ? verseText + " " : verseText
                                    newTexts.push({ value: val, sourceDynamicKey: key + ":" + index, style: style + ";" + baseStyle })
                                })
                            }
                        })

                        if (insertAtPos > -1) {
                            line.text = [...line.text.slice(0, insertAtPos), ...newTexts, ...line.text.slice(insertAtPos + 1)]
                        }
                    })
                })
            }
        })

        // remove empty values
        items.forEach((item) => {
            item.lines?.forEach((line) => {
                line.text = Array.isArray(line.text) ? line.text.filter((text) => text.value) : []
            })
        })
    }

    return items
}
