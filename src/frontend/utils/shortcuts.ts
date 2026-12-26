import { get } from "svelte/store"
import { OUTPUT } from "../../types/Channels"
import { Main } from "../../types/IPC/Main"
import type { ShowType } from "../../types/Show"
import type { DrawerTabIds, TopViews } from "../../types/Tabs"
import { clearAudio } from "../audio/audioFading"
import { AudioPlayer } from "../audio/audioPlayer"
import { menuClick } from "../components/context/menuClick"
import { createScriptureShow } from "../components/drawer/bible/scripture"
import { addItem } from "../components/edit/scripts/itemHelpers"
import { keysToID, sortByName } from "../components/helpers/array"
import { copy, cut, deleteAction, duplicate, paste, selectAll } from "../components/helpers/clipboard"
import { history, redo, undo } from "../components/helpers/history"
import { getExtension, getMedia, getMediaLayerType, getMediaStyle, getMediaType } from "../components/helpers/media"
import { getFirstActiveOutput, refreshOut, setOutput, startFolderTimer, toggleOutputs } from "../components/helpers/output"
import { OutputHelper } from "../components/helpers/OutputHelper"
import { VideoPlayer } from "../components/media/video/videoPlayer"
import { clearAll, clearBackground, clearSlide } from "../components/output/clear"
import { getRecentlyUsedProjects, openProject } from "../components/show/project"
import { importFromClipboard } from "../converters/importHelpers"
import { addSection } from "../converters/project"
import { requestMain, sendMain } from "../IPC/main"
import { changeSlidesView } from "../show/slides"
import { activeDrawerTab, activeEdit, activeFocus, activePage, activePopup, activeProject, activeStage, alertMessage, audioChannelsData, contextActive, drawer, editMode, focusedArea, focusMode, guideActive, media, os, outLocked, outputs, playingVideoState, projects, quickSearchActive, selected, showRecentlyUsedProjects, special, spellcheck, styles, timelineRecordingAction, topContextActive } from "../stores"
import { audioExtensions, imageExtensions, videoExtensions } from "../values/extensions"
import { drawerTabs } from "../values/tabs"
import { activeShow } from "./../stores"
import { hideDisplay, isOutputWindow, togglePanels, triggerFunction } from "./common"
import { getAccess } from "./profile"
import { triggerPopupSubmit } from "./popup"
import { send } from "./request"
import { save } from "./save"
import { isTypingTarget } from "./shortcutsHelper"

// ----- KEYBINDS -----

export type KeybindLayoutItem = { separator: string } | { id: string; hint?: string; hideOnDarwin?: boolean; fixed?: boolean }

export const keybindLayout: KeybindLayoutItem[] = [
    { id: "actions.selectAll" },
    { id: "edit._title_bold" },
    { id: "actions.copy" },
    { id: "actions.duplicate" },
    { id: "actions.toggle_drawer" },
    { id: "actions.export" },
    { id: "main.search" },
    { id: "actions.find_replace" },
    { id: "main.quick_search" },
    { id: "popup.history" },
    { id: "edit._title_italic" },
    { id: "actions.import" },
    { id: "preview._lock" },
    { id: "actions.mute" },
    { id: "new.create" },
    { id: "actions.toggle_output_windows" },
    { id: "preview._update" },
    { id: "actions.save" },
    { id: "actions.toggle_panels" },
    { id: "edit._title_underline" },
    { id: "actions.paste" },
    { id: "actions.cut" },
    { id: "actions.redo" },
    { id: "actions.undo" },
    { id: "popup.shortcuts" },
    { separator: "shift" },
    { id: "actions.focus_mode" },
    { id: "show.change_view" },
    { separator: "ctrl_alt" },
    { id: "Show Import from Clipboard" },
    { separator: "alt" },
    { id: "actions.cut_in_half" },
    { separator: "clear" },
    { id: "actions.remove_selection" },
    { id: "clear.all" },
    { id: "clear.background" },
    { id: "actions.rename" },
    { id: "clear.slide" },
    { id: "clear.overlays" },
    { id: "clear.audio" },
    { id: "actions.fullscreen", hideOnDarwin: true },
    { separator: "num" },
    { id: "actions.change_tab", hint: "num", fixed: true },
    { id: "actions.change_drawer_tab", hint: "ctrl + num", fixed: true },
    { id: "actions.change_slide", hint: "← / →", fixed: true },
    { id: "actions.change_project_item", hint: "↑ / ↓", fixed: true },
    { id: "actions.change_drawer_item", hint: "ctrl + ← / →", fixed: true },
    { id: "actions.change_drawer_category", hint: "ctrl + ↑ / ↓", fixed: true },
    { separator: "tabs.search_tip" },
    { id: "context.addToProject", fixed: true },
    { id: "media.play", fixed: true }
]

