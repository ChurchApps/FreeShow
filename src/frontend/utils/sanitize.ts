const BLOCKED_HTML_TAGS = ["script", "iframe", "object", "embed", "link", "meta", "style", "base", "form", "svg", "math"]
const BLOCKED_SVG_TAGS = ["script", "iframe", "object", "embed", "foreignobject", "link", "meta"]

function stripUnsafeAttributes(el: Element) {
    for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase()
        const val = attr.value.trim().toLowerCase()
        if (name.startsWith("on") || ((name === "href" || name === "src" || name === "xlink:href" || name === "formaction") && (val.startsWith("javascript:") || val.startsWith("vbscript:") || val.startsWith("data:")))) {
            el.removeAttribute(attr.name)
        }
    }
}

export function sanitizeHtml(html: string): string {
    if (!html) return ""
    if (!html.includes("<") || typeof DOMParser === "undefined") return html

    const doc = new DOMParser().parseFromString(html, "text/html")
    BLOCKED_HTML_TAGS.forEach((tag) => doc.body.querySelectorAll(tag).forEach((el) => el.remove()))
    doc.body.querySelectorAll("*").forEach(stripUnsafeAttributes)

    return doc.body.innerHTML
}

export function sanitizeSvg(svg: string): string {
    if (!svg || typeof DOMParser === "undefined") return ""
    try {
        const doc = new DOMParser().parseFromString(svg, "image/svg+xml")
        const root = doc.documentElement
        if (!root || root.tagName.toLowerCase() !== "svg" || doc.querySelector("parsererror")) return ""

        BLOCKED_SVG_TAGS.forEach((tag) => root.querySelectorAll(tag).forEach((el) => el.remove()))
        stripUnsafeAttributes(root)
        root.querySelectorAll("*").forEach(stripUnsafeAttributes)

        return root.outerHTML
    } catch {
        return ""
    }
}
