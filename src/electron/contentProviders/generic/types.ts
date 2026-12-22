export interface GenericOAuthConfig {
    type: "oauth2_pkce"
    client_id: string
    authorization_url: string
    token_url: string
    scopes?: string[]
}

export interface GenericTokenData {
    access_token: string
    refresh_token?: string
    expires_at?: number
}

export interface GenericProviderConfig {
    endpoint: string
    apiKey?: string
    name: string
    website?: string
    auth?: GenericOAuthConfig
    token?: GenericTokenData
}

export interface GenericProviderPublicConfig {
    endpoint: string
    hasApiKey: boolean
    hasAuth: boolean
    authType: "bearer" | "oauth2_pkce"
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