const defaultKeybinds: Record<string, string> = {
    "actions.selectAll": "ctrl+a",
    "edit._title_bold": "ctrl+b",
    "actions.copy": "ctrl+c",
    "actions.duplicate": "ctrl+d",
    "actions.toggle_drawer": "ctrl+d",
    "actions.export": "ctrl+e",
    "main.search": "ctrl+f",
    "actions.find_replace": "ctrl+f",
    "main.quick_search": "ctrl+g",
    "popup.history": "ctrl+h",
    "edit._title_italic": "ctrl+i",
    "actions.import": "ctrl+i",
    "preview._lock": "ctrl+l",
    "actions.mute": "ctrl+m",
    "new.create": "ctrl+n",
    "actions.toggle_output_windows": "ctrl+o",
    "preview._update": "ctrl+r",
    "actions.save": "ctrl+s",
    "actions.toggle_panels": "ctrl+t",
    "edit._title_underline": "ctrl+u",
    "actions.paste": "ctrl+v",
    "actions.cut": "ctrl+x",
    "actions.redo": "ctrl+y",
    "actions.undo": "ctrl+z",
    "popup.shortcuts": "ctrl+?",
    "actions.focus_mode": "ctrl+shift+f",
    "show.change_view": "ctrl+shift+v",
    "Show Import from Clipboard": "ctrl+alt+i",
    "actions.cut_in_half": "alt+enter",
    "actions.remove_selection": "esc",
    "clear.all": "esc",
    "clear.background": "f1",
    "actions.rename": "f2",
    "clear.slide": "f2",
    "clear.overlays": "f3",
    "clear.audio": "f4",
    "actions.fullscreen": "f11",
    "context.addToProject": "enter",
    "media.play": "ctrl+enter"
}

// default shortcuts not listed in the keybind window
const hiddenKeybinds: Record<string, string> = {
    "actions.next_timer": "ctrl+shift+d",
    "actions.text_edit": "ctrl+shift+t",
    "new.show": "ctrl+shift+n"
}

const keybindAliases: Record<string, string[]> = {
    "actions.redo": ["ctrl+shift+z"],
    "main.quick_search": ["f8"]
}

// context-specific actions that intentionally share a binding
const sharedKeybindPairs = new Set(
    [
        ["actions.duplicate", "actions.toggle_drawer"],
        ["main.search", "actions.find_replace"],
        ["edit._title_italic", "actions.import"],
        ["actions.rename", "clear.slide"],
        ["actions.remove_selection", "clear.all"]
    ].map((pair) => [...pair].sort().join("|"))
)

function isSharedKeybindPair(a: string, b: string): boolean {
    return sharedKeybindPairs.has([a, b].sort().join("|"))
}

const keybindModifiers = ["ctrl", "shift", "alt"]

export function isEditableKeybind(id: string): boolean {
    return keybindLayout.some((item) => "id" in item && item.id === id && !item.fixed)
}

export function getDefaultKeybind(id: string): string {
    return normalizeKeybind(defaultKeybinds[id] || hiddenKeybinds[id] || "")
}

function getCustomKeybind(id: string): string {
    const custom = get(special)?.keybinds?.[id]
    return typeof custom === "string" ? normalizeKeybind(custom) : ""
}

export function getKeybind(id: string): string {
    return getCustomKeybind(id) || getDefaultKeybind(id)
}

function splitKeybind(binding: string) {
    const parts = binding.trim().toLowerCase().split("+")
    const key = parts.pop() || ""
    return { modifiers: parts, key }
}

function normalizeKeybind(binding: string): string {
    if (!binding) return ""
    const { modifiers, key } = splitKeybind(binding)
    if (!key) return ""
    const normalizedModifiers = keybindModifiers.filter((modifier) => modifiers.includes(modifier))
    modifiers.forEach((modifier) => {
        if (modifier && !normalizedModifiers.includes(modifier)) normalizedModifiers.push(modifier)
    })
    return [...normalizedModifiers, key].join("+")
}

export function setCustomKeybinds(custom: Record<string, string>) {
    special.update((settings) => {
        const keybinds: Record<string, string> = {}
        Object.entries(custom || {}).forEach(([id, binding]) => {
            if (!isEditableKeybind(id)) return
            const normalized = normalizeKeybind(binding)
            if (!normalized || normalized === getDefaultKeybind(id)) return
            keybinds[id] = normalized
        })

        if (Object.keys(keybinds).length) settings.keybinds = keybinds
        else delete settings.keybinds
        return settings
    })
}

function isModifierKey(e: KeyboardEvent): boolean {
    return ["Control", "Meta", "Shift", "Alt", "AltGraph", "CapsLock", "OS", "Super", "Dead", "Process", "Unidentified"].includes(e.key) || !e.key
}

