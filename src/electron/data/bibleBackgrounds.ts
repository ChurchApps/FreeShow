// Backgrounds made for reading the Bible (a chalkboard, a whiteboard, parchment...).
// They are drawn here, so they are available offline & without any license.
// The decorations are kept close to the edges, so the middle is free for the text.

const W = 1920
const H = 1080

type Ornament = { color: string; opacity: number; width: number }

/** a branch with leaves, drawn from 0,0 to the right */
function branch({ color, opacity, width }: Ornament, leaves = 7, length = 360, curve = -60) {
    const stem = `<path d="M0 0 Q ${length / 2} ${curve} ${length} ${curve / 3}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${opacity}"/>`

    const items: string[] = []
    for (let i = 1; i <= leaves; i++) {
        const t = i / (leaves + 1)
        // a point on the curve
        const x = 2 * (1 - t) * t * (length / 2) + t * t * length
        const y = 2 * (1 - t) * t * curve + t * t * (curve / 3)
        const side = i % 2 ? -1 : 1
        const size = 26 - t * 10
        const angle = side * 45 - 10
        items.push(`<ellipse cx="${(x + side * size * 0.3).toFixed(1)}" cy="${(y + side * size * 0.6).toFixed(1)}" rx="${size.toFixed(1)}" ry="${(size / 2.6).toFixed(1)}" transform="rotate(${angle} ${x.toFixed(1)} ${y.toFixed(1)})" fill="none" stroke="${color}" stroke-width="${width * 0.8}" opacity="${opacity}"/>`)
    }
    // a leaf at the end
    items.push(`<ellipse cx="${length + 18}" cy="${curve / 3 - 4}" rx="22" ry="8" transform="rotate(-15 ${length} ${curve / 3})" fill="none" stroke="${color}" stroke-width="${width * 0.8}" opacity="${opacity}"/>`)

    return stem + items.join("")
}

function cross({ color, opacity, width }: Ornament, size = 70) {
    return `<path d="M0 ${-size} V ${size} M ${-size * 0.6} ${-size * 0.35} H ${size * 0.6}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${opacity}"/>`
}

function stars({ color, opacity }: Ornament, points: [number, number, number][]) {
    return points
        .map(([x, y, r]) => {
            const d = `M${x} ${y - r} L${x + r * 0.25} ${y - r * 0.25} L${x + r} ${y} L${x + r * 0.25} ${y + r * 0.25} L${x} ${y + r} L${x - r * 0.25} ${y + r * 0.25} L${x - r} ${y} L${x - r * 0.25} ${y - r * 0.25} Z`
            return `<path d="${d}" fill="${color}" opacity="${opacity}"/>`
        })
        .join("")
}

/** an ornamental curl for a corner, drawn in the top left (mirror it for the other corners) */
function flourish({ color, opacity, width }: Ornament) {
    return `<g fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" opacity="${opacity}">
        <path d="M60 60 C 60 160, 120 210, 230 200 C 300 194, 300 130, 250 125 C 215 122, 205 160, 232 168"/>
        <path d="M60 60 C 160 60, 210 120, 200 230 C 194 300, 130 300, 125 250 C 122 215, 160 205, 168 232"/>
        <path d="M60 60 L 120 120" />
        <circle cx="130" cy="130" r="8" fill="${color}" stroke="none"/>
        <path d="M260 70 H 420 M 70 260 V 420" stroke-width="${width * 0.7}"/>
    </g>`
}

const corners = (content: string) => [`<g>${content}</g>`, `<g transform="translate(${W} 0) scale(-1 1)">${content}</g>`, `<g transform="translate(0 ${H}) scale(1 -1)">${content}</g>`, `<g transform="translate(${W} ${H}) scale(-1 -1)">${content}</g>`].join("")

