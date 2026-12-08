/**
 * WARNING: This file should ONLY be accessed through ChurchAppsProvider.
 * Do not import or use this class directly in other parts of the application.
 * Use ContentProviderRegistry or ChurchAppsProvider instead.
 */

import path from "path"
import { ToMain } from "../../../types/IPC/ToMain"
import type { TrimmedShows } from "../../../types/Show"
import { sendToMain } from "../../IPC/main"
import { getDataFolderPath, parseShow, readFile } from "../../utils/files"
import { ChurchAppsConnect } from "./ChurchAppsConnect"
import type { ChurchAppsSongData } from "./types"

/**
 * Data structure for ChurchApps startup load
 */
export interface ChurchAppsStartupLoadData {
    shows: TrimmedShows
    categories: string[]
}

/**
 * Handles exporting FreeShow songs to ChurchApps.
 * Syncs local songs with ChurchApps by identifying missing songs and sending them in batches.
 */
export class ChurchAppsExport {
    private static syncing = false

    public static async sendSongsToChurchApps(data: ChurchAppsStartupLoadData): Promise<void> {
        // a large library takes a long time, don't start a second upload of the same songs
        if (this.syncing) return
        this.syncing = true

        try {
            await this.uploadMissingSongs(data)
        } finally {
            this.syncing = false
        }
    }

    private static async uploadMissingSongs(data: ChurchAppsStartupLoadData): Promise<void> {
        const missingIds = await this.getMissingSongIds(data)
        if (missingIds.length === 0) return

        // Get song data only for missing songs
        const songData = this.getChurchAppsSongData(missingIds, data)
        const batchSize = 10
        let synced = 0
        let failed = 0

        // Send the missing songs in batches
        for (let i = 0; i < songData.length; i += batchSize) {
            const batch = songData.slice(i, i + batchSize)
            const result = await ChurchAppsConnect.apiRequest({
                api: "content",
                authenticated: true,
                scope: "plans",
                endpoint: "/songs/import",
                method: "POST",
                data: batch
            })

            if (result) synced += batch.length
            else failed += batch.length

            const sent = i + batch.length
            if (sent < songData.length && sent % 100 === 0) sendToMain(ToMain.TOAST, `Syncing songs to ChurchApps: ${sent}/${songData.length}`)
        }

        if (failed) sendToMain(ToMain.ALERT, `Synced ${synced} new songs to ChurchApps, but ${failed} could not be uploaded. Try syncing again later.`)
        else sendToMain(ToMain.TOAST, `Synced ${synced} new songs to ChurchApps`)
    }

    private static async getMissingSongIds(data: ChurchAppsStartupLoadData): Promise<string[]> {
        const freeShowIds = this.getAllFreeShowSongIds(data)

        const missingSongsResponse = await ChurchAppsConnect.apiRequest({
            api: "content",
            authenticated: true,
            scope: "plans",
            endpoint: "/arrangements/freeShow/missing",
            method: "POST",
            data: { freeShowIds }
        })

        return missingSongsResponse || []
    }

    private static getAllFreeShowSongIds(data: ChurchAppsStartupLoadData): string[] {
        const shows = data.shows
        const selectedCategories = data.categories || ["song"]
        return Object.keys(shows).filter((key) => selectedCategories.includes(shows[key].category || ""))
    }

    private static getChurchAppsSongData(freeShowIds: string[], data: ChurchAppsStartupLoadData): ChurchAppsSongData[] {
        const songList: ChurchAppsSongData[] = []
        const shows = data.shows

        freeShowIds.forEach((key: string) => {
            const show = shows[key]
            const showData = this.loadShowData(show.name)
            if (!showData?.[1]?.slides) return

            const songData: ChurchAppsSongData = {
                freeShowId: key,
                title: showData[1].meta?.title || showData[1].name || "",
                artist: showData[1].meta?.artist || "",
                lyrics: "",
                ccliNumber: showData[1].meta?.CCLI || ""
            }

            // Add lyrics with group names
            let currentGroup = ""
            Object.keys(showData[1].slides).forEach((slideKey: string) => {
                const slide = showData[1].slides[slideKey]
                // Add group name if it's different from the current group
                if (slide.group && slide.group !== currentGroup) {
                    songData.lyrics += `[${slide.group}]\n`
                    currentGroup = slide.group
                }
                slide.items.forEach((item) => {
                    item.lines?.forEach((line) => {
                        const text = line.text?.map((t) => t.value || "").join("") || ""
                        if (text) songData.lyrics += text + "\n"
                    })
                })
                songData.lyrics += "\n"
            })
            songData.lyrics = songData.lyrics.replace(/\n{3,}/g, "\n\n").trim()

            songList.push(songData)
        })

        return songList
    }

    private static loadShowData(showName: string) {
        const showsPath = getDataFolderPath("shows")
        const showPath = path.join(showsPath, `${showName}.show`)
        const jsonData = readFile(showPath) || "{}"
        return parseShow(jsonData)
    }
}
