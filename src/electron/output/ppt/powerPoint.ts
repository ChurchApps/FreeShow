// PowerPoint (Windows, COM) helpers for the image based PowerPoint import ("engine A"):
// the slides (and their click steps) are exported to PNG by PowerPoint itself, so the result looks exactly as in PowerPoint.
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import { execFile, spawn, spawnSync } from "child_process"
import fs from "fs"
import os from "os"
import path from "path"
import { getAbortError, isCancelledError, throwIfAborted } from "./importControl"
import { killProcessTree } from "./processUtils"
import type { PptxSlideAnimation } from "./pptxAnimation"
import type { VirtualSlide } from "./pptxSteps"

// the registry knows the COM class when PowerPoint is installed
let available: boolean | undefined
export function isPowerPointAvailable(): boolean {
    if (process.platform !== "win32") return false
    if (available !== undefined) return available

    try {
        const result = spawnSync("reg.exe", ["query", "HKCR\\PowerPoint.Application\\CLSID"], { windowsHide: true, timeout: 5000 })
        available = result.status === 0
    } catch {
        available = false
    }
    return available
}

export interface PowerPointExportPage {
    slideIndex: number // 0-based index in the presentation
    step: number // click step (0 = the slide as it is shown)
    // the PNG files to export (one per image size), the names are relative to the output folder
    outputs: { name: string; width: number; height: number }[]
    hiddenShapes: number[] // shape ids (p:cNvPr id) that are not visible in this step
    hiddenParagraphs: Record<number, number[]> // shape id -> paragraph indexes (0-based) that are not visible in this step
}

export interface PowerPointExportOptions {
    pptxPath: string
    outputFolder: string
    pages: PowerPointExportPage[]
    onProgress?: (done: number, total: number) => void
    // the export is stopped when PowerPoint reports nothing for this long (ms)
    timeout?: number
    // after all slides are exported PowerPoint gets this long to close, then it is stopped (ms)
    closeGraceMs?: number
    // stops the export (the script and the PowerPoint it started)
    signal?: AbortSignal
    // progress/diagnostics log
    log?: (message: string) => void
}

// the pages to export for the virtual slides (slides + click steps), from the animation analysis; each page in all image sizes
export function buildExportPages(slides: { animation?: PptxSlideAnimation }[], virtualSlides: VirtualSlide[], sizes: { width: number; height: number }[] = [{ width: 1920, height: 1080 }]): PowerPointExportPage[] {
    return virtualSlides.map((virtual, index) => {
        const state = slides[virtual.slideIndex]?.animation?.steps[virtual.step]

        const hiddenParagraphs: Record<number, number[]> = {}
        state?.hiddenParagraphs.forEach(({ shapeId, indexes }) => {
            hiddenParagraphs[Number(shapeId)] = indexes
        })

        return {
            slideIndex: virtual.slideIndex,
            step: virtual.step,
            outputs: sizes.map((size) => ({ name: getExportName(index, size), width: Math.round(size.width), height: Math.round(size.height) })),
            hiddenShapes: (state?.hiddenShapes || []).map(Number),
            hiddenParagraphs
        }
    })
}

export function getExportName(pageIndex: number, size: { width: number; height: number }) {
    return `export-${String(pageIndex + 1).padStart(4, "0")}_${Math.round(size.width)}x${Math.round(size.height)}.png`
}

// the plan is passed to the script as a JSON file (PowerShell 5.1 friendly: arrays only, no dictionaries)
export function buildExportPlan(pptxPath: string, outputFolder: string, pages: PowerPointExportPage[]) {
    return {
        pptxPath,
        outputFolder,
        pages: pages.map((page) => ({
            slideIndex: page.slideIndex,
            step: page.step,
            outputs: page.outputs.map((output) => ({ name: output.name, width: output.width, height: output.height })),
            hiddenShapes: page.hiddenShapes,
            hiddenParagraphs: Object.entries(page.hiddenParagraphs).map(([shapeId, indexes]) => ({ shapeId: Number(shapeId), indexes }))
        }))
    }
}

