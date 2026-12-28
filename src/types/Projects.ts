import type { ShowType, Timeline } from "./Show"

export interface Projects {
    [key: string]: Project
}
export interface Project {
    id?: string
    deleted?: boolean // cloud sync deleted
    name: string
    notes?: string // pre v0.6.1
    created: number
    modified?: number // used for cloud sync updates
    used?: number // used to create startup "last used" list
    parent: string
    shows: ProjectShowRef[]
    timeline?: Timeline
    archived?: boolean
    sectionsCollapsed?: boolean // should all project sections be collapsed when not active?
    sectionsLocked?: boolean // if true, sections cannot be edited or removed
    sourcePath?: string // used to save directly to file import location
    origin?: string // provider origin e.g. "pco" | "churchApps"
    scheduledTo?: number // time of the content provider service
    providerItemIds?: string[] // all content provider items when last synced, used to find locally removed items
}

export interface ProjectShowRef extends ShowRef {
    layout?: string
    layoutInfo?: { [key: string]: any }
    muted?: boolean
    loop?: boolean
    filter?: any[]
    notes?: string
    color?: string // section color
    icon?: string // focus mode
    data?: any // section settings
    scheduleLength?: number // currently only from PCO import
    providerItemId?: string // the content provider item this was imported from
    providerHash?: string // hash of the cloud provider item when last synced
    played?: boolean
}

export interface ShowRef {
    id: string
    index?: number
    name?: string
    type?: ShowType
    data?: any
    // private?: boolean
    // location?: string;
}

export interface Folders {
    [key: string]: Folder
}
export interface Folder {
    id?: string
    deleted?: boolean // cloud sync deleted
    name: string
    created?: number
    modified?: number // used for cloud sync updates
    parent: string
    type?: "folder"
}

export interface Tree extends Project {
    id: string
    shows: any[]
    index?: number
    path?: string
    readOnly?: boolean
    type?: "project" | "folder"
    // created: number
}
