<script lang="ts">
    import { translateText } from "../../utils/language"
    import Icon from "../helpers/Icon.svelte"

    export let icon: string
    export let title = ""
    export let white = true
</script>

<div class="badge" data-title={title ? translateText(title) : ""}>
    <Icon id={icon} {white} />
</div>

<style>
    .badge {
        position: absolute;
        top: 10px;
        left: 10px;

        width: 42px;
        height: 42px;

        display: flex;
        align-items: center;
        justify-content: center;

        background-color: var(--primary-darkest);
        border: 1px solid var(--primary-lighter);

        padding: 10px;
        border-radius: 50%;

        z-index: 999;
    }
</style>
