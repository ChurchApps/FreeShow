import { describe, expect, it } from "vitest"
import type { Item } from "../../../types/Show"
import { replaceScriptureValues } from "./scriptureValues"

const numberStyle = "font-family: Lato;font-size: 45px;color: rgb(255 255 255 / 0.6);"
const textStyle = "font-family: Cormorant;font-size: 100px;"

function makeTemplate(numberValue: string, textValue: string): Item[] {
    return [
        {
            style: "top: 30px;left: 30px;width: 1860px;height: 865px;",
            align: "",
            lines: [
                {
                    align: "text-align: justify;",
                    text: [
                        { value: numberValue, style: numberStyle },
                        { value: textValue, style: textStyle }
                    ]
                }
            ]
        }
    ]
}

function getVerseNumberStyles(items: Item[]) {
    return (items[0]?.lines?.[0]?.text || []).filter((text) => text.customType === "disableTemplate").map((text) => text.style || "")
}

function getLastFontSize(style: string) {
    const sizes = [...style.matchAll(/font-size:\s*([\d.]+)px/g)]
    return Number(sizes[sizes.length - 1]?.[1])
}

function getLastFontFamily(style: string) {
    const families = [...style.matchAll(/font-family:\s*([^;]+)/g)]
    return families[families.length - 1]?.[1].trim()
}

describe("replaceScriptureValues verse numbers", () => {
    const verses: [string, string][] = [
        ["22", "All this took place"],
        ["23", "Behold, the virgin"]
    ]
    const customDynamicValues = {
        scripture_text: verses,
        scripture1_text: verses,
        scripture_reference: "Matthew 1:18-23"
    }

    it("keeps the template verse number size instead of overriding it with a hardcoded size", () => {
        const templateItems = makeTemplate("{scripture_number} ", "{scripture_text}")
        const items = replaceScriptureValues(JSON.parse(JSON.stringify(templateItems)), templateItems, customDynamicValues)

        const styles = getVerseNumberStyles(items)
        expect(styles).toHaveLength(2)
        // first verse stays 20% larger, the rest use the template number size (45px), not 60px
        expect(getLastFontSize(styles[0])).toBe(54)
        expect(getLastFontSize(styles[1])).toBe(45)
        expect(getLastFontFamily(styles[0])).toBe("Lato")
        expect(getLastFontFamily(styles[1])).toBe("Lato")
    })

    it("uses numbered template placeholders for both the number style and size", () => {
        const templateItems = makeTemplate("{scripture1_number} ", "{scripture1_text}")
        const items = replaceScriptureValues(JSON.parse(JSON.stringify(templateItems)), templateItems, customDynamicValues)

        const styles = getVerseNumberStyles(items)
        expect(styles).toHaveLength(2)
        expect(getLastFontSize(styles[0])).toBe(54)
        expect(getLastFontSize(styles[1])).toBe(45)
        expect(getLastFontFamily(styles[0])).toBe("Lato")
        expect(getLastFontFamily(styles[1])).toBe("Lato")
    })
    it("keeps the template number style valid when it has no trailing semicolon", () => {
        const templateItems = makeTemplate("{scripture_number} ", "{scripture_text}")
        templateItems[0].lines![0].text![0].style = "font-family: Lato;font-size: 45px"
        const items = replaceScriptureValues(JSON.parse(JSON.stringify(templateItems)), templateItems, customDynamicValues)

        const styles = getVerseNumberStyles(items)
        expect(styles).toHaveLength(2)
        expect(getLastFontSize(styles[0])).toBe(54)
        expect(getLastFontSize(styles[1])).toBe(45)
    })
})
