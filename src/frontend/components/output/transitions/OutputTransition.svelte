<script lang="ts">
    import { onDestroy } from "svelte"
    import { create_in_transition } from "svelte/internal"
    import type { Transition } from "../../../../types/Show"
    import type { IntroState } from "../../../utils/crossfade"
    import { custom } from "../../../utils/transitions"

    export let transition: Transition | undefined = undefined
    export let inTransition: Transition | null = null
    export let outTransition: Transition | null = null
    export let introState: IntroState = "auto"

    $: disableTransition = (inTransition?.type || transition?.type) === "none" || (!inTransition?.duration && !transition?.duration)

    const instantIntro = { type: "none", duration: 0 }
    let transitioner: HTMLDivElement | undefined
    let heldIntro: ReturnType<typeof create_in_transition> | null = null
    $: if (transitioner && introState === "ready") startHeldIntro(transitioner)
    function startHeldIntro(element: HTMLDivElement) {
        heldIntro?.end()
        heldIntro = create_in_transition(element, custom, inTransition || transition || {})
        heldIntro.start()
    }

    onDestroy(() => heldIntro?.end())
</script>

<!-- svelte transition bug!!! -->
{#if disableTransition && !inTransition && !outTransition}
    <div class="transitioner">
        <slot />
    </div>
{:else}
    <div class="transitioner" bind:this={transitioner} in:custom={introState === "auto" ? inTransition || transition || {} : instantIntro} out:custom={outTransition || transition || {}} on:outrostart>
        <slot />
    </div>
{/if}

<style>
    div {
        width: 100%;
        height: 100%;

        position: absolute;
        top: 0;
        left: 0;

        pointer-events: none;
    }
</style>
