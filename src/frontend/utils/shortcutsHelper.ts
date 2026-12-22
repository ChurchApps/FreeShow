import { get } from "svelte/store"
import { activeEdit } from "../stores"

/// DOM checks for keyboard handling

export function copyFromTextField(elem: Element | null): boolean {
    if (!isTextField(elem)) return false

    const selection = getTextFieldSelection(elem)
    if (!selection) return false

    navigator.clipboard.writeText(selection)
    return true
}

export function cutFromTextField(elem: Element | null): boolean {
    if (!copyFromTextField(elem)) return false

    if (!isTextField(elem)) return false
    const selectionStart = elem.selectionStart
    const selectionEnd = elem.selectionEnd
    if (selectionStart === null || selectionEnd === null || selectionStart === selectionEnd) return true

    if (document.activeElement === elem && document.execCommand("delete")) return true

    elem.setRangeText("", selectionStart, selectionEnd, "start")
    elem.dispatchEvent(new Event("input", { bubbles: true }))
    return true
}

// any editable form field
export function isFormField(elem: Element | null): elem is HTMLInputElement | HTMLTextAreaElement {
    return elem instanceof HTMLInputElement || elem instanceof HTMLTextAreaElement
}

// text input field, with actual editable text (excludes range, color, etc.)
function isTextField(elem: Element | null): elem is HTMLInputElement | HTMLTextAreaElement {
    if (!isFormField(elem)) return false

    try {
        return elem.selectionStart !== null
    } catch {
        return false
    }
}

// selected text in a form field
function getTextFieldSelection(elem: HTMLInputElement | HTMLTextAreaElement): string {
    const { selectionStart: start, selectionEnd: end, value } = elem
    if (start === null || end === null || start === end) return ""

    return value.slice(start, end)
}

const NON_TEXT_INPUT_TYPES = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"])

// Anything the user could be typing into: text fields, contenteditable, or `.edit` elements.
export function isTypingTarget(elem: Element | null): boolean {
    if (!elem) return false
    if (elem instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(elem.type)
    if (elem instanceof HTMLTextAreaElement || (elem as HTMLElement).isContentEditable) return true

    return elem.classList.contains("edit")
}

export function isSlideText(elem: Element | null): boolean {
    if (!elem?.matches(".editItem .edit[data-textbox]")) return false
    return !["overlay", "template"].includes(get(activeEdit).type || "")
}

export function runInTextField(command: "undo" | "redo"): boolean {
    const elem = document.activeElement
    if (!isTypingTarget(elem) || isSlideText(elem)) return false

    if ((elem as HTMLElement).isContentEditable && !document.queryCommandEnabled(command)) return false

    document.execCommand(command)
    return true
}

export function execTextCommand(elem: Element | null, command: "copy" | "cut" | "insertText", value?: string): boolean {
    if (!elem || document.activeElement !== elem) return false
    if (command !== "insertText" && !(elem as HTMLElement).isContentEditable) return false

    return document.execCommand(command, false, value)
}
