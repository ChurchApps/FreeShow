import { expect, test } from "@playwright/test"
import { _electron as electron, type ElectronApplication, type Page } from "playwright"
import { execFileSync, spawn, type ChildProcess } from "child_process"
import fs from "fs"
import path from "path"
import tmp from "tmp"
import { startMockChurchToolsServer, type MockChurchToolsServer } from "./mockChurchToolsServer"

const ROOT = path.resolve(__dirname, "../..")

async function ensureDevServer(): Promise<ChildProcess | undefined> {
    const url = "http://127.0.0.1:3000/"
    const isViteDevServer = async () => {
        try {
            const response = await fetch(url)
            const html = await response.text()
            return response.ok && html.includes("src/frontend/main.ts")
        } catch {
            return false
        }
    }

    if (await isViteDevServer()) return undefined

    const server = spawn(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "3000", "--strictPort"], { cwd: ROOT, env: { ...process.env, NODE_ENV: "development" }, stdio: "ignore" })

    for (let attempt = 0; attempt < 120; attempt++) {
        if (server.exitCode !== null) throw new Error("Vite dev server exited before becoming ready.")
        if (await isViteDevServer()) return server
        await new Promise((resolve) => setTimeout(resolve, 500))
    }

    server.kill("SIGTERM")
    throw new Error("Vite dev server did not become ready on http://127.0.0.1:3000.")
}

