<script context="module" lang="ts">
    const sharedCallbacks = new WeakMap<Element, (rect: DOMRectReadOnly) => void>()
    let sharedObserver: ResizeObserver | null = null

    function observeResize(node: Element, cb: (rect: DOMRectReadOnly) => void) {
        let prevWidth = 0
        let prevHeight = 0

        if (!sharedObserver && typeof ResizeObserver !== "undefined") {
            sharedObserver = new ResizeObserver((entries) => {
                for (const entry of entries) {
                    sharedCallbacks.get(entry.target)?.(entry.contentRect)
                }
            })
        }

        sharedCallbacks.set(node, (rect) => {
            if (prevWidth !== rect.width || prevHeight !== rect.height) {
                prevWidth = rect.width
                prevHeight = rect.height
                cb(rect)
            }
        })
        sharedObserver?.observe(node)
        return {
            destroy() {
                sharedCallbacks.delete(node)
                sharedObserver?.unobserve(node)
            }
        }
    }
</script>

<script lang="ts">
    import { untrack } from "svelte"
    import type { Cropping, Resolution } from "../../../types/Settings"
    import { currentWindow, draw, outputs, styles } from "../../stores"
    import { activeOutput } from "../helpers/activeOutput"
    import { createStableValue } from "../helpers/array"
    import { DEFAULT_BOUNDS, getOutputResolution, getResolution } from "../helpers/output"

    interface Props {
        id?: string
        background?: string
        backgroundDuration?: number
        center?: boolean
        zoom?: boolean
        mirror?: boolean
        disableStyle?: boolean
        isStage?: boolean
        checkered?: boolean
        border?: boolean
        align?: string
        drawZoom?: number
        outline?: string
        disabled?: boolean
        relative?: boolean
        aspectRatio?: boolean
        hideOverflow?: boolean
        customZoom?: number
        cropping?: Cropping
        styleIdOverride?: string
        resolution?: Resolution
        ratio?: number
        style?: string
    }
    let { id = "", background, backgroundDuration = 800, center = false, zoom = true, mirror = false, disableStyle = false, isStage = false, checkered = false, border = false, align = "", drawZoom = 1, outline = "", disabled = false, relative = false, aspectRatio = true, hideOverflow = true, customZoom = 1, cropping = { top: 0, right: 0, bottom: 0, left: 0 }, styleIdOverride = "", resolution: customResolution, ratio = $bindable(1), style = "" }: Props = $props()

    const outputId = $derived(id || $activeOutput.normalOutputId)

    // svelte-ignore state_referenced_locally
    const defaultBackground = background === undefined ? $styles[$outputs[outputId]?.style || ""]?.background || "#000000" : ""

    const keepResolution = createStableValue<Resolution>()
    const styleResolution = $derived.by(() => {
        if (!id && !styleIdOverride) return $activeOutput.normalSlideResolution

        const [outId, styleId, _updater] = [outputId, styleIdOverride, [$outputs, $styles]]
        // this reads directly from the stores
        return keepResolution(untrack(() => getResolution(null, null, false, outId, styleId)))
    })
    const resolution = $derived(customResolution?.width || (isStage && customResolution) ? customResolution : styleResolution)

    let elemWidth = $state(0)
    let elemHeight = $state(0)
    let slideWidth = $state(0)
    let slideHeight = $state(0)

    const defaultRatio = DEFAULT_BOUNDS.width / DEFAULT_BOUNDS.height
    const currentRatio = $derived.by(() => {
        const outputRes = getOutputRes()
        const stylesRatio = isStage ? resolution : styleResolution

        const shouldUseHeightRatio = outputRes.width < outputRes.height && stylesRatio.width > stylesRatio.height && stylesRatio.width / stylesRatio.height === defaultRatio
        return Math.max(0.01, shouldUseHeightRatio ? slideHeight / outputRes.height : slideWidth / outputRes.width) / customZoom
    })
    $effect.pre(() => {
        ratio = currentRatio
    })

    function getOutputRes() {
        if (isStage) return resolution
        return id ? getOutputResolution(id, $outputs, false, "", $styles) : $activeOutput.normalOutputResolution
    }

    function getCroppedStyle() {
        if ($currentWindow !== "output" || !cropping || mirror) return ""

        // cropping affects aspect ratio if "outputResolutionAsRatio"
        const currentStyle = $styles[styleIdOverride || $outputs[outputId]?.style || ""]
        const styleRatioData = (currentStyle?.aspectRatio || currentStyle?.resolution) as any
        return getCropping(cropping, resolution, getOutputRes(), !isStage && !!styleRatioData?.outputResolutionAsRatio)
    }
    function getCropping(cropping, res, outRes, isOutputResolutionAsRatio = false) {
        let style = ""

        // values may be stored as strings — parse to numbers to avoid string concatenation
        let top = Number(cropping.top) || 0
        let bottom = Number(cropping.bottom) || 0
        let left = Number(cropping.left) || 0
        let right = Number(cropping.right) || 0

        let minusHeight = top + bottom
        let minusWidth = right + left

        if (isOutputResolutionAsRatio) {
            if (!minusHeight && !minusWidth) return ""

            style += `margin-top: ${top}px;`
            style += `margin-bottom: ${bottom}px;`
            style += `margin-inline-start: ${left}px;`
            style += `margin-inline-end: ${right}px;`
            style += `width: calc(100% - ${minusWidth}px);`
            style += `height: calc(100% - ${minusHeight}px);`
            style += `aspect-ratio: auto;`

            return style
        }

        let paddingSides = 0
        let paddingTops = 0
        let slideAR = res.width / res.height
        let availableWidth = outRes.width - minusWidth
        let availableHeight = outRes.height - minusHeight
        let availableAR = availableWidth / availableHeight

        if (availableAR >= slideAR) {
            // slide is constrained by available height — compute leftover horizontal space on each side
            paddingSides = (availableWidth - availableHeight * slideAR) / 2
        } else {
            // slide is constrained by available width — compute leftover vertical space on each side
            paddingTops = (availableHeight - availableWidth / slideAR) / 2
        }

        // nothing to apply
        if (!minusHeight && !minusWidth && !paddingSides && !paddingTops) return ""

        style += `margin-top: ${top + paddingTops}px;`
        style += `margin-bottom: ${bottom + paddingTops}px;`

        let totalHorizontalMargin = minusWidth + paddingSides * 2
        style += `width: calc(100% - ${totalHorizontalMargin}px);`
        style += `margin-inline-end: ${right + paddingSides}px;`
        style += `margin-inline-start: ${left + paddingSides}px;`
        style += `height: auto;`

        return style
    }

    const alignStyle = $derived(align ? (style?.includes("width") ? `align-items: ${align};` : `justify-content: ${align};`) : "")

    // DRAW

    function getDrawStyle() {
        if (drawZoom === 1) return ""

        let drawStyle = `transform: scale(${drawZoom});position: absolute;width: 100%;height: 100%;`
        if (!$draw) return drawStyle

        const outputRes = getOutputRes()
        const drawX = ($draw.x / outputRes.width - 0.5) * (drawZoom - 1) * -1 * 100
        const drawY = ($draw.y / outputRes.height - 0.5) * (drawZoom - 1) * -1 * 100
        return drawStyle + `inset-inline-start: ${drawX}%;top: ${drawY}%;`
    }

    const canOverflow = false // $special.textCanOverflow !== false

    const backgroundStyle = $derived.by(() => {
        const value = background ?? defaultBackground
        return typeof value === "string" && value.includes("-gradient") ? `background-image: ${value};` : `background-color: ${value};`
    })