const svg = (defs: string, content: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs}</defs>${content}</svg>\n`

// a soft noise texture
const noise = (id: string, frequency: number, opacity: number, color = "0 0 0") => `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="3" seed="7"/><feColorMatrix type="matrix" values="0 0 0 0 ${color.split(" ")[0]} 0 0 0 0 ${color.split(" ")[1]} 0 0 0 0 ${color.split(" ")[2]} 0 0 0 ${opacity} 0"/></filter>`

function chalkboard() {
    const chalk: Ornament = { color: "#F2F1E8", opacity: 0.55, width: 5 }
    const defs = [`<linearGradient id="wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7A4E2A"/><stop offset="0.5" stop-color="#5E3A1D"/><stop offset="1" stop-color="#7F5530"/></linearGradient>`, `<radialGradient id="board" cx="0.5" cy="0.45" r="0.75"><stop offset="0" stop-color="#36503F"/><stop offset="1" stop-color="#1F3328"/></radialGradient>`, noise("dust", 0.012, 0.18, "1 1 1"), noise("grain", 0.6, 0.12)].join("")

    return svg(
        defs,
        [
            `<rect width="${W}" height="${H}" fill="url(#wood)"/>`,
            `<rect width="${W}" height="${H}" filter="url(#grain)"/>`,
            `<rect x="34" y="34" width="${W - 68}" height="${H - 90}" rx="6" fill="url(#board)"/>`,
            // erased chalk
            `<rect x="34" y="34" width="${W - 68}" height="${H - 90}" rx="6" filter="url(#dust)"/>`,
            `<rect x="34" y="34" width="${W - 68}" height="${H - 90}" rx="6" fill="none" stroke="#000" stroke-opacity="0.35" stroke-width="6"/>`,
            // chalk tray with a piece of chalk
            `<rect x="0" y="${H - 52}" width="${W}" height="52" fill="#4E3118"/><rect x="0" y="${H - 52}" width="${W}" height="6" fill="#000" opacity="0.3"/>`,
            `<rect x="1500" y="${H - 44}" width="90" height="18" rx="8" fill="#F4F2EA"/><rect x="1620" y="${H - 42}" width="60" height="16" rx="7" fill="#F6D7A7"/>`,
            `<g transform="translate(70 120) rotate(-8)">${branch(chalk)}</g>`,
            `<g transform="translate(${W - 90} ${H - 170}) rotate(172)">${branch(chalk)}</g>`,
            `<g transform="translate(${W - 130} 150)">${cross(chalk)}</g>`,
            stars({ ...chalk, opacity: 0.45 }, [
                [W - 250, 95, 14],
                [W - 210, 230, 9],
                [150, H - 150, 12],
                [250, H - 110, 8]
            ])
        ].join("")
    )
}

function whiteboard() {
    const blue: Ornament = { color: "#2F6FB3", opacity: 0.35, width: 6 }
    const green: Ornament = { color: "#2E8B57", opacity: 0.35, width: 6 }
    const defs = [`<linearGradient id="frame" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#D9DCDF"/><stop offset="0.5" stop-color="#A9AEB3"/><stop offset="1" stop-color="#C9CDD1"/></linearGradient>`, `<radialGradient id="board" cx="0.4" cy="0.3" r="0.9"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#ECEEEE"/></radialGradient>`, noise("smudge", 0.008, 0.05)].join("")

    return svg(
        defs,
        [
            `<rect width="${W}" height="${H}" fill="url(#frame)"/>`,
            `<rect x="26" y="26" width="${W - 52}" height="${H - 78}" rx="4" fill="url(#board)"/>`,
            `<rect x="26" y="26" width="${W - 52}" height="${H - 78}" rx="4" filter="url(#smudge)"/>`,
            // a reflection
            `<path d="M ${W - 700} 26 L ${W - 520} 26 L ${W - 900} ${H - 52} L ${W - 1080} ${H - 52} Z" fill="#FFFFFF" opacity="0.35"/>`,
            // tray with markers & eraser
            `<rect x="0" y="${H - 52}" width="${W}" height="52" fill="url(#frame)"/><rect x="0" y="${H - 52}" width="${W}" height="4" fill="#000" opacity="0.15"/>`,
            `<rect x="1380" y="${H - 46}" width="150" height="24" rx="5" fill="#33475B"/><rect x="1380" y="${H - 34}" width="150" height="12" rx="3" fill="#C9B79C"/>`,
            `<rect x="1570" y="${H - 40}" width="110" height="16" rx="8" fill="#2F6FB3"/><rect x="1700" y="${H - 40}" width="110" height="16" rx="8" fill="#C0392B"/>`,
            `<g transform="translate(70 115) rotate(-6)">${branch(green, 6, 320)}</g>`,
            `<g transform="translate(${W - 90} ${H - 170}) rotate(174)">${branch(green, 6, 320)}</g>`,
            `<g transform="translate(${W - 125} 145)">${cross(blue, 60)}</g>`,
            stars({ ...blue, opacity: 0.3 }, [
                [W - 235, 90, 12],
                [W - 200, 225, 8],
                [140, H - 160, 11]
            ])
        ].join("")
    )
}