async function getMainWindow(app: ElectronApplication): Promise<Page> {
    for (let attempt = 0; attempt < 120; attempt++) {
        for (const window of app.windows()) {
            const url = window.url()
            if (!url.includes("index.html") && !url.includes("localhost:3000")) continue
            const hasMainNavigation = await window
                .locator(".top")
                .first()
                .isVisible()
                .catch(() => false)
            const hasProjectAction = await window
                .getByText("New project", { exact: true })
                .isVisible()
                .catch(() => false)
            if (hasMainNavigation || hasProjectAction) return window
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error(`FreeShow main window did not become interactive. Windows: ${JSON.stringify(app.windows().map((window) => ({ url: window.url(), title: window.title() })))}`)
}

test("ChurchTools import: event selection, preview and automatic project opening", async () => {
    test.setTimeout(300_000)

    // Isolated FreeShow profile and data directory, connected to a local mock
    // ChurchTools API so the test needs no real credentials or network access.
    let mock: MockChurchToolsServer | undefined = await startMockChurchToolsServer()
    const store = tmp.dirSync({ unsafeCleanup: true })
    const data = tmp.dirSync({ unsafeCleanup: true })
    const chromium = tmp.dirSync({ unsafeCleanup: true })
    fs.writeFileSync(path.join(store.name, "config.json"), JSON.stringify({ loaded: true, dataPath: data.name, bounds: { width: 1400, height: 900, x: 0, y: 0 } }))
    fs.writeFileSync(
        path.join(store.name, "settings.json"),
        JSON.stringify({
            initialized: true,
            language: "en",
            alertUpdates: false,
            contentProviderData: { churchtools: { baseUrl: mock.baseUrl, pat: mock.token, autoImport: false } }
        })
    )
    fs.writeFileSync(path.join(store.name, "settings_synced.json"), "{}")

    let app: ElectronApplication | undefined
    let viteProcess: ChildProcess | undefined
    try {
        // Electron loads compiled main-process files, while its renderer uses Vite.
        execFileSync(process.execPath, [path.join(ROOT, "node_modules/typescript/bin/tsc"), "--p", "config/typescript/tsconfig.electron.json"], {
            cwd: ROOT,
            stdio: "inherit"
        })
        viteProcess = await ensureDevServer()

        app = await electron.launch({
            args: [".", "--no-sandbox", `--user-data-dir=${chromium.name}`],
            cwd: ROOT,
            env: { ...process.env, NODE_ENV: "development", FS_MOCK_STORE_PATH: store.name }
        })
        const appStorePaths = {
            projects: path.join(store.name, "projects.json"),
            settings: path.join(store.name, "settings.json")
        }
        const page = await getMainWindow(app)
        // Development mode docks DevTools, which shrinks the renderer viewport
        // until the main panels overlap. The test exercises the app UI, not DevTools.
        await app.evaluate(({ BrowserWindow }) => {
            for (const window of BrowserWindow.getAllWindows()) window.webContents.closeDevTools()
        })
        await page.waitForTimeout(500)
        const consoleErrors: string[] = []
        const dialogs: string[] = []
        let resolveDialog: ((message: string) => void) | undefined
        page.on("dialog", async (dialog) => {
            const message = dialog.message()
            dialogs.push(message)
            resolveDialog?.(message)
            await dialog.accept()
        })
        page.on("pageerror", (error) => consoleErrors.push(error.message))
        page.on("console", (message) => {
            if (message.type() === "error") consoleErrors.push(message.text())
        })

        await page.waitForLoadState("domcontentloaded").catch(() => {})
        await page.locator("body").waitFor({ state: "visible", timeout: 30_000 })
        await page.locator(".popup button.start, .top").first().waitFor({ state: "visible", timeout: 60_000 })
        const setupStart = page.locator(".popup button.start")
        if (await setupStart.count()) {
            await page.locator(".popup .dropdown-trigger").first().click()
            await page.locator(".popup li[role=option]").filter({ hasText: "English" }).first().click()
            await page.locator(".popup .button-trigger").first().click()
            await setupStart.click()
            const skip = page.locator("#guideButtons").getByText("Skip")
            if (await skip.count()) await skip.click()
        }

        // Dismiss remaining startup popups (update notice, release notes, ...) so
        // they cannot intercept the first real click.
        for (let attempt = 0; attempt < 4; attempt++) {
            const close = page.locator(".popup .popup-close:visible").first()
            if (!(await close.count())) break
            await close.click()
            await page.waitForTimeout(250)
        }

        // Open a throwaway project/show so the normal Shows drawer and import action are available.
        const newProject = page.getByText("New project", { exact: true }).first()
        if (await newProject.count()) {
            await newProject.click()
            await page.getByText("New show", { exact: true }).first().click()
            await expect(page.locator("#name")).toBeVisible()
            await page.locator("#name").fill("ChurchTools Playwright Test")
            await page.getByText("Quick Lyrics").click()
            await page.getByPlaceholder("[Verse]").fill("[Verse]\nTest lyric line one\nTest lyric line two\n\n[Chorus]\nTest chorus")
            await page.getByTestId("create.show.popup.new.show").click()
        }

        await page.getByRole("button", { name: "Shows", exact: true }).first().click()
        await page.getByRole("button", { name: /^All/ }).first().click()
        const importButton = page.getByRole("button", { name: "Import", exact: true }).first()
        await expect(importButton).toBeVisible({ timeout: 30_000 })
        await importButton.click()
        const churchToolsButton = page.locator('button:has(img[alt="churchtools-logo"])').first()
        await expect(churchToolsButton).toBeVisible()
        await expect(churchToolsButton).toBeEnabled()
        await churchToolsButton.click()

        // The event chooser must make a real authenticated request to ChurchTools.
        await expect(page.locator(".churchtools-event-selection")).toBeVisible({ timeout: 15_000 })
        await expect(page.locator(".loading-state")).toHaveCount(0, { timeout: 60_000 })

        // Only events with an agenda are listed, and each entry previews its content.
        await expect(page.locator(".churchtools-event-selection .event-card", { hasText: "Mock Gebetsabend" })).toHaveCount(0)
        await expect(page.locator(".churchtools-event-selection .next-event-card .event-counts")).toContainText("7 items")
        await expect(page.locator(".churchtools-event-selection .next-event-card .event-counts")).toContainText("1 song")

        // A token that cannot read any agenda must still produce an event list
        // (the user then sees a warning instead of an empty dialog).
        const refreshEvents = page.locator(".churchtools-event-selection .selection-header button")
        mock.setResponse("/api/events/1001/agenda", { status: 403, body: { error: "forbidden" } })
        await refreshEvents.click()
        await expect(page.locator(".churchtools-event-selection .loading-state")).toHaveCount(0, { timeout: 60_000 })
        await expect(page.locator(".churchtools-event-selection .event-card", { hasText: "Mock Gebetsabend" })).toHaveCount(1, { timeout: 30_000 })
        await expect(page.locator(".churchtools-event-selection .agenda-warning").first()).toBeVisible()

        // Event rows must keep their natural height instead of shrinking into each other.
        const eventBoxes = await page.locator(".churchtools-event-selection .next-event-card, .churchtools-event-selection .event-card").evaluateAll((elements) =>
            elements.map((element) => {
                const rect = element.getBoundingClientRect()
                return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, text: (element.textContent || "").trim().slice(0, 40) }
            })
        )
        for (let i = 0; i < eventBoxes.length; i++) {
            expect(eventBoxes[i].height, `event "${eventBoxes[i].text}" is clipped`).toBeGreaterThan(40)
            for (let j = i + 1; j < eventBoxes.length; j++) {
                const a = eventBoxes[i]
                const b = eventBoxes[j]
                const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
                expect(overlaps, `events "${a.text}" and "${b.text}" overlap`).toBe(false)
            }
        }

        mock.setResponse("/api/events/1001/agenda", null)
        await refreshEvents.click()
        await expect(page.locator(".churchtools-event-selection .loading-state")).toHaveCount(0, { timeout: 60_000 })
        await expect(page.locator(".churchtools-event-selection .event-card", { hasText: "Mock Gebetsabend" })).toHaveCount(0, { timeout: 30_000 })

        const eventCards = page.locator(".churchtools-event-selection .event-card")
        const nextEventCard = page.locator(".churchtools-event-selection .next-event-card")
        const eventCount = (await eventCards.count()) + (await nextEventCard.count())
        if (!eventCount) {
            const state = await page.locator(".churchtools-event-selection").innerText()
            throw new Error(`ChurchTools returned no selectable events. UI state: ${state}`)
        }

        // Expired events are hidden by default and can be revealed explicitly.
        const expiredCard = page.locator(".churchtools-event-selection .event-card", { hasText: "Mock Adventskonzert" })
        await expect(expiredCard).toHaveCount(0)
        await page.locator(".churchtools-event-selection .event-filters [role=checkbox]", { hasText: "Show expired events" }).click()
        await expect(expiredCard).toHaveCount(1, { timeout: 30_000 })

        const preview = page.locator(".churchtools-import-preview")

        // The last service is a past event: it must open with a complete agenda
        // and no missing icons (missing icons render as a grey circle).
        await expiredCard.click()
        await expect(preview).toBeVisible({ timeout: 30_000 })
        await expect(page.locator(".churchtools-import-preview .event-subtitle")).toContainText("Mock Adventskonzert")
        const pastAgendaRows = await page.locator(".agenda-item").evaluateAll((rows) =>
            rows.map((row) => {
                const checkbox = row.querySelector("[role=checkbox]")
                const svg = row.querySelector("svg")
                return {
                    text: (row.textContent || "").trim().slice(0, 40),
                    checked: checkbox?.getAttribute("aria-checked"),
                    disabled: checkbox?.getAttribute("tabindex") === null,
                    fallback: !!svg && svg.innerHTML.includes("M12 2C6.47")
                }
            })
        )
        console.log("Past service agenda rows:", pastAgendaRows)
        expect(pastAgendaRows.length).toBeGreaterThanOrEqual(8)
        expect(pastAgendaRows.filter((row) => row.fallback)).toEqual([])

        await page.locator("#churchtools-tab-songs").click()
        const pastSongRows = await page.locator(".song-card").evaluateAll((cards) =>
            cards.map((card) => {
                const checkbox = card.querySelector("[role=checkbox]")
                const svg = card.querySelector("svg")
                return { text: (card.textContent || "").trim().slice(0, 40), checked: checkbox?.getAttribute("aria-checked"), fallback: !!svg && svg.innerHTML.includes("M12 2C6.47") }
            })
        )
        console.log("Past service song rows:", pastSongRows)
        expect(pastSongRows.length).toBeGreaterThan(0)
        expect(pastSongRows.filter((row) => row.fallback)).toEqual([])

        await page.locator(".churchtools-import-preview .popup-actions").getByRole("button", { name: "Go back", exact: true }).click()
        await expect(preview).toHaveCount(0)

        let eventName = ""
        let eventId = ""
        let openedPreview = false
        const preferredEventIndexes = await eventCards.evaluateAll((cards) =>
            cards
                .map((card, index) => ({ index, service: (card.textContent || "").includes("Gottesdienst") }))
                .sort((a, b) => Number(b.service) - Number(a.service))
                .map((item) => item.index)
        )
        if (await nextEventCard.count()) {
            eventName = (await nextEventCard.locator(".event-title").innerText()).trim()
            eventId = (await nextEventCard.locator(".event-info").getAttribute("data-event-id")) || ""
            await nextEventCard.getByRole("button", { name: "Review first", exact: true }).click()
            await preview.waitFor({ state: "visible", timeout: 20_000 })
            openedPreview = true
        }
        for (let index = 0; index < (await eventCards.count()) && !openedPreview; index++) {
            const eventCard = eventCards.nth(preferredEventIndexes[index])
            eventName = (await eventCard.locator(".event-title").innerText()).trim()
            eventId = (await eventCard.locator(".event-info").getAttribute("data-event-id")) || ""
            const dialogResult = new Promise<string>((resolve) => {
                resolveDialog = resolve
            })
            await eventCard.click()
            const result = await Promise.race([
                preview
                    .waitFor({ state: "visible", timeout: 20_000 })
                    .then(() => "preview")
                    .catch(() => "timeout"),
                dialogResult
            ])
            resolveDialog = undefined
            if (result === "preview") {
                openedPreview = true
                break
            }
            if (typeof result === "string" && result.toLowerCase().includes("keine agenda")) {
                continue
            }
            throw new Error(`Event "${eventName}" did not load a preview. Result: ${result}. Dialogs: ${dialogs.join(" | ")}`)
        }
        if (!openedPreview) {
            throw new Error(`No upcoming event had an importable agenda. Tried ${eventCount} events. Dialogs: ${dialogs.join(" | ")}`)
        }
        await expect(page.locator(".churchtools-import-preview .event-subtitle")).toContainText(eventName)
        await expect(page.locator(".agenda-list")).toBeVisible()

        const agendaCount = await page.locator(".agenda-item").count()
        const songAgendaCount = await page.locator(".agenda-item.song").count()
        const previewText = await page.locator(".churchtools-import-preview").innerText()
        if (!agendaCount) throw new Error(`Event "${eventName}" produced an empty agenda preview.`)

        async function openPreviewTab(id: string): Promise<boolean> {
            const tab = page.locator(`#churchtools-tab-${id}`)
            if (!(await tab.count())) return false
            await tab.click()
            return true
        }

        // Verify per-song selection is interactive and reversible.
        if (await openPreviewTab("songs")) {
            const songCheckboxes = page.locator(".songs-list [role=checkbox]")
            if (await songCheckboxes.count()) {
                const firstSong = songCheckboxes.first()
                await expect(firstSong).toHaveAttribute("aria-checked", "true")
                await firstSong.click()
                await expect(firstSong).toHaveAttribute("aria-checked", "false")
                await firstSong.click()
                await expect(firstSong).toHaveAttribute("aria-checked", "true")
            }
        }

        // The first click on a Bible verse or service row must actually deselect it.
        if (await openPreviewTab("bible")) {
            const verseCheckboxes = page.locator(".verse-list [role=checkbox]")
            if (await verseCheckboxes.count()) {
                const firstVerse = verseCheckboxes.first()
                await expect(firstVerse).toHaveAttribute("aria-checked", "true")
                await firstVerse.click()
                await expect(firstVerse).toHaveAttribute("aria-checked", "false")
                await firstVerse.click()
                await expect(firstVerse).toHaveAttribute("aria-checked", "true")
            }
        }

        if (await openPreviewTab("team")) {
            const serviceCheckboxes = page.locator(".services-list [role=checkbox]")
            if (await serviceCheckboxes.count()) {
                const firstService = serviceCheckboxes.first()
                await expect(firstService).toHaveAttribute("aria-checked", "true")
                await firstService.click()
                await expect(firstService).toHaveAttribute("aria-checked", "false")
                await firstService.click()
                await expect(firstService).toHaveAttribute("aria-checked", "true")
            }
        }

        // Deselect every attachment before confirming. This verifies that the
        // preview's default selection can be explicitly cleared without downloading.
        if (await openPreviewTab("files")) {
            const fileCheckboxes = page.locator(".files-list [role=checkbox]")
            if (await fileCheckboxes.count()) {
                await page.locator(".churchtools-import-preview .batch-actions button").last().click()
                for (let i = 0; i < (await fileCheckboxes.count()); i++) {
                    await expect(fileCheckboxes.nth(i)).toHaveAttribute("aria-checked", "false")
                }

                // Keep only the video selected: it must end up as a playable show
                // in the project instead of being downloaded and then dropped.
                const videoRow = page.locator(".files-list .file-row", { hasText: "Clip.mp4" })
                await expect(videoRow).toHaveCount(1)
                await videoRow.locator("[role=checkbox]").click()
                await expect(videoRow.locator("[role=checkbox]")).toHaveAttribute("aria-checked", "true")
            }
        }

        // Return to the agenda for the screenshot.
        await openPreviewTab("agenda")

        fs.mkdirSync(path.join(ROOT, "test-output", "churchtools"), { recursive: true })
        await page.screenshot({ path: path.join(ROOT, "test-output", "churchtools", "import-preview.png"), fullPage: false })
        const confirm = page.locator(".popup-actions button").last()
        await expect(confirm).toBeEnabled()
        await confirm.click()
        await expect(page.locator(".churchtools-import-preview")).toHaveCount(0, { timeout: 90_000 })

        // The result report summarizes what was imported and opens the project.
        const resultPopup = page.locator(".import-result")
        await expect(resultPopup).toBeVisible({ timeout: 90_000 })
        await expect(resultPopup).toContainText("Import complete")
        await resultPopup.getByRole("button", { name: "Open project", exact: true }).click()
        await expect(resultPopup).toHaveCount(0)
        // The preview closes before the asynchronous save/navigation finishes.
        // Poll the actual FreeShow stores instead of relying on the transient progress popup.
        await expect
            .poll(
                () => {
                    const settings = JSON.parse(fs.readFileSync(appStorePaths.settings, "utf8"))
                    const projects = JSON.parse(fs.readFileSync(appStorePaths.projects, "utf8")).projects || {}
                    return projects[settings.activeProject]?.origin || null
                },
                { timeout: 90_000, intervals: [250, 500, 1_000, 2_000] }
            )
            .toBe("churchtools")

        // The importer must navigate to the newly created ChurchTools project automatically.
        await expect(page.getByText(eventName, { exact: false }).first()).toBeVisible({ timeout: 30_000 })
        const savedSettings = JSON.parse(fs.readFileSync(appStorePaths.settings, "utf8"))
        const projectStore = JSON.parse(fs.readFileSync(appStorePaths.projects, "utf8"))
        const savedProjects = projectStore.projects || {}
        const activeImportedProject = savedProjects[savedSettings.activeProject]
        console.log("Post-import persistence:", {
            activeProject: savedSettings.activeProject,
            projectName: activeImportedProject?.name,
            projectOrigin: activeImportedProject?.origin,
            agendaReferences: activeImportedProject?.shows?.length,
            eventName
        })
        expect(activeImportedProject?.origin).toBe("churchtools")
        expect(activeImportedProject?.name).toContain(eventName)
        expect(activeImportedProject?.shows?.length).toBeGreaterThan(0)
        expect(songAgendaCount).toBeGreaterThan(0)
        const importedShows = activeImportedProject.shows.filter((item: any) => item.type === "show")
        const importedShowCount = importedShows.length
        expect(importedShowCount).toBeGreaterThanOrEqual(songAgendaCount)
        const importedShowNames = importedShows.map((item: any) => String(item.name || ""))
        const importedItemNames = activeImportedProject.shows.map((item: any) => item.name || "")

        // Compare the mock ChurchTools song names with the show references persisted by FreeShow.
        if (!eventId) throw new Error("The selected ChurchTools event card did not expose its event ID.")
        expect(eventId).toBe("1001")
        const sourceSongs = mock.eventSongs as Array<{ name?: string; arrangements?: Array<{ id?: number; isDefault?: boolean; files?: Array<{ name?: string }> }> }>
        const sourceSongNames = sourceSongs.map((song) => String(song.name || "").trim()).filter(Boolean)
        const normalizeSongName = (name: string) => name.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase("de")
        const missingSongNames = sourceSongNames.filter((name) => !importedShowNames.some((importedName) => normalizeSongName(importedName) === normalizeSongName(name)))
        const expectedSkippedSongNames = sourceSongs
            .filter((song) => {
                const arrangements = Array.isArray(song.arrangements) ? song.arrangements : []
                const arrangement = arrangements.find((item) => item.isDefault) || arrangements[0]
                return !(arrangement?.files || []).some((file) => /\.(?:sng|txt)$/i.test(file.name || ""))
            })
            .map((song) => String(song.name || "").trim())
            .filter(Boolean)
        console.log("ChurchTools song import comparison:", { sourceSongCount: sourceSongNames.length, importedShowCount, sourceSongNames, importedShowNames, expectedSkippedSongNames, missingSongNames })
        expect(missingSongNames, "Only ChurchTools songs without any selected .sng/.txt lyric file may be skipped.").toEqual(expectedSkippedSongNames)
        if (expectedSkippedSongNames.length) {
            await expect(page.locator(".toast")).toContainText(`${expectedSkippedSongNames.length} unmatched song(s) were skipped because ChurchTools provided no lyrics.`, { timeout: 10_000 })
        }

        const slideTexts = await page.locator(".slide").allInnerTexts()
        expect(slideTexts.some((text) => text.trim().length > 0)).toBe(true)

        // The imported video is a real show with one video slide.
        const videoShowName = "Video, Clip.mp4"
        expect(importedItemNames).toContain(videoShowName)
        const videoShowPath = path.join(data.name, "Shows", `${videoShowName}.show`)
        await expect.poll(() => fs.existsSync(videoShowPath), { timeout: 30_000 }).toBe(true)
        const [, videoShow] = JSON.parse(fs.readFileSync(videoShowPath, "utf8"))
        expect(Object.keys(videoShow.slides || {})).toHaveLength(1)
        const videoLayout = Object.values(videoShow.layouts || {})[0] as any
        expect(videoLayout?.slides).toHaveLength(1)
        const videoBackground = videoLayout.slides[0].background
        expect(videoShow.media[videoBackground].path).toMatch(/\.mp4$/)

        // A double-click on a ChurchTools calendar event opens its import preview directly.
        await page.keyboard.press("Control+g")
        const quickSearch = page.locator(".quicksearch")
        await expect(quickSearch).toBeVisible()
        await quickSearch.locator("input").fill("calendar")
        await quickSearch.getByRole("button", { name: "Calendar", exact: false }).first().click()
        // Select the day that holds the event, then use the interactive list entry.
        const calendarDay = page.locator("section.drawer .grid .day", { hasText: "Mock Gottesdienst" }).first()
        await expect(calendarDay).toBeVisible({ timeout: 30_000 })
        await calendarDay.click()
        const calendarEvent = page.locator("section.drawer .event[role=button]", { hasText: "Mock Gottesdienst" }).first()
        await expect(calendarEvent).toBeVisible({ timeout: 30_000 })
        await calendarEvent.dblclick()
        await expect(page.locator(".churchtools-import-preview")).toBeVisible({ timeout: 30_000 })
        await expect(page.locator(".churchtools-import-preview .event-subtitle")).toContainText("Mock Gottesdienst")
        await page.locator(".churchtools-import-preview .popup-actions").getByRole("button", { name: "Cancel", exact: true }).click()
        await expect(page.locator(".churchtools-import-preview")).toHaveCount(0)

        // Persist evidence for debugging and the final report.
        fs.mkdirSync(path.join(ROOT, "test-output", "churchtools"), { recursive: true })
        await page.screenshot({ path: path.join(ROOT, "test-output", "churchtools", "imported-project.png"), fullPage: false })
        fs.writeFileSync(
            path.join(ROOT, "test-output", "churchtools", "last-run.json"),
            JSON.stringify(
                {
                    eventName,
                    eventId,
                    eventCount,
                    agendaCount,
                    songAgendaCount,
                    sourceSongNames,
                    importedShowCount,
                    importedShowNames,
                    expectedSkippedSongNames,
                    missingSongNames,
                    skippedWithoutLyricsWarningVerified: expectedSkippedSongNames.length > 0,
                    hasUmlautInImportedNames: /[ÄÖÜäöüß]/.test(importedItemNames.join(" ")),
                    multilineSlideCount: slideTexts.filter((text) => text.includes("\n")).length,
                    activeProject: savedSettings.activeProject,
                    projectName: activeImportedProject.name,
                    projectOrigin: activeImportedProject.origin,
                    slideCount: slideTexts.length,
                    nonEmptySlideCount: slideTexts.filter((text) => text.trim().length > 0).length,
                    consoleErrors
                },
                null,
                2
            )
        )
        expect(consoleErrors.filter((message) => !/ResizeObserver loop/i.test(message))).toEqual([])
    } finally {
        if (mock) await mock.close()
        if (app) {
            const child = app.process()
            await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => {})
            await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 5_000))])
            if (child.exitCode === null) {
                child.kill("SIGKILL")
                await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 2_000))])
            }
        }
        if (viteProcess && viteProcess.exitCode === null) {
            viteProcess.kill("SIGTERM")
            await Promise.race([new Promise((resolve) => viteProcess?.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 2_000))])
        }
        for (const directory of [store.name, data.name, chromium.name]) {
            fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
        }
    }
})
