/**
 * Central limits for ChurchTools attachments.
 *
 * The import preview, the IPC validation and the streaming download guard must
 * agree on the same size limit - otherwise a file can be shown as importable
 * and then fail during the download (or vice versa).
 */

export const CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB = 50
export const CHURCHTOOLS_MAX_ATTACHMENT_SIZE_MB = 500

/** Maximum attachment entries accepted from the renderer for one import. */
export const CHURCHTOOLS_MAX_EVENT_FILES = 500

/** Attachment types that may be written to disk. */
export const CHURCHTOOLS_ALLOWED_ATTACHMENT_EXTENSIONS = new Set([".pdf", ".ppt", ".pptx", ".odp", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".mp3", ".wav", ".m4a", ".mp4", ".mov", ".webm", ".txt", ".sng"])

/**
 * Normalizes a user/renderer supplied attachment size into the supported range.
 * Missing, non-finite or non-positive values fall back to the default; valid
 * values are rounded and clamped so malformed settings can never disable the
 * download guard.
 */
export function normalizeChurchToolsMaxAttachmentSizeMB(value: unknown): number {
    const size = Number(value)
    if (!Number.isFinite(size) || size <= 0) return CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB
    return Math.min(CHURCHTOOLS_MAX_ATTACHMENT_SIZE_MB, Math.max(1, Math.round(size)))
}

/** Same limit expressed in bytes, for streaming download guards. */
export function getChurchToolsMaxAttachmentBytes(value: unknown): number {
    return Math.round(normalizeChurchToolsMaxAttachmentSizeMB(value) * 1024 * 1024)
}
