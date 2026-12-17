<script lang="ts">
    import { language } from "../../../../stores"
    import { translateText } from "../../../../utils/language"
    import { normalizeChurchToolsUrl } from "../../../../../shared/churchtoolsUrl"
    import { Main } from "../../../../../types/IPC/Main"
    import { sendMain } from "../../../../IPC/main"
    import MaterialButton from "../../../inputs/MaterialButton.svelte"

    /** The configured ChurchTools address, if known. */
    export let baseUrl = ""

    $: normalizedUrl = normalizeChurchToolsUrl(baseUrl || "")
    $: churchToolsUrl = normalizedUrl.ok ? normalizedUrl.url : "https://www.church.tools/"
    $: helpUrl = $language.startsWith("de") ? "https://churchtools.academy/de/help/system-einstellungen/api/api-authentifizierung" : "https://churchtools.academy/en/help/system-settings/api-en/api-authentication"
</script>

<div class="pat-help">
    <p class="pat-help-title">{translateText("churchtools.pat_setup")}</p>
    <ol class="pat-help-steps">
        <li>
            <strong>{translateText("churchtools.pat_step1_title")}</strong>
            <p>{translateText("churchtools.pat_step1_desc")}</p>
        </li>
        <li>
            <strong>{translateText("churchtools.pat_step2_title")}</strong>
            <p>{translateText("churchtools.pat_step2_desc")}</p>
        </li>
        <li>
            <strong>{translateText("churchtools.pat_step3_title")}</strong>
            <p>{translateText("churchtools.pat_step3_desc")}</p>
        </li>
    </ol>
    <div class="pat-help-actions">
        <MaterialButton variant="outlined" icon="launch" on:click={() => sendMain(Main.URL, churchToolsUrl)}>{translateText("churchtools.open_churchtools")}</MaterialButton>
        <MaterialButton variant="text" icon="help" on:click={() => sendMain(Main.URL, helpUrl)}>{translateText("churchtools.pat_help_link")}</MaterialButton>
    </div>
</div>

<style>
    .pat-help {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 12px;
        border: 1px solid var(--primary-lighter);
        border-radius: 8px;
        background: var(--primary-lightest);
    }

    .pat-help p {
        /* Global paragraph styles force one-line ellipsis; help text must wrap. */
        white-space: normal;
        overflow: visible;
        text-overflow: clip;
        overflow-wrap: anywhere;
    }

    .pat-help-title {
        margin: 0;
        font-weight: bold;
    }

    .pat-help-steps {
        margin: 0;
        padding-left: 20px;
    }

    .pat-help-steps li {
        margin-bottom: 8px;
        line-height: 1.4;
    }

    .pat-help-steps strong {
        display: block;
        margin-bottom: 2px;
    }

    .pat-help-steps p {
        margin: 0;
        font-size: 0.9em;
        opacity: 0.8;
    }

    .pat-help-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
    }
</style>
