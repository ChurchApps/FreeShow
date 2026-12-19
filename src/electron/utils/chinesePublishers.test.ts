import { mkdtemp, readFile, rm } from "fs/promises"
import os from "os"
import path from "path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getCantonDetailUrl, isExactTitle, matchLyrics, matchTitles, normalizeForSearch, parseCantonSitemap, parseCantonSong, parseJoshuaAlbum, parseJoshuaAlbumIds, parseLambList, parseLambPageCount, parseLambSong, parseSonPages, parseSonSongs, parseSopSongs } from "./chinesePublishers"
import { ChineseSongIndex } from "./chineseSongIndex"

// all lyrics in here are made up

const sopRow = (title: string, lyrics: string, album = "專輯甲") => `<tr class="row-2">\n<td class="column-1">${title}</td><td class="column-2">作曲人</td><td class="column-3">作詞人</td><td class="column-4">${album}</td><td class="column-5">系列</td><td class="column-6">D</td><td class="column-7">${lyrics}</td>\n</tr>`
const SOP = `<table id="tablepress-3"><tr class="row-1"><th class="column-1">曲名</th></tr>${sopRow("測試之歌", "第一行<br />\n第二行<br />\n<br />\n副歌一<br />\n副歌二")}${sopRow("測試之歌", "第一行<br />\n第二行<br />\n<br />\n副歌一<br />\n副歌二", "專輯乙")}${sopRow("沒有歌詞", "")}</table>`