export function eventToKeybind(e: KeyboardEvent, ignoreShift = false): string | null {
    if (isModifierKey(e)) return null

    const normalized = getNormalizedKey(e) || e.key
    let key = normalized.toLowerCase()
    if (key === " ") key = "space"
    else if (key === "escape") key = "esc"
    else if (key === "+") key = "plus"
    if (!key) return null

    const modifiers: string[] = []
    if (e.ctrlKey || e.metaKey) modifiers.push("ctrl")
    // shifted symbols (like ? or !) already contain the shift state in the key itself
    const isSymbol = normalized.length === 1 && !/[a-zA-Z0-9\s]/.test(normalized)
    if (e.shiftKey && !isSymbol && !ignoreShift) modifiers.push("shift")
    if (e.altKey) modifiers.push("alt")

    return [...modifiers, key].join("+")
}

export function matchesKeybind(e: KeyboardEvent, id: string, ignoreShift = false): boolean {
    const pressed = eventToKeybind(e, ignoreShift)
    if (!pressed) return false

    if (getKeybind(id) === pressed) return true
    if (!getCustomKeybind(id)) return (keybindAliases[id] || []).some((alias) => normalizeKeybind(alias) === pressed)
    return false
}

function formatKeyLabel(key: string): string {
    if (key === "plus") return "+"
    if (/^f\d+$/.test(key)) return key.toUpperCase()
    if (key.length === 1) return key.toUpperCase()

    const labels: Record<string, string> = { esc: "Esc", enter: "Enter", space: "Space", tab: "Tab", backspace: "Backspace", delete: "Delete", arrowleft: "←", arrowright: "→", arrowup: "↑", arrowdown: "↓", pageup: "PgUp", pagedown: "PgDn", home: "Home", end: "End", insert: "Insert", capslock: "CapsLock" }
    return labels[key] || key.charAt(0).toUpperCase() + key.slice(1)
}

export function formatKeybind(binding: string, platform = ""): string {
    const normalized = normalizeKeybind(binding)
    if (!normalized) return ""

    const { modifiers, key } = splitKeybind(normalized)
    const labels = modifiers.map((modifier) => {
        if (modifier === "ctrl") return platform === "darwin" ? "Cmd" : "Ctrl"
        if (modifier === "alt") return platform === "darwin" ? "Option" : "Alt"
        if (modifier === "shift") return "Shift"
        return modifier.charAt(0).toUpperCase() + modifier.slice(1)
    })
    labels.push(formatKeyLabel(key))
    return labels.join(" + ")
}

export function formatKeybindHint(hint: string, platform = ""): string {
    return hint.replace(/\b(ctrl|alt|num|enter)\b/g, (part) => {
        if (part === "ctrl") return platform === "darwin" ? "Cmd" : "Ctrl"
        if (part === "alt") return platform === "darwin" ? "Option" : "Alt"
        if (part === "num") return "Num"
        return "Enter"
    })
}

export function getKeybindConflicts(bindings: Record<string, string>): Set<string> {
    const conflicts = new Set<string>()
    const allBindings: Record<string, string> = { ...bindings }
    Object.entries(hiddenKeybinds).forEach(([id, binding]) => {
        if (!(id in allBindings)) allBindings[id] = binding
    })

    const ids = Object.keys(allBindings).filter((id) => !!allBindings[id])
    const normalized: Record<string, string> = {}
    ids.forEach((id) => (normalized[id] = normalizeKeybind(allBindings[id])))

    for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
            const a = ids[i]
            const b = ids[j]
            if (!normalized[a] || normalized[a] !== normalized[b]) continue
            // context-specific actions intentionally share a binding
            if (isSharedKeybindPair(a, b)) continue
            conflicts.add(a)
            conflicts.add(b)
        }
    }

    // check aliases (like Ctrl+Shift+Z for redo) while the action still uses its default binding
    ids.forEach((id) => {
        if (normalized[id] !== getDefaultKeybind(id)) return
        ;(keybindAliases[id] || []).forEach((alias) => {
            const normalizedAlias = normalizeKeybind(alias)
            ids.forEach((other) => {
                if (other !== id && normalized[other] === normalizedAlias) {
                    conflicts.add(id)
                    conflicts.add(other)
                }
            })
        })
    })

    return conflicts
}

const menus: TopViews[] = ["show", "edit", "stage", "draw", "settings"]

// shortcuts not listed in the keybind window
const shiftCtrlKeys = {
    d: () => (get(activePage) === "show" && get(activeShow) && (get(activeShow)?.type || "show") === "show" ? activePopup.set("next_timer") : ""),
    // t: () => activePopup.set("translate"),
    t: () => {
        // toggle text edit
        if (get(activeShow)?.type !== "show") return
        if (get(activePage) === "edit" && get(editMode) === "text_edit") {
            activePage.set("show")
            editMode.set("default")
            return
        }
        if (!get(activeEdit)?.showId) activeEdit.set({ slide: 0, items: [], showId: get(activeShow)?.id })
        editMode.set("text_edit")
        activePage.set("edit")
    },
    n: () => activePopup.set("show")
}

