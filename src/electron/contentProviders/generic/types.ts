export interface GenericProviderConfig {
    endpoint: string
    apiKey?: string
    name: string
    website?: string
}

export interface GenericProviderPublicConfig {
    endpoint: string
    hasApiKey: boolean
    name: string
    website?: string
}

export interface GenericServiceItem {
    id: string
    type: "song" | "header" | "text" | "section" | "other"
    title: string
    description?: string
    artist?: string
    ccli_number?: string
    key?: string
    lyrics?: string
}

export interface GenericService {
    id: string
    title: string
    scheduled_time?: string | number
    updated_at?: string | number
    folder?: string[]
    items?: GenericServiceItem[]
}

export interface LoadGenericServicesOptions {
    serviceId?: string
    limit?: number
    fromDate?: string
}
