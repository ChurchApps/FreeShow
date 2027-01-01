// Book names are rare words, so a speech model often writes them as something it knows better
// ("у пороками хає" for "у пророка Михея"). The engines that support it are given the book names
// of the Bible that is open, and get the new list as soon as another translation is opened.

// words that open a book name but say nothing about which book it is
const NAME_FILLERS = new Set([
    // uk / ru
    ..."від от до к ко послання послание книга книги книжка євангеліє евангелие святого святе святое апостола пророка перше друге третє первое второе третье".split(" "),
    // en and other latin-script names
    ..."book of the gospel according to letter epistle first second third saint st".split(" ")
])

const MAX_HOTWORDS = 600

/** Hotwords for one Bible: each meaningful word of a book name, its common spoken forms, and multi-word names whole. */
export function buildBookHotwords(bookNames: string[]): string[] {
    const hotwords = new Set<string>()
    const add = (word: string) => {
        if (!word) return
        hotwords.add(word)
        // engines are case sensitive; speech is written both ways
        hotwords.add(capitalize(word))
        hotwords.add(word.toLocaleLowerCase())
    }

    for (const name of bookNames) {
        const parts = name
            .replace(/[.,;:()]/g, " ")
            .split(/\s+/)
            .filter(Boolean)
        // the name as said, without the ordinal and filler words in front: "Song of Solomon", "Деяния апостолов"
        while (parts.length && !isNameWord(parts[0])) parts.shift()
        if (!parts.length) continue
        if (parts.length > 1) add(parts.join(" "))

        for (const word of parts.filter(isNameWord)) {
            if (word.length < 4) continue
            add(word)
            spokenForms(word).forEach(add)
        }
    }

    return [...hotwords].slice(0, MAX_HOTWORDS)
}

function isNameWord(word: string) {
    if (!/\p{L}/u.test(word)) return false
    // ordinals written as "1-е", "2-ге", "I", "II"
    if (/^\d/.test(word) || /^[IVX]+$/.test(word)) return false
    return !NAME_FILLERS.has(word.toLocaleLowerCase())
}

const capitalize = (word: string) => word.charAt(0).toLocaleUpperCase() + word.slice(1)

// Ukrainian/Russian names are said in another case than the one printed: "книга Михея" for "Михей"
function spokenForms(word: string): string[] {
    if (!/[а-яёіїєґ]/i.test(word)) return []

    const forms: string[] = []
    const lower = word.toLocaleLowerCase()
    const stem = (cut: number) => word.slice(0, word.length - cut)

    // "Михей" -> "Михея", but not the plural "Притчей" / "Приповістей"
    if (/(ій|ей|ай)$/.test(lower) && !/(тей|чей)$/.test(lower)) forms.push(stem(1) + "я")
    else if (lower.endsWith("ия") || lower.endsWith("ія")) forms.push(stem(1) + (lower.endsWith("ия") ? "и" : "ї"))
    else if (lower.endsWith("ие")) forms.push(stem(1) + "я")
    // a name in the nominative ("Аввакум", "Наум"), not a plural genitive like "Суддів" or "Римлян"
    else if (/[бгджзклмнпрстфхцчшщ]$/.test(lower) && !/(ів|ов|ев|ян|ан|ам|ах|ей|ий|их)$/.test(lower)) forms.push(word + "а")

    return forms
}
