// The colors NDI expects: limited range, BT.601 for SD and Rec. 709 above
// (https://docs.ndi.video/all/developing-with-ndi/sdk/frame-types)

type Size = { width: number; height: number }

/** the osr-capture format to send: 5 = UYVY Rec. 709, 6 = UYVY BT.601, 2 = UYVA (still full range BT.601) */
export function ndiFormat({ width, height }: Size, transparent: boolean) {
    if (transparent) return 2
    return width > 720 || height > 576 ? 5 : 6
}

// osr-capture's coefficients, scaled by 1024
const COEFFICIENTS = {
    5: { y: [187, 629, 63], u: [-103, -347, 450], v: [450, -409, -41] },
    6: { y: [263, 516, 100], u: [-152, -298, 450], v: [450, -377, -73] }
}

/** osr: the native converter, null where it is not available */
export function bgraToNdi(bgra: Buffer, size: Size, osr: any): { data: Buffer; format: number } {
    const format = ndiFormat(size, false) as 5 | 6
    if (osr?.convertBgraToCard) return { data: osr.convertBgraToCard(bgra, size.width, size.height, format), format }

    const { y, u, v } = COEFFICIENTS[format]
    const data = Buffer.allocUnsafe(size.width * size.height * 2)
    for (let i = 0, o = 0; o < data.length; i += 8, o += 4) {
        const b0 = bgra[i]
        const g0 = bgra[i + 1]
        const r0 = bgra[i + 2]
        const b1 = bgra[i + 4]
        const g1 = bgra[i + 5]
        const r1 = bgra[i + 6]
        // each pair of pixels shares its color
        const r = (r0 + r1) / 2
        const g = (g0 + g1) / 2
        const b = (b0 + b1) / 2
        data[o] = ((u[0] * r + u[1] * g + u[2] * b + 512) >> 10) + 128
        data[o + 1] = ((y[0] * r0 + y[1] * g0 + y[2] * b0 + 512) >> 10) + 16
        data[o + 2] = ((v[0] * r + v[1] * g + v[2] * b + 512) >> 10) + 128
        data[o + 3] = ((y[0] * r1 + y[1] * g1 + y[2] * b1 + 512) >> 10) + 16
    }
    return { data, format }
}
