<script lang="ts">
    import { onDestroy } from "svelte"
    import type { Styles } from "../../../../types/Settings"
    import type { OutBackground, Transition } from "../../../../types/Show"
    import { isCrossfade } from "../../../utils/crossfade"
    import { clone } from "../../helpers/array"
    import BackgroundMedia from "./BackgroundMedia.svelte"

    export let data: OutBackground
    export let outputId: string
    export let transition: Transition
    export let currentStyle: Styles | null = null
    export let slideFilter = ""

    export let ratio = 1

    export let animationStyle = ""
    export let mirror = false

    $: duration = transition.type === "none" ? 0 : (transition.duration ?? 800)
    $: noTransition = !duration
    $: style = `height: 100%;zoom: ${1 / ratio};transition: filter ${duration}ms, backdrop-filter ${duration}ms;${slideFilter}`

    let firstActive = true
    let background1: any = null
    let background2: any = null
    let firstFadingOut = false
    let currentlyLoadingFirst = false

    // WIP changing media while another transitions is not smooth
    // WIP changing quicly between media might make it not receive updates

    let loading = false
    let timeout: NodeJS.Timeout | null = null
    let clearOldTimeout: NodeJS.Timeout | null = null
    let tooRapid: NodeJS.Timeout | null = null
    let tryAgain = false
    $: if (data) createBackground()
    function createBackground() {
        // prevent svelte bug creating multiple items if creating new while old clears
        if (!noTransition) {
            if (tooRapid) {
                tryAgain = true
                return
            }
            tooRapid = setTimeout(() => {
                tooRapid = null
                if (tryAgain) createBackground()
                tryAgain = false
            }, duration / 2)
        }

        if (clearOldTimeout) clearInactive(firstActive)
        if (timeout) {
            clearTimeout(timeout)
            timeout = null
            firstActive = !background2?.path
        }
        if (loading) loading = false

        // clearing
        if (!data.path && !data.id) {
            background1 = null
            background2 = null
            animation1 = ""
            animation2 = ""
            if (animationTimeout) clearTimeout(animationTimeout)
            return
        }

        let newData = clone(data)

        // update existing background, if same
        let activeId = firstActive ? background1?.path || background1?.id : background2?.path || background2?.id
        if (activeId === (data.path || data.id)) {
            if (firstActive) {
                background1 = newData
                transition1 = clone(transition)
            } else {
                background2 = newData
                transition2 = clone(transition)
            }
            return
        }

        // Online player videos (YouTube/Vimeo) should not have dual overlapping iframes during transitions
        const isPlayer = newData?.type === "player" || background1?.type === "player" || background2?.type === "player"
        if (isPlayer) {
            background1 = newData
            background2 = null
            transition1 = clone(transition)
            firstActive = true
            loading = false
            return
        }

        const mountNew = () => {
            loading = true
            let loadingFirst = !background1 // && background2?.path ? background2?.path !== data.path : background2?.id !== data.id
            currentlyLoadingFirst = loadingFirst
            firstFadingOut = !loadingFirst

            const outgoingTransition = loadingFirst ? transition2 : transition1
            const isReplacing = !!(loadingFirst ? background2 : background1)
            const introState = isReplacing && isCrossfade(outgoingTransition.out || outgoingTransition, transition.in || transition) ? "waiting" : "auto"

            if (loadingFirst) {
                background1 = newData
                transition1 = clone(transition)
                introState1 = introState
            } else {
                background2 = newData
                transition2 = clone(transition)
                introState2 = introState
            }

            // max loading time fallback
            const maxLoadTimeout = Math.max(2000, duration)
            timeout = setTimeout(() => {
                if (loading) loaded(loadingFirst)
            }, maxLoadTimeout)
        }

        const mountDelay = !noTransition && (background1 || background2) ? duration / 4 + 20 : 0
        if (mountDelay) timeout = setTimeout(mountNew, mountDelay)
        else mountNew()
    }

    function loaded(isFirst: boolean) {
        if (!loading || currentlyLoadingFirst !== isFirst) return // media loaded, but probably fading out

        loading = false
        firstActive = isFirst
        startCrossfade(isFirst)

        // allow firstActive to trigger first
        clearOldTimeout = setTimeout(() => clearInactive(isFirst))
    }

    let introState1: "auto" | "waiting" | "ready" = "auto"
    let introState2: "auto" | "waiting" | "ready" = "auto"
    let crossfading = false
    let crossfadeTimeout: NodeJS.Timeout | null = null
    function startCrossfade(isFirst: boolean) {
        if ((isFirst ? introState1 : introState2) !== "waiting") {
            crossfading = false
            return
        }

        if (isFirst) introState1 = "ready"
        else introState2 = "ready"

        crossfading = !crossfadeTimeout
        if (crossfadeTimeout) clearTimeout(crossfadeTimeout)

        const incomingTransition = isFirst ? transition1 : transition2
        const fadeDuration = (incomingTransition.in || incomingTransition).duration ?? 500
        crossfadeTimeout = setTimeout(() => {
            crossfadeTimeout = null
            crossfading = false
        }, fadeDuration + 100)
    }

    function outroStarted(isFirst: boolean) {
        if (firstActive === isFirst) crossfading = false
    }

    function clearInactive(isFirst: boolean) {
        if (clearOldTimeout) clearTimeout(clearOldTimeout)
        clearOldTimeout = null
        if (isFirst) {
            background2 = null
            animation2 = ""
        } else {
            background1 = null
            animation1 = ""
        }
    }

    onDestroy(() => {
        if (timeout) clearTimeout(timeout)
        if (clearOldTimeout) clearTimeout(clearOldTimeout)
        if (tooRapid) clearTimeout(tooRapid)
        if (crossfadeTimeout) clearTimeout(crossfadeTimeout)
        if (animationTimeout) clearTimeout(animationTimeout)
    })

    // don't remove data when clearing
    let background1Data: OutBackground = {}
    let background2Data: OutBackground = {}
    $: if (background1) background1Data = clone(background1)
    $: if (background2) background2Data = clone(background2)

    let transition1 = transition
    let transition2 = transition

    // don't "refresh" animation when chaning slide
    let animation1 = ""
    let animation2 = ""
    let animationTimeout: NodeJS.Timeout | null = null
    $: updateAnimation(animationStyle)
    function updateAnimation(animation: string) {
        if (animationTimeout) clearTimeout(animationTimeout)
        if (!animation && !background1 && !background2) {
            animation1 = ""
            animation2 = ""
            return
        }
        animationTimeout = setTimeout(
            () => {
                animationTimeout = null
                if (!background1 && !background2) {
                    animation1 = ""
                    animation2 = ""
                } else if (background1 && !(loading && !firstActive)) animation1 = animation
                else animation2 = animation
            },
            duration / 4 + 60
        )
    }
</script>

<div class="media" class:crossfading {style}>
    {#if background1}
        <div class="media" class:hidden={!firstActive && (loading || noTransition)}>
            <BackgroundMedia data={background1Data} fadingOut={firstFadingOut} {outputId} transition={transition1} {currentStyle} animationStyle={animation1} {mirror} introState={introState1} on:loaded={() => loaded(true)} on:outrostart={() => outroStarted(true)} />
        </div>
    {/if}
    {#if background2}
        <div class="media" class:hidden={firstActive && (loading || noTransition)}>
            <BackgroundMedia data={background2Data} fadingOut={!firstFadingOut} {outputId} transition={transition2} {currentStyle} animationStyle={animation2} {mirror} introState={introState2} on:loaded={() => loaded(false)} on:outrostart={() => outroStarted(false)} />
        </div>
    {/if}
</div>

<style>
    .hidden {
        opacity: 0;
    }

    .media {
        position: absolute;
        top: 50%;
        left: 50%;
        width: 100%;
        height: 100%;
        transform: translate(-50%, -50%);
    }

    .crossfading {
        isolation: isolate;
    }
    .crossfading > .media {
        mix-blend-mode: plus-lighter;
    }
</style>
