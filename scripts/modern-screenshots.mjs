// Capture the modern interface for review.
//
// Usage:
//   node scripts/modern-screenshots.mjs [outDir] [--reuse] [--theme=blue]
//
// The Electron app is launched against a throwaway store, the first-run setup is
// completed, the modern layout is enabled, and one PNG is written per screen.

import { _electron as electron } from "playwright"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import path from "path"

const args = process.argv.slice(2)
const outDir = args.find((a) => !a.startsWith("--")) || "docs/modern-ui/review/after"
const reuse = args.includes("--reuse")
const themeArg = args.find((a) => a.startsWith("--theme="))?.split("=")[1]
const width = Number(args.find((a) => a.startsWith("--width="))?.split("=")[1] || 1440)
const height = Number(args.find((a) => a.startsWith("--height="))?.split("=")[1] || 900)

const light = args.includes("--light")

const root = process.cwd()

// the app loads public/index.html, which points at the dev entry unless a full
// build has run; swap in the bundle for the capture and restore it afterwards
const indexPath = path.join(root, "public", "index.html")
const devEntry = '<script type="module" src="/src/frontend/main.ts"></script>'
const prodEntry = '<script type="module" crossorigin src="./build/bundle.js"></script><link rel="stylesheet" href="./build/bundle.css">'
const originalIndex = existsSync(indexPath) ? readFileSync(indexPath, "utf8") : ""
if (originalIndex.includes(devEntry)) writeFileSync(indexPath, originalIndex.replace(devEntry, prodEntry))
const profileDir = path.join(tmpdir(), "freeshow-screenshot-profile")
const dataDir = path.join(tmpdir(), "freeshow-screenshot-data")
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

if (!reuse) {
    rmSync(profileDir, { recursive: true, force: true })
    rmSync(dataDir, { recursive: true, force: true })
}
mkdirSync(profileDir, { recursive: true })
mkdirSync(dataDir, { recursive: true })
mkdirSync(outDir, { recursive: true })

// an existing profile can be re-themed by editing the synced settings
{
    const settingsFile = path.join(profileDir, "settings.json")
    if (existsSync(settingsFile)) {
        const settings = JSON.parse(readFileSync(settingsFile, "utf8"))
        settings.theme = light ? "light" : "default"
        settings.uiStyle = "modern"
        writeFileSync(settingsFile, JSON.stringify(settings, null, "\t"))
    }
}

// drop duplicate themes left by earlier density edits so shots stay clean
const themesFile = path.join(profileDir, "themes.json")
if (reuse && existsSync(themesFile)) {
    const stored = JSON.parse(readFileSync(themesFile, "utf8"))
    for (const id of Object.keys(stored)) {
        if (!stored[id]?.default) delete stored[id]
    }
    writeFileSync(themesFile, JSON.stringify(stored))
}

// a fixed window size makes before/after shots comparable
const configFile = path.join(profileDir, "config.json")
if (!existsSync(configFile)) {
    writeFileSync(configFile, JSON.stringify({ maximized: false, bounds: { width, height, x: 40, y: 40 }, dataPath: dataDir }))
}

const shots = []
async function shot(page, name) {
    await delay(350)
    const file = path.join(outDir, `${name}.png`)
    await page.screenshot({ path: file })
    shots.push(file)
    console.log(`  wrote ${file}`)
}

const electronArgs = [".", "--no-sandbox", `--user-data-dir=${profileDir}`, "--force-device-scale-factor=1"]
if (process.platform === "linux") electronArgs.push("--ozone-platform=wayland")

console.log("launching electron")
const app = await electron.launch({
    args: electronArgs,
    env: { ...process.env, NODE_ENV: "production", FS_MOCK_STORE_PATH: profileDir, TZ: "UTC" }
})

