import { describe, expect, it } from "vitest"
import { contextMenuLayouts } from "./contextMenus"

describe("project input context menus", () => {
    it.each(["project_screen", "project_camera", "project_ndi", "project_omt", "project_blackmagic", "project_vdo"])("includes remove action for %s", (menuId) => {
        expect(contextMenuLayouts[menuId]).toContain("remove")
    })
})