describe("publisher pages", () => {
    it("reads the Stream of Praise table, without duplicates and empty songs", () => {
        const songs = parseSopSongs(SOP)
        expect(songs).toHaveLength(1)
        expect(songs[0]).toMatchObject({ title: "測試之歌", artist: "讚美之泉", info: "專輯甲" })
        expect(songs[0].lyrics).toBe("Author=作詞人\nComposer=作曲人\nKey=D\nPublisher=讚美之泉\n\n第一行\n第二行\n\n副歌一\n副歌二")
    })

    it("reads Joshua Band albums", () => {
        expect(parseJoshuaAlbumIds(`<a href="?menu=album&menu_id=0&album_id=20">a</a><a href="?menu=album&amp;album_id=20">b</a><a href="?album_id=3">c</a>`)).toEqual(["20", "3"])

        const track = (title: string, lyrics: string) => `<div class="track"> <div class="title pull-left">${title}</div> <div class="black-box track-preview"><!-- <audio></audio> --><audio controls>Not supported</audio></div><p>${lyrics}</p><div class="close"></div></div>`
        const songs = parseJoshuaAlbum(`<h2 class="album-title">專輯</h2>${track("1. 測試 / Test", "第一行<br />\n第二行<br />\n<br />\n第三行")}${track("2. 演奏", "")}`, "20")
        expect(songs).toEqual([
            {
                key: "20-1",
                title: "測試 / Test",
                artist: "約書亞樂團",
                info: "專輯",
                lyrics: "Publisher=約書亞樂團\n\n第一行\n第二行\n\n第三行"
            }
        ])
    })

    it("restores missing line breaks in the Stream of Praise table", () => {
        const text = "這是第一行\u3000有空格 這是第二行\u3000也有空格 這是第三行  Sing a new song 這是第五行\u3000繼續唱 這是第六行\u3000最後一行在這裡結束"
        expect(parseSopSongs(sopRow("測試", text))[0].lyrics?.split("\n\n").slice(1)).toEqual(["這是第一行 有空格\n這是第二行 也有空格\n這是第三行", "Sing a new song\n這是第五行 繼續唱\n這是第六行 最後一行在這裡結束"])
    })

    it("restores line breaks next to non-breaking spaces", () => {
        const text = "這是第一行的歌詞\u00a0\u00a0 這是第二行\u00a0 有空格\u00a0\u00a0  這是第三行 \u00a0 也有空格\u00a0\u00a0\u00a0 這是第四行的歌詞在這裡結束了"
        expect(parseSopSongs(sopRow("測試", text))[0].lyrics?.split("\n\n").slice(1)).toEqual(["這是第一行的歌詞\n這是第二行 有空格", "這是第三行 也有空格\n這是第四行的歌詞在這裡結束了"])
    })

    it("keeps backing vocals in brackets as text", () => {
        expect(parseSopSongs(sopRow("測試", "[Verse]<br />第一行<br />[和聲]<br />第二行"))[0].lyrics?.split("\n\n").slice(1)).toEqual(["[Verse]\n第一行\n(和聲)\n第二行"])
    })

    it("removes the title & credits from Joshua Band lyrics", () => {
        const html = `<div class="track"><div class="title pull-left">1. 測試 / Test</div><audio></audio><p>測試 /Test<br>詞 Lyricist ：某人 Some One<br>曲 / 別人<br>中譯英 Translator：譯者<br><br>Verse1<br>第一行<br>CHORUS:<br>他說：第二行</p></div>`
        expect(parseJoshuaAlbum(html, "1")[0].lyrics).toBe("Author=某人 Some One\nComposer=別人\nPublisher=約書亞樂團\n\n[Verse 1]\n第一行\n\n[Chorus]\n他說：第二行")
    })

    it("removes Joshua Band credits without a colon", () => {
        const lyrics = (text: string) => parseJoshuaAlbum(`<div class="track"><div class="title">1. 測試 / Test</div><audio></audio><p>${text.replace(/\n/g, "<br>")}</p></div>`, "1")[0].lyrics!.split("\n\n")

        expect(lyrics("詞 甲 & 乙\n曲 甲\n演 唱 丙\n\n©2014 甲、乙/\nadmin by 某協會\n\n第一行\n第二行")).toEqual(["Author=甲 & 乙\nComposer=甲\nCopyright=2014 甲、乙 / admin by 某協會\nPublisher=約書亞樂團", "第一行\n第二行"])
        expect(lyrics("Words and Music by\nSome One, Any One\n中譯詞 丁 / 演唱 丙\n第一行")).toEqual(["Author=Some One, Any One\nComposer=Some One, Any One\nPublisher=約書亞樂團", "第一行"])
        expect(lyrics("詞/曲：甲 A、\n乙 B\n英譯詞：丁\n第一行\n官方樂譜")).toEqual(["Author=甲 A、 乙 B\nComposer=甲 A、 乙 B\nPublisher=約書亞樂團", "第一行"])
        expect(lyrics("曲 甲 詞 乙\n第一行\n-\n吉他Guitar：丙")).toEqual(["Author=乙\nComposer=甲\nPublisher=約書亞樂團", "第一行"])
        expect(lyrics("詞 / 甲、曲 / 乙\n第一行")[0]).toContain("Author=甲\nComposer=乙\n")
        // only above the lyrics
        expect(lyrics("第一行\n曲 終人散").at(-1)).toBe("第一行\n曲 終人散")
    })

    it("reads Son Music album pages", () => {
        expect(parseSonPages(`<a href="/pages/a-lyrics"></a><a href="/pages/a-lyrics"></a><a href="/pages/about"></a>`)).toEqual(["/pages/a-lyrics"])
        expect(parseSonPages(`<a href="/en/pages/a-lyrics"></a><a href="/zh-cn/pages/b-lyrics"></a>`)).toEqual(["/pages/a-lyrics", "/pages/b-lyrics"])

        const html = `<main><p>《專輯》<br>專輯歌詞</p><p>《專輯》專輯歌詞</p><p>track 01 測試 Test</p><p><strong>1. 測試</strong></p><p>詞/曲: 某人 Some One 編曲: 別人<br>主唱: 歌手</p><p>第一\u200b行<br>*第二行<br>*</p><p>Chorus<br>另一行</p><p>經文內容。(詩篇 1:2)</p><p>© 2020 Son Music</p><span>2. 第二首</span><p>曲: 甲 詞： 乙</p><p>第三行</p></main>`
        const songs = parseSonSongs(html, "/pages/a-lyrics")
        expect(songs.map((a) => a.title)).toEqual(["測試", "第二首"])
        expect(songs[0].info).toBe("專輯")
        expect(songs[0].lyrics).toBe("Author=某人 Some One\nComposer=某人 Some One\nPublisher=Son Music 新音樂敬拜創作\n\n第一行\n第二行\n\n[Chorus]\n另一行")
        expect(songs[1].lyrics).toContain("Author=乙\nComposer=甲\n")
    })

    it("reads the Lamb Music list & songs", () => {
        expect(parseLambPageCount("<loc>https://w247.net/songs/</loc><loc>https://w247.net/songs/2/</loc><loc>https://w247.net/songs/12/</loc>")).toBe(12)
        expect(parseLambList(`<a href="/songs/ce-shi/" class="text-lg font-bold"><span>測試</span></a>`)).toEqual([{ key: "/songs/ce-shi/", title: "測試", artist: "小羊詩歌" }])

        const html = `<p>詞、曲：某人</p><div data-pagefind-body class="prose markdown-content x"> <section><h4 id="a">主歌一<a class="anchor" href="#a"><span>#</span></a></h4><p>第一行<br>\n第二行</p></section> <section><h4>副歌<a class="anchor">#</a></h4><p>副歌一</p></section></div>`
        expect(parseLambSong(html)).toBe("Author=某人\nComposer=某人\nPublisher=小羊詩歌\n\n[Verse 1]\n第一行\n第二行\n\n[Chorus]\n副歌一")
    })

    it("reads the CantonHymn sitemap & songs", () => {
        const sitemap = ["song/%E6%B8%AC%E8%A9%A6", "song-sub/%E6%B8%AC%E8%A9%A6-12", "song/%E6%B8%AC%E8", "owner/x"].map((a) => `<loc>https://cantonhymn.net/${a}</loc>`).join("")
        const songs = parseCantonSitemap(sitemap)
        expect(songs.map((a) => [a.key, a.title])).toEqual([
            ["song/測試", "測試"],
            ["song-sub/測試-12", "測試"]
        ])
        expect(getCantonDetailUrl(songs[1].key)).toBe("https://cantonhymn.net/api/song-detail.php?slug=%E6%B8%AC%E8%A9%A6-12&songHierarchyType=child")

        const currentSong = {
            title: "測試",
            lyrics: "Verse 1 \r\nA.     E/G#.   F#m.\r\n[Bb]第一行\r\n第二[F]行\r\n\r\nAdditional Verse\r\n第三行",
            owner: [{ label: "版權人" }],
            songcomposer: [{ label: "甲" }],
            songlyricist: [{ label: "乙" }],
            songtranslate: [{ label: "丙" }],
            songsinger: [],
            songlanguage: [{ label: "粵語" }],
            songkey: { label: "B♭ / A♯" }
        }
        const song = parseCantonSong(JSON.stringify({ data: { currentSong } }), "song/測試")!
        expect(song).toMatchObject({ artist: "版權人", info: "粵語, 譯: 丙" })
        expect(song.lyrics).toBe("Author=乙 / 譯: 丙\nComposer=甲\nKey=Bb\nPublisher=版權人\n\n[Verse 1]\n第一行\n第二行\n\n[Verse]\n第三行")
        expect(parseCantonSong(`{"data":{"currentSong":null}}`, "x")).toBeNull()
    })
})

