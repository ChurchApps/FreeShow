// Simplified <-> Traditional Chinese conversion using the OpenCC dictionaries (opencc-js)

export type ChineseConversion = "" | "simplified" | "traditional" | "traditional_hk"

type ConverterFunction = (text: string) => string
const converters = new Map<string, ConverterFunction>()

// OpenCC locales: cn = Simplified (mainland), tw = Traditional (Taiwan), hk = Traditional (Hong Kong)
const LOCALES: Record<Exclude<ChineseConversion, "">, { from: string; to: string }> = {
    simplified: { from: "tw", to: "cn" },
    traditional: { from: "cn", to: "tw" },
    traditional_hk: { from: "cn", to: "hk" }
}

async function getConverter(conversion: Exclude<ChineseConversion, "">) {
    const existing = converters.get(conversion)
    if (existing) return existing

    // loaded on first use (the dictionaries are ~1 MB)
    const OpenCC = await import("opencc-js")
    const converter = OpenCC.Converter(LOCALES[conversion])
    converters.set(conversion, converter)
    return converter
}

export async function convertChinese(text: string, conversion: ChineseConversion) {
    if (!text || !conversion || !LOCALES[conversion]) return text

    try {
        const converter = await getConverter(conversion)
        return converter(text)
    } catch (err) {
        console.error("Could not convert Chinese text:", err)
        return text
    }
}
