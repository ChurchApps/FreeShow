<script lang="ts">
    import { onDestroy } from "svelte"
    import { activePage, activeRecording, activeStyle, audioChannelsData, dictionary, outputs, rtmpStatus, selected, settingsTab, special, streamStats, styles, templates, toggleOutputEnabled } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import AudioMeter from "../../drawer/audio/AudioMeter.svelte"
    import { stopMediaRecorder } from "../../drawer/live/recorder"
    import { openDrawer } from "../../edit/scripts/edit"
    import Icon from "../../helpers/Icon.svelte"
    import T from "../../helpers/T.svelte"
    import { clone, keysToID, sortByName, sortObject } from "../../helpers/array"
    import { defaultLayers, getOutputColor, getOutputResolution, startRtmpStreaming, startStreaming, stopRtmpStreaming, stopStreaming } from "../../helpers/output"
    import { getUnhealthyDestinations, hasStreamableDestination } from "../../helpers/rtmpDestinations"
    import { bindSlidesToOutput, getLayoutRef } from "../../helpers/show"
    import { _show } from "../../helpers/shows"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import OutputPreviewLabel from "./OutputPreviewLabel.svelte"
    import PreviewOutput from "./PreviewOutput.svelte"

    export let disableTransitions = false

    $: allEnabledOuts = sortObject(sortByName(keysToID($outputs).filter((a) => a.enabled)), "stageOutput")
    $: outs = allEnabledOuts.length > 1 ? allEnabledOuts.filter((a) => !a.hideFromPreview) : allEnabledOuts
    $: hiddenOuts = allEnabledOuts.length > 1 ? allEnabledOuts.filter((a) => a.hideFromPreview) : []

    $: maxColumns = Math.max(1, outs.length)
    $: gridColumns = allEnabledOuts.length > 1 ? Math.min($special.outputPreviewGrid || 2, maxColumns) : 1

    let nextZoomTimeout: NodeJS.Timeout | null = null
    function handleWheel(e: WheelEvent) {
        if (!e.ctrlKey && !e.metaKey) return
        if (allEnabledOuts.length <= 1) return
        e.preventDefault()
        if (nextZoomTimeout) return

        const current = gridColumns
        const direction = e.deltaY < 0 ? -1 : 1
        const nextValue = Math.max(1, Math.min(maxColumns, current + direction))

        if (nextValue !== ($special.outputPreviewGrid || 2)) {
            special.update((s) => ({ ...s, outputPreviewGrid: nextValue }))
        }

        if (Math.abs(e.deltaY) >= 100) return
        nextZoomTimeout = setTimeout(() => {
            nextZoomTimeout = null
        }, 300)
    }

    let fullscreen = false
    let fullscreenId = ""
    function toggleFullscreen(e: any) {
        // open output style settings
        if (e.target.closest(".icons")) {
            if (e.target.closest(".muted")) {
                openDrawer("audio")
                return
            }

            const outputId = e.target.closest(".outputPreview")?.id
            const output = $outputs[outputId]
            activeStyle.set(output?.style || "")
            settingsTab.set("styles")
            activePage.set("settings")
            return
        }

        if (!e.target.closest(".multipleOutputs") || e.target.closest("button")) return

        if (fullscreen) {
            fullscreen = false
            return
        }

        const clickedOutput = e.target.closest(".previewOutput")?.id
        if (!clickedOutput) return

        fullscreen = true
        fullscreenId = clickedOutput

        currentResolution()
    }

    $: if ($toggleOutputEnabled) {
        disableTransitions = true
        setTimeout(() => {
            toggleOutputEnabled.set(false)
            disableTransitions = false
        }, 500)
    }

    let resolution: any = {}
    function currentResolution() {
        resolution = getOutputResolution(fullscreenId, $outputs, true)
    }

    function toFraction(x: number, tolerance = 0) {
        if (x === 0) return "0/1"
        if (x < 0) x = -x
        if (!tolerance) tolerance = 0.0001
        let num = 1
        let den = 1

        iterate()
        return `${num}/${den}`

        function iterate() {
            var R = num / den
            if (Math.abs((R - x) / x) < tolerance) return

            if (R < x) num++
            else den++
            iterate()
        }
    }

    // function handleKeydown(e: KeyboardEvent) {
    //     if (e.key === "Enter" || e.key === " ") {
    //         e.preventDefault()
    //         toggleFullscreen(e)
    //     } else if (e.key === "Escape" && fullscreen) {
    //         e.preventDefault()
    //         fullscreen = false
    //     }
    // }

    $: slideId = outs[0]?.out?.slide?.id || ""
    $: isScriptureOutput = slideId === "temp" || _show(slideId).get("reference")?.type === "scripture"

    // drag-and-drop: bind slide to output
    const SLIDE_DROP_IDS = new Set(["slide"])
    let dragOverOutputId: string | null = null
    function isDroppable(outputId: string) {
        return !$outputs[outputId]?.stageOutput
    }
    function handleDragOver(e: DragEvent, outputId: string) {
        if (!SLIDE_DROP_IDS.has($selected.id || "") || !isDroppable(outputId)) return
        e.preventDefault()
        dragOverOutputId = outputId
    }
    function handleDragLeave(e: DragEvent, outputId: string) {
        const related = e.relatedTarget as HTMLElement | null
        if (related?.closest(`#${CSS.escape(outputId)}`)) return
        if (dragOverOutputId === outputId) dragOverOutputId = null
    }
    function handleDrop(e: DragEvent, outputId: string) {
        dragOverOutputId = null
        if (!SLIDE_DROP_IDS.has($selected.id || "") || !isDroppable(outputId)) return
        e.preventDefault()
        e.stopPropagation()

        const ref = getLayoutRef()
        const indexes: number[] = $selected.data.map(({ index }: { index: number }) => index).filter((i: number) => i !== undefined)
        if (!indexes.length || !ref.length) return

        bindSlidesToOutput(indexes, outputId)
    }

    // Fullscreen stats ticker
    let now = Date.now()
    let statsInterval: NodeJS.Timeout | null = null

    $: if (fullscreen) {
        if (!statsInterval) {
            now = Date.now()
            statsInterval = setInterval(() => (now = Date.now()), 1000)
        }
    } else if (statsInterval) {
        clearInterval(statsInterval)
        statsInterval = null
    }

    onDestroy(() => {
        if (statsInterval) clearInterval(statsInterval)
    })

    function formatDuration(ms = 0) {
        const s = Math.floor(Math.max(0, ms) / 1000)
        const h = Math.floor(s / 3600)
        const m = Math.floor((s % 3600) / 60)
        const sec = s % 60
        const pad = (n: number) => n.toString().padStart(2, "0")
        return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
    }

    $: fullscreenOut = $outputs[fullscreenId]
    $: isLive = fullscreenOut?.rtmp ? fullscreenOut?.rtmpData?.streaming : fullscreenOut?.webrtcData?.streaming
    $: liveStartedAt = (fullscreenOut?.rtmp ? fullscreenOut?.rtmpData?.startedAt : fullscreenOut?.webrtcData?.startedAt) || 0
    $: liveUnhealthy = fullscreenOut?.rtmp && isLive && getUnhealthyDestinations(fullscreenOut?.rtmpData, $rtmpStatus[fullscreenId])?.length
    $: liveStats = isLive ? $streamStats[fullscreenId] : null

    $: isRec = !!$activeRecording?.outputs?.[fullscreenId]
    $: recStarting = isRec && $rtmpStatus[fullscreenId]?.recording?.state !== "live"
    $: recStartedAt = $activeRecording?.outputs?.[fullscreenId]?.startedAt || $activeRecording?.startedAt || 0
