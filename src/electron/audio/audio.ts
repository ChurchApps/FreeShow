import { parseFile } from "music-metadata"

export async function getAudioMetadata(filePath: string) {
    if (!filePath) return null

    try {
        const metadata = await parseFile(filePath, { skipCovers: true, id3v23Separator: "" })

        // music-metadata normalizes ReplayGain from Vorbis, APEv2, ID3v2, MP4 and ASF tags
        const { replayGainTrackGain, replayGainAlbumGain, replayGainTrackPeak, replayGainAlbumPeak } = metadata.common
        const replayGainDb = finiteOrNull((replayGainTrackGain ?? replayGainAlbumGain)?.dB)
        const replayGainPeak = finiteOrNull((replayGainTrackPeak ?? replayGainAlbumPeak)?.ratio)

        const returnData: any = { common: metadata.common }
        if (replayGainDb !== null) {
            let multiplier = Math.pow(10, replayGainDb / 20)

            // Limit gain if peak is available to avoid clipping (0 dBFS max)
            if (replayGainPeak !== null && replayGainPeak > 0) {
                const maxMultiplier = 1 / replayGainPeak
                if (multiplier > maxMultiplier) {
                    multiplier = maxMultiplier
                }
            }

            returnData.replayGainMultiplier = multiplier
        }

        return returnData
    } catch (err: any) {
        // ignore known unsupported formats like QuickTime video
        if (err.message?.includes("video/quicktime")) return null

        console.error("Error parsing audio metadata:", err.message)
        return null
    }
}

function finiteOrNull(value: number | undefined): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null
}
