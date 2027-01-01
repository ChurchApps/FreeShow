import fs from "fs"
import path from "path"
import { ToMain } from "../../../../types/IPC/ToMain"
import { sendToMain } from "../../../IPC/main"
import { DownloadManager, extractTar } from "../DownloadManager"
import { ensureSherpaRuntime, isSherpaPlatformSupported, isSherpaRuntimeReady } from "../sherpa-onnx"

// int8 export of NVIDIA's Parakeet TDT 0.6B v3 (CC BY 4.0): a non-streaming transducer for 25 European
// languages, Ukrainian and Russian included. It is decoded per spoken phrase, so text arrives at each pause
// rather than word by word, but it reads Slavic speech noticeably better than the streaming model.
// The k2-fsa release ships it as one archive; the archive and every extracted file are pinned by hash.
const MODEL_NAME = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8"
const ARCHIVE_URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODEL_NAME}.tar.bz2`
const ARCHIVE_SHA256 = "a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1"
const ARCHIVE_BYTES = 488_251_891

export const PARAKEET_MODEL_FILES = {
    encoder: { file: "encoder.int8.onnx", sha256: "269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8" },
    decoder: { file: "decoder.int8.onnx", sha256: "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5" },
    joiner: { file: "joiner.int8.onnx", sha256: "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98" },
    tokens: { file: "tokens.txt", sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d" },
    // the sentencepiece vocabulary, needed to turn book names into tokens for the hotwords
    bpeVocab: { file: "bpe.vocab", sha256: "41d5e71b3591642eff088151efd7acd4e750124cc0054c8ba9fa3245187a4804" }
}

export const PARAKEET_VAD_FILE = "silero_vad.onnx"
const VAD_SHA256 = "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"
const VAD_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"

const PINNED_FILES = [...Object.values(PARAKEET_MODEL_FILES), { file: PARAKEET_VAD_FILE, sha256: VAD_SHA256 }]
const STAMP_FILE = "model.json"

export type ModelIntegrity = "ok" | "missing" | "outdated"

export class ParakeetSetupManager {
    static isPlatformSupported(): boolean {
        return isSherpaPlatformSupported()
    }

    static getBinaryName() {
        return "parakeet"
    }

    private static engineDLM: DownloadManager | null = null
    static getDownloadManager() {
        if (!this.engineDLM) this.engineDLM = new DownloadManager("parakeet", "Parakeet model")
        return this.engineDLM
    }

    static async downloadEngine(outputFolder: string) {
        const dlm = this.getDownloadManager()
        const progress = (bytes: number) => sendToMain(ToMain.MEDIA_DOWNLOAD_PROGRESS, { url: dlm.key, name: dlm.name, progress: bytes, total: ARCHIVE_BYTES, status: "downloading" })

        try {
            if ((await this.checkIntegrity(outputFolder)) !== "ok") {
                const modelsOk = await this.hasModelFiles(outputFolder)
                if (!modelsOk) await this.downloadArchive(outputFolder, dlm, progress)
                await this.downloadVad(outputFolder, dlm)
            }
        } catch (err) {
            if (dlm.isAbortError(err)) return { ok: false, error: "Download was cancelled." }
            return dlm.reportError(`Failed to download Parakeet model: ${dlm.errorMessage(err)}`)
        }

        try {
            await ensureSherpaRuntime(path.resolve(outputFolder, "..", "..", "sherpa-onnx"), dlm)
        } catch (err) {
            if (dlm.isAbortError(err)) return { ok: false, error: "Download was cancelled." }
            return dlm.reportError(`Failed to download Parakeet runtime: ${dlm.errorMessage(err)}`)
        }

        const integrity = await this.checkIntegrity(outputFolder)
        if (integrity !== "ok") return dlm.reportError(`The Parakeet model is ${integrity} after download`)
        return dlm.reportComplete()
    }

    private static async hasModelFiles(outputFolder: string) {
        for (const entry of Object.values(PARAKEET_MODEL_FILES)) {
            const target = path.join(outputFolder, entry.file)
            if (!fs.existsSync(target)) return false
            if ((await this.getDownloadManager().computeSha256(target)) !== entry.sha256) return false
        }
        return true
    }

    private static async downloadArchive(outputFolder: string, dlm: DownloadManager, onProgress: (bytes: number) => void) {
        const archive = path.join(outputFolder, `${MODEL_NAME}.tar.bz2`)
        try {
            await dlm.downloadFile(ARCHIVE_URL, archive, { totalBytes: ARCHIVE_BYTES, onProgress })
            if ((await dlm.computeSha256(archive)) !== ARCHIVE_SHA256) throw new Error("The downloaded archive failed checksum verification")

            // bsdtar on Windows 10+ and macOS, GNU tar on Linux: all read bzip2
            const members = Object.values(PARAKEET_MODEL_FILES).map((entry) => `${MODEL_NAME}/${entry.file}`)
            await extractTar(["-xjf", archive, "-C", outputFolder, "--strip-components=1", ...members])
        } finally {
            dlm.safeUnlink(archive)
        }
    }

    private static async downloadVad(outputFolder: string, dlm: DownloadManager) {
        const target = path.join(outputFolder, PARAKEET_VAD_FILE)
        if (fs.existsSync(target) && (await dlm.computeSha256(target)) === VAD_SHA256) return

        await dlm.downloadFile(VAD_URL, target)
        if ((await dlm.computeSha256(target)) !== VAD_SHA256) {
            dlm.safeUnlink(target)
            throw new Error(`Downloaded ${PARAKEET_VAD_FILE} failed checksum verification`)
        }
    }

    static cancelEngineDownload() {
        this.getDownloadManager().cancel()
    }

    static async verifyEngine(filePath: string) {
        return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).size > 1024)
    }

    static async checkIntegrity(modelDir: string): Promise<ModelIntegrity> {
        if (!isSherpaRuntimeReady(path.resolve(modelDir, "..", "..", "sherpa-onnx"))) return "missing"
        if (this.isStampValid(modelDir)) return "ok"

        const files: Record<string, { sha256: string; size: number; mtimeMs: number }> = {}
        let outdated = false

        for (const entry of PINNED_FILES) {
            const file = path.join(modelDir, entry.file)
            if (!fs.existsSync(file)) return "missing"

            const stats = fs.statSync(file)
            const digest = await this.getDownloadManager().computeSha256(file)
            if (digest !== entry.sha256) outdated = true

            files[entry.file] = { sha256: digest, size: stats.size, mtimeMs: stats.mtimeMs }
        }

        if (outdated) return "outdated"

        try {
            fs.writeFileSync(path.join(modelDir, STAMP_FILE), JSON.stringify({ model: MODEL_NAME, files }, null, 4))
        } catch (err) {
            console.error("[parakeet] Could not write the model stamp:", err)
        }
        return "ok"
    }

    private static isStampValid(modelDir: string): boolean {
        try {
            const stamp = JSON.parse(fs.readFileSync(path.join(modelDir, STAMP_FILE), "utf8"))
            if (stamp.model !== MODEL_NAME || !stamp.files) return false

            return PINNED_FILES.every((entry) => {
                const stamped = stamp.files[entry.file]
                if (!stamped || stamped.sha256 !== entry.sha256) return false
                const stats = fs.statSync(path.join(modelDir, entry.file))
                return stats.size === stamped.size && stats.mtimeMs === stamped.mtimeMs
            })
        } catch {
            return false
        }
    }
}