describe("matching", () => {
    const song = (title: string, info = "", lyrics = "") => ({ key: title, title, artist: "", searchTitle: normalizeForSearch(title), searchInfo: normalizeForSearch(info), searchLyrics: normalizeForSearch(lyrics) })
    const songs = [song("我爱你耶稣"), song("爱你 (现场)"), song("爱祢", "乐团"), song("别的", "", "第一行，歌词在这里")]

    it("ranks exact titles first and ignores pronoun variants", () => {
        expect(matchTitles(songs, "爱你", 9).map((a) => a.title)).toEqual(["爱祢", "爱你 (现场)", "我爱你耶稣"])
        expect(matchTitles(songs, "爱你 乐团", 9).map((a) => a.title)).toEqual(["爱祢"])
        expect(matchTitles(songs, "乐团", 9)).toEqual([])
        expect(matchTitles(songs, "，", 9)).toEqual([])
    })

    it("ignores the English part of a title", () => {
        expect(matchTitles([song("爱你到底"), song("爱你 / Love You")], "爱你", 9).map((a) => a.title)).toEqual(["爱你 / Love You", "爱你到底"])
        expect(isExactTitle(song("爱你 / Love You"), "爱祢")).toBe(true)
        expect(isExactTitle(song("爱你到底"), "爱你")).toBe(false)
    })

    it("finds a song by a line", () => {
        expect(matchLyrics(songs, "第一行 歌词", 9).map((a) => a.title)).toEqual(["别的"])
        expect(matchLyrics(songs, "歌词", 9)).toEqual([])
    })
})

describe("song index", () => {
    let folder = ""
    beforeEach(async () => {
        folder = await mkdtemp(path.join(os.tmpdir(), "fs-index-"))
        vi.spyOn(console, "error").mockImplementation(() => {})
    })
    afterEach(async () => {
        vi.restoreAllMocks()
        await rm(folder, { recursive: true, force: true })
    })

    it("works when other sites are down, and reuses the stored index", async () => {
        const fetchText = vi.fn(async (url: string) => {
            if (url === "https://sop.org/songs/") return SOP
            throw new Error("offline")
        })
        const result = await new ChineseSongIndex(folder, fetchText).search("测试之歌")
        expect(result.complete).toBe(false)
        expect(result.official.map((a) => [a.source, a.title])).toEqual([["Stream of Praise", "測試之歌"]])
        expect(JSON.parse(await readFile(path.join(folder, "sop.json"), "utf8")).songs).toHaveLength(1)

        const offline = vi.fn(async () => Promise.reject(new Error("offline")))
        const index = new ChineseSongIndex(folder, offline)
        const stored = await index.search("測試之歌")
        expect(stored.official).toHaveLength(1)
        expect(await index.get(stored.official[0])).toContain("第一行")
        expect(offline).not.toHaveBeenCalledWith("https://sop.org/songs/")
    })

    it("retries a failed request once", async () => {
        let failed = false
        const index = new ChineseSongIndex(folder, async (url) => {
            if (url !== "https://sop.org/songs/") throw new Error("offline")
            if (failed) return SOP
            failed = true
            throw new Error("timeout")
        })
        expect((await index.search("測試之歌")).official).toHaveLength(1)
    })
})
