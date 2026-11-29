<script lang="ts">
    export let variant: "default" | "accent" | "live" | "success" | "muted" = "default"
</script>

<span class="badge {variant} {$$props.class || ''}">
    <slot />
</span>

<style>
    .badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;

        height: 18px;
        padding: 0 6px;

        font-size: var(--ui-fs-xs);
        font-weight: var(--ui-weight-strong);
        letter-spacing: 0.06em;
        text-transform: uppercase;
        white-space: nowrap;

        color: var(--ui-muted);
        background: var(--ui-hover);
        border: 1px solid var(--ui-border);
        border-radius: var(--ui-radius-xs);
    }

    .badge.accent {
        color: var(--ui-accent);
        background: var(--ui-accent-soft);
        border-color: var(--ui-accent-border);
    }

    .badge.success {
        color: var(--ui-ok);
        background: var(--ui-ok-soft);
        border-color: color-mix(in srgb, var(--ui-ok) 30%, transparent);
    }

    .badge.live {
        color: #fff;
        background: var(--ui-live);
        border-color: transparent;
    }

    .badge.muted {
        background: transparent;
    }
</style>