const typingAllowedKeybinds = ["actions.selectAll", "actions.export", "actions.import", "actions.save", "new.create", "actions.toggle_output_windows", "actions.cut"]
const typingAllowedKeybindsDarwin = ["actions.copy", "actions.paste", "actions.undo", "actions.redo"]

function isKeybindAllowedWhileTyping(id: string, e: KeyboardEvent): boolean {
    if (!e.ctrlKey && !e.metaKey) return false
    if (typingAllowedKeybinds.includes(id)) return true
    return get(os).platform === "darwin" && typingAllowedKeybindsDarwin.includes(id)
}

const keybindHandlers: Record<string, (e: KeyboardEvent) => boolean | void> = {
    "actions.selectAll": () => {
        selectAll()
    },
    "actions.copy": () => {
        copy()
    },
    // give time for drawer to not toggle
    "actions.duplicate": () => {
        setTimeout(() => duplicate(get(selected)))
    },
    "actions.export": () => {
        activePopup.set("export")
    },
    "popup.history": () => {
        if (get(activeDrawerTab) !== "scripture") activePopup.set("history")
    },
    "actions.import": () => {
        activePopup.set("import")
    },
    "actions.mute": () => {
        audioChannelsData.update((a) => {
            const main = a.main || {}
            a.main = { ...main, isMuted: !main.isMuted }
            return a
        })
    },
    "new.create": () => {
        createNew()
    },
    "actions.toggle_output_windows": () => {
        toggleOutputs()
    },
    "actions.save": () => {
        save()
    },
    "actions.toggle_panels": () => {
        togglePanels()
    },
    "actions.paste": () => {
        paste()
    },
    "actions.cut": () => {
        cut()
    },
    "actions.redo": () => {
        redo()
    },
    "actions.undo": () => {
        undo()
    },
    "popup.shortcuts": () => {
        activePopup.set("shortcuts")
    },
    "actions.focus_mode": () => {
        menuClick("focus_mode")
    },
    "show.change_view": () => {
        changeSlidesView()
    },
    "Show Import from Clipboard": () => {
        importFromClipboard()
    },
    // when the caret is inside a list view textbox, EditboxLines splits at the caret instead
    "actions.cut_in_half": () => {
        if (get(activePage) === "show" && !document.activeElement?.closest(".quickEdit")) menuClick("cut_in_half", true, null, null, null, get(selected))
    },
    "actions.remove_selection": () => {
        if (!get(selected).id) return false
        selected.set({ id: null, data: [] })
        return
    },
    // give time so it don't clear slide
    "actions.rename": () => {
        if (!get(focusMode)) setTimeout(() => menuClick("rename", true, null, null, null, get(selected)))
    },
    // default menu "togglefullscreen" role not working in production on Windows/Linux
    "actions.fullscreen": () => {
        if (get(os).platform !== "darwin") sendMain(Main.FULLSCREEN)
    }
}

const formattingKeybinds = ["edit._title_bold", "edit._title_italic", "edit._title_underline"]

function handleKeybindAction(e: KeyboardEvent, isEditingText: boolean): boolean {
    if (e.defaultPrevented) return false

    const activeElem = document.activeElement as HTMLElement | null
    const isTyping = isTypingTarget(activeElem)

    // let the text editor handle formatting while editing
    if (isEditingText && formattingKeybinds.some((id) => matchesKeybind(e, id))) return false

    if (!isTyping && matchesKeybind(e, "actions.find_replace")) {
        if (!shouldOpenReplace()) return false
        activePopup.set("find_replace")
        e.preventDefault()
        return true
    }

    for (const id of Object.keys(keybindHandlers)) {
        if (!matchesKeybind(e, id)) continue
        if (id === "actions.remove_selection" && e.key === "Escape") continue
        if ((id === "actions.import" || id === "Show Import from Clipboard") && activeElem?.closest(".editItem")) continue
        if (isTyping && !isKeybindAllowedWhileTyping(id, e)) continue

        const result = keybindHandlers[id](e)
        if (result === false) continue
        e.preventDefault()
        return true
    }

    return false
}

