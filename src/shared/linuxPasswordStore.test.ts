import { describe, expect, it } from "vitest"
import { getLinuxPasswordStore } from "./linuxPasswordStore"

describe("Linux password store selection", () => {
    it("prefers the Secret Service on non-KDE desktops", () => {
        expect(getLinuxPasswordStore({ XDG_CURRENT_DESKTOP: "Hyprland" })).toBe("gnome-libsecret")
        expect(getLinuxPasswordStore({ XDG_CURRENT_DESKTOP: "GNOME" })).toBe("gnome-libsecret")
        expect(getLinuxPasswordStore({})).toBe("gnome-libsecret")
    })

    it("uses KWallet on KDE and respects the Plasma major version", () => {
        expect(getLinuxPasswordStore({ XDG_CURRENT_DESKTOP: "KDE", KDE_SESSION_VERSION: "6" })).toBe("kwallet6")
        expect(getLinuxPasswordStore({ XDG_CURRENT_DESKTOP: "KDE", KDE_SESSION_VERSION: "5" })).toBe("kwallet5")
        expect(getLinuxPasswordStore({ DESKTOP_SESSION: "plasma" })).toBe("kwallet5")
    })

    it("honors an explicit override", () => {
        expect(getLinuxPasswordStore({ FS_PASSWORD_STORE: "kwallet6", XDG_CURRENT_DESKTOP: "GNOME" })).toBe("kwallet6")
        expect(getLinuxPasswordStore({ FS_PASSWORD_STORE: "invalid", XDG_CURRENT_DESKTOP: "Hyprland" })).toBe("gnome-libsecret")
    })
})
