import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
    store: {} as Record<string, any>,
    encryptionAvailable: true,
    storageBackend: "gnome_libsecret"
}))

vi.mock("electron", () => ({
    safeStorage: {
        isEncryptionAvailable: () => state.encryptionAvailable,
        getSelectedStorageBackend: () => state.storageBackend,
        encryptString: (value: string) => Buffer.from(`encrypted:${value}`),
        decryptString: (buffer: Buffer) => {
            const value = buffer.toString()
            if (!value.startsWith("encrypted:")) throw new Error("invalid ciphertext")
            return value.slice("encrypted:".length)
        }
    }
}))

vi.mock("../../data/store", () => ({
    getStore: () => state.store,
    setStoreValue: ({ key, value }: { key: string; value: any }) => {
        state.store[key] = value
    }
}))

import { decryptChurchToolsPat, getChurchToolsCredentials, getChurchToolsCredentialStatus, migrateChurchToolsPat, sanitizeChurchToolsSettingsForStorage, saveChurchToolsCredentials } from "./ChurchToolsCredentials"

function settingsWith(churchtools: Record<string, any>) {
    return { initialized: true, contentProviderData: { churchtools } }
}

beforeEach(() => {
    state.store = {}
    state.encryptionAvailable = true
    state.storageBackend = "gnome_libsecret"
})

describe("ChurchTools PAT encryption", () => {
    it("round-trips a token through safeStorage", () => {
        const encrypted = Buffer.from("encrypted:secret-token").toString("base64")
        expect(decryptChurchToolsPat(encrypted)).toBe("secret-token")
        expect(decryptChurchToolsPat("not-valid")).toBeNull()
    })

    it("migrates a legacy plaintext PAT once", () => {
        state.store = settingsWith({ baseUrl: "https://ct.example", pat: "legacy-token" })

        expect(migrateChurchToolsPat()).toBe(true)
        const stored = state.store.contentProviderData.churchtools
        expect(stored.pat).toBeUndefined()
        expect(stored.patEncrypted).toBeTruthy()
        expect(getChurchToolsCredentials()).toEqual({ baseUrl: "https://ct.example", pat: "legacy-token" })

        // Second run is a no-op.
        expect(migrateChurchToolsPat()).toBe(false)
    })

    it("keeps the plaintext token when encryption is unavailable", () => {
        state.encryptionAvailable = false
        state.store = settingsWith({ baseUrl: "https://ct.example", pat: "legacy-token" })

        expect(migrateChurchToolsPat()).toBe(false)
        expect(state.store.contentProviderData.churchtools.pat).toBe("legacy-token")
        expect(getChurchToolsCredentialStatus()).toMatchObject({ hasStoredPat: true, encryptionAvailable: false })
    })

    it("encrypts a plaintext PAT before it is written to settings", () => {
        const sanitized = sanitizeChurchToolsSettingsForStorage(settingsWith({ baseUrl: "https://ct.example", pat: "new-token" }), {})
        const churchtools = sanitized.contentProviderData.churchtools

        expect(churchtools.pat).toBeUndefined()
        expect(decryptChurchToolsPat(churchtools.patEncrypted)).toBe("new-token")
    })

    it("preserves the stored token when the renderer does not know it", () => {
        const encrypted = Buffer.from("encrypted:stored-token").toString("base64")
        const sanitized = sanitizeChurchToolsSettingsForStorage(settingsWith({ baseUrl: "https://ct.example" }), { patEncrypted: encrypted })

        expect(sanitized.contentProviderData.churchtools.patEncrypted).toBe(encrypted)
    })

    it("drops a plaintext token unless the user explicitly allowed it", () => {
        state.encryptionAvailable = false
        const dropped = sanitizeChurchToolsSettingsForStorage(settingsWith({ pat: "plain-token" }), {})
        expect(dropped.contentProviderData.churchtools.pat).toBeUndefined()

        const allowed = sanitizeChurchToolsSettingsForStorage(settingsWith({ pat: "plain-token", allowPlaintextPat: true }), {})
        expect(allowed.contentProviderData.churchtools.pat).toBe("plain-token")
    })

    it("refuses the insecure basic_text keyring backend on Linux", () => {
        state.storageBackend = "basic_text"
        const originalPlatform = process.platform
        Object.defineProperty(process, "platform", { value: "linux", configurable: true })
        try {
            expect(getChurchToolsCredentialStatus().encryptionAvailable).toBe(false)
            expect(saveChurchToolsCredentials("https://ct.example", "plain-token")).toEqual({ success: false, encrypted: false, error: "encryption_unavailable" })
        } finally {
            Object.defineProperty(process, "platform", { value: originalPlatform, configurable: true })
        }
    })

    it("refuses to store a token unencrypted without confirmation", () => {
        state.encryptionAvailable = false

        expect(saveChurchToolsCredentials("https://ct.example", "plain-token")).toEqual({ success: false, encrypted: false, error: "encryption_unavailable" })
        expect(state.store.contentProviderData).toBeUndefined()

        expect(saveChurchToolsCredentials("https://ct.example", "plain-token", true)).toEqual({ success: true, encrypted: false })
        expect(state.store.contentProviderData.churchtools.pat).toBe("plain-token")
    })

    it("stores new credentials encrypted", () => {
        expect(saveChurchToolsCredentials("https://ct.example", "fresh-token")).toEqual({ success: true, encrypted: true })
        const churchtools = state.store.contentProviderData.churchtools
        expect(churchtools.pat).toBeUndefined()
        expect(decryptChurchToolsPat(churchtools.patEncrypted)).toBe("fresh-token")
    })
})
