import { get } from "svelte/store"
import type { Media } from "../../../types/Show"
import { actions, actionTags, activeActionTagFilter, activeEdit, activeMediaTagFilter, activePlayerTagFilter, activeTagFilter, activeTimerTagFilter, activeVariableTagFilter, contextData, drawerTabsData, effects, globalTags, groups, media, mediaOptions, mediaTags, outputs, overlays, playerTags, playerVideos, scenes, selected, shows, sorted, timers, timerTags, variables, variableTags } from "../../stores"
import { translateText } from "../../utils/language"
import { isGroupHidden } from "../../utils/profile"
import { drawerTabs } from "../../values/tabs"
import { actionData } from "../actions/actionData"
import { getActionName, getActionTriggerId } from "../actions/actions"
import { getEditItems, getEditSlide } from "../edit/scripts/itemHelpers"
import { getSlideText } from "../edit/scripts/textStyle"
import { chordTypes, keys } from "../edit/values/chords"
import { clone, keysToID, sortByName } from "../helpers/array"
import { removeExtension } from "../helpers/media"
import { isOutputBound } from "../helpers/output"
import { getLayoutRef } from "../helpers/show"
import { _show } from "../helpers/shows"
import { createTagItems, getSelectedTagIds } from "../helpers/tags"
import { type ContextMenuItem } from "./contextMenus"

