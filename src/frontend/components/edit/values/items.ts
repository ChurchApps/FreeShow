import type { ItemType } from "../../../../types/Show"

export interface AddItem {
    id: ItemType | "slide_text" | "more" | "dynamic_values"
    icon: string
    label: string
    title?: string
    suffix?: string
    isLarge?: boolean
    children?: AddItem[]
}

interface AddItemGroup {
    label?: string
    items: AddItem[]
}

export const slideItems: AddItemGroup[] = [
    {
        items: [{ id: "text", icon: "text", label: "items.text", isLarge: true }]
    },
    {
        // label: "media",
        items: [{ id: "media", icon: "image", label: "items.media" }]
    },
    {
        items: [
            { id: "timer", icon: "timer", label: "items.timer" },
            { id: "clock", icon: "clock", label: "items.clock" }
        ]
    },
    {
        items: [
            { id: "table", icon: "grid", label: "items.table" },
            { id: "chart", icon: "pie_chart", label: "items.chart" }
        ]
    },
    {
        items: [{ id: "icon", icon: "star", label: "items.icon", title: "edit.add_icons" }]
    },
    {
        items: [
            {
                id: "more",
                icon: "arrow_back_modern",
                label: "main.more",
                children: [
                    { id: "qr_code", icon: "qr_code", label: "items.qr_code" },
                    { id: "slide_tracker", icon: "percentage", label: "items.slide_tracker" },
                    { id: "events", icon: "calendar", label: "items.events" },
                    { id: "visualizer", icon: "visualizer", label: "items.visualizer" },
                    { id: "web", icon: "web", label: "items.web" },
                    // "Integration" items:
                    { id: "weather", icon: "cloud", label: "items.weather" }, // MET Norway weather API
                    { id: "captions", icon: "captions", label: "items.captions" } // Caption.ninja closed captioning service
                ]
            }
        ]
    }
]

export const stageItems: AddItemGroup[] = [
    {
        items: [{ id: "slide_text", icon: "text", label: "items.slide_text", isLarge: true }]
    },
    {
        items: [
            { id: "text", icon: "text", label: "items.text" },
            {
                id: "dynamic_values",
                icon: "arrow_back_modern",
                label: "popup.dynamic_values",
                children: []
            }
        ]
    },
    {
        items: [{ id: "media", icon: "image", label: "items.media" }]
    },
    {
        items: [
            { id: "timer", icon: "timer", label: "items.timer" },
            { id: "clock", icon: "clock", label: "items.clock" }
        ]
    },
    {
        items: [{ id: "current_output", icon: "screen", label: "items.current_output" }]
    },
    {
        items: [
            {
                id: "more",
                icon: "arrow_back_modern",
                label: "main.more",
                children: [
                    { id: "web", icon: "web", label: "items.web" },
                    { id: "qr_code", icon: "qr_code", label: "items.qr_code" },
                    { id: "slide_tracker", icon: "percentage", label: "items.slide_tracker" },
                    { id: "events", icon: "calendar", label: "items.events" },
                    { id: "metronome", icon: "metronome", label: "items.metronome" },
                    { id: "visualizer", icon: "visualizer", label: "items.visualizer" },
                    { id: "chat", icon: "message", label: "chat.chat" }
                ]
            }
        ]
    }
]