export function getPowerShellPath() {
    const systemRoot = process.env.SystemRoot || process.env.windir
    const fullPath = systemRoot ? path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : ""
    return fullPath && fs.existsSync(fullPath) ? fullPath : "powershell.exe"
}

export function getPowerShellArgs(scriptPath: string, planPath: string) {
    return ["-STA", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-PlanFile", planPath]
}

// Exports the slides to PNG. A copy of the presentation is opened (read only, without a window), so a presentation
// the user has open is never touched. PowerPoint is only closed when this export started it.
export async function exportSlidesWithPowerPoint(options: PowerPointExportOptions): Promise<void> {
    const log = options.log || (() => undefined)
    if (!isPowerPointAvailable()) throw new Error("PowerPoint is not installed")
    if (!options.pages.length) return
    if (options.pages.some((page) => page.outputs.some((output) => path.basename(output.name) !== output.name))) throw new Error("Invalid output name")
    if (!fs.existsSync(options.pptxPath)) throw new Error("Presentation does not exist")
    throwIfAborted(options.signal)

    fs.mkdirSync(options.outputFolder, { recursive: true })
    const tempFolder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "freeshow-ppt-"))
    const copyPath = path.join(tempFolder, `presentation${path.extname(options.pptxPath).toLowerCase() || ".pptx"}`)
    const scriptPath = path.join(tempFolder, "export.ps1")
    const planPath = path.join(tempFolder, "plan.json")

    let startedPid = 0
    let failed = true
    let forced = false
    let timedOut = false
    let aborted = false
    // the PowerPoint processes that were already running, so only the process of this export is ever closed
    let processesBefore = new Set<number>()
    try {
        processesBefore = new Set(await listPowerPointPids())

        // async: a big presentation (hundreds of MB) must not block the main process
        log(`copying the presentation (${Math.round((await fs.promises.stat(options.pptxPath)).size / 1024 / 1024)} MB)`)
        await fs.promises.copyFile(options.pptxPath, copyPath)
        throwIfAborted(options.signal)

        await fs.promises.writeFile(scriptPath, EXPORT_SCRIPT, "utf8")
        await fs.promises.writeFile(planPath, JSON.stringify(buildExportPlan(copyPath, options.outputFolder, options.pages)), "utf8")

        log(`starting the export script (${options.pages.length} pages)`)
        try {
            const outcome = await runScript(scriptPath, planPath, options, log, (pid) => (startedPid = pid))
            forced = outcome.forced
        } catch (err: any) {
            timedOut = !!err?.timedOut
            aborted = isCancelledError(err)
            throw err
        }

        const missing = options.pages.find((page) => page.outputs.some((output) => !fs.existsSync(path.join(options.outputFolder, output.name))))
        if (missing) throw new Error(`PowerPoint did not export slide ${missing.slideIndex + 1}`)
        failed = false
        log("export finished")
    } finally {
        // when the script was stopped, the PowerPoint it started could still be running (never a PowerPoint of the user)
        if (failed || forced) {
            if (startedPid) {
                log(`stopping PowerPoint (pid ${startedPid})`)
                await killProcessTree(startedPid)
            } else if (failed) {
                await killOrphanedPowerPoint(processesBefore, timedOut || aborted, log)
            }

            // a PowerPoint of the user keeps running: only our own copy of the presentation is closed in it
            if (!startedPid) await closeLeftoverCopy(tempFolder, copyPath, log)
        }
        await removeFolder(tempFolder)
    }
}