const loadActions = {
    enabled_drawer_tabs: (items: ContextMenuItem[]) => {
        const tabsToRemove = 2
        const tabs = keysToID(clone(drawerTabs)).slice(tabsToRemove)
        items = tabs.map((a) => {
            const enabled = get(drawerTabsData)[a.id]?.enabled !== false
            return { id: a.id, label: a.name, icon: a.icon, iconColor: "var(--secondary)", enabled }
        })

        return items
    },

    // TAGS
    tag_set: () => {
        const selectedShowTags = getSelectedTagIds<{ id?: string }>(get(selected), (item) => get(shows)[item.id || ""]?.quickAccess?.tags)
        return createTagItems(globalTags, selectedShowTags, true)
    },
    tag_filter: () => {
        const sortedTags = createTagItems(globalTags, get(activeTagFilter))
        setContextData("tags", sortedTags.length)
        return sortedTags
    },
    media_tag_set: () => {
        const selectedTags = getSelectedTagIds<{ path?: string }>(get(selected), (item) => get(media)[item.path || ""]?.tags)
        return createTagItems(mediaTags, selectedTags, true)
    },
    media_tag_filter: () => {
        const sortedTags = createTagItems(mediaTags, get(activeMediaTagFilter))
        setContextData("media_tags", sortedTags.length)
        return sortedTags
    },
    player_tag_set: () => {
        const selectedTags = getSelectedTagIds<string | { id?: string; path?: string }>(get(selected), (item) => {
            const itemId = typeof item === "string" ? item : item.path || item.id || ""
            return get(playerVideos)[itemId]?.tags
        })
        return createTagItems(playerTags, selectedTags, true)
    },
    player_tag_filter: () => {
        const sortedTags = createTagItems(playerTags, get(activePlayerTagFilter))
        setContextData("player_tags", sortedTags.length)
        return sortedTags
    },
    action_tag_set: () => {
        const selectedTags = getSelectedTagIds<{ id?: string }>(get(selected), (item) => get(actions)[item.id || ""]?.tags)
        return createTagItems(actionTags, selectedTags, true)
    },
    action_tag_filter: () => {
        let sortedTags = createTagItems(actionTags, get(activeActionTagFilter))
        if (get(activeActionTagFilter).length) sortedTags = sortedTags.filter((a) => typeof a === "string" || a.id !== get(drawerTabsData).functions?.activeSubmenu)
        setContextData("action_tags", sortedTags.length)
        return sortedTags
    },
    variable_tag_set: () => {
        const selectedTags = getSelectedTagIds<{ id?: string }>(get(selected), (item) => get(variables)[item.id || ""]?.tags)
        return createTagItems(variableTags, selectedTags, true)
    },
    variable_tag_filter: () => {
        let sortedTags = createTagItems(variableTags, get(activeVariableTagFilter))
        sortedTags = sortedTags.filter((a) => typeof a === "string" || a.id !== get(drawerTabsData).functions?.activeSubmenu)
        setContextData("variable_tags", sortedTags.length)
        return sortedTags
    },
    timer_tag_set: () => {
        const selectedTags = getSelectedTagIds<{ id?: string }>(get(selected), (item) => get(timers)[item.id || ""]?.tags)
        return createTagItems(timerTags, selectedTags, true)
    },
    timer_tag_filter: () => {
        let sortedTags = createTagItems(timerTags, get(activeTimerTagFilter))
        sortedTags = sortedTags.filter((a) => typeof a === "string" || a.id !== get(drawerTabsData).functions?.activeSubmenu)
        setContextData("timer_tags", sortedTags.length)
        return sortedTags
    },

    sort_shows: (items: ContextMenuItem[]) => sortItems(items, "shows"),
    sort_projects: (items: ContextMenuItem[]) => sortItems(items, "projects"),
    sort_media: (items: ContextMenuItem[]) => sortItems(items, "media"),
    media_view: () => {
        const view = get(mediaOptions).view || "all"
        return [
            { label: "media.all", icon: "media", id: "all", enabled: view === "all" },
            { label: "media.image", icon: "image", id: "image", enabled: view === "image" },
            { label: "media.video", icon: "video", id: "video", enabled: view === "video" }
        ]
    },
    slide_groups: (items: ContextMenuItem[]) => {
        const selectedIndex = get(selected).data[0]?.index
        const ref = getLayoutRef()
        const slideRef = ref[selectedIndex] || {}
        const currentSlide = _show().get("slides")?.[slideRef.id]
        if (!currentSlide) return []

        const currentGroup: string = currentSlide.globalGroup || ""
        const noGroup = currentSlide.group === "." || currentGroup === "none"
        const isParent = slideRef.type === "parent"

        items = Object.entries(get(groups))
            .filter(([id]) => !isGroupHidden(id))
            .map(([id, a]) => {
                // strange bug, where name is { "isTrusted": true }, maybe an old issue
                // https://www.reddit.com/r/freeshowapp/comments/1j0w6mt/freeshow_keeps_on_freezing
                if (typeof a.name !== "string") a.name = ""
                return { id, color: a.color, label: a.default ? "groups." + a.name : a.name, translate: !!a.default, enabled: id === currentGroup }
            })

        if (!isParent && !items.length) return [{ label: "empty.general", disabled: true }]

        const textContent = getSlideText(currentSlide).trim()
        const hasText = textContent.length > 0

        // SUGGESTIONS
        let suggested: ContextMenuItem[] = []
        // Verse always (if it exists)
        let verseIndex = items.findIndex((a) => a.id === "verse")
        // if (verseIndex !== -1) suggested.push(items.splice(verseIndex, 1)[0]) // remove from main list
        if (verseIndex !== -1) suggested.push(items[verseIndex])
        if (hasText) {
            // Chorus if text
            let chorusIndex = items.findIndex((a) => a.id === "chorus")
            if (chorusIndex !== -1) suggested.push(items[chorusIndex])
        }
        if (selectedIndex === 0) {
            // Intro if first slide
            let introIndex = items.findIndex((a) => a.id === "intro")
            if (introIndex !== -1) suggested.push(items[introIndex])
        } else if (selectedIndex === ref.length - 1) {
            // Outro if last slide
            let outroIndex = items.findIndex((a) => a.id === "outro")
            if (outroIndex !== -1) suggested.push(items[outroIndex])
        } else if (!hasText) {
            // Break if no text (and not first/last)
            let breakIndex = items.findIndex((a) => a.id === "break")
            if (breakIndex !== -1) suggested.push(items[breakIndex])
        } else if (textContent.length < 20) {
            // Tag if short text (and not first/last)
            let tagIndex = items.findIndex((a) => a.id === "tag")
            if (tagIndex !== -1) suggested.push(items[tagIndex])
        } else if (selectedIndex > 4) {
            // Bridge if after slide 4 (and none of the above)
            let bridgeIndex = items.findIndex((a) => a.id === "bridge")
            if (bridgeIndex !== -1) suggested.push(items[bridgeIndex])
        }

        const parentGroup = _show().get("slides")?.[slideRef?.parent?.id || ""]?.globalGroup || ""
        if (!isParent && parentGroup) {
            // use parent group if it's global
            let groupIndex = items.findIndex((a) => a.id === parentGroup)
            if (groupIndex !== -1) {
                // move itself to start of suggested list if it exists
                let suggestedIndex = suggested.findIndex((a) => a.id === parentGroup)
                if (suggestedIndex !== -1) suggested.splice(suggestedIndex, 1)[0]
                suggested.unshift(items[groupIndex])
            }
        }

        return [...(suggested.length ? [...suggested.map((a) => ({ ...a, icon: "autofill" })), "SEPARATOR"] : []), ...sortItemsByLabel(items), ...(isParent ? ["SEPARATOR", { id: "none", label: "main.none", enabled: noGroup, style: "opacity: 0.8;" }] : [])]
    },
    actions: () => {
        const slideRef = getLayoutRef()?.[get(selected).data[0]?.index]
        const currentActions = slideRef?.data?.actions

        const slideActions = [
            { id: "action", label: "midi.start_action", icon: "actions", iconColor: "#d497ff" },
            "SEPARATOR",
            { id: "slide_shortcut", label: "actions.play_with_shortcut", icon: "play", iconColor: "#7d81ff", enabled: currentActions?.slide_shortcut || false },
            { id: "receiveMidi", label: "actions.play_on_midi", icon: "play", iconColor: "#7d81ff", enabled: currentActions?.receiveMidi || false },
            "SEPARATOR",
            { id: "nextTimer", label: "preview.nextTimer", icon: "clock", iconColor: "#fca4ff", enabled: Number(slideRef?.data?.nextTimer || 0) || false },
            { id: "loop", label: "preview.to_start", icon: "restart", iconColor: "#fca4ff", enabled: slideRef?.data?.end || false },
            { id: "nextAfterMedia", label: "actions.next_after_media", iconColor: "#fca4ff", icon: "forward", enabled: currentActions?.nextAfterMedia || false }
        ]

        return slideActions
    },
    item_actions: () => {
        const slide = getEditSlide()
        if (!slide) return []

        const selectedItems: number[] = get(activeEdit).items || []
        const currentItem = slide.items?.[selectedItems[0]]
        const currentItemActions = currentItem?.actions || {}

        const itemActions: any[] = []
        if (get(activeEdit).type !== "overlay") {
            itemActions.push({ id: "clickReveal", label: "actions.click_reveal", icon: "click_action", iconColor: "#d4a3f6", enabled: !!currentItem?.clickReveal })
            if (currentItem?.type === "text" || currentItem?.lines) itemActions.push({ id: "lineReveal", label: "actions.line_reveal", icon: "line_reveal", iconColor: "#d4a3f6", enabled: !!currentItem?.lineReveal })
            itemActions.push("SEPARATOR")
        }

        itemActions.push(
            ...[
                // { id: "transition", label: "popup.transition", icon: "transition", enabled: !!currentItemActions.transition },
                { id: "display_duration", label: "popup.display_duration", icon: "clock", iconColor: "#d497ff", enabled: Number(currentItemActions.displayDuration || 0) || false },
                "SEPARATOR",
                { id: "showTimer", label: "actions.show_timer", icon: "time_in", iconColor: "#cd86ff", enabled: Number(currentItemActions.showTimer || 0) || false },
                { id: "hideTimer", label: "actions.hide_timer", icon: "time_out", iconColor: "#cd86ff", enabled: Number(currentItemActions.hideTimer || 0) || false }
            ]
        )

        return itemActions
    },
    remove_layers: () => {
        if (!Array.isArray(get(selected).data) || !get(selected).data.length) return []

        const layoutSlides = getLayoutRef()
        const layoutSlide = layoutSlides[get(selected).data[0]?.index] || {}

        // text content
        let textContent = ""
        get(selected).data.forEach(({ index }) => {
            textContent += getSlideText(_show().slides([layoutSlides[index]?.id]).get()?.[0])
        })
        setContextData("textContent", textContent)

        const data = layoutSlide.data
        if (!data) return []

        const showMedia: { [key: string]: Media } = _show().get()?.media || {}
        const mediaList: (ContextMenuItem | "SEPARATOR")[] = []

        // get background
        const bg = data.background
        if (bg && showMedia[bg]?.name) {
            mediaList.push({
                id: bg,
                label: removeExtension(showMedia[bg].name!),
                translate: false,
                icon: "image"
            })
        }

        // get overlays
        const ol = data.overlays || []
        if (ol.length) {
            if (mediaList.length) mediaList.push("SEPARATOR")
            mediaList.push(
                ...sortByName(
                    ol.map((id: string) => ({ id, label: get(overlays)[id]?.name, translate: false, icon: "overlays" })),
                    "label"
                )
            )
        }

        // get effects
        const fx = data.effects || []
        if (fx.length) {
            if (mediaList.length) mediaList.push("SEPARATOR")
            mediaList.push(
                ...sortByName(
                    fx.map((id: string) => ({ id, label: get(effects)[id]?.name, translate: false, icon: "effects" })),
                    "label"
                )
            )
        }

        // get audio
        const audio = data.audio || []
        if (audio.length) {
            if (mediaList.length) mediaList.push("SEPARATOR")
            const audioItems = sortByName(
                audio.map((id: string) => {
                    const name = showMedia[id]?.name || ""
                    return {
                        id,
                        label: name.indexOf(".") > -1 ? name.slice(0, name.lastIndexOf(".")) : name,
                        translate: false,
                        icon: "music"
                    }
                }),
                "label"
            )
            mediaList.push(...audioItems)
        }

        // get mics
        const mics = data.mics || []
        if (mics.length) {
            if (mediaList.length) mediaList.push("SEPARATOR")
            const micItems = sortByName(
                mics.map((mic) => ({
                    id: mic.id,
                    label: mic.name,
                    translate: false,
                    icon: "microphone"
                })),
                "label"
            )
            mediaList.push(...micItems)
        }

        // get slide actions
        const slideActions = data.actions?.slideActions || []
        if (slideActions.length) {
            if (mediaList.length) mediaList.push("SEPARATOR")
            const actionItems = sortByName(
                slideActions.map((action) => {
                    const triggerId = getActionTriggerId(action.triggers?.[0])
                    const customData = actionData[triggerId] || {}
                    const actionValue = action?.actionValues?.[triggerId] || action?.actionValues?.[action.triggers?.[0]] || {}
                    const customName = getActionName(triggerId, actionValue) || (action.name !== translateText(customData.name) ? action.name : "")

                    const label = translateText(actionData[triggerId]?.name || "") + (customName ? ` (${customName})` : "")
                    const icon = actionData[triggerId]?.icon || "actions"

                    return { id: action.id || triggerId, label, translate: false, icon, type: "action" }
                }),
                "label"
            )
            mediaList.push(...actionItems)
        }

        setContextData("layers", !!mediaList?.length)

        if (mediaList.length) return mediaList
        return [{ label: "empty.general", disabled: true }]
    },
    keys: () => {
        return keys.map((key) => ({ id: key, label: key, translate: false }))
    },
    chord_list: (items: ContextMenuItem[]) => {
        keys.forEach((key) => {
            chordTypes.forEach((adder) => {
                items.push({ id: key + adder, label: key + adder, translate: false })
            })
        })

        return items
    },
    bind_slide: (_items, isItem = false) => {
        const outputList: any[] = sortByName(keysToID(get(outputs)).filter((a) => !a.stageOutput))

        let contextOutputList: (ContextMenuItem | "SEPARATOR")[] = outputList.map((a) => ({ id: a.id, label: a.name, translate: false }))
        const isOverlay = get(activeEdit).type === "overlay"
        // overlay items does not show up in stage view anyway
        if (isItem && !isOverlay) contextOutputList.push("SEPARATOR", { id: "stage", label: "menu.stage" })

        let currentBindings: string[] = []
        if (isItem) {
            // get current item bindings
            const editItems = getEditItems(true)
            currentBindings = editItems[0]?.bindings || []
        } else {
            const selectedIndex = get(selected).data[0]?.index
            const currentSlide = getLayoutRef()?.[selectedIndex] || {}
            currentBindings = currentSlide.data?.bindings || []
        }

        contextOutputList = contextOutputList.map((a) => {
            if (typeof a !== "string" && currentBindings.length && (a.id === "stage" ? currentBindings.includes("stage") : isOutputBound(currentBindings, a.id!))) a.enabled = true
            return a
        })

        setContextData("outputList", contextOutputList?.length > 1)

        return contextOutputList
    },
    bind_item: () => loadActions.bind_slide([], true),
    bind_effect: () => {
        const outputList: any[] = sortByName(keysToID(get(outputs)).filter((a) => !a.stageOutput))
        let contextOutputList: (ContextMenuItem | "SEPARATOR")[] = outputList.map((a) => ({ id: a.id, label: a.name, translate: false }))

        const effectId = get(selected).data[0]
        const currentBindings = get(effects)[effectId]?.bindings || []

        contextOutputList = contextOutputList.map((a) => {
            if (typeof a !== "string" && currentBindings.length && isOutputBound(currentBindings, a.id!)) a.enabled = true
            return a
        })

        setContextData("outputList", contextOutputList?.length > 1)

        return contextOutputList
    },
    bind_scene: () => {
        const outputList: any[] = sortByName(keysToID(get(outputs)).filter((a) => !a.stageOutput))
        let contextOutputList: (ContextMenuItem | "SEPARATOR")[] = outputList.map((a) => ({ id: a.id, label: a.name, translate: false }))

        const sceneId = get(selected).data[0]
        const currentBindings = get(scenes)[sceneId]?.bindings || []

        contextOutputList = contextOutputList.map((a) => {
            if (typeof a !== "string" && currentBindings.length && isOutputBound(currentBindings, a.id!)) a.enabled = true
            return a
        })

        setContextData("outputList", contextOutputList?.length > 0)

        return contextOutputList
    },
    timeline_outputs: () => {
        const outputList = sortByName(keysToID(get(outputs)).filter((a) => !a.stageOutput))
        return [
            { id: "", label: "context.all_active_outputs" },
            ...outputList.map((output) => ({ id: output.id, label: output.name, translate: false }))
        ]
    }
}

