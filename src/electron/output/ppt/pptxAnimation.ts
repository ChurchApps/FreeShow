// Read the click animation steps of a slide (appear / disappear effects of the main sequence).
// Used to approximate PowerPoint click-steps with the LibreOffice engine: every step is rendered as its own image.
// NOTE: this module must not import "electron", so it can be tested in plain Node.

import { attr, findAllDeep, findDeep, findPath, kids, tag, type XNode } from "./pptxXml"

// more clicks than this are merged into the last step
export const MAX_STEPS = 30

export interface PptxStepState {
    // shapes (p:cNvPr id) that are not visible in this step
    hiddenShapes: string[]
    // paragraphs (0-based) of shapes that are not visible in this step
    hiddenParagraphs: { shapeId: string; indexes: number[] }[]
}

export interface PptxSlideAnimation {
    // clicks + 1 (min 1, max MAX_STEPS)
    stepCount: number
    // visibility state per step (length: stepCount)
    steps: PptxStepState[]
    // step (0-based) in which the video/audio of a shape (p:cNvPr id) starts playing
    mediaSteps: Record<string, number>
}

type Effect = { step: number; shapeId: string; paragraphs?: [number, number]; type: "entr" | "exit" }

export function getEmptyAnimation(): PptxSlideAnimation {
    return { stepCount: 1, steps: [{ hiddenShapes: [], hiddenParagraphs: [] }], mediaSteps: {} }
}

// sld: the p:sld node of the slide
export function readSlideAnimation(sld: XNode | undefined): PptxSlideAnimation {
    const timing = findPath(kids(sld), "p:timing")
    const mainSeq = findMainSequence(timing)
    if (!mainSeq) return getEmptyAnimation()

    const effects: Effect[] = []
    const mediaSteps: Record<string, number> = {}

    let clicks = 0
    const clickPars = kids(findPath(kids(mainSeq), "p:childTnLst")).filter((node) => tag(node) === "p:par")

    clickPars.forEach((par) => {
        // a par that starts by itself (evt="onBegin") is not a click, it is part of the first state
        if (isAutoStart(par)) {
            collect(par, 0, effects, mediaSteps)
            return
        }

        clicks++
        collect(par, Math.min(clicks, MAX_STEPS - 1), effects, mediaSteps)
    })

    const stepCount = Math.min(clicks + 1, MAX_STEPS)
    if (stepCount === 1 && !effects.length) return { ...getEmptyAnimation(), mediaSteps }

    return { stepCount, steps: simulate(effects, stepCount), mediaSteps }
}

// p:timing > p:tnLst > p:par > p:cTn[tmRoot] > p:childTnLst > p:seq > p:cTn[mainSeq]
function findMainSequence(timing: XNode | undefined): XNode | undefined {
    const seqs = findAllDeep(kids(timing), "p:seq")
    for (const seq of seqs) {
        const cTn = findPath(kids(seq), "p:cTn")
        if (attr(cTn, "nodeType") === "mainSeq") return cTn
    }
    return undefined
}

function isAutoStart(par: XNode) {
    const cTn = findPath(kids(par), "p:cTn")
    const conditions = kids(findPath(kids(cTn), "p:stCondLst")).filter((node) => tag(node) === "p:cond")
    return conditions.some((cond) => attr(cond, "evt") === "onBegin")
}

// collect all entrance/exit effects and media play commands inside a (click) par
function collect(par: XNode, step: number, effects: Effect[], mediaSteps: Record<string, number>) {
    findAllDeep(kids(par), "p:cTn").forEach((cTn) => {
        const presetClass = attr(cTn, "presetClass")
        if (presetClass !== "entr" && presetClass !== "exit") return

        const target = findDeep(kids(cTn), "p:spTgt")
        const shapeId = attr(target, "spid")
        if (!shapeId) return

        const range = findDeep(kids(target), "p:pRg")
        const paragraphs: [number, number] | undefined = range ? [Number(attr(range, "st")) || 0, Number(attr(range, "end")) || 0] : undefined
        effects.push({ step, shapeId, ...(paragraphs ? { paragraphs } : {}), type: presetClass })
    })

    findAllDeep(kids(par), "p:cmd").forEach((cmd) => {
        if (!attr(cmd, "cmd").toLowerCase().startsWith("play")) return

        const shapeId = attr(findDeep(kids(cmd), "p:spTgt"), "spid")
        if (shapeId && mediaSteps[shapeId] === undefined) mediaSteps[shapeId] = step
    })
}

// a target with an entrance effect as first effect starts hidden, the effects are then applied step by step
function simulate(effects: Effect[], stepCount: number): PptxStepState[] {
    // target key: shape, or shape + paragraph
    const keyOf = (shapeId: string, paragraph?: number) => (paragraph === undefined ? shapeId : `${shapeId}:${paragraph}`)
    const expand = (effect: Effect): string[] => {
        if (!effect.paragraphs) return [keyOf(effect.shapeId)]
        const keys: string[] = []
        for (let i = effect.paragraphs[0]; i <= Math.max(effect.paragraphs[0], effect.paragraphs[1]); i++) keys.push(keyOf(effect.shapeId, i))
        return keys
    }

    const visible = new Map<string, boolean>()
    effects.forEach((effect) => {
        expand(effect).forEach((key) => {
            if (!visible.has(key)) visible.set(key, effect.type !== "entr")
        })
    })

    const steps: PptxStepState[] = []
    for (let step = 0; step < stepCount; step++) {
        const state = new Map(visible)
        effects.forEach((effect) => {
            if (effect.step > step) return
            expand(effect).forEach((key) => state.set(key, effect.type === "entr"))
        })

        const hiddenShapes: string[] = []
        const paragraphs = new Map<string, number[]>()
        state.forEach((isVisible, key) => {
            if (isVisible) return

            const [shapeId, paragraph] = key.split(":")
            if (paragraph === undefined) hiddenShapes.push(shapeId)
            else paragraphs.set(shapeId, [...(paragraphs.get(shapeId) || []), Number(paragraph)])
        })

        // a hidden shape hides all of its paragraphs
        const hiddenParagraphs = [...paragraphs.entries()].filter(([shapeId]) => !hiddenShapes.includes(shapeId)).map(([shapeId, indexes]) => ({ shapeId, indexes: indexes.sort((a, b) => a - b) }))
        steps.push({ hiddenShapes, hiddenParagraphs })
    }

    return steps
}