function runScript(scriptPath: string, planPath: string, options: PowerPointExportOptions, log: (message: string) => void, onStarted: (pid: number) => void): Promise<{ forced: boolean }> {
    return new Promise((resolve, reject) => {
        const child = spawn(getPowerShellPath(), getPowerShellArgs(scriptPath, planPath), { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
        const idleTimeout = options.timeout || 180000
        // after the last slide was exported, PowerPoint only has to close: this is not allowed to take long
        const closeGrace = options.closeGraceMs ?? 20000

        let stdoutBuffer = ""
        let stderr = ""
        let finished = false
        let exported = false
        let lastLogged = 0
        let timer: NodeJS.Timeout

        const finish = (err?: Error, forced = false) => {
            if (finished) return
            finished = true
            clearTimeout(timer)
            options.signal?.removeEventListener("abort", onAbort)
            if (err) reject(err)
            else resolve({ forced })
        }
        const onAbort = () => {
            log("cancelled: stopping the export script")
            if (child.pid) void killProcessTree(child.pid)
            finish(getAbortError(options.signal!))
        }
        const restartTimer = () => {
            clearTimeout(timer)
            if (exported) {
                timer = setTimeout(() => {
                    log(`PowerPoint did not close within ${Math.round(closeGrace / 1000)}s after the export, stopping it (the slides are exported)`)
                    if (child.pid) void killProcessTree(child.pid)
                    finish(undefined, true)
                }, closeGrace)
                return
            }

            timer = setTimeout(() => {
                log(`no news from PowerPoint for ${Math.round(idleTimeout / 1000)}s, stopping the export script`)
                if (child.pid) void killProcessTree(child.pid)
                finish(Object.assign(new Error("PowerPoint took too long to export the slides"), { timedOut: true }))
            }, idleTimeout)
        }
        restartTimer()

        if (options.signal) {
            if (options.signal.aborted) onAbort()
            else options.signal.addEventListener("abort", onAbort, { once: true })
        }

        child.stdout.setEncoding("utf8")
        child.stdout.on("data", (chunk: string) => {
            if (!exported) restartTimer()
            stdoutBuffer += chunk

            let newLine = stdoutBuffer.indexOf("\n")
            while (newLine >= 0) {
                const line = stdoutBuffer.slice(0, newLine).trim()
                stdoutBuffer = stdoutBuffer.slice(newLine + 1)
                newLine = stdoutBuffer.indexOf("\n")

                const progress = /^PROGRESS (\d+) (\d+)$/.exec(line)
                if (progress) {
                    const done = Number(progress[1])
                    const total = Number(progress[2])
                    options.onProgress?.(done, total)
                    // a line in the log for every 25%
                    const quarter = Math.floor((done / Math.max(1, total)) * 4)
                    if (quarter > lastLogged) {
                        lastLogged = quarter
                        log(`exported ${done}/${total} pages`)
                    }
                }
                const started = /^STARTED (\d+)$/.exec(line)
                if (started) {
                    log(`PowerPoint started by the export (pid ${started[1]})`)
                    onStarted(Number(started[1]))
                }
                if (line === "OPENED") log("presentation opened in PowerPoint")
                if (line === "EXPORTED") {
                    log("all pages exported, PowerPoint is closing")
                    exported = true
                    restartTimer()
                }
            }
        })
        child.stderr.setEncoding("utf8")
        child.stderr.on("data", (chunk: string) => (stderr += chunk))

        child.on("error", (err) => finish(err))
        child.on("close", (code) => {
            log(`export script ended (exit code ${code})`)
            if (code === 0) return finish()
            finish(new Error(stderr.trim().slice(0, 500) || `PowerPoint export failed (exit code ${code})`))
        })
    })
}

// The export script was stopped while it had the (temporary) copy open in a PowerPoint that was already running:
// close that copy (matched on its exact path), nothing else.
async function closeLeftoverCopy(tempFolder: string, copyPath: string, log: (message: string) => void) {
    if (!fs.existsSync(copyPath)) return

    try {
        const scriptPath = path.join(tempFolder, "close.ps1")
        await fs.promises.writeFile(scriptPath, CLOSE_SCRIPT, "utf8")

        await new Promise<void>((resolve) => {
            const child = spawn(getPowerShellPath(), ["-STA", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-CopyPath", copyPath], { windowsHide: true, stdio: "ignore" })
            const timer = setTimeout(() => {
                if (child.pid) void killProcessTree(child.pid)
                resolve()
            }, 20000)
            child.on("close", () => {
                clearTimeout(timer)
                resolve()
            })
            child.on("error", () => {
                clearTimeout(timer)
                resolve()
            })
        })
        log("closed the temporary copy in the running PowerPoint")
    } catch {
        // ignore
    }
}

// the pids of the running PowerPoint processes (fast: without the window titles)
function listPowerPointPids(): Promise<number[]> {
    return new Promise((resolve) => {
        try {
            execFile("tasklist.exe", ["/FI", "IMAGENAME eq POWERPNT.EXE", "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 10000, encoding: "utf8" }, (err, stdout) => {
                if (err) return resolve([])
                resolve(parseTasklist(String(stdout)).map((item) => item.pid))
            })
        } catch {
            resolve([])
        }
    })
}

// running PowerPoint processes: pid + window title ("N/A" when it has no window). The window titles make tasklist slow: only used when needed.
function listPowerPointProcesses(): Promise<{ pid: number; title: string }[]> {
    return new Promise((resolve) => {
        try {
            execFile("tasklist.exe", ["/FI", "IMAGENAME eq POWERPNT.EXE", "/V", "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 15000, encoding: "utf8" }, (err, stdout) => {
                if (err) return resolve([])
                resolve(parseTasklist(String(stdout)))
            })
        } catch {
            resolve([])
        }
    })
}

export function parseTasklist(output: string): { pid: number; title: string }[] {
    return output
        .split(/\r?\n/)
        .map((line) => line.match(/"((?:[^"]|"")*)"/g)?.map((cell) => cell.slice(1, -1)) || [])
        .filter((cells) => cells.length >= 2 && cells[0].toLowerCase() === "powerpnt.exe")
        .map((cells) => ({ pid: Number(cells[1]), title: cells[8] ?? "" }))
}

// The script was killed before it could report the PowerPoint it started (e.g. a timeout while PowerPoint was starting).
// Only hidden (windowless) processes that were not running before the export are closed: never one the user opened.
async function killOrphanedPowerPoint(processesBefore: Set<number>, waitForStart: boolean, log: (message: string) => void) {
    // PowerPoint can still be starting (COM activation continues after the script was killed)
    for (let attempt = 0; attempt < (waitForStart ? 4 : 1); attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 1000))

        const orphans = (await listPowerPointProcesses()).filter((item) => !processesBefore.has(item.pid) && HIDDEN_WINDOW_TITLES.includes(item.title))
        if (orphans.length) log(`stopping ${orphans.length} hidden PowerPoint process(es) of this export`)
        for (const item of orphans) await killProcessTree(item.pid)
        if (orphans.length) return
    }
}

const HIDDEN_WINDOW_TITLES = ["N/A", "HardwareMonitorWindow"]

async function removeFolder(folder: string) {
    try {
        // async: the retries (files can still be locked for a moment) must not block the main process
        await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    } catch {
        // ignore (temp folder)
    }
}

// Static script: closes the presentation with exactly this path in the running PowerPoint (the path is an argument, never part of the script text).
const CLOSE_SCRIPT = String.raw`param([Parameter(Mandatory = $true)][string]$CopyPath)
try {
    $ppt = [Runtime.InteropServices.Marshal]::GetActiveObject("PowerPoint.Application")
    foreach ($presentation in @($ppt.Presentations)) {
        if ($presentation.FullName -eq $CopyPath) {
            $presentation.Saved = -1
            $presentation.Close()
        }
    }
} catch { }
exit 0
`

// Static script: nothing from the user (paths, names) is part of the script text, it all comes from the plan file.
const EXPORT_SCRIPT = String.raw`param([Parameter(Mandatory = $true)][string]$PlanFile)
$ErrorActionPreference = "Stop"

function Find-Shape($shapes, [int]$id) {
    foreach ($shape in $shapes) {
        if ($shape.Id -eq $id) { return $shape }
        if ($shape.Type -eq 6) {
            $found = Find-Shape $shape.GroupItems $id
            if ($found) { return $found }
        }
    }
    return $null
}

function Hide-Paragraphs($shape, $indexes) {
    if (-not $shape.HasTextFrame) { return }
    $range = $shape.TextFrame2.TextRange
    $count = $range.Paragraphs().Count
    foreach ($index in $indexes) {
        if ($index -ge $count) { continue }
        $paragraph = $range.Paragraphs($index + 1, 1)
        $paragraph.Font.Fill.Transparency = 1
        try { $paragraph.ParagraphFormat.Bullet.Visible = 0 } catch { }
    }
}

$plan = Get-Content -LiteralPath $PlanFile -Raw -Encoding UTF8 | ConvertFrom-Json
$pages = @($plan.pages | Where-Object { $_ -ne $null })

$wasRunning = $null -ne (Get-Process -Name POWERPNT -ErrorAction SilentlyContinue)
$ppt = $null
$presentation = $null
$started = $false
$failed = $false

try {
    $ppt = New-Object -ComObject PowerPoint.Application
    if (-not $wasRunning) {
        $started = $true
        $process = Get-Process -Name POWERPNT -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($process) { [Console]::WriteLine("STARTED " + $process.Id) }
    }

    # read only, no window
    $presentation = $ppt.Presentations.Open($plan.pptxPath, -1, 0, 0)
    [Console]::WriteLine("OPENED")

    $total = $pages.Count
    $done = 0
    foreach ($page in $pages) {
        $outputs = @($page.outputs | Where-Object { $_ -ne $null })
        $slide = $presentation.Slides.Item([int]$page.slideIndex + 1)
        $hiddenShapes = @($page.hiddenShapes | Where-Object { $_ -ne $null })
        $hiddenParagraphs = @($page.hiddenParagraphs | Where-Object { $_ -ne $null })

        if ($hiddenShapes.Count -eq 0 -and $hiddenParagraphs.Count -eq 0) {
            foreach ($output in $outputs) {
                $slide.Export((Join-Path $plan.outputFolder $output.name), "PNG", [int]$output.width, [int]$output.height)
            }
        } else {
            # click step: hide what is not visible yet on a copy of the slide
            $duplicate = $slide.Duplicate()
            try {
                $copy = $duplicate.Item(1)
                foreach ($id in $hiddenShapes) {
                    $shape = Find-Shape $copy.Shapes ([int]$id)
                    if ($shape) { $shape.Visible = 0 }
                }
                foreach ($entry in $hiddenParagraphs) {
                    $shape = Find-Shape $copy.Shapes ([int]$entry.shapeId)
                    if ($shape) { Hide-Paragraphs $shape @($entry.indexes) }
                }
                foreach ($output in $outputs) {
                    $copy.Export((Join-Path $plan.outputFolder $output.name), "PNG", [int]$output.width, [int]$output.height)
                }
            } finally {
                $duplicate.Delete()
            }
        }

        $done++
        [Console]::WriteLine("PROGRESS $done $total")
    }
    [Console]::WriteLine("EXPORTED")
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    $failed = $true
} finally {
    if ($presentation) {
        try { $presentation.Saved = -1; $presentation.Close() } catch { }
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($presentation)
    }
    if ($ppt) {
        # only close PowerPoint when it was started by this export (and nothing else is open in it)
        if ($started) {
            try { if ($ppt.Presentations.Count -eq 0) { $ppt.Quit() } } catch { }
        }
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($ppt)
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}

if ($failed) { exit 1 }
exit 0
`
