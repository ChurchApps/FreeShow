// Free background pictures, downloaded once so there's something nice to start with.
// All of them are public domain (CC0) photos from Wikimedia Commons, so they can be stored and displayed without attribution.

import { app, net } from "electron"
import fs from "fs"
import path from "path"
import type { StarterBackgrounds } from "../../types/Main"
import { doesPathExist, getDataFolderPath, readFolder } from "../utils/files"

type Background = { name: string; artist: string; file: string }

export const starterBackgrounds: Background[] = [
    { name: "Cross at sunrise", artist: "Aaron Burden", file: "A silhouette of a cross at sunrise by Aaron Burden (Unsplash).jpg" },
    { name: "Cross in the sea", artist: "Tim Marshall", file: "Man holding cross in the sea (Unsplash).jpg" },
    { name: "Praying in autumn leaves", artist: "Naassom Azevedo", file: "Man praying in the forest (Unsplash).jpg" },
    { name: "Arms raised at sunset", artist: "Allef Vinicius", file: "Allef Vinicius 2017-02-24 (Unsplash).jpg" },
    { name: "Worship hands", artist: "Chad Kirchoff", file: "Houston audience lifting up hands (Unsplash).jpg" },
    { name: "Hand raised in worship", artist: "Jo Jo", file: "Jo Jo 2017 (Unsplash).jpg" },
    { name: "Open Bible", artist: "Aaron Burden", file: "Bokeh photo of an English Bible, opened at Psalm 143, with fallen leaves (Unsplash).jpg" },
    { name: "Bible and candles", artist: "Stephen Radford", file: "Hereford Cathedral, Hereford, United Kingdom (Unsplash).jpg" },
    { name: "Church aisle", artist: "Michael D Beckwith", file: "Kendal Parish Church, Kendal, United Kingdom (Unsplash).jpg" },
    { name: "Church by the lake", artist: "Peter Lewis", file: "The Little White Church (Unsplash).jpg" },
    { name: "Candles", artist: "Nicola Fioravanti", file: "Nicola Fioravanti 2017 (Unsplash).jpg" },
    { name: "Sunrise above the clouds", artist: "Alice Donovan Rouse", file: "Mountain sunrise (Unsplash).jpg" },
    { name: "Mountain at dusk", artist: "Sam Ferrara", file: "Matterhorn sunset 2016 (Unsplash).jpg" },
    { name: "Misty mountains", artist: "Kyle Szegedi", file: "Mist on Winchester Mountain (Unsplash).jpg" },
    { name: "Ocean waves", artist: "Tim Marshall", file: "Ocean waves rippling (Unsplash).jpg" },
    { name: "Calm sea", artist: "Colin Maynard", file: "Ocean view towards the pale yellow horizon (Unsplash).jpg" },
    { name: "Clouds and light", artist: "Kaushik Panchal", file: "Clouds in the stratosphere (Unsplash).jpg" },
    { name: "Galaxy", artist: "Jeremy Thomas", file: "Colorful galaxy (Unsplash).jpg" },
    { name: "Starry sky", artist: "Levi Price", file: "Sky unsplash 1.jpg" },
    { name: "Path under the stars", artist: "Dino Reichmuth", file: "Galaxy unsplash 1.jpg" },
    { name: "Golden field", artist: "Erik-Jan Leusink", file: "Wheat field sunset (Unsplash).jpg" },
    { name: "Tree in a green field", artist: "Johann Siemens", file: "Tree in green wheat field (Unsplash).jpg" },
    { name: "Desert", artist: "Piotr Chrobot", file: "Desert (Unsplash).jpg" },
    { name: "Rainbow", artist: "Abigail Keenan", file: "Double rainbow Provo (Unsplash).jpg" },
    { name: "Northern lights", artist: "Johannes Groll", file: "Lofoten, Norway (Unsplash).jpg" },
    { name: "Soft lights", artist: "thr3 eyes", file: "Christmas Lights Bokeh Effect (Unsplash).jpg" }
]

// written when everything is downloaded, so pictures deleted by the user are not downloaded again
const CREDITS_FILE = "Credits.txt"

export const getSourceUrl = (file: string) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, "_"))}`
export const getDownloadUrl = (file: string) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=1920`

let downloading: Promise<void> | null = null

export async function getStarterBackgrounds({ download = false }: { download?: boolean } = {}): Promise<StarterBackgrounds> {
    const folder = path.join(getDataFolderPath("media"), "Backgrounds")

    if (download && !doesPathExist(path.join(folder, CREDITS_FILE))) {
        if (!downloading) downloading = downloadAll(folder).finally(() => (downloading = null))
        await downloading
    }

    const exists = doesPathExist(folder)
    const files = exists ? readFolder(folder).filter((name) => /\.(jpe?g|png|webp)$/i.test(name)) : []
    return { path: folder, files: files.map((name) => path.join(folder, name)), complete: exists && doesPathExist(path.join(folder, CREDITS_FILE)) }
}

async function downloadAll(folder: string) {
    try {
        fs.mkdirSync(folder, { recursive: true })
    } catch (err) {
        console.error("Could not create the backgrounds folder:", err)
        return
    }

    // one at a time, to go easy on the server
    let failed = 0
    for (const background of starterBackgrounds) {
        const filePath = path.join(folder, `${background.name}.jpg`)
        if (doesPathExist(filePath)) continue

        try {
            await downloadPicture(getDownloadUrl(background.file), filePath)
        } catch (err) {
            console.error(`Could not download background "${background.name}":`, err)
            failed++
            // probably offline, the rest is downloaded next time
            if (failed >= 3) return
        }
    }

    if (!failed) fs.writeFileSync(path.join(folder, CREDITS_FILE), getCreditsText(), "utf8")
}

async function downloadPicture(url: string, filePath: string) {
    const response = await net.fetch(url, { headers: { "User-Agent": `FreeShow/${app.getVersion()} (https://freeshow.app)` }, signal: AbortSignal.timeout(60_000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    if (!response.headers.get("content-type")?.startsWith("image/jpeg")) throw new Error("Not a picture")

    // never leave a half written picture
    const tempPath = filePath + ".part"
    fs.writeFileSync(tempPath, Buffer.from(await response.arrayBuffer()))
    fs.renameSync(tempPath, filePath)
}

export function getCreditsText() {
    const list = starterBackgrounds.map((a) => `${a.name} - ${a.artist}\n${getSourceUrl(a.file)}`)
    return ["These pictures are in the public domain (CC0) and free to use.", ...list].join("\n\n") + "\n"
}