</script>

<div
    id={outputId}
    class:center
    class:disabled
    class="zoomed"
    style="width: 100%;height: 100%;{outline ? `border: 2px solid ${outline};` : ''}{alignStyle}{center ? 'display: flex;justify-content: safe center;align-items: safe center;overflow: visible;' : ''}"
    use:observeResize={(r) => {
        elemWidth = r.width
        elemHeight = r.height
    }}
>
    <div
        use:observeResize={(r) => {
            slideWidth = r.width
            slideHeight = r.height
        }}
        class="slide"
        class:landscape={resolution.width / resolution.height > elemWidth / elemHeight}
        class:hideOverflow
        class:canOverflow
        class:disableStyle
        class:relative
        class:checkered
        class:border
        style="{style || ''}{backgroundStyle}transition: {backgroundDuration}ms background-color;{aspectRatio ? `aspect-ratio: ${resolution.width}/${resolution.height};${getCroppedStyle()}` : ''};"
    >
        {#if zoom}
            <span class="zoom" style="zoom: {currentRatio};{getDrawStyle()}">
                <slot ratio={currentRatio} />
            </span>
        {:else}
            <slot ratio={1} />
        {/if}
    </div>
</div>

<style>
    .disabled {
        opacity: 0.5;
    }

    .slide {
        position: relative;
        transition: 800ms background-color;
    }
    .slide.border {
        outline: 2px solid var(--primary-lighter);
        outline-offset: 0;
    }

    .slide:not(.relative) :global(.item) {
        position: absolute;
        /* display: inline-flex; */
    }
    .slide:not(.relative) :global(.item .align) {
        overflow: hidden;
    }

    .slide.canOverflow :global(.item),
    .slide.canOverflow :global(.item .align) {
        overflow: visible;
    }

    .slide:not(.disableStyle) :global(.item) {
        font-family: "CMGSans";
        text-shadow: 2px 2px 10px #000000;
    }
    .slide :global(.item) {
        color: white;
        font-size: 100px;
        line-height: 1.1;
        -webkit-text-stroke-color: #000000;
        paint-order: stroke fill;

        border-style: solid;
        border-width: 0px;
        border-color: #ffffff;

        height: 150px;
        width: 400px;
    }

    .hideOverflow {
        overflow: hidden;
    }

    .center .slide {
        margin: auto;
        flex: 0 0 auto;
    }

    /* .zoom {
        transition:
            0.2s inset-inline-start,
            0.2s top;
    } */
</style>