export const disablePopupClose = ["initialize", "cloud_method"]
const keys = {
    Escape: (e: KeyboardEvent) => {
        // hide quick search
        if (get(quickSearchActive)) {
            quickSearchActive.set(false)
            return
        }

        // hide context menu
        if (get(contextActive) || get(topContextActive)) {
            // timeout so output does not clear
            setTimeout(() => {
                closeContextMenu()
                topContextActive.set(false)
            }, 20)
            return
        }

        const popupId = get(activePopup)
        const removeSelection = matchesKeybind(e, "actions.remove_selection")

        // blur focused elements
        if (document.activeElement !== document.body) {
            ;(document.activeElement as HTMLElement).blur()

            if (!popupId && get(selected).id && removeSelection) setTimeout(() => selected.set({ id: null, data: [] }))
            return
        }

        if (popupId && disablePopupClose.includes(popupId)) return
        if (popupId === "alert" && get(alertMessage) === "actions.closing") return

        // give time so output don't clear also
        setTimeout(() => {
            if (popupId) activePopup.set(null)
            else if (get(selected).id && removeSelection) selected.set({ id: null, data: [] })
        }, 20)
    },
    Enter: () => {
        if (get(activePopup)) return

        // open last used project if Enter pressed "first" on startup
        if (get(showRecentlyUsedProjects) && !get(activeShow) && get(activePage) === "show") {
            const lastUsedProject = getRecentlyUsedProjects()[0]
            if (lastUsedProject) openProject(lastUsedProject.id)
        }
    },
    Delete: () => (get(contextActive) ? null : deleteAction(get(selected), "remove")),
    Backspace: () => keys.Delete()
}

export function shouldOpenReplace() {
    return get(activePage) === "edit" && get(activeEdit) && ((get(activeEdit).type || "show") === "show" || get(activeEdit).type === "overlay" || get(activeEdit).type === "template")
}

export function keydown(e: KeyboardEvent) {
    // don't prevent close event
    if (e.key === "F4" && e.altKey) return

    if (isOutputWindow()) {
        const currentOut = get(outputs)[Object.keys(get(outputs))[0]]?.out || {}
        const contentDisplayed = currentOut.slide?.id || currentOut.background?.path || currentOut.background?.id || currentOut.overlays?.length
        if (e.key === "Escape" && !contentDisplayed) return hideDisplay()

        // allow custom shortcuts through main display (could be useful in some cases when you need output over the main app)
        const allowThroughWindow = ["Escape", "ArrowRight", "ArrowLeft", " ", "PageDown", "PageUp", "Home", "End", ".", "F1", "F2", "F3", "F4", "F5"]
        if (allowThroughWindow.includes(e.key) || matchesPreviewKeybind(e)) send(OUTPUT, ["MAIN_SHORTCUT"], { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey })

        return
    }

    if (get(guideActive)) return

    // clicking e.g. "Show" tab button will focus that making number tab change not work
    if (document.activeElement?.nodeName === "BUTTON") (document.activeElement as any).blur()

    const isEditingText = () => {
        const activeElem = document.activeElement as HTMLElement | null
        if (activeElem?.closest(".editItem") || activeElem?.classList?.contains("edit")) return true

        const selection = window.getSelection()
        const anchorElem = (selection?.anchorNode as Element)?.nodeType === Node.ELEMENT_NODE ? (selection?.anchorNode as Element) : selection?.anchorNode?.parentElement
        return !!anchorElem?.closest(".edit")
    }

    const editingText = isEditingText()
    // Let text formatting shortcuts be handled by edit tools when a text box is active.
    if (editingText && formattingKeybinds.some((id) => matchesKeybind(e, id))) return
    if (handleKeybindAction(e, editingText)) return

    if (e.ctrlKey || e.metaKey) {
        const drawerMenus = Object.keys(drawerTabs) as DrawerTabIds[]
        if (document.activeElement === document.body && Object.keys(drawerMenus).includes((Number(e.key) - 1).toString())) {
            const tabId = drawerMenus[Number(e.key) - 1]
            if (getAccess(tabId).global === "none") return

            activeDrawerTab.set(tabId)
            // open drawer
            if (get(drawer).height < 300) drawer.set({ height: get(drawer).stored || 300, stored: null })
            return
        }

        // Use normalized key for shortcuts with Ctrl/Cmd to support all keyboard layouts
        let key = getNormalizedKey(e)

        // use default input shortcuts on supported devices
        const exeption = ["e", "i", "n", "o", "s", "a", "x"]
        const passthrough = get(os).platform === "darwin" ? [...exeption, "c", "v", "z", "Z", "y"] : exeption
        const isTyping = isTypingTarget(document.activeElement)
        if (isTyping && !passthrough.includes(key)) return

        key = key.toLowerCase()

        if (e.shiftKey && shiftCtrlKeys[key]) {
            e.preventDefault()
            shiftCtrlKeys[key](e)
        }
        return
    }

    // Alt combinations are either handled by a keybind above or should not trigger plain key actions
    if (e.altKey) return

    // Enter to submit popup
    if (get(activePopup) && e.key === "Enter" && !e.repeat && triggerPopupSubmit(e)) {
        e.preventDefault()
        return
    }

    if (isTypingTarget(document.activeElement) && e.key !== "Escape") return

    // change tab with number keys
    const menu = menus[Number(e.key) - 1]
    if (document.activeElement === document.body && !get(special).numberKeys && menu) {
        activePage.set(menu)

        // open edit
        if (menu === "edit" && !get(activeEdit)?.id) {
            activeEdit.set({ slide: 0, items: [], showId: get(activeShow)?.id })
        }
    }

    if (keys[e.key]) {
        e.preventDefault()
        keys[e.key](e)
    }
}

