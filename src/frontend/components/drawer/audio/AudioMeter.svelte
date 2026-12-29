<script lang="ts">
    import { onDestroy, onMount } from "svelte"
    import { dbToLinear, MIN_DB } from "../../../audio/dBUtils"
    import { AudioInputCapture } from "../../../audio/routing/audioInputCapture"
    import { activeDrawerTab, activePage, audioChannelsData, audioRouting, drawer } from "../../../stores"
    import { DEFAULT_DRAWER_HEIGHT } from "../../../utils/common"
    import AudioSidechain from "./AudioSidechain.svelte"

    export let channelId: string = ""
    export let detailed: boolean = false
    export let preview: boolean = false

    $: isMuted = !!$audioChannelsData[channelId]?.isMuted

    $: hasSidechainConnection = !!$audioRouting?.connections.some((c) => c.to === channelId && c.type === "sidechain")

    const numbers: number[] = [-60, -54, -48, -42, -36, -30, -24, -18, -12, -6, 0]

    let highestDB: { lastTime: number; value: number }[] = []
    let smoothedDB: number[] = []
    let animationFrame: number = 0
    let lastTickTime = 0

    const IDLE_INTERVAL = 100
    let idleTimeout: NodeJS.Timeout | undefined

    // DOM Element references for direct style updates (bypassing Svelte template re-renders)
    let maskEls: (HTMLDivElement | null)[] = []
    let peakEls: (HTMLDivElement | null)[] = []
    let dotEls: (HTMLElement | null)[] = []

    let channelIndices: number[] = [0, 1]

    const minDB = MIN_DB
    const maxDB = 0

    function getChannelDbs(): number[] {
        const captured = AudioInputCapture.getInstance().getVisualizerData(channelId)
        if (captured && captured.channels?.length) {
            return captured.channels.map((c) => c.db)
        } else if (captured && typeof captured.db === "number") {
            return [captured.db]
        } else {
            const data = ($audioChannelsData || {})[channelId] as any
            if (data && typeof data.dB === "number") {
                return [data.dB, data.dB]
            }
            return [MIN_DB, MIN_DB]
        }
    }

    function updateMeterChannel(rawDb: number, channelIndex: number) {
        if (typeof channelIndex !== "number" || isNaN(channelIndex) || channelIndex < 0) {
            return { dbValue: 0, highestDb: 100 }
        }

        let db = rawDb
        if (isMuted) db = MIN_DB

        const target = dbToLinear(db)

        // Smooth attack / decay in JS
        const prevSmoothed = smoothedDB[channelIndex] ?? 0
        let newSmoothed = target > prevSmoothed ? target : prevSmoothed + (target - prevSmoothed) * 0.2
        // reach the target at some point, so the meter can idle
        if (newSmoothed - target < 0.0005) newSmoothed = target
        smoothedDB[channelIndex] = newSmoothed

        const dBPercentage = newSmoothed * 100
        const now = Date.now()

        let highest = highestDB[channelIndex]
        if (!highest) {
            highest = { lastTime: 0, value: 0 }
            highestDB[channelIndex] = highest
        }

        if (dBPercentage >= highest.value) {
            highest.value = dBPercentage
            highest.lastTime = now
        } else if (now - highest.lastTime > 2000) {
            highest.value = Math.max(dBPercentage, highest.value - 2)
        }

        return {
            dbValue: dBPercentage,
            highestDb: 100 - highest.value
        }
    }

    // only touch the DOM when a value has changed, as every write triggers a style update
    let rendered: { mask?: number; peak?: number; active?: boolean; elem?: HTMLElement }[] = []

    // returns true if anything changed
    function updateDOM() {
        let changed = false
        const rawDbs = getChannelDbs()

        if (rawDbs.length !== channelIndices.length) {
            channelIndices = Array.from({ length: Math.max(1, rawDbs.length) }, (_, i) => i)
        }

        for (let i = 0; i < rawDbs.length; i++) {
            const rawDb = rawDbs[i]
            const { dbValue, highestDb } = updateMeterChannel(rawDb, i)

            // reset if the elements have been recreated
            if (!rendered[i] || rendered[i].elem !== maskEls[i]) rendered[i] = { elem: maskEls[i] || undefined }
            const previous = rendered[i]
            const active = rawDb > MIN_DB
            if (previous.mask === dbValue && previous.peak === highestDb && previous.active === active) continue

            changed = true
            previous.mask = dbValue
            previous.peak = highestDb
            previous.active = active

            const maskEl = maskEls[i]
            if (maskEl) {
                const maskPct = 100 - dbValue
                if (vertical) {
                    maskEl.style.height = `${maskPct}%`
                } else {
                    maskEl.style.width = `${maskPct}%`
                }
            }

            const peakEl = peakEls[i]
            if (peakEl) {
                if (highestDb < 100) {
                    peakEl.style.display = "block"
                    if (vertical) {
                        peakEl.style.top = `${highestDb}%`
                    } else {
                        peakEl.style.right = `${highestDb}%`
                    }
                } else {
                    peakEl.style.display = "none"
                }
            }

            const dotEl = dotEls[i]
            if (dotEl) dotEl.classList.toggle("active", active)
        }

        return changed
    }

    onMount(() => {
        function loop(timestamp: number) {
            // Throttle to ~30fps
            if (timestamp - lastTickTime >= 33) {
                lastTickTime = timestamp

                // animation frames keep the window rendering, so check less often while silent
                if (!updateDOM()) {
                    idleTimeout = setTimeout(() => (animationFrame = requestAnimationFrame(loop)), IDLE_INTERVAL)
                    return
                }
            }

            animationFrame = requestAnimationFrame(loop)
        }
        animationFrame = requestAnimationFrame(loop)
    })

    onDestroy(() => {
        if (animationFrame) cancelAnimationFrame(animationFrame)
        clearTimeout(idleTimeout)
    })

    function getPercentageFromDB(dB: number) {
        return dbToLinear(dB) * 100
    }

    function openAudioMix() {
        if (!preview) return
        activePage.set("show")
        activeDrawerTab.set("audio")

        const minHeight = 40
        if ($drawer.height <= minHeight) drawer.set({ height: $drawer.stored || DEFAULT_DRAWER_HEIGHT, stored: null })
    }

    const vertical = preview
