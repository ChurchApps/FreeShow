import { describe, expect, it } from "vitest"
import { hasCJK, isCreditLine, lyricsToText, parseHymnalSearch, parseHymnalSong, parseIzanmeiSearch, parseIzanmeiSong, parseLrc, segmentBlocks } from "./chineseLyrics"

// made-up lines (A-M) used to build song structures
const A = "我要一生歌颂"
const B = "祢的恩典够用"
const C = "在祢翅膀荫下"
const D = "我心得着安宁"
const E = "哈利路亚赞美"
const F = "荣耀归于君王"
const G = "天地都要称颂"
const H = "祢名永远长存"
const J = "祢是我的力量"
const K = "祢是我的诗歌"
const L = "一生跟随不离"
const M = "直到见祢面容"

const lrc = (lines: (string | null)[], step = 5) => lines.map((text, i) => `[${String(Math.floor((i * step) / 60)).padStart(2, "0")}:${String((i * step) % 60).padStart(2, "0")}.00]${text ?? ""}`).join("\n")

describe("hasCJK", () => {
    it("detects Chinese characters", () => {
        expect(hasCJK("奇异恩典")).toBe(true)
        expect(hasCJK("Amazing Grace")).toBe(false)
    })
})

describe("isCreditLine", () => {
    it("matches credit lines", () => {
        expect(isCreditLine("作词：某人")).toBe(true)
        expect(isCreditLine("词/曲：某人")).toBe(true)
        expect(isCreditLine("Composer: Someone")).toBe(true)
        expect(isCreditLine("LRC制作：某人")).toBe(true)
    })
    it("does not match lyrics", () => {
        expect(isCreditLine("曲终人散")).toBe(false)
        expect(isCreditLine("我要歌唱：哈利路亚")).toBe(false)
    })
})

describe("parseLrc", () => {
    it("expands lines with several timestamps and sorts them", () => {
        expect(parseLrc("[ar:Someone]\n[00:10.00][00:30.00]B\n[00:20.00]C\n[00:05.50]A")).toEqual([
            { time: 5.5, text: "A" },
            { time: 10, text: "B" },
            { time: 20, text: "C" },
            { time: 30, text: "B" }
        ])
    })
    it("returns null for plain text", () => {
        expect(parseLrc("line one\nline two")).toBe(null)
    })
})

describe("lyricsToText", () => {
    it("removes timestamps, header & credits and splits repeated parts into sections", () => {
        const raw = "[ti:测试之歌]\n[by:]\n" + lrc(["《测试之歌》", "演唱：某某", "词：甲 曲：乙", "经文：诗23:1", null, A, B, C, D, A, B, C, D, E, F, G, H, null, J, K, L, M, E, F, G, H, E, F, G, H, "制作人：丙"])

        expect(lyricsToText(raw, "测试之歌")).toBe(["Author=甲\nComposer=乙\nNotes=诗23:1", [A, B, C, D].join("\n"), [A, B, C, D].join("\n"), [E, F, G, H].join("\n"), [J, K, L, M].join("\n"), [E, F, G, H].join("\n"), [E, F, G, H].join("\n")].join("\n\n"))
    })

    it("drops a leading title line but keeps the title inside the lyrics", () => {
        expect(lyricsToText(lrc(["测试之歌", A, B, "测试之歌", C, D]), "测试之歌")).toBe([A, B, "测试之歌", C, D].join("\n"))
    })

    it("breaks at long instrumental gaps", () => {
        const raw = `[00:00.00]${A}\n[00:05.00]${B}\n[00:10.00]${C}\n[00:15.00]${D}\n[01:00.00]${E}\n[01:05.00]${F}`
        expect(lyricsToText(raw)).toBe(`${A}\n${B}\n${C}\n${D}\n\n${E}\n${F}`)
    })

    it("removes 'title - artist' headers and combined credits", () => {
        expect(lyricsToText(lrc(["测试之歌 - 某某", "词、曲、编：甲", A, B]), "测试之歌")).toBe(`Author=甲\nComposer=甲\n\n${A}\n${B}`)
    })

    it("removes links", () => {
        expect(lyricsToText(lrc(["LRC制作：某人", "www.example.com", A, B]))).toBe(`${A}\n${B}`)
    })

    it("handles plain text lyrics", () => {
        expect(lyricsToText(`词：甲\n\n${A}\n${B}\n\n${E}`)).toBe(`Author=甲\n\n${A}\n${B}\n\n${E}`)
    })
})

