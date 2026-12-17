<script lang="ts">
    import { onMount } from "svelte"
    import { activePopup, contentProviderData, providerConnections, saved } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { translateChurchToolsErrorDetail, translateChurchToolsMessage } from "../../../utils/churchtoolsMessages"
    import { isPrivateChurchToolsHost, normalizeChurchToolsToken, normalizeChurchToolsUrl } from "../../../../shared/churchtoolsUrl"
    import { requestMain } from "../../../IPC/main"
    import { queueChurchToolsSync } from "../../../utils/churchtoolsSync"
    import { Main } from "../../../../types/IPC/Main"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import Title from "../../input/Title.svelte"
    import Tip from "../../main/Tip.svelte"
    import Icon from "../../helpers/Icon.svelte"
    import ChurchToolsPatHelp from "./churchtools/ChurchToolsPatHelp.svelte"

    // Connection state
    let baseUrl = ""
    let pat = ""
    let testing = false
    let testResult: { success: boolean; message: string } | null = null
    let retryHttpAvailable = false
    let encryptionAvailable = true
    let hasStoredPat = false
    let pendingPlaintextSave = false

    onMount(async () => {
        // Prefill the address the app already knows, so a stored PAT can be reused.
        baseUrl = baseUrl || $contentProviderData.churchtools?.baseUrl || ""
        const status = await requestMain(Main.CHURCHTOOLS_GET_STATUS).catch(() => null)
        encryptionAvailable = status?.encryptionAvailable !== false
        hasStoredPat = !!status?.hasStoredPat
        baseUrl = baseUrl || status?.baseUrl || ""
    })

    async function persistCredentials(url: string, token: string, allowPlaintext: boolean): Promise<boolean> {
        const result = await requestMain(Main.CHURCHTOOLS_SAVE_CREDENTIALS, { baseUrl: url, pat: token, allowPlaintext })
        if (!result?.success) {
            if (result?.error === "encryption_unavailable") {
                pendingPlaintextSave = true
                testResult = { success: false, message: translateText("churchtools.encryption_unavailable") }
            } else {
                testResult = { success: false, message: translateChurchToolsMessage(result?.error || "") }
            }
            return false
        }

        contentProviderData.update((d) => {
            if (!d.churchtools) d.churchtools = {}
            d.churchtools.baseUrl = url
            // The renderer must not keep the plaintext token after it was stored.
            delete d.churchtools.pat
            return d
        })
        saved.set(false)
        providerConnections.update((c) => {
            c.churchtools = true
            return c
        })
        // Queued with calendar syncs so both never initialize the provider at once.
        void queueChurchToolsSync(() =>
            requestMain(
                Main.PROVIDER_STARTUP_LOAD,
                {
                    providerId: "churchtools",
                    scope: "events",
                    data: { config: { baseUrl: url } }
                },
                undefined,
                120000
            )
        ).catch((error) => console.warn("ChurchTools provider connect failed:", error))
        activePopup.set(null)
        return true
    }
    $: normalizedUrl = normalizeChurchToolsUrl(baseUrl)
    $: suggestedUrl = normalizedUrl.ok ? normalizedUrl.warnings.find((warning) => warning.startsWith("possible_typo:"))?.slice("possible_typo:".length) || "" : ""

    /**
     * Tests the ChurchTools connection with provided credentials.
     * Saves the base URL and PAT to contentProviderData if successful.
     */
    async function retryChurchToolsHttp(): Promise<void> {
        if (!normalizedUrl.ok || !normalizedUrl.assumedScheme || !isPrivateChurchToolsHost(normalizedUrl.url)) return
        baseUrl = normalizedUrl.url.replace(/^https:/i, "http:")
        retryHttpAvailable = false
        await testConnection()
    }

    async function testConnection(): Promise<void> {
        // A double click can fire again before Svelte disables the button.
        if (testing) return
        testing = true
        testResult = null

        // Validate inputs
        const normalizedUrl = normalizeChurchToolsUrl(baseUrl)
        const normalizedPat = normalizeChurchToolsToken(pat)
        if (!normalizedUrl.ok) {
            testResult = {
                success: false,
                message: translateText(normalizedUrl.error === "credentials_in_url" ? "churchtools.credentials_in_url" : normalizedUrl.error === "insecure_http" ? "churchtools.https_required" : "churchtools.url_invalid")
            }
            testing = false
            return
        }

        if (!normalizedPat && !hasStoredPat) {
            testResult = {
                success: false,
                message: translateText("churchtools.enter_pat")
            }
            testing = false
            return
        }

        try {
            const result = await requestMain(Main.CHURCHTOOLS_TEST_CONNECTION, {
                baseUrl: normalizedUrl.url,
                pat: normalizedPat
            })

            testResult = result ? { ...result, message: translateChurchToolsMessage(result.message, result.errorCode) } : { success: false, message: translateText("churchtools.no_response") }
            retryHttpAvailable = !testResult.success && normalizedUrl.ok && normalizedUrl.assumedScheme && isPrivateChurchToolsHost(normalizedUrl.url)
            if (!testResult.success && normalizedUrl.ok && normalizedUrl.assumedScheme) testResult.message = translateChurchToolsMessage(translateText("churchtools.https_assumed_failed") + " " + (result?.message || ""))

            if (testResult.success) {
                // The test itself is side-effect free; credentials are stored in
                // the main process (encrypted) only after it succeeded.
                await persistCredentials(normalizedUrl.url, normalizedPat, false)
            }
        } catch (error) {
            testResult = {
                success: false,
                message: translateChurchToolsErrorDetail(error) || translateText("churchtools.error")
            }
        } finally {
            testing = false
        }
    }