function parchment() {
    const ink: Ornament = { color: "#6B4A22", opacity: 0.55, width: 4 }
    const defs = [`<radialGradient id="paper" cx="0.5" cy="0.5" r="0.72"><stop offset="0" stop-color="#F3E6C8"/><stop offset="0.75" stop-color="#E6D2A6"/><stop offset="1" stop-color="#C9A86E"/></radialGradient>`, noise("fibers", 0.9, 0.08), noise("stains", 0.006, 0.12, "0.45 0.3 0.1")].join("")

    return svg(
        defs,
        [`<rect width="${W}" height="${H}" fill="url(#paper)"/>`, `<rect width="${W}" height="${H}" filter="url(#stains)"/>`, `<rect width="${W}" height="${H}" filter="url(#fibers)"/>`, `<rect x="40" y="40" width="${W - 80}" height="${H - 80}" fill="none" stroke="${ink.color}" stroke-opacity="0.5" stroke-width="3"/>`, `<rect x="52" y="52" width="${W - 104}" height="${H - 104}" fill="none" stroke="${ink.color}" stroke-opacity="0.35" stroke-width="1.5"/>`, corners(flourish(ink))].join("")
    )
}

function nightBlue() {
    const gold: Ornament = { color: "#D9B45A", opacity: 0.7, width: 3 }
    const defs = [`<radialGradient id="sky" cx="0.5" cy="0.35" r="0.85"><stop offset="0" stop-color="#22396B"/><stop offset="1" stop-color="#0B1630"/></radialGradient>`, noise("haze", 0.004, 0.12, "0.5 0.6 1")].join("")

    // fixed "random" stars
    const starPoints: [number, number, number][] = []
    let seed = 11
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < 70; i++) {
        const x = random() * W
        const y = random() * H
        // keep the middle calm
        if (x > 260 && x < W - 260 && y > 200 && y < H - 200) continue
        starPoints.push([Math.round(x), Math.round(y), Math.round(2 + random() * 6)])
    }

    return svg(defs, [`<rect width="${W}" height="${H}" fill="url(#sky)"/>`, `<rect width="${W}" height="${H}" filter="url(#haze)"/>`, stars({ color: "#FFFFFF", opacity: 0.6, width: 0 }, starPoints), `<rect x="40" y="40" width="${W - 80}" height="${H - 80}" fill="none" stroke="${gold.color}" stroke-opacity="0.6" stroke-width="2.5"/>`, corners(flourish(gold))].join(""))
}

export const bibleBackgrounds: { name: string; create: () => string }[] = [
    { name: "Chalkboard", create: chalkboard },
    { name: "Whiteboard", create: whiteboard },
    { name: "Parchment", create: parchment },
    { name: "Night blue and gold", create: nightBlue }
]
