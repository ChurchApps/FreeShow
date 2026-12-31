import { expect, test } from "@playwright/test"
import { _electron as electron } from "playwright"
import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { createServer, normalizePath } from "vite"

test("output keeps shared lyrics mounted and cancels interrupted movement", async ({}, testInfo) => {
    const server = await createServer({ server: { port: 0, strictPort: false, hmr: false }, optimizeDeps: { include: ["json-bible/lib/Bible", "@tanstack/pacer"] } })
    await server.listen()
    const main = testInfo.outputPath("carousel.cjs")
    writeFileSync(
        main,
        `const {app,BrowserWindow}=require("electron")
        app.whenReady().then(()=>{global.win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}}); global.win.loadURL("about:blank")})`
    )
    const app = await electron.launch({ args: [main, "--no-sandbox"] })
    try {
        const page = await app.firstWindow()
        const errors: string[] = []
        page.on("pageerror", (error) => errors.push(error.message))
        await page.route("**/fixture", (route) => route.fulfill({ contentType: "text/html", body: '<link rel="stylesheet" href="/global.css"><div id="target" style="width:1920px;height:1080px"></div>' }))
        await page.goto(server.resolvedUrls!.local[0] + "fixture")
        await page.evaluate(
            async (root) => {
                const fixture = window as any
                fixture.root = root
                fixture.api = { send() {}, receive() {}, removeListener() {} }
                const { default: Output } = await import(root + "/components/output/Output.svelte")
                const { starterBoxes } = await import(root + "/components/output/layers/lyricsCarousel.ts")
                const { showsCache, templates, styles, outputs } = await import(root + "/stores.ts")
                const refs = [..."ABCDEFG"].map((id) => ({ id }))
                const item = (value: string) => ({ style: "", lines: [{ align: "", text: [{ style: "", value }] }] })
                const slides = Object.fromEntries(refs.map(({ id }) => [id, { id, items: [item(id), { ...item("hidden"), bindings: ["other"] }] }]))
                const song = { slides, settings: { activeLayout: "L" }, layouts: { L: { slides: refs } } }
                showsCache.set({ song, other: song })
                const template = { items: [...starterBoxes(), { type: "icon", style: "width:20px;height:20px;" }], settings: { lyricsCarousel: true } }
                // A formatting boundary inside a token must not split the slot.
                template.items[1].lines[0].text = [
                    { style: "", value: "{slide_" },
                    { style: "", value: "text}" }
                ]
                templates.set({ foo: template })
                fixture.updateTemplate = (items: any[]) => templates.set({ foo: { ...template, items } })
                fixture.boxes = template.items
                fixture.blank = () => {
                    slides.C.items = []
                }
                fixture.multiple = () => {
                    slides.C.items = [item("二"), item("One")]
                }
                fixture.bilingual = () => {
                    const original = item("English")
                    original.style = "top:240px;"
                    original.lines[0].text[0].style = "font-size:55px;font-weight:bold;"
                    const translation = item("Nederlands")
                    translation.style = "top:581px;"
                    translation.lines[0].text[0].style = "font-size:40px;font-weight:normal;"
                    slides.C.items = [original, translation]
                }
                fixture.reveal = () => {
                    slides.C.items = [{ ...item("unrevealed"), clickReveal: true }]
                }
                outputs.set({ main: { name: "Main", style: "standard", out: {} } })
                let component: any
                fixture.go = (index: number, duration = 0, id = "song") => {
                    styles.set({ standard: { name: "standard", template: "foo", transition: { text: { type: "fade", duration, easing: "linear" } } } })
                    const props = { style: "width:100%;", outputId: "main", outOverride: { slide: index < 0 ? null : { id, index, layout: "L" } } }
                    if (component) component.$set(props)
                    else component = new Output({ target: document.getElementById("target"), props })
                }
                fixture.go(1)
            },
            "/@fs/" + normalizePath(resolve("src/frontend")).replace(/^\//, "")
        )

        const lyrics = page.locator(".lyric")
        await expect(lyrics).toHaveText(["A", "B", "C"])
        await expect(page.locator(".item")).toHaveCount(4)
        const b = page.locator('[data-occurrence="1"] .item')
        const top = () => b.evaluate((e) => e.getBoundingClientRect().top)
        const center = await top()
        const go = (index: number, id = "song") => page.evaluate(([i, name]) => (window as any).go(i, 600, name), [index, id])
        await page.evaluate(() => {
            ;(window as any).previous = [...document.querySelectorAll(".lyric")].slice(1)
        })
        await go(2)
        await expect(lyrics).toHaveCount(4)
        await expect.poll(top).toBeLessThan(center)
        await go(1)
        await expect(lyrics).toHaveText(["A", "B", "C"])
        expect(await top()).toBeCloseTo(center)
        expect(await page.evaluate(() => (window as any).previous.every((node: Element) => node.isConnected))).toBe(true)
        await go(5)
        await expect(lyrics).toHaveCount(6)
        await go(2)
        await expect(lyrics).toHaveText(["B", "C", "D"])
        await go(3)
        await expect(lyrics).toHaveCount(4)
        await go(0, "other")
        await expect(lyrics).toHaveText(["A", "B"])
        await go(-1)
        await expect(lyrics).toHaveCount(0)

        await page.evaluate(() => {
            const f = window as any
            f.blank()
            f.go(2)
        })
        await expect(lyrics).toHaveCount(0)
        await page.evaluate(() => {
            const f = window as any
            f.multiple()
            f.go(2, 0, "other")
        })
        await expect(lyrics).toHaveText(["B", /One\s*二/, "D"])
        await page.evaluate(() => {
            const f = window as any
            f.bilingual()
            f.go(2)
        })
        const pair = page.locator('[data-occurrence="2"] .textContainer')
        await expect(pair).toHaveText(["English", "Nederlands"])
        await expect(pair.first()).toHaveCSS("font-weight", "700")
        await expect(pair.last()).toHaveCSS("font-weight", "400")
        const relativeSize = () => pair.evaluateAll((nodes) => nodes.map((node) => parseFloat(getComputedStyle(node).fontSize)).reduce((a, b) => a / b))
        await expect.poll(relativeSize).toBeCloseTo(55 / 40)
        await go(3)
        await expect(lyrics).toHaveCount(4)
        await expect(lyrics).toHaveCount(3)
        await expect(pair).toHaveText(["English", "Nederlands"])
        await expect.poll(relativeSize).toBeCloseTo(55 / 40)
        await page.evaluate(() => {
            const f = window as any
            f.reveal()
            f.go(1)
        })
        await expect(lyrics).toHaveText(["A", "B"])
        await page.evaluate(() => {
            const f = window as any
            f.updateTemplate([...f.boxes, f.boxes[1]])
        })
        await expect(lyrics).toHaveCount(0)
        await expect(page.locator("#target")).toHaveText("B")
        await go(-1)

        await page.evaluate(async () => {
            const fixture = window as any
            const { default: Editor } = await import(fixture.root + "/components/edit/tools/TemplateStyle.svelte")
            const { templates, activeEdit } = await import(fixture.root + "/stores.ts")
            fixture.historyActions = await import(fixture.root + "/components/helpers/history.ts")
            activeEdit.set({ id: "new", type: "template", items: [] })
            templates.set({ new: { name: "New", items: [] } })
            templates.subscribe((values: any) => (fixture.edited = values.new))
            new Editor({ target: document.body, props: { allSlideItems: [] } })
        })
        await page.locator('[data-title="edit.lyrics_carousel"]').evaluate((el: HTMLElement) => el.click())
        await page.getByText("edit.carousel_setup", { exact: true }).evaluate((el: HTMLElement) => el.click())
        const count = () => page.evaluate(() => (window as any).edited.items.length)
        expect(await count()).toBe(3)
        await page.evaluate(() => (window as any).historyActions.undo())
        expect(await count()).toBe(0)
        await page.evaluate(() => (window as any).historyActions.redo())
        expect(await count()).toBe(3)
        expect(await page.evaluate(() => (window as any).edited.settings.lyricsCarousel)).toBe(true)
        const restored = await page.evaluate(async () => {
            const fixture = window as any
            const { duplicate } = await import(fixture.root + "/components/helpers/clipboard.ts")
            const { save } = await import(fixture.root + "/utils/save.ts")
            const { receiveOUTPUTasOUTPUT } = await import(fixture.root + "/utils/receivers.ts")
            const { templates } = await import(fixture.root + "/stores.ts")
            duplicate({ id: "template", data: ["new"] })
            let serialized = ""
            fixture.api.send = (_channel: string, message: any) => {
                if (message.data?.TEMPLATES) serialized = JSON.stringify(message.data.TEMPLATES)
            }
            save()
            templates.set({})
            receiveOUTPUTasOUTPUT.TEMPLATES(JSON.parse(serialized))
            let result: any[] = []
            templates.subscribe((values: any) => (result = Object.values(values).map((value: any) => [value.settings.lyricsCarousel, value.items.length])))()
            return result
        })
        expect(restored).toEqual([
            [true, 3],
            [true, 3]
        ])
        expect(errors).toEqual([])
    } finally {
        await app.close()
        await server.close()
    }
})