/**
 * Normalize keyboard event to return the expected key character based on physical key position
 * This fixes issues with non-Latin keyboard layouts (Cyrillic, etc.) where e.key returns
 * different characters but we want shortcuts to work based on physical key position
 *
 * For example, on a Russian keyboard layout:
 * - Physical Z key produces 'Я' character (e.key = 'Я')
 * - But for Ctrl+Z shortcut, we want to detect the physical Z position (e.code = 'KeyZ')
 * - This function maps 'KeyZ' -> 'z' regardless of keyboard layout
 *
 * This ensures shortcuts like Ctrl+Z, Ctrl+C, Ctrl+V work consistently across all keyboard layouts
 */
const cyrillicRegex = /[\u0400-\u04FF]/
const latinShortcutRegex = /^[a-z]$/i
const keyCodeMap: { [code: string]: string } = { KeyA: "a", KeyB: "b", KeyC: "c", KeyD: "d", KeyE: "e", KeyF: "f", KeyG: "g", KeyH: "h", KeyI: "i", KeyJ: "j", KeyK: "k", KeyL: "l", KeyM: "m", KeyN: "n", KeyO: "o", KeyP: "p", KeyQ: "q", KeyR: "r", KeyS: "s", KeyT: "t", KeyU: "u", KeyV: "v", KeyW: "w", KeyX: "x", KeyY: "y", KeyZ: "z" }

type KeyboardNavigator = Navigator & {
    keyboard?: {
        getLayoutMap?: () => Promise<{ get(code: string): string | undefined }>
    }
}

let keyboardLayoutMap: { get(code: string): string | undefined } | null = null
const keyboard = typeof navigator === "undefined" ? undefined : (navigator as KeyboardNavigator).keyboard
keyboard
    ?.getLayoutMap?.()
    .then((layoutMap) => (keyboardLayoutMap = layoutMap))
    .catch(() => null)

function getLayoutMappedShortcutKey(e: KeyboardEvent): string | null {
    const layoutKey = keyboardLayoutMap?.get(e.code)
    if (!layoutKey || layoutKey.length !== 1) return null

    if (!latinShortcutRegex.test(layoutKey)) return null
    return e.shiftKey ? layoutKey.toUpperCase() : layoutKey.toLowerCase()
}

function shouldNormalizeShortcutKey(e: KeyboardEvent): boolean {
    return e.key.length === 1 && cyrillicRegex.test(e.key)
}

export function getNormalizedKey(e: KeyboardEvent): string {
    const layoutMappedKey = getLayoutMappedShortcutKey(e)
    if (layoutMappedKey) return layoutMappedKey

    if (!shouldNormalizeShortcutKey(e)) return e.key

    if (!keyCodeMap[e.code]) return e.key
    if (e.shiftKey) return keyCodeMap[e.code].toUpperCase()
    return keyCodeMap[e.code]
}

// Ignore shortcut triggers while an IME is composing (e.g. Enter to confirm candidate)
export function initImeGuards() {
    window.addEventListener("keydown", (e) => (isComposing(e) ? e.stopImmediatePropagation() : null), true)
}

// IME candidate window check
function isComposing(e: KeyboardEvent): boolean {
    // while keyCode is deprecated, "keyCode === 229" is an official exception
    return e.isComposing || e.keyCode === 229
}

/// // PREVIEW /////

let lastF2Time = 0