describe("segmentBlocks", () => {
    it("does not split a line repeated inside a section into single lines", () => {
        expect(segmentBlocks([[A, B, A, C]])).toEqual([
            [A, B],
            [A, C]
        ])
    })
    it("keeps a chorus with an internal repeat together when it follows a verse directly", () => {
        // verse (A-D), chorus (E F E G) with E repeated inside, bridge (J-L); the 2nd time the chorus follows the bridge without a break
        const chorus = [E, F, E, G]
        expect(segmentBlocks([[A, B, C, D], chorus, [J, K, L, ...chorus]])).toEqual([[A, B, C, D], chorus, [J, K, L], chorus])
    })
    it("keeps a short tag with the section before it", () => {
        // the tag (M) always follows the chorus, but is followed by different things
        expect(
            segmentBlocks([
                [A, B, C, D, E, F, G, H, M],
                [J, K, L, E, F, G, H, M, A, B, C, D]
            ])
        ).toEqual([
            [A, B, C, D],
            [E, F, G, H, M],
            [J, K, L],
            [E, F, G, H, M],
            [A, B, C, D]
        ])
    })
    it("splits long sections evenly", () => {
        const lines = [A, B, C, D, E, F, G, H, J, K, L, M]
        expect(segmentBlocks([lines]).map((a) => a.length)).toEqual([4, 4, 4])
        expect(segmentBlocks([lines.slice(0, 9)]).map((a) => a.length)).toEqual([3, 3, 3])
    })
})

describe("izanmei", () => {
    it("parses search results and skips instrumental tracks", () => {
        const html = `
            <div class="sf-title-line"><a class="sf-title" href="/song/101.html" title="测试之歌"><em>测试之歌</em></a></div>
            <div class="sf-meta"><a href="/artist/1.html">某敬拜团</a> </div>
            <div class="sf-title-line"><a class="sf-title" href="/song/102.html" title="测试之歌（伴奏）"><em>测试之歌</em>（伴奏）</a></div>
            <div class="sf-meta"><a href="/artist/1.html">某敬拜团</a> </div>
            <div class="sf-title-line"><a class="sf-title" href="/song/103.html" title="测试之歌 &amp; 更多"><em>测试之歌</em></a></div>
            <div class="sf-meta"><a href="/artist/2.html">甲</a> <a href="/artist/3.html">乙</a></div>`

        expect(parseIzanmeiSearch(html)).toEqual([
            { key: "101", title: "测试之歌", artist: "某敬拜团" },
            { key: "103", title: "测试之歌 & 更多", artist: "甲, 乙" }
        ])
    })

    it("extracts the lyrics from a song page", () => {
        expect(parseIzanmeiSong(`<div id="lyricshow" class="display_none"> <pre>[00:01.00]${A}&#39;\n[00:02.00]${B}</pre> </div>`)).toBe(`[00:01.00]${A}'\n[00:02.00]${B}`)
        expect(parseIzanmeiSong(`<div id="lyrics"><div class="t_c">本歌曲为无歌词纯音乐，请欣赏</div></div>`)).toBe("")
    })
})

describe("hymnal.net", () => {
    it("parses Chinese search results only", () => {
        const html = `
            <a class="hn-sr__item" href="/en/hymn/h/12"><span class="hn-sr__meta">Hymns 12 &middot; English</span><span class="hn-sr__t">Test</span></a>
            <a class="hn-sr__item" href="/cn/hymn/ch/12"><span class="hn-sr__bookcol">Chinese<strong>12</strong></span><span class="hn-sr__body"><span class="hn-sr__meta hn-sr__meta--m">Chinese 12 &middot; Chinese</span><span class="hn-sr__t"><mark>测试</mark>诗歌</span></span></a>`

        expect(parseHymnalSearch(html)).toEqual([
            {
                key: "/cn/hymn/ch/12",
                title: "测试诗歌",
                artist: "",
                info: "Chinese 12"
            }
        ])
    })

    it("converts stanzas and repeats a single chorus after every verse", () => {
        const verse = (n: number, lines: string[]) => `<div data-type="verse" class="verse "><div class="verse-num"><span>${n}</span></div><div class="text-container">${lines.join("<br/>")}</div><div class="chord-container hidden"><div class="line">G</div></div></div>`
        const html = `<title>测试诗歌 – 中文诗歌 12 | hymnal.net</title>
            <article data-end="" class="js-stanzas">
            ${verse(1, [A, B])}
            <div data-type="chorus" class="verse " role="group"><div class="empty-num">&nbsp;</div><div class="chorus text-container" data-label="副歌">${E}<br/>${F}</div><div class="chorus chord-container hidden"></div></div>
            ${verse(2, [C, D])}
            ${verse(3, [J, K])}
            </article>`

        expect(parseHymnalSong(html)).toBe(["Number=12", `[Verse 1]\n${A}\n${B}`, `[Chorus]\n${E}\n${F}`, `[Verse 2]\n${C}\n${D}`, `[Chorus]\n${E}\n${F}`, `[Verse 3]\n${J}\n${K}`, `[Chorus]\n${E}\n${F}`].join("\n\n"))
    })
})

describe("credits without a colon", () => {
    it("are only removed above the lyrics", () => {
        expect(lyricsToText("測試\n作词 甲\n作曲 乙\n\n第一行\n曲 終人散", "測試")).toBe("Author=甲\nComposer=乙\n\n第一行\n曲 終人散")
    })
})
