import { nativeImage } from "electron"
import { type ICommonMetadata, type ICommonTagsResult, parseFile, selectCover } from "music-metadata"
import { join } from "path"
import { ToMain } from "../../types/IPC/ToMain"
import { sendToMain } from "../IPC/main"
import { deleteFile, doesPathExist, getDataFolderPath, openInSystem, writeFile } from "../utils/files"
import { IcecastSender } from "./IcecastSender"

const fileNameText = "NowPlaying.txt"
const fileNameImage = "NowPlayingCover.png"

function getNowPlayingTextPath() {
    const audioFolder = getDataFolderPath("audio")
    return join(audioFolder, fileNameText)
}
export function getNowPlayingMediaPath() {
    const audioFolder = getDataFolderPath("audio")
    return join(audioFolder, fileNameImage)
}

type NowPlayingData = {
    filePath: string
    name: string
    unknownLang: string[]
    format: string
    duration: number
}

// let currentContent = ""
export async function setPlayingState(data: NowPlayingData) {
    // get metadata
    const metadata = await getAudioMetadata(data.filePath)

    // send metadata to Icecast stream
    const artist = (metadata ? getArtist(metadata) : "") || data.unknownLang[0] || "Unknown Artist"
    const title = metadata?.title || data.name || data.unknownLang[1] || "Unknown Title"
    const songName = artist && title ? `${artist} - ${title}` : title || artist
    IcecastSender.updateMetadata(songName)

    // create album art cover BEFORE converting dynamic values
    const filePathCover = getNowPlayingMediaPath()
    const cover = selectCover(metadata?.picture)
    const buffer = cover?.data ? Buffer.from(cover.data) : undefined
    let coverBuffer: Buffer | undefined
    if (!buffer) {
        if (doesPathExist(filePathCover)) {
            deleteFile(filePathCover)
        }
    } else {
        const img = nativeImage.createFromBuffer(buffer)
        writeFile(filePathCover, img.toPNG())

        const { width, height } = img.getSize()
        if (width > 640 || height > 480) {
            const scale = Math.min(640 / width, 480 / height)
            coverBuffer = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale) }).toJPEG(90)
        } else {
            coverBuffer = buffer
        }
    }

    // format: Artist - Title - Album
    // const content = `${artist} - ${title} - ${album}`
    const content = await convertDynamicValues(data, metadata, coverBuffer)
    // currentContent = content

    // create playing data text file
    const filePath = getNowPlayingTextPath()
    writeFile(filePath, content)

    // (no point in this at the moment)
    // serve "text file" on local server
    // startServer()
}

// , "{time}", "{time_s}"
const dynamicValues = ["{artist}", "{title}", "{album}", "{year}", "{artwork_path}", "{artwork_base64}", "{duration}", "{duration_s}"]
async function convertDynamicValues(data: NowPlayingData, metadata: ICommonTagsResult | null, coverBuffer: Buffer | undefined) {
    if (!data.format) data.format = `{artist} - {title} - {album}`

    dynamicValues.forEach((value) => {
        data.format = data.format.replaceAll(value, replaceValue(value))
    })

    return data.format

    function replaceValue(value: string) {
        switch (value) {
            case "{artist}":
                return (metadata ? getArtist(metadata) : "") || data.unknownLang[0] || "Unknown Artist"
            case "{title}":
                return metadata?.title || data.name || data.unknownLang[1] || "Unknown Title"
            case "{album}":
                return metadata?.album || data.unknownLang[2] || "Unknown Album"
            case "{year}":
                return metadata?.year?.toString() || "Unknown Year"
            case "{artwork_path}":
            case "{artwork_base64}":
                const coverFilePath = getNowPlayingMediaPath()
                if (value === "{artwork_path}") return coverFilePath

                if (!coverBuffer) return ""
                const base64String = coverBuffer.toString("base64")
                return `data:image/jpeg;base64,${base64String}`
            case "{duration}":
            case "{duration_s}":
                if (value === "{duration_s}") return data.duration.toString()

                if (!data.duration) return "00:00"
                const totalSeconds = Math.floor(data.duration)
                const minutes = Math.floor(totalSeconds / 60)
                const seconds = totalSeconds % 60
                return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
            default:
                return ""
        }
    }
}

// same as frontend function
function getArtist(metadata: ICommonTagsResult) {
    if (!metadata) return ""
    return metadata.artist || metadata.albumArtist || metadata.originalArtist || ""
}

// remove now playing when not playing
export function unsetPlayingAudio() {
    IcecastSender.updateMetadata("")

    const filePath = getNowPlayingTextPath()
    writeFile(filePath, "")

    const filePathCover = getNowPlayingMediaPath()
    if (doesPathExist(filePathCover)) {
        deleteFile(filePathCover)
    }
}

export function openNowPlaying() {
    const filePath = getNowPlayingTextPath()
    openInSystem(filePath)
}

// const app = express()
// let started = false
// const PLAYING_DATA_PORT = 5502
// function startServer() {
//     if (started) return
//     started = true

//     app.all("/", (_req, res) => {
//         res.setHeader("content-type", "text/plain")
//         res.send(currentContent)
//     })

//     const server = app.listen(PLAYING_DATA_PORT, () => {
//         console.info(`Serving audio name at PORT: ${PLAYING_DATA_PORT}`)
//     })

//     server.once("error", (err: Error) => {
//         if ((err as any).code === "EADDRINUSE") server.close()
//     })
// }

async function getAudioMetadata(filePath: string): Promise<ICommonTagsResult | null> {
    if (!filePath) return null

    return new Promise(async (resolve) => {
        try {
            // keep names with a slash whole, like "AC/DC"
            const common: ICommonMetadata | undefined = (await parseFile(filePath, { id3v23Separator: "" }))?.common
            if (!common) {
                resolve(null)
                return
            }

            // getArtist() falls back to the joined artist list when there is no artist credit;
            // set it here, as the accessor is not sent to the frontend
            const metadata: ICommonTagsResult = { ...common, artist: common.getArtist() }

            sendToMain(ToMain.AUDIO_METADATA, { filePath, metadata })
            resolve(metadata)
        } catch (err: any) {
            console.error("Error parsing metadata:", err.message)
            resolve(null)
        }
    })
}
