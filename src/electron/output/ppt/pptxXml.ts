// Shared OOXML helpers (parse / walk / build) for the image based PowerPoint import.
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import { XMLBuilder, XMLParser } from "fast-xml-parser"

// fast-xml-parser "preserveOrder" output: [{ "tag": [children], ":@": { attributes } }, { "#text": "" }]
export type XNode = Record<string, any>

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    preserveOrder: true,
    allowBooleanAttributes: true,
    ignoreDeclaration: true,
    trimValues: false,
    parseTagValue: false,
    parseAttributeValue: false
})

// symmetrical to the parser, so a parse -> build round trip keeps text, attributes & namespaces
const builder = new XMLBuilder({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    preserveOrder: true,
    suppressEmptyNode: true,
    suppressBooleanAttributes: false,
    format: false
})

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

export function parseXml(xml: string): XNode[] {
    try {
        return parser.parse(xml)
    } catch (err) {
        console.error("Could not parse PowerPoint XML", err)
        return []
    }
}

export function buildXml(nodes: XNode[]): string {
    return XML_DECLARATION + builder.build(nodes)
}

export function tag(node: XNode | undefined) {
    if (!node) return ""
    return Object.keys(node).find((key) => key !== ":@") || ""
}

export function kids(node: XNode | undefined): XNode[] {
    const name = tag(node)
    const value = name ? node![name] : null
    return Array.isArray(value) ? value : []
}

export function attr(node: XNode | undefined, name: string): string {
    return node?.[":@"]?.[name] ?? ""
}

export function setAttr(node: XNode, name: string, value: string) {
    if (!node[":@"]) node[":@"] = {}
    node[":@"][name] = value
}

export function childrenNamed(nodes: XNode[], name: string) {
    return nodes.filter((node) => tag(node) === name)
}

export function findPath(nodes: XNode[], ...names: string[]): XNode | undefined {
    let current: XNode | undefined
    let list = nodes
    for (const name of names) {
        current = list.find((node) => tag(node) === name)
        if (!current) return undefined
        list = kids(current)
    }
    return current
}

export function findDeep(nodes: XNode[], name: string): XNode | undefined {
    for (const node of nodes) {
        if (tag(node) === name) return node
        const found = findDeep(kids(node), name)
        if (found) return found
    }
    return undefined
}

// all nodes with the given tag name anywhere below the given nodes
export function findAllDeep(nodes: XNode[], name: string, found: XNode[] = []): XNode[] {
    for (const node of nodes) {
        if (tag(node) === name) found.push(node)
        findAllDeep(kids(node), name, found)
    }
    return found
}

export function textContent(node: XNode | undefined): string {
    if (!node) return ""
    return kids(node)
        .map((child) => (child["#text"] !== undefined ? String(child["#text"]) : textContent(child)))
        .join("")
}

// the shape id (p:cNvPr id) of a shape element (p:sp, p:pic, p:graphicFrame, p:grpSp, p:cxnSp)
export function getShapeId(shape: XNode | undefined): string {
    const nv = kids(shape).find((child) => tag(child).startsWith("p:nv"))
    return attr(findPath(kids(nv), "p:cNvPr"), "id")
}