</script>

<!-- aspect-ratio: {resolution?.width || 1920}/{resolution?.height || 1080}; -->
<!-- on:keydown={handleKeydown} -->
<!-- role="button"
tabindex="0"
aria-label={fullscreen ? "Exit fullscreen preview" : "Toggle fullscreen preview"} -->
<div on:click={toggleFullscreen} on:wheel={handleWheel} class="multipleOutputs" class:multiple={outs.length > 1} class:fullscreen style={fullscreen ? "width: 100%;height: 100%;" : "width: calc(100% - 4px);"} role="none">
    {#if fullscreen}
        <MaterialButton class="hide" style="z-index: 2;opacity: 1;inset-inline-end: 10px;" title="actions.close" on:click={() => (fullscreen = false)}>
            <Icon id="close" size={1.2} white />
        </MaterialButton>

        {#if isLive || isRec}
            <div class="fullscreen-stats">
                {#if isLive}
                    <div class="stat-badge" style="background-color: {liveUnhealthy ? '#ab8000' : '#b60707'};">
                        <span class="stat-dot pulse"></span>
                        <span>{translateText("output.is_live", $dictionary).toUpperCase()}</span>
                        {#if liveStartedAt}
                            <span class="stat-time">{formatDuration(now - liveStartedAt)}</span>
                        {/if}
                    </div>

                    {#if liveStats}
                        <div class="stat-badge stat-details">
                            <span>{liveStats.fps} fps</span>
                            <span class="stat-sep">·</span>
                            <span>{liveStats.bitrate} kbps</span>
                        </div>
                    {/if}
                {/if}

                {#if isRec}
                    <div class="stat-badge" style="background-color: {recStarting ? '#ab8000' : '#b60707'};">
                        <span class="stat-dot pulse"></span>
                        <span>REC</span>
                        {#if recStartedAt && !recStarting}
                            <span class="stat-time">{formatDuration(now - recStartedAt)}</span>
                        {/if}
                    </div>
                {/if}
            </div>
        {/if}

        <span class="resolution">
            <p><b><T id="screen.width" />:</b> {resolution?.width || 0} <T id="screen.pixels" /></p>
            <p><b><T id="screen.height" />:</b> {resolution?.height || 0} <T id="screen.pixels" /></p>
            {#if resolution?.width && resolution?.height}
                <p><b><T id="settings.aspect_ratio" />:</b> {Number((resolution.width / resolution.height).toFixed(2))} ({toFraction(resolution.width / resolution.height)})</p>
            {/if}
        </span>
    {:else if hiddenOuts.length}
        <div class="hiddenOutputTitles">
            {#each hiddenOuts as output (output.id)}
                <div style="flex: 1 1 {100 / gridColumns}%;min-width: 0;">
                    <OutputPreviewLabel {output} outs={allEnabledOuts} />
                </div>
            {/each}
        </div>
    {/if}

    {#each outs as output (output.id)}
        {@const style = $styles[output.style || ""] || {}}
        {@const layers = Array.isArray(style.layers) ? style.layers : clone(defaultLayers)}
        {@const hasDisabledLayers = !layers.includes("background") || layers.includes("!standalone") || !layers.includes("slide") || !layers.includes("overlays") || layers.includes("!effects")}
        {@const styleTemplate = isScriptureOutput ? style.templateScripture : style.template}
        {@const isMuted = $audioChannelsData[`channel_${output.id}`]?.isMuted}
        {@const isNetworkOutput = output.ndi || output.omt || output.webrtc || output.rtmp}

        <div id={output.id} class="outputPreview output_button context #output_preview" class:drop-target={!fullscreen && dragOverOutputId === output.id} on:dragover={(e) => handleDragOver(e, output.id)} on:dragleave={(e) => handleDragLeave(e, output.id)} on:drop={(e) => handleDrop(e, output.id)} style={fullscreen ? (fullscreenId === output.id ? "display: contents;" : "opacity: 0;position: absolute;") : outs.length > 1 ? `width: ${100 / gridColumns}%;` : "display: contents;"}>
            {#if !fullscreen && allEnabledOuts.length > 1}
                <OutputPreviewLabel {output} outs={allEnabledOuts} />
            {/if}

            <div class="previewContainer" style={outs.length > 1 && gridColumns > 1 && !fullscreen ? `border: 2px solid ${getOutputColor(output)};border-top: 0;` : ""}>
                <PreviewOutput outputId={output.id} {disableTransitions} disabled={outs.length > 1 && !fullscreen && !output?.active} {fullscreen} />

                <!-- BADGES (LIVE / REC) -->
                {#if !fullscreen}
                    <div class="badges">
                        {#if (output.webrtcData?.url && output.webrtc) || (output.rtmp && hasStreamableDestination(output.rtmpData))}
                            {@const isRtmp = output.rtmp}
                            {@const isStreaming = isRtmp ? output.rtmpData?.streaming : output.webrtcData?.streaming}
                            {@const unhealthy = isRtmp && isStreaming ? getUnhealthyDestinations(output.rtmpData, $rtmpStatus[output.id]) : []}

                            <div class="badge live" style="background-color: {isStreaming ? (unhealthy.length ? '#ab8000' : '#b60707') : 'var(--primary-darker)'};">
                                <MaterialButton style="padding: 2px 3px;min-height: 0;" on:click={() => (isRtmp ? (output.rtmpData?.streaming ? stopRtmpStreaming(output.id, true) : startRtmpStreaming(output.id)) : output.webrtcData?.streaming ? stopStreaming(output.id, true) : startStreaming(output.id))} title={unhealthy.length ? `${unhealthy.join(", ")} not live` : isStreaming ? "output.stop_streaming" : "output.start_streaming"}>
                                    {translateText(isStreaming ? "output.is_live" : "output.go_live", $dictionary)}
                                </MaterialButton>
                            </div>
                        {/if}

                        {#if $activeRecording?.outputs?.[output.id]}
                            <div class="badge rec" style="background-color: {$rtmpStatus[output.id]?.recording?.state !== 'live' ? '#ab8000' : '#b60707'};">
                                <MaterialButton style="padding: 2px 4px;min-height: 0;gap: 4px;" on:click={() => stopMediaRecorder(output.id)} title="actions.stop_recording">
                                    <Icon id="record" size={0.7} white />
                                    REC
                                </MaterialButton>
                            </div>
                        {/if}

                        {#if output.out?.scene?.name}
                            <div class="badge scene" style="background-color: var(--primary-darker);">
                                <MaterialButton style="padding: 2px 4px;min-height: 0;gap: 3px;max-width: 100%;" on:click={() => openDrawer("scenes")} title={output.out.scene.name}>
                                    <Icon id="scene" size={0.7} white />
                                    <p>{output.out.scene.name}</p>
                                </MaterialButton>
                            </div>
                        {/if}
                    </div>
                {/if}

                <!-- icons -->
                {#if !fullscreen && (hasDisabledLayers || styleTemplate || isMuted)}
                    <div class="icons">
                        <!-- active layers -->
                        {#if !layers.includes("background")}
                            <div class="icon" data-title={translateText("<b>output.disabled_layers:</b> preview.background (preview.backdrop)", $dictionary)}>
                                <Icon id="media_off" size={0.8} white />
                            </div>
                            {#if layers.includes("!standalone")}
                                <div class="icon" data-title={translateText("<b>output.disabled_layers:</b> preview.background (preview.standalone)", $dictionary)}>
                                    <Icon id="media_off" size={0.8} white />
                                </div>
                            {/if}
                        {/if}
                        {#if !layers.includes("slide")}
                            <div class="icon" data-title={translateText("<b>output.disabled_layers:</b> preview.slide", $dictionary)}>
                                <Icon id="shows_off" size={0.8} white />
                            </div>
                        {/if}
                        {#if !layers.includes("overlays")}
                            <div class="icon" data-title={translateText("<b>output.disabled_layers:</b> preview.overlays", $dictionary)}>
                                <Icon id="overlays_off" size={0.8} white />
                            </div>
                        {/if}
                        {#if layers.includes("!effects")}
                            <div class="icon" data-title={translateText("<b>output.disabled_layers:</b> preview.overlays (tabs.effects)", $dictionary)}>
                                <Icon id="effects_off" size={0.8} white />
                            </div>
                        {/if}

                        <!-- style template -->
                        {#if styleTemplate && $templates[styleTemplate]}
                            {#if hasDisabledLayers}<div class="divider"></div>{/if}

                            <div class="icon" data-title={`<b>${translateText(`settings.override${isScriptureOutput ? "_scripture" : ""}_with_template`, $dictionary)}</b>:<br>${$templates[styleTemplate].name}`}>
                                <Icon id="templates" size={0.8} white />
                            </div>
                        {/if}

                        <!-- muted -->
                        {#if isMuted}
                            {#if layers.length < 3 || styleTemplate}<div class="divider"></div>{/if}

                            <div class="icon muted" data-title={translateText("actions.muted", $dictionary)}>
                                <Icon id="muted" size={0.8} white />
                            </div>
                        {/if}
                    </div>
                {/if}

                <!-- Network Output Audio -->
                {#if isNetworkOutput}
                    <div class="preview-meter">
                        <AudioMeter channelId="network_sub_{output.id}" preview />
                    </div>
                {/if}
            </div>
        </div>
    {/each}
</div>

<style>
    .hiddenOutputTitles {
        display: flex;
        flex-wrap: wrap;
        width: 100%;
        background-color: var(--primary-darker);
    }

    .multipleOutputs {
        display: flex;
        flex-wrap: wrap;
        /* this is changed in electron v31 (chromium) */
        height: fit-content;
        /* height: 100%; */

        /* width: calc(50% - 0.5px); */
        /* margin-top: 1px;
        gap: 1px; */
    }
    /*
    .multipleOutputs.multiple:not(.fullscreen) :global(.zoomed) {
        width: 50% !important;
    }
    */

    .fullscreen {
        position: fixed;
        justify-content: center;
        background-color: var(--primary-darkest);
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        /* border: 4px solid var(--secondary); */
        z-index: 5500;
    }

    /* fullscreen stats */
    .fullscreen-stats {
        position: absolute;
        top: 10px;
        inset-inline-start: 10px;
        display: flex;
        gap: 8px;
        z-index: 30;
        pointer-events: none;
    }
    .stat-badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
        border-radius: 4px;
        color: #fff;
        font-size: 0.8em;
        font-weight: 600;
        letter-spacing: 0.5px;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
    }
    .stat-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background-color: #fff;
    }
    .stat-time {
        font-family: monospace;
        font-size: 1.1em;
        letter-spacing: 0.5px;
    }
    .stat-details {
        color: var(--text);
        font-family: monospace;
        font-weight: normal;

        border: 1px solid var(--primary-lighter);
        background-color: rgba(0, 0, 0, 0.6);
        opacity: 0.9;
    }
    .stat-sep {
        opacity: 0.45;
    }

    .resolution {
        position: absolute;
        bottom: 10px;
        inset-inline-end: 10px;

        color: var(--text);
        font-family: monospace;
        font-size: 0.85em;
        line-height: 1.1em;
        text-align: end;
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding: 10px 12px;
        transition: opacity ease-in-out 0.2s;

        border-radius: 6px;
        border: 1px solid var(--primary-lighter);
        background-color: rgba(0, 0, 0, 0.6);
        opacity: 0.8;

        z-index: 30;
    }
    .resolution:hover {
        opacity: 0;
    }
    .resolution p {
        display: flex;
        gap: 5px;
        justify-content: space-between;
    }

    .outputPreview {
        position: relative;
        display: flex;
        flex-direction: column;
    }

    .previewContainer {
        position: relative;
        width: 100%;
        height: 100%;
    }

    .outputPreview.drop-target .previewContainer::after {
        content: "";
        position: absolute;
        inset: 0;
        border: 3px solid var(--secondary);
        border-radius: 2px;
        pointer-events: none;
        z-index: 10;
    }

    /* BADGES (LIVE / REC) */

    .badges {
        position: absolute;
        top: 3px;
        left: 3px;
        right: 3px;
        display: flex;
        gap: 3px;
        z-index: 10;
        font-size: 0.7em;
        pointer-events: none;
    }

    .badge {
        border-radius: 2px;
        overflow: hidden;
        pointer-events: auto;
        flex-shrink: 0;
    }

    .badge.scene {
        flex-shrink: 1;
        min-width: 0;
    }

    /* icons */

    .icons {
        position: absolute;
        bottom: 3px;
        left: 3px;

        border-radius: 3px;
        background-color: rgb(0 0 0 / 0.7);
        border: 1px solid var(--primary-lighter);

        display: flex;
        padding: 1px;
        gap: 2px;

        opacity: 0.7;
        cursor: pointer;
    }

    .icons .icon {
        position: relative;

        display: flex;
        align-items: center;
        justify-content: center;
    }

    .icons .divider {
        width: 1px;
        background-color: var(--primary-lighter);
    }

    /* Audio */

    .preview-meter {
        position: absolute;
        top: 0;
        bottom: 0;
        right: 0;
        width: 4px;
        z-index: 5;

        opacity: 0.7;
    }
</style>