</script>

<div class="background" class:preview class:vertical on:click={openAudioMix} role="none">
    <div class="main" class:vertical>
        {#each channelIndices as i}
            {#if i > 0 && !preview}
                <div style="height: 1px;width: 100%;"></div>
            {/if}
            <div class="channel-row" class:vertical>
                {#if !vertical}
                    <span bind:this={dotEls[i]} class="signal-dot" style="height: {detailed ? '6px' : '3px'};"></span>
                {/if}

                <span class="meter" class:isMuted class:vertical style={!vertical ? `height: ${detailed ? "6px" : "3px"};` : ""}>
                    <div bind:this={maskEls[i]} style={vertical ? "width: 100%; top: 0; position: absolute;" : "height: inherit; right: 0; position: absolute;"} />
                    <span class="meter" class:isMuted class:vertical style="position: absolute; opacity: 0.08; {vertical ? 'top: 0; width: 100%; height: 100%;' : 'right: 0; height: inherit; width: 100%;'}" />
                    <div bind:this={peakEls[i]} class="highest" class:vertical style="display: none;" />
                </span>

                {#if vertical}
                    <span bind:this={dotEls[i]} class="signal-dot vertical" />
                {/if}
            </div>
        {/each}

        {#if !preview && hasSidechainConnection}
            <div style="height: 2px;width: 100%;"></div>
            <AudioSidechain {channelId} />
        {/if}

        {#if detailed}
            <div class="lines-container">
                <div class="lines" style="padding: 3px 0;">
                    {#each Array.from({ length: maxDB - minDB + 1 }) as _, i}
                        {@const dB = minDB + i}

                        {#if numbers.includes(dB)}
                            <span class="line major" style="left: {getPercentageFromDB(dB)}%;"></span>
                        {:else if dB % 2 === 0}
                            <span class="line sub" style="left: {getPercentageFromDB(dB)}%;"></span>
                        {:else}
                            <span class="line micro" style="left: {getPercentageFromDB(dB)}%;"></span>
                        {/if}
                    {/each}
                </div>

                <div class="lines" style="padding: 4px 0;">
                    <p class="absolute" style="position: initial;opacity: 0;">.</p>

                    {#each numbers as i}
                        <p class="absolute" style="left: {getPercentageFromDB(i)}%;" class:end={i === numbers[numbers.length - 1]}>{i}</p>
                    {/each}
                </div>
            </div>
        {/if}
    </div>
</div>

<style>
    .background {
        background-color: var(--primary-darkest);
        border-radius: 5px;
        padding: 5px;
    }

    .background.preview {
        background-color: transparent !important;
        border-radius: 0;
        padding: 0;
        cursor: pointer;
        width: 4px;
        height: 100%;
    }
    .background.vertical {
        height: 100%;
    }

    .main {
        width: 100%;
        display: flex;
        flex-direction: column;

        position: relative;
    }

    .main.vertical {
        height: 100%;
        flex-direction: row;
    }

    .lines {
        position: relative;
        opacity: 0.8;
    }

    .line {
        position: absolute;
        width: 1px;
        background-color: var(--text);
        transform: translateX(-50%);
    }
    .line.major {
        height: 7px;
        width: 1.5px;
        opacity: 0.8;
    }
    .line.sub {
        height: 4px;
        opacity: 0.4;
    }
    .line.micro {
        height: 2px;
        opacity: 0.2;
    }

    .lines p {
        display: flex;
        align-items: center;
        flex: 2;

        font-size: 0.7em;
    }

    .absolute {
        position: absolute;
        top: 0;
        inset-inline-start: 5px;
        transform: translate(-50%, 50%);
    }

    .highest {
        position: absolute;
        height: inherit;
        width: 2px;

        background-color: white !important;
        opacity: 0.2;
    }

    .highest.vertical {
        height: 2px;
        width: 100%;
    }

    .lines-container {
        position: relative;
        margin-left: 5px;
        width: calc(100% - 5px);
    }

    .lines p.end {
        transform: translate(-4px, 50%);
    }

    .channel-row {
        display: flex;
        align-items: center;
        gap: 2px;
        width: 100%;
    }

    .channel-row.vertical {
        height: 100%;
        width: 100%;
        gap: 0;
        flex: 1;
        flex-direction: column;
    }

    .signal-dot {
        width: 3px;
        height: 3px;
        border-radius: 2px;
        /* background-color: rgba(255, 255, 255, 0.2); */
        background-color: rgb(0, 200, 200);
        opacity: 0.1;
        flex-shrink: 0;
    }

    .signal-dot.vertical {
        width: 100%;
        height: 2px;
    }

    .signal-dot:global(.active) {
        /* background-color: rgb(0, 200, 200); */
        opacity: 1;
    }

    span.meter {
        background-image: linear-gradient(90deg, rgb(0, 200, 200) 0%, rgb(0, 255, 50) 55%, rgb(255, 200, 0) 84%, rgb(200, 0, 0) 100%);
        height: 50%;

        position: relative;
        border-radius: 1px;
        flex: 1;
    }

    span.meter.vertical {
        background-image: linear-gradient(0deg, rgb(0, 200, 200) 0%, rgb(0, 255, 50) 55%, rgb(255, 200, 0) 84%, rgb(200, 0, 0) 100%);
        height: 100%;
        width: 100%;
        border-radius: 0;
    }

    span.meter.isMuted {
        filter: grayscale(1) brightness(0.7);
    }

    span.meter div {
        background-color: var(--primary-darker);
    }
</style>
