<kbd class="ui-kbd {$$props.class || ''}">
    <slot />
</kbd>

<style>
    .ui-kbd {
        display: inline-flex;
        align-items: center;
        justify-content: center;

        min-width: 18px;
        height: 17px;
        padding: 0 4px;
        white-space: nowrap;
        flex-shrink: 0;

        font-family: inherit;
        font-size: var(--ui-fs-xs);
        font-weight: var(--ui-weight);
        color: var(--ui-subtle);

        background: var(--ui-hover);
        border: 1px solid var(--ui-border);
        border-radius: var(--ui-radius-xs);
    }
</style>
