import { vitePreprocess } from "@sveltejs/vite-plugin-svelte"

export default {
    preprocess: vitePreprocess(),
    compilerOptions: {
        // the components still use the Svelte 4 syntax (legacy mode), so hide the deprecation notices
        warningFilter: (warning) => !isIgnoredWarning(warning.code)
    }
}

export function isIgnoredWarning(code) {
    return code.startsWith("a11y_") || code.endsWith("_deprecated") || code === "element_invalid_self_closing_tag"
}
