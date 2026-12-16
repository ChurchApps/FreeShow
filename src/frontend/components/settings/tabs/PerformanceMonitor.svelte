<script lang="ts">
    import { onMount } from "svelte"
    import { activeAudioEffects, ai, aiSttStatus, capturedOutputs, connections, disabledServers, effects, icecastStatus, outputs, playingAudio, playingVideos, stageShows, timecode } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { GRAPH_H, GRAPH_W, MAX_POINTS, TOTAL_MAX_POINTS, buildStackedPaths, cpuCeiling, exportPerformanceLog, formatMemory, formatPercent, getDemandingFeatures, getDetailedSeriesList, getSeriesValue, performanceHistory, ramCeiling, startPerformancePolling, type ShareSeries, type StackedPath } from "../../../utils/performance"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import Tip from "../../main/Tip.svelte"

    onMount(() => {
        startPerformancePolling()
    })

    function stackedFor(pts: typeof totalHistory, list: ShareSeries[], maxVal: number, mode: "share" | "cpu" | "ram", maxPts = MAX_POINTS): StackedPath[] {
        const byKey = new Map(list.map((s) => [s.key, s]))
        return buildStackedPaths(pts, [...list].reverse(), maxVal, (pt, k) => getSeriesValue(pt, byKey.get(k)!, mode), maxPts)
    }

    $: totalHistory = $performanceHistory
    $: history = totalHistory.slice(-MAX_POINTS)
    $: latest = totalHistory[totalHistory.length - 1] || null

    $: shareSeriesList = getDetailedSeriesList(totalHistory, $outputs, $capturedOutputs, { includeGpu: true, sortBy: "share", minPointsToSort: TOTAL_MAX_POINTS })
    $: sharePaths = stackedFor(totalHistory, shareSeriesList, 100, "share", TOTAL_MAX_POINTS)

    $: cpuSeriesList = getDetailedSeriesList(history, $outputs, $capturedOutputs, { includeGpu: false, sortBy: "cpu" })
    $: maxCpu = cpuCeiling(history.reduce((max, pt) => Math.max(max, pt.categories.outputs.cpu + pt.categories.invisibleOutputs.cpu + pt.categories.mainUI.cpu + pt.categories.background.cpu), 0))
    $: cpuPaths = stackedFor(history, cpuSeriesList, maxCpu, "cpu")

    $: ramSeriesList = getDetailedSeriesList(history, $outputs, $capturedOutputs, { includeGpu: true, sortBy: "ram" })
    $: maxRamMB = ramCeiling(history.reduce((max, pt) => Math.max(max, pt.totalMemoryMB), 0))
    $: ramPaths = stackedFor(history, ramSeriesList, maxRamMB, "ram")

    $: maxGpu = cpuCeiling(history.reduce((max, pt) => Math.max(max, pt.categories.gpu.cpu), 0))
    $: gpuPaths = buildStackedPaths(history, [{ key: "gpu", color: "#818cf8" }], maxGpu, (pt, k) => pt.categories[k]?.cpu || 0)

    type GraphId = "share" | "cpu" | "ram" | "gpu"
    type StatLevel = "good" | "normal" | "warn" | "high"
    interface ChartConfig {
        id: GraphId
        title: string
        stat?: string
        statLevel?: StatLevel
        yTop: string
        yBottom: string
        fillOpacity: number
        paths: StackedPath[]
        legend?: { key: string; label: string; color: string; value: string }[]
        bar?: { fsPct: number; sysPct?: number; title: string }
    }

    function cpuLevel(pct: number): StatLevel {
        if (pct < 5) return "normal"
        if (pct < 15) return "good"
        if (pct < 35) return "warn"
        return "high"
    }

    function ramLevel(mb: number): StatLevel {
        if (mb < 512) return "normal"
        if (mb < 1536) return "good"
        if (mb < 3072) return "warn"
        return "high"
    }

    $: charts = ((): ChartConfig[] => {
        const cpuFs = latest ? Math.min(100, latest.totalCpu) : 0
        const cpuSys = latest ? Math.min(100, Math.max(cpuFs, latest.systemCpu)) : 0

        const totalMB = latest ? Math.max(1, latest.systemMemoryMB) : 1
        const ramFs = latest ? Math.min(100, (latest.totalMemoryMB / totalMB) * 100) : 0
        const ramSys = latest ? Math.min(100, Math.max(ramFs, (latest.systemUsedMemoryMB / totalMB) * 100)) : 0
        const ramFreeMB = latest ? Math.max(0, latest.systemMemoryMB - latest.systemUsedMemoryMB) : 0

        const gpuFs = latest ? Math.min(100, latest.categories.gpu.cpu) : 0

        return [
            {
                id: "share",
                title: translateText("performance.total"),
                yTop: "100%",
                yBottom: "0%",
                fillOpacity: 0.32,
                paths: sharePaths,
                legend: latest ? shareSeriesList.map((s) => ({ key: s.key, label: s.label, color: s.color, value: `${Math.round(getSeriesValue(latest, s, "share"))}%` })) : undefined
            },
            {
                id: "ram",
                title: "RAM",
                stat: latest ? formatMemory(latest.totalMemoryMB) : undefined,
                statLevel: latest ? ramLevel(latest.totalMemoryMB) : undefined,
                yTop: formatMemory(maxRamMB),
                yBottom: "0",
                fillOpacity: 0.28,
                paths: ramPaths,
                legend: latest ? ramSeriesList.map((s) => ({ key: s.key, label: s.label, color: s.color, value: formatMemory(getSeriesValue(latest, s, "ram")) })) : undefined,
                bar: latest ? { fsPct: ramFs, sysPct: ramSys, title: `${translateText("performance.usage")}: <b>${formatMemory(latest.totalMemoryMB)}</b><br>${translateText("performance.total_usage")}: <b>${formatMemory(latest.systemUsedMemoryMB)}</b><br>${translateText("performance.free_available")}: <b>${formatMemory(ramFreeMB)}</b> / ${formatMemory(latest.systemMemoryMB)}` } : undefined
            },
            {
                id: "cpu",
                title: "CPU",
                stat: latest ? formatPercent(latest.totalCpu) : undefined,
                statLevel: latest ? cpuLevel(latest.totalCpu) : undefined,
                yTop: `${maxCpu}%`,
                yBottom: "0%",
                fillOpacity: 0.28,
                paths: cpuPaths,
                legend: latest ? cpuSeriesList.map((s) => ({ key: s.key, label: s.label, color: s.color, value: formatPercent(getSeriesValue(latest, s, "cpu")) })) : undefined,
                bar: latest ? { fsPct: cpuFs, sysPct: cpuSys, title: `${translateText("performance.usage")}: <b>${formatPercent(cpuFs)}</b><br>${translateText("performance.total_usage")}: <b>${formatPercent(cpuSys)}</b><br>${translateText("performance.free_available")}: <b>${formatPercent(Math.max(0, 100 - cpuSys))}</b>` } : undefined
            },
            {
                id: "gpu",
                title: "GPU",
                stat: latest ? formatPercent(latest.categories.gpu.cpu) : undefined,
                statLevel: latest ? cpuLevel(latest.categories.gpu.cpu) : undefined,
                yTop: `${maxGpu}%`,
                yBottom: "0%",
                fillOpacity: 0.28,
                paths: gpuPaths,
                bar: latest ? { fsPct: gpuFs, title: `${translateText("performance.usage")}: <b>${formatPercent(gpuFs)}</b><br>${translateText("performance.free_available")}: <b>${formatPercent(Math.max(0, 100 - gpuFs))}</b><br>GPU RAM: <b>${formatMemory(latest.categories.gpu.memoryMB)}</b>` } : undefined
            }
        ]
    })()

    // Active demanding features
    $: demandingFeatures = getDemandingFeatures({
        ai: $ai,
        aiSttStatus: $aiSttStatus,
        disabledServers: $disabledServers,
        connections: $connections,
        stageShows: $stageShows,
        outputs: $outputs,
        capturedOutputs: $capturedOutputs,
        effects: $effects,
        playingVideos: $playingVideos,
        playingAudio: $playingAudio,
        icecastStatus: $icecastStatus,
        activeAudioEffects: $activeAudioEffects,
        timecode: $timecode
    })

    // Interactive graph hover crosshair + single-band tooltip
    let hover: { graph: GraphId; index: number; xSvg: number; xPx: number; yPx: number; alignRight: boolean; label: string; color: string; value: string } | null = null

    function handleGraphMove(graph: GraphId, e: MouseEvent) {
        const pts = graph === "share" ? totalHistory : history
        const maxPts = graph === "share" ? TOTAL_MAX_POINTS : MAX_POINTS
        if (pts.length < 2) return
        const el = e.currentTarget as HTMLElement
        const rect = el.getBoundingClientRect()
        const relX = e.clientX - rect.left
        const relY = e.clientY - rect.top
        const xRatio = Math.max(0, Math.min(1, relX / rect.width))
        const yRatio = Math.max(0, Math.min(1, 1 - relY / rect.height))

        const slot = Math.round(xRatio * (maxPts - 1))
        const offset = maxPts - pts.length
        const index = Math.max(0, Math.min(pts.length - 1, slot - offset))
        const xSvg = ((offset + index) / (maxPts - 1)) * GRAPH_W
        const pt = pts[index]
        if (!pt) return

        let label = ""
        let color = ""
        let value = ""

        if (graph === "gpu") {
            label = "GPU"
            color = "#818cf8"
            value = `${formatPercent(pt.categories.gpu.cpu)} · ${formatMemory(pt.categories.gpu.memoryMB)}`
        } else {
            const list: ShareSeries[] = graph === "share" ? shareSeriesList : graph === "cpu" ? cpuSeriesList : ramSeriesList
            const maxVal = graph === "share" ? 100 : graph === "cpu" ? maxCpu : maxRamMB
            const targetY = yRatio * maxVal

            let acc = 0
            const stacked = [...list].reverse()
            let matched = stacked[stacked.length - 1]
            for (const s of stacked) {
                acc += getSeriesValue(pt, s, graph)
                if (targetY <= acc) {
                    matched = s
                    break
                }
            }

            if (matched) {
                const v = getSeriesValue(pt, matched, graph)
                label = matched.label
                color = matched.color
                value = graph === "share" ? `${Math.round(v)}%` : graph === "cpu" ? formatPercent(v) : formatMemory(v)
            }
        }

        const alignRight = xRatio > 0.55
        const xPx = alignRight ? Math.max(4, relX - 10) : Math.min(rect.width - 4, relX + 10)
        const yPx = Math.max(4, Math.min(rect.height - 26, relY - 12))
        hover = { graph, index, xSvg, xPx, yPx, alignRight, label, color, value }
    }

    function secondsAgo(graph: GraphId, index: number): string {
        const len = graph === "share" ? totalHistory.length : history.length
        const diff = len - 1 - index
        if (diff <= 0) return "Now"
        if (diff >= 60) {
            const mins = Math.floor(diff / 60)
            const secs = diff % 60
            return secs > 0 ? `${mins}m ${secs}s ago` : `${mins}m ago`
        }
        return `${diff}s ago`
    }
