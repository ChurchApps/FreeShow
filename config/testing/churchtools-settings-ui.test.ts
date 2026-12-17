import { expect, test } from "@playwright/test"
import { _electron as electron, type ElectronApplication, type Page } from "playwright"
import fs from "fs"
import path from "path"
import tmp from "tmp"
import { startMockChurchToolsServer, type MockChurchToolsServer } from "./mockChurchToolsServer"

const ROOT = path.resolve(__dirname, "../..")

async function getMainWindow(app: ElectronApplication): Promise<Page> {
    for (let attempt = 0; attempt < 120; attempt++) {
        for (const window of app.windows()) {
            if (!window.url().includes("index.html") && !window.url().includes("localhost:3000")) continue
            if (
                await window
                    .locator(".top")
                    .first()
                    .isVisible()
                    .catch(() => false)
            )
                return window
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error("FreeShow main window did not become interactive.")
}

test("ChurchTools settings popup: first connection and connected settings", async () => {
    test.setTimeout(180_000)

    let mock: MockChurchToolsServer | undefined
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
            contentProviderData: { churchtools: { autoSync: false, autoImport: false } }
        })
    )
    fs.writeFileSync(path.join(store.name, "settings_synced.json"), "{}")

    let app: ElectronApplication | undefined
    try {
        mock = await startMockChurchToolsServer()
        app = await electron.launch({
            args: [".", "--no-sandbox", `--user-data-dir=${chromium.name}`],
            cwd: ROOT,
            env: { ...process.env, NODE_ENV: "development", FS_MOCK_STORE_PATH: store.name }
        })
        const page = await getMainWindow(app)
        // Development mode docks DevTools, which shrinks the renderer viewport
        // until the main panels overlap. The test exercises the app UI, not DevTools.
        await app.evaluate(({ BrowserWindow }) => {
            for (const window of BrowserWindow.getAllWindows()) window.webContents.closeDevTools()
        })
        await page.waitForLoadState("domcontentloaded").catch(() => {})
        // Let the window relayout after DevTools was closed before measuring elements.
        await page.waitForTimeout(500)

        const setupStart = page.locator(".popup button.start")
        if (await setupStart.count()) {
            await page.locator(".popup .dropdown-trigger").first().click()
            await page.locator(".popup li[role=option]").filter({ hasText: "English" }).first().click()
            await page.locator(".popup .button-trigger").first().click()
            await setupStart.click()
            const skip = page.locator("#guideButtons").getByText("Skip")
            if (await skip.count()) await skip.click()
        }

        await page.locator(".top > span").nth(2).locator("button").nth(1).click()
        await page.getByRole("button", { name: "Connection", exact: true }).click()

        const connectButton = page.getByRole("button", { name: /ChurchTools connected — Settings|Connect to ChurchTools/ })
        const aplayButton = page.getByRole("button", { name: "Connect to APlay", exact: true })
        const onStageButton = page.getByRole("button", { name: "Connect to OnStage", exact: true })
        await expect(aplayButton).toBeVisible()
        await expect(onStageButton).toBeVisible()
        await expect(connectButton).toBeVisible({ timeout: 30_000 })
        const churchToolsPosition = await connectButton.boundingBox()
        const onStagePosition = await onStageButton.boundingBox()
        expect(churchToolsPosition).not.toBeNull()
        expect(onStagePosition).not.toBeNull()
        expect(churchToolsPosition!.y).toBeGreaterThan(onStagePosition!.y)

        // The first connection must surface real HTTP errors instead of silently succeeding.
        if ((await connectButton.innerText()).includes("Connect to ChurchTools")) {
            await connectButton.click()
            const inputs = page.locator(".popup input")
            await expect(inputs).toHaveCount(2)
            await inputs.nth(0).fill(mock.baseUrl)
            await inputs.nth(1).fill(mock.token)
            fs.mkdirSync(path.join(ROOT, "test-output", "churchtools"), { recursive: true })
            await page.screenshot({ path: path.join(ROOT, "test-output", "churchtools", "connect-popup.png"), fullPage: false })

            // Adversarial checks: the popup must survive unusual input, repeated
            // clicks and being closed while a request is still running.
            const connectInPopup = page
                .locator(".popup")
                .getByRole("button", { name: /^Connect/ })
                .first()
            const urlInput = inputs.nth(0)
            const patInput = inputs.nth(1)
            const popupOverlaps = () =>
                page.locator(".popup.churchtools-connect").evaluate((root) => {
                    const blocks = [...root.querySelectorAll(".connect-header, .connect-description, .textfield, .churchtools-url-preview, .churchtools-url-warning, .pat-help, .connect-actions")]
                    const rects = blocks.filter((el) => el.getBoundingClientRect().height > 0).map((el) => el.getBoundingClientRect())
                    const overlaps: string[] = []
                    for (let i = 0; i < rects.length; i++) {
                        for (let j = i + 1; j < rects.length; j++) {
                            const a = rects[i]
                            const b = rects[j]
                            if (a.left <= b.left && a.top <= b.top && a.right >= b.right && a.bottom >= b.bottom) continue
                            if (b.left <= a.left && b.top <= a.top && b.right >= a.right && b.bottom >= a.bottom) continue
                            const overlapWidth = Math.min(a.right, b.right) - Math.max(a.left, b.left)
                            const overlapHeight = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
                            if (overlapWidth > 1 && overlapHeight > 1) overlaps.push(`${i}x${j}:${Math.round(overlapWidth)}x${Math.round(overlapHeight)}`)
                        }
                    }
                    return overlaps
                })

            await urlInput.fill("https://" + "a".repeat(240) + ".church.tools")
            await page.waitForTimeout(200)
            expect(await popupOverlaps()).toEqual([])
            // Explanations and the long URL must wrap instead of being clipped
            // by the global one-line ellipsis paragraph style.
            const truncatedParagraphs = await page.locator(".popup.churchtools-connect p").evaluateAll((paragraphs) => paragraphs.filter((paragraph) => paragraph.scrollWidth > paragraph.clientWidth + 1).map((paragraph) => (paragraph.textContent || "").trim().slice(0, 60)))
            expect(truncatedParagraphs).toEqual([])

            await urlInput.fill("not a url")
            await expect(page.locator(".popup.churchtools-connect .churchtools-url-warning")).toBeVisible()
            await urlInput.fill("")
            await expect(connectInPopup).toBeDisabled()
            await urlInput.fill(mock.baseUrl)

            mock.setResponse("/api/info", { delayMs: 3000, status: 401, body: { error: "unauthorized" } })
            const infoRequestsBefore = mock.requests.filter((request) => request.path.startsWith("/api/info")).length
            // Two clicks in the same task, before Svelte can disable the button.
            await connectInPopup.evaluate((button) => {
                ;(button as HTMLButtonElement).click()
                ;(button as HTMLButtonElement).click()
            })
            await page.waitForTimeout(3500)
            const infoRequestsAfter = mock.requests.filter((request) => request.path.startsWith("/api/info")).length
            expect(infoRequestsAfter - infoRequestsBefore, "a slow connection test must not be started twice").toBeLessThanOrEqual(1)

            mock.setResponse("/api/info", { delayMs: 900, status: 401, body: { error: "unauthorized" } })
            await connectInPopup.click()
            await page.locator(".popup-close:visible").first().click()
            await page.waitForTimeout(1200)
            await expect(page.locator(".popup")).toHaveCount(0)
            await connectButton.click()
            await expect(page.locator(".popup.churchtools-connect")).toBeVisible()
            await page.locator(".popup input").nth(0).fill(mock.baseUrl)
            await page.locator(".popup input").nth(1).fill(mock.token)
            mock.setResponse("/api/info", null)

            for (const scenario of [
                { status: 401, expected: /rejected the token|invalid or expired/i },
                { status: 403, expected: /permissions/i },
                { status: 500, expected: /server|temporarily unavailable/i }
            ]) {
                mock.setResponse("/api/info", { status: scenario.status, body: { error: `mock ${scenario.status}` } })
                await page
                    .locator(".popup")
                    .getByRole("button", { name: /^Connect/ })
                    .first()
                    .click()
                await expect(page.locator(".popup .tip.warning").last()).toContainText(scenario.expected, { timeout: 30_000 })
            }

            mock.setResponse("/api/info", null)
            await page
                .locator(".popup")
                .getByRole("button", { name: /^Connect/ })
                .first()
                .click()
            // On systems without safeStorage the user has to confirm plaintext storage.
            const saveUnencrypted = page.getByRole("button", { name: "Save unencrypted anyway" })
            if (await saveUnencrypted.isVisible({ timeout: 5_000 }).catch(() => false)) await saveUnencrypted.click()
            await expect(page.locator(".popup")).toHaveCount(0, { timeout: 45_000 })
            await expect(page.getByRole("button", { name: "ChurchTools connected — Settings", exact: true })).toBeVisible({ timeout: 45_000 })
        }

        const churchToolsSettingsButton = page.getByRole("button", { name: "ChurchTools connected — Settings", exact: true })
        await expect(churchToolsSettingsButton).toBeVisible()
        const churchToolsBounds = await churchToolsSettingsButton.boundingBox()
        const onStageBounds = await onStageButton.boundingBox()
        expect(churchToolsBounds).not.toBeNull()
        expect(onStageBounds).not.toBeNull()
        expect(churchToolsBounds!.y).toBeGreaterThan(onStageBounds!.y)
        expect(Math.abs(churchToolsBounds!.height - onStageBounds!.height)).toBeLessThanOrEqual(1)
        await churchToolsSettingsButton.click()
        await expect(page.locator(".settings-section .status-badge.connected")).toContainText(new URL(mock.baseUrl).host)
        // Wait for the popup opening animation before measuring element sizes.
        await page.waitForTimeout(600)
        // Explanatory paragraphs must wrap instead of being clipped by the global ellipsis style.
        const truncatedConfigParagraphs = await page.locator(".popup p").evaluateAll((paragraphs) => paragraphs.filter((paragraph) => paragraph.scrollWidth > paragraph.clientWidth + 1).map((paragraph) => (paragraph.textContent || "").trim().slice(0, 70)))
        expect(truncatedConfigParagraphs).toEqual([])

        // The action buttons must sit in a grid without overlapping or clipping.
        const actionGrid = page.locator(".settings-section .action-grid")
        await expect(actionGrid).toBeVisible()
        await expect(actionGrid.getByRole("button")).toHaveCount(3)
        const actionBoxes = await actionGrid.getByRole("button").evaluateAll((buttons) =>
            buttons.map((button) => {
                const rect = button.getBoundingClientRect()
                return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, text: (button.textContent || "").trim() }
            })
        )
        for (let i = 0; i < actionBoxes.length; i++) {
            expect(actionBoxes[i].width, `button "${actionBoxes[i].text}" is too narrow`).toBeGreaterThan(80)
            for (let j = i + 1; j < actionBoxes.length; j++) {
                const a = actionBoxes[i]
                const b = actionBoxes[j]
                const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
                expect(overlaps, `buttons "${a.text}" and "${b.text}" overlap`).toBe(false)
            }
        }

        // Destructive actions live in their own danger zone, away from the sync buttons.
        await expect(page.locator(".settings-section .danger-zone")).toContainText("Disconnect")
        fs.mkdirSync(path.join(ROOT, "test-output", "churchtools"), { recursive: true })
        await page.screenshot({ path: path.join(ROOT, "test-output", "churchtools", "settings-popup-top.png"), fullPage: false })

        const sections = page.locator(".settings-section .collapsible")
        await expect(sections).toHaveCount(4)
        await expect(sections.nth(2).locator(".collapsible-header")).toHaveAttribute("aria-expanded", "false")
        await sections.nth(1).click()
        await expect(page.locator(".settings-section .setting-option")).toHaveCount(4)
        await expect(page.getByText("Convert selected PowerPoint attachments into FreeShow slides.")).toBeVisible()
        const lastAttachmentDescription = page.getByText("Create slides from selected image attachments.")
        await expect(lastAttachmentDescription).toBeVisible()
        await lastAttachmentDescription.scrollIntoViewIfNeeded()
        fs.mkdirSync(path.join(ROOT, "test-output", "churchtools"), { recursive: true })
        await page.screenshot({ path: path.join(ROOT, "test-output", "churchtools", "settings-popup.png"), fullPage: false })
        await sections.nth(1).click()
        await sections.nth(2).click()
        await page.locator(".settings-section .collapsible").nth(2).scrollIntoViewIfNeeded()
        await page.screenshot({ path: path.join(ROOT, "test-output", "churchtools", "settings-error-log.png"), fullPage: false })

        // Small window: the popup must scroll vertically and must not overflow horizontally.
        await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(700, 520))
        await page.waitForTimeout(600)
        const smallWindow = await page.evaluate(() => {
            const scroll = document.querySelector(".popup .scroll") as HTMLElement | null
            if (!scroll) return { error: "missing" }
            return { overflowX: scroll.scrollWidth - scroll.clientWidth, scrollable: scroll.scrollHeight > scroll.clientHeight, viewport: innerWidth }
        })
        expect(smallWindow.error).toBeUndefined()
        expect(smallWindow.overflowX).toBeLessThanOrEqual(1)
        expect(smallWindow.scrollable).toBe(true)
        const truncatedSmallParagraphs = await page.locator(".popup p").evaluateAll((paragraphs) => paragraphs.filter((paragraph) => paragraph.scrollWidth > paragraph.clientWidth + 1).map((paragraph) => (paragraph.textContent || "").trim().slice(0, 70)))
        expect(truncatedSmallParagraphs).toEqual([])
        await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1400, 900))
    } finally {
        if (app) await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => {})
        if (mock) await mock.close()
        store.removeCallback()
        data.removeCallback()
        try {
            chromium.removeCallback()
        } catch {
            // Chromium may still hold a profile lock briefly after Electron exits.
            fs.rmSync(chromium.name, { recursive: true, force: true })
        }
    }
})