const previewKeybinds: Record<string, (e?: any) => boolean | void> = {
    "preview._lock": () => {
        outLocked.set(!get(outLocked))
        return true
    },
    "preview._update": () => {
        if (!get(outLocked)) refreshOut()
        return true
    },
    "clear.all": () => {
        // WIP if (allCleared) fullscreen = false

        setTimeout(clearAll)
        return true
    },
    "clear.background": () => {
        if (get(outLocked)) return false
        clearBackground()
        timelineRecordingAction.set({ id: "clear_background" })
        return true
    },
    "clear.slide": (e?: any) => {
        if (e?.repeat) return false
        // return if "rename" is selected
        if (get(outLocked) || (get(selected).id && get(selected).id !== "scripture" && !get(focusMode))) return false
        if (presentationControllersKeysDisabled()) return false

        const now = Date.now()
        const isDoublePress = now - lastF2Time < 500
        lastF2Time = isDoublePress ? 0 : now

        clearSlide(isDoublePress)
        timelineRecordingAction.set({ id: "clear_slide" })
        return true
    },
    "clear.overlays": () => {
        if (get(outLocked)) return false
        setOutput("overlays", [])
        setOutput("effects", [])
        timelineRecordingAction.set({ id: "clear_overlays" })
        return true
    },
    "clear.audio": () => {
        if (get(outLocked)) return false
        clearAudio("", { clearPlaylist: true, clearMicrophones: true, commonClear: true })
        timelineRecordingAction.set({ id: "clear_audio" })
        return true
    }
}

export function matchesPreviewKeybind(e: KeyboardEvent): boolean {
    return Object.keys(previewKeybinds).some((id) => matchesKeybind(e, id))
}

export function runPreviewKeybind(e: KeyboardEvent): boolean {
    for (const id of Object.keys(previewKeybinds)) {
        if (!matchesKeybind(e, id)) continue

        const result = previewKeybinds[id](e)
        if (result !== false) e.preventDefault()
        return true
    }
    return false
}

export const previewShortcuts = {
    // presenter controller keys
    ".": () => {
        if (!presentationControllersKeysDisabled()) clearAll()
    },
    F5: () => {
        if (!presentationControllersKeysDisabled()) OutputHelper.advanceOutputs()
        else setOutput("transition", null)
    },

    " ": (e: KeyboardEvent) => {
        if (get(contextActive)) return

        // space bar should toggle timeline for show when active
        if (isTimelineActive()) return

        e.preventDefault()
        OutputHelper.advanceOutputs(e)
    },
    ArrowRight: (e: any) => {
        if (e.ctrlKey || e.metaKey) return
        if (!e.preview && (get(activeEdit).items.length || get(activeStage).items.length)) return

        // e.preventDefault()
        OutputHelper.advanceOutputs(e)
    },
    ArrowLeft: (e: any) => {
        if (e.ctrlKey || e.metaKey) return
        if (!e.preview && (get(activeEdit).items.length || get(activeStage).items.length)) return

        // e.preventDefault()
        OutputHelper.advanceOutputs(e)
    },
    PageDown: (e: KeyboardEvent) => {
        if (presentationControllersKeysDisabled()) return

        e.preventDefault()
        OutputHelper.advanceOutputs(e)
    },
    PageUp: (e: KeyboardEvent) => {
        if (presentationControllersKeysDisabled()) return

        e.preventDefault()
        OutputHelper.advanceOutputs(e)
    },
    Home: (e: KeyboardEvent) => {
        if (isTimelineActive()) {
            triggerFunction("reset_timeline_view")
            return
        }

        if (presentationControllersKeysDisabled()) return

        e.preventDefault()
        OutputHelper.advanceOutputs(e)
    },
    End: (e: KeyboardEvent) => {
        if (presentationControllersKeysDisabled()) return

        e.preventDefault()
        OutputHelper.advanceOutputs(e)
    }
}

function isTimelineActive() {
    if (get(activePage) === "show") return get(special).timelineActive || get(special).projectTimelineActive
    if (get(activePage) === "edit") return get(special).slideTimelineActive
    return false
}

export function presentationControllersKeysDisabled() {
    return false // always active at the moment
    // return !!get(special).disablePresenterControllerKeys
}

export function closeContextMenu() {
    contextActive.set(false)
    spellcheck.set(null)
}

// CTRL + N
function createNew() {
    const selectId = get(selected)?.id || get(focusedArea)

    if (get(activePage) === "show" && get(activeDrawerTab) === "scripture") createScriptureShow()
    else if (selectId === "slide")
        history({ id: "SLIDES" }) // show
    else if (selectId === "show")
        addSection() // project
    else if (selectId.includes("category_")) {
        // if (selectId.includes("media") || selectId.includes("audio")) sendMain(Main.OPEN_FOLDER, { channel: id, title, path })
        if (selectId.includes("scripture")) activePopup.set("import_scripture")
        else if (selectId.includes("calendar")) activePopup.set("import_calendar")
        else history({ id: "UPDATE", location: { page: "drawer", id: selectId } })
    } else if (selectId === "overlay") history({ id: "UPDATE", location: { page: "drawer", id: "overlay" } })
    else if (selectId === "template") history({ id: "UPDATE", location: { page: "drawer", id: "template" } })
    else if (selectId === "global_timer") activePopup.set("timer")
    else if (["action", "variable"].includes(selectId)) activePopup.set(selectId as any)
    else if (get(activePage) === "edit") addItem("text")
    else if (get(activePage) === "stage") history({ id: "UPDATE", location: { page: "stage", id: "stage" } })
    else {
        console.info("CREATE NEW:", selectId)
        activePopup.set("show")
    }
}