function setContextData(key: string, data: boolean | string | number) {
    contextData.update((a) => {
        a[key] = data
        return a
    })
}

function sortItems(items: ContextMenuItem[], id: "shows" | "projects" | "media") {
    const type = get(sorted)[id]?.type || "name"

    items = [
        { id: "name", label: "sort.name", icon: "text", enabled: type === "name" },
        { id: "name_des", label: "sort.name_des", icon: "text", enabled: type === "name_des" },
        { id: "created", label: "info.created", icon: "calendar", enabled: type === "created" },
        { id: "modified", label: "info.modified", icon: "calendar", enabled: type === "modified" }
    ]
    if (id === "shows") {
        items.push({ id: "used", label: "info.used", icon: "calendar", enabled: type === "used" })
    }

    return items
}

function sortItemsByLabel(items: ContextMenuItem[]) {
    return items.sort((a, b) => {
        const aName = a.translate ? translateText(a.label) : a.label
        const bName = b.translate ? translateText(b.label) : b.label

        return aName.localeCompare(bName)
    })
}

export function loadItems(id: string): [string, ContextMenuItem | "SEPARATOR"][] {
    if (!loadActions[id]) return []

    const items: (ContextMenuItem | "SEPARATOR")[] = loadActions[id]([])
    const menuItems: [string, ContextMenuItem | "SEPARATOR"][] = items.map((a) => [a === "SEPARATOR" ? a : id, a])

    return menuItems
}

export function quickLoadItems(id: string) {
    if (!loadActions[id]) return
    loadActions[id]([])
}