try {
    let window
    for (let i = 0; i < 40 && !window; i++) {
        await delay(500)
        window = app.windows().find((w) => w.url().includes("index.html"))
    }
    if (!window) throw new Error("main window did not open")

    window.on("console", (m) => {
        if (m.type() === "error") console.log("[renderer]", m.text())
    })
    window.on("pageerror", (e) => console.log("[pageerror]", e.message))

    await app.evaluate(
        ({ BrowserWindow }, size) => {
            const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("index.html"))
            if (!win) return
            win.setContentSize(size.width, size.height)
            win.center()
            win.show()
        },
        { width, height }
    )

    // first-run setup
    const setupPopup = window.locator(".popup button.start")
    const shell = window.locator(".top").or(window.locator("header.topbar"))
    await setupPopup.or(shell).first().waitFor({ timeout: 30_000 })

    const start = setupPopup
    if ((await start.count()) > 0) {
        console.log("completing first-run setup")
        await app.evaluate(({ dialog }, dir) => {
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
        }, dataDir)

        const popup = window.locator(".popup")
        await popup.locator(".dropdown-trigger").first().click()
        await popup.locator("li[role=option]").filter({ hasText: "English" }).first().click()
        await popup.locator(".button-trigger").first().click()
        await start.click()
        await delay(2500)

        const skip = window.locator("#guideButtons").getByText("Skip")
        if ((await skip.count()) > 0) await skip.click()
        await delay(1000)
    }

    // the app starts in the classic layout, so reach Settings through the classic bar
    const settingsButton = window.locator('.top button[data-title^="Settings"]').first()
    if ((await settingsButton.count()) > 0) await settingsButton.click()
    else
        await window
            .locator(".topbar .tab")
            .filter({ hasText: /Settings/i })
            .first()
            .click()
    await delay(800)

    // Settings > General > Modern
    await window
        .locator("#button")
        .filter({ hasText: /General/i })
        .first()
        .click()
    await delay(400)
    const modern = window.getByRole("button", { name: /Modern/i })
    if ((await modern.count()) > 0) {
        await modern.first().click()
        await delay(1200)
    }

    if (themeArg) {
        await window
            .locator("#button")
            .filter({ hasText: /^Theme$/i })
            .first()
            .click()
            .catch(() => {})
        await delay(400)
        await window
            .getByText(themeArg, { exact: false })
            .first()
            .click()
            .catch(() => {})
        await delay(1200)
    }

    // now the modern shell is mounted
    await window.locator("header.topbar").waitFor({ timeout: 15_000 })

    // emulate a fixed landscape viewport so shots are comparable between runs
    const cdp = await window.context().newCDPSession(window)
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false })
    await delay(600)

    await shot(window, "01-settings")

    // theme editor, including the new interface controls
    await window
        .getByText("Theme", { exact: true })
        .first()
        .click({ force: true })
        .catch(() => {})
    await delay(800)
    await shot(window, "01b-theme")

    // density is a live token, so prove it changes the layout
    const densityTrigger = window
        .locator(".center .textfield")
        .filter({ has: window.locator('label:text-is("Density")') })
        .locator(".dropdown-trigger")
    await densityTrigger.click({ force: true }).catch(() => {})
    await delay(400)
    await window
        .locator("li[role=option]")
        .filter({ hasText: /Compact/i })
        .first()
        .click({ force: true })
        .catch(() => {})
    await delay(900)
    await shot(window, "01c-theme-compact")

    await densityTrigger.click({ force: true }).catch(() => {})
    await delay(400)
    await window
        .locator("li[role=option]")
        .filter({ hasText: /Comfortable/i })
        .first()
        .click({ force: true })
        .catch(() => {})
    await delay(700)

    await window
        .getByText("General", { exact: true })
        .first()
        .click({ force: true })
        .catch(() => {})
    await delay(600)

    await window.locator(".topbar .tab").filter({ hasText: /Show/i }).first().click()
    await delay(1200)

    // open the example show through quick search so edit and live have content
    await window.locator(".topbar .search").click()
    await delay(600)
    const searchInput = window.locator(".quicksearch input").first()
    await searchInput.fill("Welcome")
    await delay(900)
    const firstResult = window.locator("#qs-item-0 button").first()
    if ((await firstResult.count()) > 0) {
        await firstResult.click()
        await delay(1500)
    } else {
        await window.keyboard.press("Escape")
    }
    await shot(window, "02-show")

    const editTab = window.locator(".topbar .tab").filter({ hasText: /Edit/i }).first()
    if (await editTab.isEnabled().catch(() => false)) {
        await editTab.click()
        await delay(1500)
        await shot(window, "03-edit")
        await window.locator(".topbar .tab").filter({ hasText: /Show/i }).first().click()
        await delay(900)
    }

    const present = window.locator(".topbar .present")
    if ((await present.count()) > 0) {
        await present.click()
        await delay(1800)

        // a multi-display machine asks which screen to present on first
        const screenTile = window.locator(".popup .screen").first()
        if ((await screenTile.count()) > 0) {
            await screenTile.click({ force: true }).catch(() => {})
            await delay(2000)
        }

        await shot(window, "04-live")
    }
} catch (error) {
    console.log("capture failed:", error.message)
    try {
        const windows = app.windows()
        if (windows.length) {
            const page = windows[windows.length - 1]
            await page.screenshot({ path: path.join(outDir, "99-error.png") })
            const popupTitle = await page.evaluate(() => document.querySelector(".popup .card h2")?.textContent || "").catch(() => "")
            if (popupTitle) console.log("open popup:", popupTitle)
        }
    } catch {}
    process.exitCode = 1
} finally {
    if (originalIndex && existsSync(indexPath)) writeFileSync(indexPath, originalIndex)
    writeFileSync(path.join(outDir, "index.txt"), shots.map((s) => path.basename(s)).join("\n") + "\n")
    await Promise.race([app.close(), delay(6000)]).catch(() => {})
    console.log("done")
}
