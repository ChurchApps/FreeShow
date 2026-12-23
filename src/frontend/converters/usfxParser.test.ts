import { describe, expect, it } from "vitest"
import { isUSFX, usfxToBible } from "./usfxParser"

const sample = `<?xml version="1.0" encoding="utf-8"?>
<usfx xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="usfx.xsd">
<languageCode>cmn</languageCode>
<book id="FRT"><id id="FRT">front matter</id><p>Preface</p></book>
<book id="GEN">
<id id="GEN">Chinese Union Version</id>
<ide charset="UTF-8" />
<h>創世記</h>
<toc level="1">創世記</toc>
<toc level="2">創世記</toc>
<toc level="3">創</toc>
<mt level="1">創世記</mt>
<c id="1" />
<s style="s">神的創造</s>
<p sfm="p" style="p"><v id="1" bcv="GEN.1.1" />起初，　神創造天地。<ve /><v id="2" bcv="GEN.1.2" />地是空虛混沌，
淵面黑暗；　神的靈運行在水面上。<f caller="+"><fr>1:2 </fr><ft>或譯：覆</ft></f><ve /></p>
<c id="2" />
<p><v id="1" />天地萬物都造齊了。<ve /></p>
</book>
<book id="PSA">
<h>詩篇</h>
<c id="23" />
<d>大衛的詩。</d>
<q level="1"><v id="1" />耶和華是我的牧者，</q>
<q level="2">我必不致缺乏。<ve /></q>
</book>
<book id="JHN">
<h>John</h>
<toc level="3">Jn</toc>
<c id="3" />
<p><v id="16" />For God so loved the world.<x caller="-">3:16 Rom 5:8</x>
<v id="17" /><wj>For God didn&apos;t send his Son</wj> &amp; more.
<v id="18-19" />Combined verses.</p>
</book>
</usfx>`

describe("USFX bible import", () => {
    const bible = usfxToBible(sample)

    it("detects USFX content", () => {
        expect(isUSFX(sample)).toBe(true)
        expect(isUSFX("<osis><osisText/></osis>")).toBe(false)
    })

    it("skips non-canonical books and orders by canon", () => {
        expect(bible.books.map((a) => a.number)).toEqual([1, 19, 43])
        expect(bible.metadata).toEqual({ language: "cmn" })
    })

    it("reads book names and abbreviations", () => {
        expect(bible.books[0].name).toBe("創世記")
        expect(bible.books[0].abbreviation).toBe("創")
        expect(bible.books[2].abbreviation).toBe("Jn")
    })

    it("parses milestone chapters and verses, dropping headings and notes", () => {
        const gen = bible.books[0]
        expect(gen.chapters.map((a) => a.number)).toEqual([1, 2])
        expect(gen.chapters[0].verses).toEqual([
            { number: 1, text: "起初，\u3000神創造天地。" },
            { number: 2, text: "地是空虛混沌，淵面黑暗；\u3000神的靈運行在水面上。" }
        ])
        expect(gen.chapters[1].verses[0].text).toBe("天地萬物都造齊了。")
    })

    it("joins poetry lines and skips psalm titles", () => {
        expect(bible.books[1].chapters[0]).toEqual({ number: 23, verses: [{ number: 1, text: "耶和華是我的牧者，我必不致缺乏。" }] })
    })

    it("handles verses without end markers, words of Jesus, entities and ranges", () => {
        const verses = bible.books[2].chapters[0].verses
        expect(verses).toEqual([
            { number: 16, text: "For God so loved the world." },
            { number: 17, text: '<span class="wj">For God didn\'t send his Son</span> & more.' },
            { number: 18, endNumber: 19, text: "Combined verses." }
        ])
    })
})