// this only works if opened in preview - if not api
export async function togglePlayingMedia(e: Event | null = null, back = false, api = false) {
    if (get(outLocked)) return
    // if ($focusMode || e.target?.closest(".edit") || e.target?.closest("input")) return
    let item = get(focusMode) ? get(activeFocus) : get(activeShow)

    const currentOutput = getFirstActiveOutput()
    const background = currentOutput?.out?.background
    const currentlyPlaying = background?.path || background?.id
    const backgroundType = background?.type

    if (api) {
        // get playing audio
        const audioId = AudioPlayer.getAllPlaying(false)[0]
        if (audioId) item = { id: audioId, type: "audio" }
        else if (currentlyPlaying) item = { id: currentlyPlaying, type: backgroundType === "player" ? "player" : "video" }
    }

    const type: ShowType | undefined = item?.type
    if (!item || !type) return
    e?.preventDefault()

    const alreadyPlaying = currentlyPlaying === item.id

    if (type === "video" || type === "image" || type === "player") {
        if (alreadyPlaying) {
            // play / pause video
            const outputId = currentOutput?.id || ""
            const key = `${currentlyPlaying}_${outputId}`
            const videoData = get(playingVideoState)[key] || {}
            if (videoData.type && videoData.type !== "background") return

            VideoPlayer.start(currentlyPlaying, { paused: !videoData.paused, isOnline: type === "player" }, [outputId])
            return
        }

        // const currentStyle = getCurrentStyle(get(styles), currentOutput?.style)
        const outputStyle = get(styles)[currentOutput?.style || ""]
        const mediaData = get(media)[item.id] || {}
        const mediaStyle = getMediaStyle(mediaData, outputStyle)

        const videoType = getMediaLayerType(item.id, mediaStyle)
        const projectItem = item.index !== undefined ? get(projects)[get(activeProject) || ""]?.shows?.[item.index] : null
        const shouldLoop = typeof projectItem?.loop === "boolean" ? projectItem.loop : videoType === "background" ? true : false
        const shouldBeMuted = typeof projectItem?.muted === "boolean" ? projectItem.muted : videoType === "background" ? true : false

        const isStandalone = videoType === "foreground" || (videoType !== "background" && (type === "image" || !shouldLoop))
        if (isStandalone) clearSlide(true)

        const bg: any = { type, startAt: 0, muted: shouldBeMuted, loop: shouldLoop, ...mediaStyle, isStandalone }

        if (type === "player") {
            bg.id = item.id
        } else {
            const located = await getMedia(item.id)
            if (!located) return
            bg.path = located.path
        }

        // timeout to not pause "player" video instantly when pressing "space"
        setTimeout(() => setOutput("background", bg))
    } else if (type === "audio") {
        AudioPlayer.start(item.id, { name: (item as any).name || "" }, { pauseIfPlaying: true })
    } else if (type === "folder") {
        playFolder(item.id, back)
    }
}

// FolderShow.svelte shortcuts
export async function playFolder(path: string, back = false) {
    const currentOutput = getFirstActiveOutput()
    const currentlyPlaying = currentOutput?.out?.background?.path

    const mediaExtensions = [...videoExtensions, ...imageExtensions, ...audioExtensions]
    const files = keysToID((await requestMain(Main.READ_FOLDER, { path })) || {})
    const folderFiles = sortByName(files.filter((a) => mediaExtensions.includes(getExtension(a.name))).map((a) => ({ path: a.path, name: a.name, type: getMediaType(getExtension(a.name)) })))
    if (!folderFiles.length) return

    const mediaFiles = folderFiles.filter((a) => a.type !== "audio")
    const playingIndex = mediaFiles.findIndex((a) => a.path === currentlyPlaying)
    const newMedia = back ? (mediaFiles[playingIndex - 1] ?? mediaFiles[mediaFiles.length - 1]) : (mediaFiles[playingIndex + 1] ?? mediaFiles[0])
    const allFilesIndex = folderFiles.findIndex((a) => a.path === newMedia.path)

    // skip and play audio file
    if (!back && folderFiles[allFilesIndex - 1]?.type === "audio") {
        AudioPlayer.start(folderFiles[allFilesIndex - 1].path, { name: folderFiles[allFilesIndex - 1].name })
    }

    const outputStyle = get(styles)[currentOutput?.style || ""]
    const mediaStyle = getMediaStyle(get(media)[newMedia.path], outputStyle)

    setOutput("background", { type: newMedia.type, path: newMedia.path, muted: false, loop: false, ...mediaStyle, folderPath: path })

    startFolderTimer(path, newMedia)
}
