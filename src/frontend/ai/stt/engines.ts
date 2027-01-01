import { translateText } from "../../utils/language"

/** The local transcription engines, for the engine choice in Smart. */
export function getSttEngines() {
    return [
        { value: "nemotron", label: "Nemotron", data: translateText("ai.engine_nemotron_hint") },
        { value: "parakeet", label: "Parakeet v3", data: translateText("ai.engine_parakeet_hint") }
    ]
}

// Parakeet detects the language of each phrase by itself and takes no hint
export const engineTakesLanguage = (engine: string) => engine === "nemotron"