</script>

<MaterialButton class="popup-options" icon="export" title="actions.export" disabled={!history.length} on:click={exportPerformanceLog} white />

<div class="performance">
    <div class="graphs">
        {#each charts as chart (chart.id)}
            <div class="chart-block" class:divider={chart.id === "share"}>
                <div class="chart-header">
                    <span class="chart-title">{chart.title}</span>
                    {#if chart.stat}
                        <span class="chart-stat {chart.statLevel || ''}" data-title={translateText("performance.usage")}><strong>{chart.stat}</strong></span>
                    {/if}
                </div>

                <div class="graph-row">
                    <div class="graph-wrap" on:mousemove={(e) => handleGraphMove(chart.id, e)} on:mouseleave={() => (hover = null)}>
                        <svg viewBox="0 0 {GRAPH_W} {GRAPH_H}" preserveAspectRatio="none" class="graph">
                            <line x1="0" y1="0" x2={GRAPH_W} y2="0" class="grid" />
                            <line x1="0" y1={GRAPH_H / 2} x2={GRAPH_W} y2={GRAPH_H / 2} class="grid" />
                            <line x1="0" y1={GRAPH_H} x2={GRAPH_W} y2={GRAPH_H} class="grid" />
                            {#each chart.paths as path (path.key)}
                                <path d={path.area} fill={path.color} fill-opacity={chart.fillOpacity} />
                                <path d={path.line} fill="none" stroke={path.color} stroke-width="1.5" stroke-opacity="0.9" />
                            {/each}
                            {#if hover?.graph === chart.id}
                                <line x1={hover.xSvg} y1="0" x2={hover.xSvg} y2={GRAPH_H} class="crosshair" />
                            {/if}
                        </svg>
                        <div class="y-labels">
                            <span>{chart.yTop}</span>
                            <span>{chart.yBottom}</span>
                        </div>
                        {#if hover?.graph === chart.id && hover.label}
                            <div class="tooltip" class:flip={hover.alignRight} style="left: {hover.xPx}px; top: {hover.yPx}px;">
                                <div class="tt-row">
                                    <span class="dot" style="background: {hover.color};"></span>
                                    <span class="tt-name">{hover.label}</span>
                                    <span class="tt-val">{hover.value}</span>
                                    <span class="tt-time">· {secondsAgo(chart.id, hover.index)}</span>
                                </div>
                            </div>
                        {/if}
                    </div>

                    {#if chart.bar}
                        <div class="capacity-bar" data-title={chart.bar.title}>
                            {#if chart.bar.sysPct !== undefined}
                                <div class="bar-sys" style="height: {chart.bar.sysPct}%;"></div>
                            {/if}
                            <div class="bar-fs" style="height: {chart.bar.fsPct}%;"></div>
                        </div>
                    {/if}
                </div>

                {#if chart.legend}
                    <div class="legend">
                        {#each chart.legend as item (item.key)}
                            <span class="legend-badge" style="background-color: {item.color}26; color: {item.color};">
                                <span class="name">{item.label}</span>
                                <span class="val">{item.value}</span>
                            </span>
                        {/each}
                    </div>
                {/if}
            </div>
        {/each}
    </div>

    {#if demandingFeatures.length > 0}
        <div class="demanding">
            <Tip type="info" value="performance.turn_off_unused:" style="justify-content: flex-start;" />
            <div class="feature-tags">
                {#each demandingFeatures as item (item.id)}
                    <span class="tag {item.impact}" data-title={item.detail}>
                        {item.title}
                    </span>
                {/each}
            </div>
        </div>
    {/if}
</div>

<style>
    .performance {
        min-width: 480px;
        background-color: var(--primary-darkest);
        border-radius: 4px;
        color: var(--text);
        display: flex;
        flex-direction: column;
    }

    .graphs {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 0.75rem;
    }

    .chart-block {
        display: flex;
        flex-direction: column;
        gap: 4px;
    }

    .chart-block.divider {
        padding-bottom: 10px;
        border-bottom: 1px solid var(--primary-lighter);
    }

    .chart-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 0.85em;
    }

    .chart-title {
        font-weight: 600;
        opacity: 0.9;
    }

    .chart-stat {
        opacity: 0.9;
    }

    .chart-stat.good {
        color: #34d399;
    }

    .chart-stat.warn {
        color: #fbbf24;
    }

    .chart-stat.high {
        color: #fb7185;
    }

    .graph-row {
        display: flex;
        align-items: stretch;
        gap: 6px;
    }

    .graph-wrap {
        position: relative;
        flex: 1;
        height: 72px;
        background-color: var(--primary-darker);
        border-radius: 4px;
        overflow: hidden;
    }

    .capacity-bar {
        position: relative;
        width: 8px;
        height: 72px;
        flex-shrink: 0;
        border-radius: 4px;
        background-color: var(--primary-darker);
        overflow: hidden;
    }

    .bar-sys,
    .bar-fs {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        border-radius: 4px;
        transition: height 0.3s ease;
    }

    .bar-sys {
        background-color: rgba(255, 255, 255, 0.2);
    }

    .bar-fs {
        background-color: var(--secondary);
    }

    .graph {
        width: 100%;
        height: 100%;
        display: block;
    }

    .grid {
        stroke: var(--primary-lighter);
        stroke-width: 1;
        opacity: 0.25;
    }

    .crosshair {
        stroke: var(--text);
        stroke-width: 1;
        stroke-dasharray: 2 2;
        opacity: 0.55;
    }

    .tooltip {
        position: absolute;
        padding: 4px 8px;
        border-radius: 4px;
        background-color: rgba(15, 17, 23, 0.92);
        border: 1px solid var(--primary-lighter);
        font-size: 0.72em;
        pointer-events: none;
        z-index: 2;
        white-space: nowrap;
    }

    .tooltip.flip {
        transform: translateX(-100%);
    }

    .tt-row {
        display: flex;
        align-items: center;
        gap: 5px;
    }

    .tt-name {
        opacity: 0.85;
    }

    .tt-val {
        font-weight: 600;
    }

    .tt-time {
        opacity: 0.65;
    }

    .y-labels {
        position: absolute;
        top: 4px;
        bottom: 4px;
        left: 6px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        font-size: 0.7em;
        opacity: 0.5;
        pointer-events: none;
    }

    .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        padding-top: 2px;
        font-size: 0.7em;
    }

    .legend-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 1px 5px;
        border-radius: 3px;
        font-weight: 500;
    }

    .dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        flex-shrink: 0;
    }

    .name {
        opacity: 0.9;
    }

    .val {
        font-weight: 700;
    }

    .demanding {
        border-top: 1px solid var(--primary-lighter);
        padding: 0.65rem 0.75rem 0.75rem;
        display: flex;
        flex-direction: column;
        gap: 6px;
    }

    .feature-tags {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
    }

    .tag {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 7px;
        border-radius: 3px;
        font-size: 0.76em;
        font-weight: 500;
    }

    .tag.high {
        background-color: rgba(244, 63, 94, 0.16);
        color: #fb7185;
    }

    .tag.medium {
        background-color: rgba(245, 158, 11, 0.16);
        color: #fbbf24;
    }
</style>
