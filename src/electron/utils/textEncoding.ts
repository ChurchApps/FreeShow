/**
 * Text decoding with encoding auto-detection.
 *
 * SongBeamer .sng (and other legacy text formats) exist as UTF-8, UTF-16
 * (with or without BOM) or Windows-1252/ANSI on disk. Reading them as plain
 * UTF-8 produces mojibake (e.g. "Grüße" -> "GrÃ¼ÃŸe"), so the buffer is
 * inspected before decoding.
 */

const MAX_NODE_STRING_LENGTH = 0x1fffffe8

export function decodeTextBuffer(buffer: Buffer): string {
    if (!buffer?.length) return ""

    if (buffer.length > MAX_NODE_STRING_LENGTH) return ""

    // BOM detection
    if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return new TextDecoder("utf-8").decode(buffer.subarray(3))
    if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer.subarray(2))
    if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer.subarray(2))

    // BOM-less UTF-16 heuristic: ASCII-heavy UTF-16 text contains many NUL bytes.
    // Only apply to buffers of at least 4 bytes so tiny ANSI/UTF-8 files are not misdetected.
    const sampleLength = Math.min(buffer.length, 8192)
    if (sampleLength >= 4) {
        let nullCount = 0
        for (let i = 0; i < sampleLength; i++) {
            if (buffer[i] === 0) nullCount++
        }
        if (nullCount / sampleLength > 0.25) return new TextDecoder("utf-16le").decode(buffer)
    }

    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(buffer)
    } catch {
        // legacy ANSI/Windows-1252 files (common for SongBeamer on Windows)
        try {
            return new TextDecoder("windows-1252").decode(buffer)
        } catch {
            return buffer.toString("utf8")
        }
    }
}
