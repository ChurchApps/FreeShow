import { execFile } from "child_process"
import fs from "fs"
import path from "path"
import { promisify } from "util"
import { isMac, isWindows } from "../.."

const execFileAsync = promisify(execFile)

// Last fallback of the PowerPoint import (see pptToImages.ts), when LibreOffice is not installed and the PowerPoint engine can not
// import the file (e.g. PowerPoint for Mac, or a .ppt file on Windows): PowerPoint saves the presentation as a PDF,
// that is then imported like any PDF (one image per page, without notes, video or click steps).
// Returns the path of the PDF, or null when PowerPoint is not available or failed.
export async function convertPptToPdfWithPowerPoint(inputPath: string, outputFolder: string, safeName: string): Promise<string | null> {
    if (!isWindows && !isMac) return null

    const outputPath = path.join(outputFolder, `${safeName}.pdf`)

    try {
        await fs.promises.mkdir(outputFolder, { recursive: true })
        await fs.promises.rm(outputPath, { force: true })

        if (isWindows) {
            const script = `$in = $env:PPT_IN; $out = $env:PPT_OUT; $ppt = New-Object -ComObject PowerPoint.Application; try { $ppt.DisplayAlerts = 1; $doc = $ppt.Presentations.Open([IO.Path]::GetFullPath($in), -1, 0, 0); $doc.SaveAs([IO.Path]::GetFullPath($out), 32); $doc.Close() } finally { $ppt.Quit(); [Runtime.InteropServices.Marshal]::ReleaseComObject($ppt) | Out-Null }`
            await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { timeout: 60000, env: { ...process.env, PPT_IN: inputPath, PPT_OUT: outputPath } })
        } else if (isMac) {
            const script = `on run argv\nset inPath to item 1 of argv\nset outPath to item 2 of argv\ntell application "Microsoft PowerPoint"\nset theDoc to open (POSIX file inPath)\nsave theDoc in (POSIX file outPath) as save as PDF\nclose theDoc saving no\nend tell\nend run`
            await execFileAsync("osascript", ["-e", script, "--", inputPath, outputPath], { timeout: 60000 })
        }
    } catch {
        // PowerPoint not available or failed
    }

    return fs.existsSync(outputPath) ? outputPath : null
}
