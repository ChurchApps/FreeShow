import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../values/keys", () => ({ getKey: () => "test-key" }))
vi.mock("../../helpers/media", () => ({ getExtension: () => "jpg" }))

import { loadFromUnsplash } from "./unsplash"

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

describe("loadFromUnsplash", () => {
    it("passes an abort signal so a stalled request cannot hang the drawer", async () => {
        const controller = new AbortController()
        vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal)
        vi.spyOn(console, "error").mockImplementation(() => {})

        // behaves like a stalled connection: only settles when the caller's signal aborts
        vi.stubGlobal(
            "fetch",
            vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
            }))
        )

        const result = loadFromUnsplash("timeout-test")
        controller.abort()

        await expect(result).resolves.toEqual([])
    })
})
