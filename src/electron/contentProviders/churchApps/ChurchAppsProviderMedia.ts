import { getOrderedFiles, navigateToPath, type InstructionItem, type Instructions } from "@churchapps/content-providers"
import { ChurchAppsConnect } from "./ChurchAppsConnect"
import type { FeedFile } from "./types"

interface ProviderRow {
    providerId?: string
    providerPath?: string
    providerContentPath?: string
    relatedId?: string
    link?: string
    label?: string
}

function findById(items: InstructionItem[], id: string): InstructionItem | undefined {
    for (const item of items) {
        if (item.relatedId === id || item.id === id) return item
        const match = item.children && findById(item.children, id)
        if (match) return match
    }
    return undefined
}

function visualFiles(item: InstructionItem): FeedFile[] {
    return getOrderedFiles({ items: [item] }).filter((file) => file.fileType !== "audio" && /^https?:\/\//i.test(file.url || ""))
}

// Scope cached instructions to this plan and import. Providers can issue short-lived media URLs.
export function createProviderMediaResolver(plan: { ministryId?: string; providerId?: string; providerPlanId?: string }) {
    const cache = new Map<string, Instructions | null>()

    return async (row: ProviderRow): Promise<FeedFile[]> => {
        const providerId = row.providerId || plan.providerId
        const path = row.providerPath || (providerId === plan.providerId ? plan.providerPlanId : undefined)
        if (providerId && path && (row.relatedId || row.providerContentPath)) {
            const key = JSON.stringify([providerId, path])
            try {
                if (!cache.has(key)) {
                    const instructions = await ChurchAppsConnect.apiRequest({
                        api: "doing",
                        scope: "plans",
                        authenticated: true,
                        method: "POST",
                        endpoint: "/providerProxy/getInstructions",
                        data: { providerId, path, ministryId: plan.ministryId }
                    })
                    cache.set(key, Array.isArray(instructions?.items) ? instructions : null)
                }

                const instructions = cache.get(key)
                if (instructions) {
                    // Content paths are positional and can change when the provider reorders slides.
                    const byId = row.relatedId && findById(instructions.items, row.relatedId)
                    const node = byId || (row.providerContentPath && navigateToPath(instructions, row.providerContentPath))
                    if (node) {
                        const files = visualFiles(node)
                        if (files.length) return files
                    }
                }
            } catch {
                cache.set(key, null)
                console.warn("Could not resolve ChurchApps provider media", providerId)
            }
        }

        // The external item picker can save a direct link even for providers without instructions.
        return row.link ? visualFiles({ label: row.label, downloadUrl: row.link }) : []
    }
}
