/**
 * ChurchTools credential storage.
 *
 * The personal access token is encrypted with Electron's safeStorage before it
 * is written to settings.json. The renderer only knows the plaintext token
 * while the user enters and tests it; all API calls read the token here in the
 * main process.
 */
import { safeStorage } from "electron"
import { getStore, setStoreValue } from "../../data/store"
import { isSameChurchToolsBaseUrl } from "../../../shared/churchtoolsUrl"
import type { ChurchToolsConfig } from "./types"

/** Fields of a ChurchTools entry as persisted in SETTINGS. */
export type StoredChurchToolsConfig = {
    baseUrl?: string
    pat?: string
    patEncrypted?: string
    /** Explicit user confirmation to store the PAT unencrypted on systems without safeStorage. */
    allowPlaintextPat?: boolean
    connected?: boolean
    autoSync?: boolean
    autoImport?: boolean
    localSongsFolder?: string
    songOrigin?: string
    projectTemplate?: string
    replacements?: Record<string, string>
    importOptions?: ChurchToolsConfig["importOptions"]
    attachmentOptions?: ChurchToolsConfig["attachmentOptions"]
}

/** SETTINGS as read from the store. Unknown fields are kept untouched. */
export type StoredSettings = {
    contentProviderData?: Record<string, unknown>
    [key: string]: unknown
}

/** SETTINGS after the ChurchTools entry passed validation. */
export type SanitizedSettings = StoredSettings & {
    contentProviderData?: Record<string, unknown> & { churchtools?: StoredChurchToolsConfig }
}

export type ChurchToolsCredentialStatus = {
    hasStoredPat: boolean
    encryptionAvailable: boolean
    baseUrl: string
}

export const PAT_ENCRYPTION_UNAVAILABLE = "encryption_unavailable"

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value)
}

function asString(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined
}

function asBoolean(value: unknown): boolean | undefined {
    return typeof value === "boolean" ? value : undefined
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
    if (!isRecord(value)) return undefined
    const entries = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")
    return entries.length ? Object.fromEntries(entries) : undefined
}

function parseImportOptions(value: unknown): ChurchToolsConfig["importOptions"] {
    if (!isRecord(value)) return undefined
    return {
        ...value,
        downloadFiles: asBoolean(value.downloadFiles),
        downloadSongs: asBoolean(value.downloadSongs),
        uploadSongSheets: asBoolean(value.uploadSongSheets),
        createServiceSlides: asBoolean(value.createServiceSlides),
        createAppointmentSlides: asBoolean(value.createAppointmentSlides),
        assignBackgrounds: asBoolean(value.assignBackgrounds),
        convertPptxToPdf: asBoolean(value.convertPptxToPdf)
    }
}

function parseAttachmentOptions(value: unknown): ChurchToolsConfig["attachmentOptions"] {
    if (!isRecord(value)) return undefined
    const maxSize = Number(value.maxAttachmentSizeMB)
    const allowedTypes = Array.isArray(value.allowedAttachmentTypes) ? value.allowedAttachmentTypes.filter((item): item is string => typeof item === "string") : undefined
    return {
        ...value,
        importAttachments: asBoolean(value.importAttachments),
        convertPptxToSlides: asBoolean(value.convertPptxToSlides),
        convertPdfToSlides: asBoolean(value.convertPdfToSlides),
        importImagesAsSlides: asBoolean(value.importImagesAsSlides),
        maxAttachmentSizeMB: Number.isFinite(maxSize) && maxSize > 0 ? maxSize : undefined,
        allowedAttachmentTypes: allowedTypes
    }
}

/**
 * Validates the persisted ChurchTools entry field by field. Invalid nested
 * values (e.g. a string where an options object is expected) are dropped
 * instead of being passed on to the provider. Unknown fields are preserved.
 */
export function parseStoredChurchToolsConfig(value: unknown): StoredChurchToolsConfig {
    if (!isRecord(value)) return {}
    return {
        ...value,
        baseUrl: asString(value.baseUrl),
        pat: asString(value.pat),
        patEncrypted: asString(value.patEncrypted),
        allowPlaintextPat: value.allowPlaintextPat === true ? true : undefined,
        connected: asBoolean(value.connected),
        autoSync: asBoolean(value.autoSync),
        autoImport: asBoolean(value.autoImport),
        localSongsFolder: asString(value.localSongsFolder),
        songOrigin: asString(value.songOrigin),
        projectTemplate: asString(value.projectTemplate),
        replacements: asStringRecord(value.replacements),
        importOptions: parseImportOptions(value.importOptions),
        attachmentOptions: parseAttachmentOptions(value.attachmentOptions)
    }
}

function getSettings(): StoredSettings {
    try {
        const settings: unknown = getStore("SETTINGS")
        return isRecord(settings) ? settings : {}
    } catch {
        return {}
    }
}

export function getStoredChurchToolsConfig(): StoredChurchToolsConfig {
    return parseStoredChurchToolsConfig(getSettings().contentProviderData?.churchtools)
}

export function isPatEncryptionAvailable(): boolean {
    try {
        if (!safeStorage.isEncryptionAvailable()) return false

        // Electron can expose `basic_text` on Linux when no secure desktop
        // keyring backend was selected. It is not suitable for storing a PAT,
        // even if the API can technically encrypt/decrypt with that fallback.
        if (process.platform === "linux" && typeof safeStorage.getSelectedStorageBackend === "function") {
            const backend = safeStorage.getSelectedStorageBackend()
            if (backend === "basic_text" || backend === "unknown") return false
        }
        return true
    } catch {
        return false
    }
}

export function encryptChurchToolsPat(pat: string): string {
    return safeStorage.encryptString(pat).toString("base64")
}

