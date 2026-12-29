import { defineConfig } from "vite"
import { svelte, vitePreprocess } from "@sveltejs/vite-plugin-svelte"
import { resolve } from "path"
import { copyFileSync, mkdirSync, existsSync } from "fs"
import { isIgnoredWarning } from "../../svelte.config.mjs"

// Define server configurations
export const servers = {
    remote: { typescript: true },
    stage: { typescript: true },
    controller: { typescript: true },
    output_stream: { typescript: true }
}

// Copy static files for the server
function copyServerFiles(id) {
    const root = process.cwd()
    const dest = resolve(root, `build/electron/${id}`)

    // Ensure directory exists
    if (!existsSync(dest)) {
        mkdirSync(dest, { recursive: true })
    }

    const files = [
        { src: resolve(root, `src/server/${id}/index.html`), dest: resolve(dest, "index.html") },
        { src: resolve(root, `src/server/${id}/manifest.json`), dest: resolve(dest, "manifest.json") },
        { src: resolve(root, "src/server/icon.png"), dest: resolve(dest, "icon.png") },
        { src: resolve(root, "src/server/sw.js"), dest: resolve(dest, "sw.js") }
    ]

    files.forEach(({ src, dest: targetDest }) => {
        try {
            copyFileSync(src, targetDest)
        } catch (err) {
            console.warn(`Failed to copy ${src} to ${targetDest}:`, err.message)
        }
    })
}

// Plugin to copy server files after build
function copyServerFilesPlugin(serverId) {
    return {
        name: "copy-server-files",
        writeBundle() {
            copyServerFiles(serverId)
        }
    }
}

export function getServerViteConfig(serverId, production = process.env.NODE_ENV === "production") {
    const serverConfig = servers[serverId]
    if (!serverConfig) {
        throw new Error(`Unknown server ID: ${serverId}`)
    }

    const root = process.cwd()

    return {
        plugins: [
            svelte({
                preprocess: vitePreprocess(),
                compilerOptions: {
                    dev: !production
                },
                onwarn: (warning, handler) => {
                    // disable A11y & Svelte 4 syntax deprecation warnings
                    if (isIgnoredWarning(warning.code)) return
                    handler(warning)
                }
            }),
            copyServerFilesPlugin(serverId)
        ],
        root: resolve(root, `src/server/${serverId}`),
        publicDir: production ? false : resolve(root, "public"),
        build: {
            // the web pages can be opened on older devices, so keep the browser support from Vite 4
            target: ["es2020", "edge88", "firefox78", "chrome87", "safari14"],
            outDir: resolve(root, `build/electron/${serverId}`),
            emptyOutDir: true,
            lib: {
                entry: resolve(root, `src/server/${serverId}/main.ts`),
                name: serverId,
                formats: ["iife"],
                fileName: () => "client.js"
            },
            rollupOptions: {
                output: {
                    assetFileNames: (assetInfo) => {
                        const name = assetInfo.names?.[0] ?? ""
                        if (name.endsWith(".css")) {
                            return "styles.css"
                        }
                        return name
                    }
                }
            },
            minify: production ? "terser" : false,
            sourcemap: !production
        },
        resolve: {
            dedupe: ["svelte"],
            alias: {
                "@": resolve(root, "src")
            }
        },
        server: {
            port: 3001 + Object.keys(servers).indexOf(serverId),
            strictPort: false,
            hmr: true,
            watch: {
                usePolling: false
            },
            fs: {
                allow: [root]
            }
        }
    }
}

export default defineConfig(() => {
    const serverId = process.env.VITE_SERVER_ID || process.argv.find((arg) => arg.startsWith("--server="))?.split("=")[1]

    if (!serverId || !servers[serverId]) {
        console.error("Please specify a server to build using VITE_SERVER_ID environment variable")
        console.error("Available servers:", Object.keys(servers).join(", "))
        process.exit(1)
    }

    return getServerViteConfig(serverId)
})