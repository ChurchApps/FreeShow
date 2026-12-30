import { describe, expect, it } from "vitest"
import { bgraToNdi, ndiFormat } from "./ndiColors"

// the native converter, where it can be loaded
let osr: any = null
try {
    osr = require("osr-capture")
} catch {}

const COLORS = [
    [128, 128, 128],
    [16, 16, 16],
    [255, 0, 0],
    [0, 255, 0],
    [200, 120, 60],
    [42, 173, 26],
    [0, 0, 0],
    [255, 255, 255]
]

const picture = ([r, g, b]: number[], width: number, height: number) => Buffer.from(Array.from({ length: width * height }, () => [b, g, r, 255]).flat())

// what an NDI receiver makes of it: limited range, Rec. 709 above SD, else BT.601
function received(uyvy: Buffer, hd: boolean) {
    const [kr, gu, gv, kb] = hd ? [1.5748, 0.1873, 0.4681, 1.8556] : [1.402, 0.3441, 0.7141, 1.772]
    const y = ((uyvy[1] - 16) * 255) / 219
    const u = ((uyvy[0] - 128) * 255) / 224
    const v = ((uyvy[2] - 128) * 255) / 224
    return [y + kr * v, y - gu * u - gv * v, y + kb * u].map((c) => Math.max(0, Math.min(255, Math.round(c))))
}

function expectClose(got: number[], sent: number[]) {
    got.forEach((c, i) => expect(Math.abs(c - sent[i]), `sent ${sent}, got ${got}`).toBeLessThanOrEqual(2))
}

describe("NDI colors", () => {
    it("picks the standard NDI names for the size, and leaves transparent outputs alone", () => {
        expect(ndiFormat({ width: 1920, height: 1080 }, false)).toBe(5)
        expect(ndiFormat({ width: 1280, height: 720 }, false)).toBe(5)
        expect(ndiFormat({ width: 720, height: 576 }, false)).toBe(6)
        expect(ndiFormat({ width: 1920, height: 1080 }, true)).toBe(2)
    })

    it.each([
        { width: 1280, height: 2, hd: true },
        { width: 640, height: 2, hd: false }
    ])("sends colors the receiver shows as they were, $width wide", ({ width, height, hd }) => {
        for (const converter of osr?.convertBgraToCard ? [osr, null] : [null]) {
            for (const color of COLORS) {
                const { data, format } = bgraToNdi(picture(color, width, height), { width, height }, converter)
                expect(format).toBe(hd ? 5 : 6)
                expect(data.length).toBe(width * height * 2)
                expectClose(received(data, hd), color)
            }
        }
    })
})