export function decryptChurchToolsPat(encrypted: string): string | null {
    try {
        return safeStorage.decryptString(Buffer.from(encrypted, "base64"))
    } catch (error) {
        console.error("ChurchTools: could not decrypt the stored access token:", error instanceof Error ? error.message : String(error))
        return null
    }
}

/** Plaintext token for main-process requests; never sent back to the renderer. */
export function getChurchToolsCredentials(): { baseUrl: string; pat: string } {
    const config = getStoredChurchToolsConfig()
    let pat = ""
    if (config.patEncrypted) pat = decryptChurchToolsPat(config.patEncrypted) || ""
    if (!pat && typeof config.pat === "string") pat = config.pat
    return { baseUrl: String(config.baseUrl || ""), pat }
}

export function getChurchToolsCredentialStatus(): ChurchToolsCredentialStatus {
    const { baseUrl, pat } = getChurchToolsCredentials()
    return { hasStoredPat: !!pat, encryptionAvailable: isPatEncryptionAvailable(), baseUrl }
}

/**
 * Encrypts a plaintext PAT in a SETTINGS payload before it is written to disk.
 * When the renderer does not know the token anymore (it only sent the rest of
 * the settings), the already stored encrypted value is preserved.
 */
export function sanitizeChurchToolsSettingsForStorage(settings: StoredSettings, existing: StoredChurchToolsConfig = getStoredChurchToolsConfig()): SanitizedSettings {
    // Avoid cloning the whole SETTINGS payload on every save for users who do
    // not use ChurchTools at all.
    const contentProviderData = settings.contentProviderData
    if (!isRecord(contentProviderData) || !isRecord(contentProviderData.churchtools)) return settings

    const next = structuredClone(settings)
    const nextContentProviderData = next.contentProviderData!
    const churchtools = parseStoredChurchToolsConfig(nextContentProviderData.churchtools)

    const plaintext = typeof churchtools.pat === "string" ? churchtools.pat.trim() : ""
    const encrypted = typeof churchtools.patEncrypted === "string" ? churchtools.patEncrypted : ""

    if (plaintext) {
        if (isPatEncryptionAvailable()) {
            churchtools.patEncrypted = encryptChurchToolsPat(plaintext)
            delete churchtools.pat
        } else if (churchtools.allowPlaintextPat === true) {
            delete churchtools.patEncrypted
        } else if (existing.pat && existing.pat === plaintext) {
            // Legacy plaintext token that is already on disk: keep it instead of
            // silently deleting the user's credentials. New tokens still require
            // explicit confirmation when encryption is unavailable.
        } else {
            // Never persist a token the user did not explicitly allow to be stored unencrypted.
            delete churchtools.pat
            // Do not lose a token that is already stored encrypted on disk.
            if (existing.patEncrypted) churchtools.patEncrypted = existing.patEncrypted
        }
    } else if (!encrypted) {
        if (existing.patEncrypted) churchtools.patEncrypted = existing.patEncrypted
        else if (existing.pat) churchtools.pat = existing.pat
    }

    nextContentProviderData.churchtools = churchtools
    return next
}

/** One-time migration of a plaintext PAT already present in the SETTINGS store. */
export function migrateChurchToolsPat(): boolean {
    const settings = getSettings()
    const churchtools = getStoredChurchToolsConfig()
    if (typeof churchtools.pat !== "string" || !churchtools.pat.trim()) return false
    if (!isPatEncryptionAvailable()) return false

    const next = { ...churchtools, patEncrypted: encryptChurchToolsPat(churchtools.pat.trim()) }
    delete next.pat
    setStoreValue({
        file: "SETTINGS",
        key: "contentProviderData",
        value: { ...(settings.contentProviderData || {}), churchtools: next }
    })
    return true
}

/** Removes the stored ChurchTools address and token (explicit disconnect). */
export function clearChurchToolsCredentials(): void {
    const settings = getSettings()
    const next: StoredChurchToolsConfig = { ...getStoredChurchToolsConfig() }
    delete next.pat
    delete next.patEncrypted
    delete next.baseUrl
    delete next.allowPlaintextPat
    setStoreValue({
        file: "SETTINGS",
        key: "contentProviderData",
        value: { ...(settings.contentProviderData || {}), churchtools: next }
    })
}

/**
 * Stores connection credentials in the main process. Returns an error code
 * instead of persisting plaintext when encryption is unavailable and the user
 * has not explicitly confirmed it.
 */
export function saveChurchToolsCredentials(baseUrl: string, pat: string, allowPlaintext = false): { success: boolean; encrypted: boolean; error?: string } {
    const settings = getSettings()
    const current = getStoredChurchToolsConfig()
    const next: StoredChurchToolsConfig = { ...current, baseUrl }

    // A stored token belongs to the address it was saved for. Changing the
    // address without a new token must not carry the old token over.
    if (!pat && current.baseUrl && !isSameChurchToolsBaseUrl(baseUrl, current.baseUrl)) {
        delete next.pat
        delete next.patEncrypted
    }

    if (pat) {
        if (isPatEncryptionAvailable()) {
            next.patEncrypted = encryptChurchToolsPat(pat)
            delete next.pat
        } else if (allowPlaintext) {
            next.pat = pat
            delete next.patEncrypted
        } else {
            return { success: false, encrypted: false, error: PAT_ENCRYPTION_UNAVAILABLE }
        }
    }
    if (allowPlaintext && !isPatEncryptionAvailable()) next.allowPlaintextPat = true
    else delete next.allowPlaintextPat

    setStoreValue({
        file: "SETTINGS",
        key: "contentProviderData",
        value: { ...(settings.contentProviderData || {}), churchtools: next }
    })
    return { success: true, encrypted: isPatEncryptionAvailable() }
}
