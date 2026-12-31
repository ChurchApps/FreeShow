import { expect, it } from "vitest"
import { carouselWindow, starterBoxes, inspectSlots, lyricBox, travel, motionWindow } from "./lyricsCarousel"

const refs = [{ id: "A" }, { id: "X", data: { disabled: true } }, { id: "Y", data: { bindings: ["other"] } }, { id: "B" }, { id: "A", data: { end: true } }, { id: "D" }]
const resolve = (index: number, output = "main") => carouselWindow(refs, index, "song", "layout", (bindings) => !bindings?.length || bindings.includes(output))
it("skips disabled and unbound refs without conflating repeated occurrences", () => {
    const window = resolve(3)
    expect(window.map((r) => r?.index)).toEqual([0, 3, 4])
    expect(window[0]?.key).not.toBe(window[2]?.key)
    expect(resolve(3, "other")[0]?.id).toBe("Y")
    expect(resolve(0)[0]).toBeNull()
    expect(resolve(4)[2]).toBeNull()
    expect(resolve(5)[0]).toBeNull()
    expect(resolve(5)[2]).toBeNull()
})
it("renders one styled face per position without changing the template", () => {
    const boxes = starterBoxes()
    const read = (box: (typeof boxes)[number]) => box.lines![0].text[0].value
    const slots = inspectSlots(boxes, read)
    expect(slots.indices).toEqual([0, 1, 2])
    const items = slots.indices.map((i) => lyricBox(boxes[i], [{ source: boxes[i], text: ["A", "B<br><br>二", "C"][i] }]))
    expect(items.map((b) => b.lines?.map((l) => l.text[0].value))).toEqual([["A"], ["B", "", "二"], ["C"]])
    expect(boxes[1].lines![0].text[0].value).toBe("{slide_text}")
    expect(inspectSlots([...boxes, boxes[1]], read).valid).toBe(false)
    expect(inspectSlots(boxes, (box) => "mixed " + read(box)).valid).toBe(false)
})

it("rejects a token split across lines or assigned to a non-text item", () => {
    const boxes = starterBoxes()
    const read = (box: (typeof boxes)[number]) => box.lines!.flatMap((line) => line.text.map((run) => run.value)).join("")
    boxes[1].lines = ["{slide_", "text}"].map((value) => ({ align: "", text: [{ style: "", value }] }))
    expect(inspectSlots(boxes, read).valid).toBe(false)
    boxes[1] = { ...starterBoxes()[1], type: "icon" }
    expect(inspectSlots(boxes, read).valid).toBe(false)
})

it("uses the actual unequal box spacing at either edge", () => {
    const centers = new Map([
        [0, 100],
        [1, 300],
        [2, 650]
    ])
    expect(travel(centers, 0, -1)).toBe(-200)
    expect(travel(centers, 2, 1)).toBe(350)
    expect(travel(centers, 1, -1)).toBe(-200)
})
it("drops superseded exits on reversal and jumps", () => {
    const window = (keys: string) => [...keys].map((key) => ({ key }))
    const a = window("ABC"),
        b = window("BCD"),
        c = window("EFG")
    expect(motionWindow(a, b)).toHaveLength(4)
    expect(motionWindow(b, c)).toHaveLength(6)
    expect(motionWindow(c, b)).toEqual([...b, ...c])
})

it("keeps a smaller translation under the original in every carousel position", () => {
    const upper = { style: "top:240px;", lines: [{ align: "", text: [{ style: "font-size:55px;font-weight:bold;", value: "Original" }] }] }
    const lower = { style: "top:614px;", lines: [{ align: "", text: [{ style: "font-size:40px;font-weight:normal;", value: "Vertaling" }] }] }
    const parts = [
        { source: upper, text: "First<br>Second" },
        { source: lower, text: "Eerste<br>Tweede" }
    ]
    for (const box of starterBoxes()) {
        const result = lyricBox(box, parts)
        const runs = result.lines!.map((line) => line.text[0])
        expect(runs.map((run) => run.value)).toEqual(["First", "Second", "Eerste", "Tweede"])
        expect(runs[0].style).toContain("font-weight: bold")
        expect(runs[2].style).toContain(`var(--base-font-size) * ${40 / 55}`)
        expect(runs[3].style).toContain("font-weight: normal")
        expect(lyricBox(box, [...parts].reverse())).toEqual(result)
        expect(lyricBox(box, parts.slice(0, 1)).lines).toHaveLength(2)
    }
})
