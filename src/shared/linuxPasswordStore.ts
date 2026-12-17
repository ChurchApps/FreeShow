/**
 * Selects the Chromium `--password-store` backend on Linux.
 *
 * Electron falls back to the insecure `basic_text` backend on desktops that
 * don't identify as GNOME or KDE (for example Hyprland), even when a Secret
 * Service keyring is available. Credentials are only stored through
 * `safeStorage`, which must never use that fallback.
 */
export type LinuxPasswordStore = "gnome-libsecret" | "kwallet5" | "kwallet6"

export type PasswordStoreEnv = {
    FS_PASSWORD_STORE?: string
    XDG_CURRENT_DESKTOP?: string
    DESKTOP_SESSION?: string
    KDE_SESSION_VERSION?: string
}

export function getLinuxPasswordStore(env: PasswordStoreEnv = process.env): LinuxPasswordStore {
    const override = env.FS_PASSWORD_STORE
    if (override === "gnome-libsecret" || override === "kwallet5" || override === "kwallet6") return override

    const desktop = `${env.XDG_CURRENT_DESKTOP || ""} ${env.DESKTOP_SESSION || ""}`.toLowerCase()
    if (desktop.includes("kde") || desktop.includes("plasma")) return env.KDE_SESSION_VERSION === "6" ? "kwallet6" : "kwallet5"

    return "gnome-libsecret"
}
