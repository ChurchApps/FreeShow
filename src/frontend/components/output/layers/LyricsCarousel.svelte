<script lang="ts">
    import { onDestroy, tick } from "svelte"
    import { easings } from "../../../utils/transitions"
    import type { Transition } from "../../../../types/Show"
    import type { Styles } from "../../../../types/Settings"
    import { shouldItemBeShown } from "../../edit/scripts/itemHelpers"
    import { getTextLines } from "../../edit/scripts/textStyle"
    import Textbox from "../../slide/Textbox.svelte"
    import { lyricBox, motionWindow, travel, type Carousel, type Lyric } from "./lyricsCarousel"

    export let carousel: Carousel
    export let outputId: string
    export let showId: string
    export let layoutId: string | undefined
    export let origin: string
    export let outputStyle: Styles
    export let ratio: number
    export let mirror: boolean
    export let preview: boolean
    export let styleIdOverride: string
    export let conditionsUpdater: number

    function resolve(model: Carousel, updater: number) {
        const lyrics = model.lyrics.flatMap((lyric) => {
            const visible = (item: typeof lyric.item) => shouldItemBeShown(item, [], { outputId, slideIndex: lyric.index }, updater)
            if (!visible(lyric.item)) return []
            const parts = lyric.sources
                .filter(visible)
                .map((source) => ({ source, text: getTextLines({ items: [source] }, true)[0] || "" }))
                .filter((part) => part.text.replaceAll("<br>", "").trim())
            if (!parts.length) return []
            return [{ ...lyric, item: lyricBox(lyric.item, parts) }]
        })
        return lyrics.some((lyric) => lyric.slot === 1) ? lyrics : []
    }
    export let transition: Transition
    export let transitionEnabled: boolean

    let nodes: Lyric[] = []
    let target: Lyric[] = []
    let previousIndex = carousel.index
    let generation = 0
    let lastZoom = ratio
    let frame = 0
    const wrappers = new Map<string, HTMLElement>()
    function register(element: HTMLElement, key: string) {
        wrappers.set(key, element)
        return { destroy: () => wrappers.delete(key) }
    }

    let restore = () => {}
    function cancel() {
        generation++
        cancelAnimationFrame(frame)
        restore()
        restore = () => {}
    }
    onDestroy(cancel)

    // Read in output coordinates. The wrapper covers the entire Zoomed slide.
    function measure(node: Lyric) {
        const wrapper = wrappers.get(node.key)!
        const box = wrapper.firstElementChild as HTMLElement
        const rect = box.getBoundingClientRect()
        const bounds = wrapper.getBoundingClientRect()
        const scale = bounds.height / wrapper.offsetHeight || 1
        const textHeight = box.querySelector(".textContainer")?.getBoundingClientRect().height || 0
        return { wrapper, box, height: wrapper.offsetHeight, textHeight, opacityStyle: box.style.opacity, x: (rect.left + rect.width / 2) / scale, y: (rect.top + rect.height / 2) / scale, opacity: Number(getComputedStyle(box).opacity) }
    }

    $: update(resolve(carousel, conditionsUpdater), carousel.index, transitionEnabled, transition, ratio)

    async function update(next: Lyric[], index: number, enabled: boolean, timing: Transition, zoom: number) {
        const previous = target
        const direction = Math.sign(index - previousIndex)
        const effect = timing.between || timing.in || timing
        const duration = enabled && effect.type !== "none" ? effect.duration || 0 : 0
        if (!direction && duration && lastZoom === zoom && JSON.stringify(next) === JSON.stringify(previous)) return
        lastZoom = zoom
        const animate = direction && previous.length && next.length && duration > 0
        const starts = new Map(animate ? nodes.map((node) => [node.key, measure(node)] as const) : [])
        cancel()
        const version = generation
        target = next
        previousIndex = index
        nodes = animate ? motionWindow(previous, next) : next
        if (!animate) return
        await tick()
        if (version !== generation) return

        const ends = nodes.map(measure)
        const centers = new Map(nodes.map((node, i) => [node.slot, ends[i].y]))
        // A jump can replace the whole window. Move the incoming and outgoing
        // groups far enough apart that different lines never share a track.
        const shared = next.find((node) => previous.some((old) => old.key === node.key))
        const distance = shared ? Math.abs(previous.find((old) => old.key === shared.key)!.slot - shared.slot) : 3
        const jump = distance === 3 ? ends[0].height : distance === 2 ? Math.abs((centers.get(2) ?? 0) - (centers.get(0) ?? 0)) : 0
        const moves = nodes.map((node, i) => {
            const end = ends[i]
            const start = starts.get(node.key)
            const exiting = i >= next.length
            const enter = start ? 0 : direction * jump || travel(centers, node.slot, direction)
            const exit = exiting ? -direction * jump || travel(centers, node.slot, -direction) : 0
            const dx = start ? start.x - end.x : 0
            const dy = start ? start.y - end.y : enter
            const from = start?.opacity ?? 0
            const to = exiting ? 0 : end.opacity
            const scale = start?.textHeight && end.textHeight ? start.textHeight / end.textHeight : 1
            return (progress: number) => {
                end.wrapper.style.transform = `translate3d(${dx * (1 - progress)}px,${dy * (1 - progress) + exit * progress}px,0)`
                end.box.style.scale = String(1 + (scale - 1) * (1 - progress))
                end.box.style.opacity = String(from + (to - from) * progress)
            }
        })
        restore = () =>
            ends.forEach(({ wrapper, box, opacityStyle }) => {
                wrapper.style.transform = ""
                box.style.scale = ""
                box.style.opacity = opacityStyle
            })
        const ease = easings.find((e) => e.value === effect.easing)?.function || ((t: number) => t)
        const startTime = performance.now()
        function draw() {
            if (version !== generation) return
            const t = Math.min(1, (performance.now() - startTime) / duration)
            const progress = ease(t)
            moves.forEach((move) => move(progress))
            if (t < 1) frame = requestAnimationFrame(draw)
            else {
                cancel()
                nodes = next
            }
        }
        draw()
    }
</script>

{#each nodes as node (node.key)}
    <div class="lyric" data-occurrence={node.index} use:register={node.key} style:z-index={node.layer + 1}>
        <Textbox item={node.item} {ratio} {outputId} {outputStyle} {mirror} {preview} {styleIdOverride} slideIndex={node.index} ref={{ type: "show", showId, slideId: node.id, id: node.id, layoutId, origin }} autoSizeKey={JSON.stringify([node.key, node.layer, node.item])} itemIndex={node.layer} dynamicValues={false} updateDynamicValues={false} transition={null} />
    </div>
{/each}

<style>
    .lyric {
        position: absolute;
        inset: 0;
        overflow: hidden;
        pointer-events: none;
    }
</style>
