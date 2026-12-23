import type { LLMCompletionOptions } from "../../../../types/ai/Ai"
import { fetchRequest } from "../../../utils/requests"
import { APIModel, buildMessages, type ModelOption } from "./APIProvider"

const API_URL = "https://api.openai.com/v1/chat/completions"
const MODELS_URL = "https://api.openai.com/v1/models"

class OpenAIProvider extends APIModel {
    readonly id = "openai"
    readonly fallbackModel = "gpt-6-luna"

    private getHeaders(apiKey: string) {
        return { Authorization: `Bearer ${apiKey}`, "content-type": "application/json" }
    }

    async fetchModels(apiKey: string): Promise<ModelOption[]> {
        if (!apiKey) return []
        try {
            const { data } = await fetchRequest(MODELS_URL, { headers: this.getHeaders(apiKey), timeout: this.REQUEST_TIMEOUT })
            return (Array.isArray(data?.data) ? data.data : [])
                .filter((m: any) => m?.id && /^(gpt-|o1|o3)/.test(m.id))
                .map((m: any) => ({ id: m.id, name: m.id }))
                .sort((a: any, b: any) => a.id.localeCompare(b.id))
        } catch {
            return []
        }
    }

    async testConnection(apiKey: string, model: string) {
        return this.testEndpoint(`${MODELS_URL}/${encodeURIComponent(model || this.fallbackModel)}`, this.getHeaders(apiKey), "GET")
    }

    async complete(apiKey: string, model: string, options: LLMCompletionOptions): Promise<string> {
        const resolvedModel = model || this.fallbackModel
        const body: any = {
            model: resolvedModel,
            max_completion_tokens: options.maxTokens ?? 1024,
            messages: buildMessages(options)
        }
        if (!/^(gpt-5|gpt-6|o1|o3|o4)/.test(resolvedModel)) {
            body.temperature = options.temperature ?? 0
        }
        if (options.jsonSchema) {
            body.response_format = {
                type: "json_schema",
                json_schema: { name: "response_schema", strict: true, schema: options.jsonSchema }
            }
        }

        try {
            const { data } = await fetchRequest(API_URL, { method: "POST", body, headers: this.getHeaders(apiKey), timeout: this.REQUEST_TIMEOUT, signal: options.signal })
            const choice = data?.choices?.[0]

            if (choice?.message?.refusal) throw new Error(`Request was refused by the model: ${choice.message.refusal}`)
            if (choice?.finish_reason === "length") throw new Error("Response was cut off at the token limit")

            return choice?.message?.content || ""
        } catch (err) {
            throw this.toLLMError(err)
        }
    }
}

export const openaiProvider = new OpenAIProvider()
