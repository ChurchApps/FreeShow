<script lang="ts">
    export let active = false
</script>

<div class="crossfadeGroup" data-crossfading={active || undefined}>
    <slot />
</div>

<style>
    .crossfadeGroup {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
    }

    .crossfadeGroup[data-crossfading] {
        isolation: isolate;
    }
    .crossfadeGroup[data-crossfading] > :global(*) {
        mix-blend-mode: plus-lighter;
    }
</style>