</script>

<div class="popup churchtools-connect">
    <div class="connect-header">
        <Title label="settings.churchtools" icon="church" />
        <span class="status-badge disconnected"><Icon id="warning" size={0.7} /> {translateText("churchtools.connection_not_configured")}</span>
    </div>
    <p class="connect-description">{translateText("churchtools.connect_description")}</p>

    <MaterialTextInput
        label="settings.base_url"
        value={baseUrl}
        on:input={(e) => (baseUrl = e.detail)}
        on:change={(e) => {
            const result = normalizeChurchToolsUrl(e.detail || "")
            baseUrl = result.ok ? result.url : e.detail || ""
        }}
    />
    {#if normalizedUrl.ok}
        <p class="churchtools-url-preview">{translateText("churchtools.will_connect_to")} {normalizedUrl.url}</p>
        {#if normalizedUrl.assumedScheme}<p class="churchtools-url-preview">{translateText("churchtools.assumed_https")}</p>{/if}
        {#each normalizedUrl.warnings.filter((warning) => warning.startsWith("removed_suffix:")) as warning}<p class="churchtools-url-preview">{translateText("churchtools.removed_suffix")} {warning.slice("removed_suffix:".length)}</p>{/each}
        {#if normalizedUrl.warnings.includes("http_public_host")}<p class="churchtools-url-warning">{translateText("churchtools.http_warning")}</p>{/if}
        {#if suggestedUrl}
            <MaterialButton variant="outlined" on:click={() => (baseUrl = suggestedUrl)}>{translateText("churchtools.apply_suggestion")}: {suggestedUrl}</MaterialButton>
        {/if}
    {:else if baseUrl}
        <p class="churchtools-url-warning">{translateText(normalizedUrl.error === "credentials_in_url" ? "churchtools.credentials_in_url" : normalizedUrl.error === "insecure_http" ? "churchtools.https_required" : "churchtools.url_invalid")}</p>
    {/if}
    <MaterialTextInput label="settings.personal_access_token" type="password" value={pat} on:input={(e) => (pat = e.detail)} on:change={(e) => (pat = normalizeChurchToolsToken(e.detail || ""))} />
    {#if !encryptionAvailable}
        <Tip type="warning" value={translateText("churchtools.encryption_unavailable")} />
    {/if}
    <ChurchToolsPatHelp baseUrl={normalizedUrl.ok ? normalizedUrl.url : ""} />
    {#if testResult}
        <Tip type={testResult.success ? "tip" : "warning"} value={testResult.message} />
        {#if retryHttpAvailable}<MaterialButton variant="outlined" on:click={retryChurchToolsHttp}>{translateText("churchtools.retry_http")}</MaterialButton>{/if}
        {#if pendingPlaintextSave}
            <MaterialButton variant="outlined" on:click={() => persistCredentials(normalizedUrl.ok ? normalizedUrl.url : baseUrl, pat, true)}>{translateText("churchtools.save_unencrypted")}</MaterialButton>
        {/if}
    {/if}

    <div class="connect-actions">
        <MaterialButton variant="contained" icon={testing ? "refresh" : "login"} on:click={testConnection} disabled={testing || !baseUrl || (!pat && !hasStoredPat)}>
            {testing ? translateText("churchtools.testing_connection") : translateText("churchtools.connect_cta")}
        </MaterialButton>
    </div>
</div>

<style>
    .connect-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
    }

    .status-badge {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 12px;
        border-radius: 16px;
        font-size: 0.82em;
        font-weight: 500;
    }

    .status-badge.disconnected {
        background: var(--primary-lightest);
        color: var(--secondary-text);
    }

    .connect-description {
        margin: 0 0 4px;
        font-size: 0.86em;
        line-height: 1.45;
        color: var(--secondary-text);
        /* Global paragraph styles force one-line ellipsis; explanations must wrap. */
        white-space: normal;
        overflow: visible;
        text-overflow: clip;
        overflow-wrap: anywhere;
    }

    .connect-actions {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
        gap: 8px;
    }

    .connect-actions :global(button) {
        width: 100%;
        min-width: 0;
        white-space: normal;
        line-height: 1.3;
        text-align: center;
    }

    .churchtools-url-preview,
    .churchtools-url-warning {
        margin: 0 0 8px;
        color: var(--secondary-text);
        font-size: 0.82em;
        line-height: 1.35;
        white-space: normal;
        overflow: visible;
        text-overflow: clip;
        overflow-wrap: anywhere;
    }
    .churchtools-url-warning {
        color: var(--warning);
    }
</style>
