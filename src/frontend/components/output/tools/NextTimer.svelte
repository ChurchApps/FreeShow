<script lang="ts">
    import type { Output } from "../../../../types/Output"
    import { slideTimers } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import Icon from "../../helpers/Icon.svelte"
    import { getAllActiveOutputIds } from "../../helpers/output"
    import Button from "../../inputs/Button.svelte"
    import Slider from "../../inputs/Slider.svelte"

    export let currentOutput: Output
    export let timer: any

    // $: if (!currentOutput?.out?.transition) {
    //   let outs = getAllActiveOutputs()
    //   currentOutput = outs.find((output) => output.out?.transition)
    // }

    let autoPause = false
    let step = false
    function transitionChange(e: any) {
        step = true

        const outputIds = getAllActiveOutputIds()
        outputIds.forEach((id) => {
            let timer = $slideTimers[id]
            if (timer) updateTime(e.target.value, timer)
        })
    }
    function updateTime(time, timer) {
        if (!timer.paused) {
            autoPause = true
            timer.timer.pause()
        }
        timer.time = Number(time)
    }

    function mouseup() {
        step = false

        if (autoPause) {
            const outputIds = getAllActiveOutputIds()
            outputIds.forEach((id) => {
                let timer = $slideTimers[id]
                if (timer) timer.timer.resume()
            })

            autoPause = false
        }
    }

    function playPause(isPaused: boolean) {
        const outputIds = getAllActiveOutputIds()
        outputIds.forEach((id) => {
            let timer = $slideTimers[id]
            if (timer) {
                if (isPaused) timer.timer.resume()
                else timer.timer.pause()
            }
        })
    }

    $: duration = currentOutput?.out?.transition?.duration || 0
    $: hasDecimals = duration % 1 !== 0

    function formatTime(value: number, floor = false) {
        if (hasDecimals) {
            const factor = duration < 1 ? 100 : 10
            return (floor ? Math.floor(value * factor) : Math.round(value * factor)) / factor
        }
        return Math.floor(value)
    }
</script>

<svelte:window on:mouseup={mouseup} />

<!-- <span class="name">
    <p><T id="transition.{currentOutput?.out?.transition?.type || 'fade'}" /></p>
  </span> -->
{#if timer.timer && timer.max}
    <span class="group">
        <!-- padding: 0.3em; -->
        <Button style="flex: 0;" center title={translateText(timer.paused ? "media.play" : "media.pause")} on:click={() => playPause(timer.paused)}>
            <Icon id={timer.paused ? "play" : "pause"} size={1.2} white={timer.paused} />
        </Button>
        <span style="color: var(--secondary);padding: 0 10px;">{formatTime(timer.time, true)}</span>
        <Slider style="flex: 1;" bind:value={timer.time} step={step ? (hasDecimals ? 0.1 : 1) : 0.01} max={timer.max} on:input={transitionChange} on:mousedown={transitionChange} />
        <!-- <input type="range" bind:value={timer.time} step={0.5} max={timer.max} name="" id="" on:input={transitionChange} /> -->
        <span style="padding: 0 10px;">{formatTime(duration)}</span>
    </span>
{/if}

<style>
    .group {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
    }
    .group :global(button) {
        flex-grow: 1;
        /* height: 40px; */
    }

    /* .name {
    display: flex;
    justify-content: center;
    padding: 10px;
    opacity: 0.8;
  } */
</style>
