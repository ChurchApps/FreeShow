<script lang="ts">
    /**
     * ChurchTools Configuration Popup
     *
     * Handles Personal Access Token (PAT) configuration, import options,
     * attachment settings, error log viewing, and setup guide for ChurchTools.
     *
     * @module ChurchToolsConfig
     */

    import { onMount } from "svelte"
    import { Main } from "../../../../types/IPC/Main"
    import { requestMain, sendMain } from "../../../IPC/main"
    import { activePage, activePopup, activeShow, contentProviderData, providerConnections, projectTemplates, saved } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { translateChurchToolsErrorDetail, translateChurchToolsMessage } from "../../../utils/churchtoolsMessages"
    import { isPrivateChurchToolsHost, normalizeChurchToolsToken, normalizeChurchToolsUrl } from "../../../../shared/churchtoolsUrl"
    import { CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB, normalizeChurchToolsMaxAttachmentSizeMB } from "../../../../shared/churchtoolsAttachments"
    import { contentProviderSync } from "../../../utils/startup"
    import { queueChurchToolsSync } from "../../../utils/churchtoolsSync"
    import { syncChurchToolsToCalendar, removeChurchToolsEvents } from "../../drawer/calendar/churchtoolsCalendar"
    import { newToast } from "../../../utils/common"
    import ChurchToolsPatHelp from "./churchtools/ChurchToolsPatHelp.svelte"
    import { redact } from "../../../../shared/redact"
    import { keysToID, sortByName } from "../../helpers/array"
    import Icon from "../../helpers/Icon.svelte"
    import T from "../../helpers/T.svelte"
    import InputRow from "../../input/InputRow.svelte"
    import Title from "../../input/Title.svelte"
    import MaterialButton from "../../inputs/MaterialButton.svelte"
    import MaterialTextInput from "../../inputs/MaterialTextInput.svelte"
    import MaterialToggleSwitch from "../../inputs/MaterialToggleSwitch.svelte"
    import MaterialDropdown from "../../inputs/MaterialDropdown.svelte"
    import MaterialFolderPicker from "../../inputs/MaterialFolderPicker.svelte"
    import Tip from "../../main/Tip.svelte"
    import HRule from "../../input/HRule.svelte"
    import Collapsible from "../../inputs/Collapsible.svelte"

    // ========================================================================
    // Type Definitions
    // ========================================================================

    /**
     * Test connection result
     */
    interface TestResult {
        success: boolean
        message: string
    }

    /**
     * Error log entry from main process
     */
    interface ErrorLogEntry {
        time: string | Date
        type: string
        source: string
        message: string
        stack?: string
        dev?: boolean
    }

    /**
     * ChurchTools configuration stored in contentProviderData
     */
    interface ChurchToolsConfig {
        baseUrl: string
        pat?: string
        replacements?: Record<string, string>
        autoImport?: boolean
        autoSync?: boolean
        localSongsFolder?: string
        songOrigin?: string
        attachmentOptions?: AttachmentOptions
        projectTemplate?: string
    }

    /**
     * Attachment handling options
     */
    interface AttachmentOptions {
        importAttachments: boolean
        convertPptxToSlides: boolean
        convertPdfToSlides: boolean
        importImagesAsSlides: boolean
        maxAttachmentSizeMB: number
    }

    // ========================================================================
    // Reactive State
    // ========================================================================

    /** Personal Access Token entered by user */
    let baseUrl = ""
    let pat = ""
    $: urlPreview = normalizeChurchToolsUrl(baseUrl)
    $: suggestedChurchToolsUrl = urlPreview.ok ? urlPreview.warnings.find((warning) => warning.startsWith("possible_typo:"))?.slice("possible_typo:".length) || "" : ""

    /** Connection test result */
    let testResult: TestResult | null = null

    /** Permission check result */
    let permissionChecking = false
    let permissionResult: { success: boolean; missing: string[]; message?: string } | null = null

    /** JSON placeholder for name replacements */
    let placeholderText = JSON.stringify({ "Max Mustermann": "Max M.", "Erika Musterfrau": "Erika M." }, null, 2)

    /** Loading states */
    let testing = false
    let connecting = false
    let retryHttpAvailable = false
    let errorLog: ErrorLogEntry[] = []

    /** Collapsible state for setup guide - open by default so the token steps are visible */
    let showSetupGuide = true
    let encryptionAvailable = true
    let hasStoredPat = false
    let pendingPlaintextSave = false

    // ========================================================================
    // Lifecycle
    // ========================================================================

    onMount(() => {
        loadConfig()
        loadErrorLog()
        requestMain(Main.CHURCHTOOLS_GET_STATUS)
            .then((status) => {
                encryptionAvailable = status?.encryptionAvailable !== false
                hasStoredPat = !!status?.hasStoredPat
            })
            .catch(() => {})
    })

    // ========================================================================
    // Configuration Management
    // ========================================================================

    /**
     * Loads saved ChurchTools configuration from store
     * Sets sensible defaults for import/attachment options if not present
     */
    function loadConfig(): void {
        const config = $contentProviderData.churchtools || ({} as ChurchToolsConfig)
        // Capture the legacy autoImport value before defaults mutate the store.
        // Older versions used this setting to control automatic ChurchTools sync.
        const legacyAutoSync = config.autoImport !== false

        const normalizedSavedUrl = normalizeChurchToolsUrl(config.baseUrl || "")
        const normalizedSavedPat = normalizeChurchToolsToken(config.pat || "")
        baseUrl = normalizedSavedUrl.ok ? normalizedSavedUrl.url : config.baseUrl || ""
        pat = normalizedSavedPat
        // Normalize the stored URL, but keep the PAT untouched until the user
        // explicitly tests and saves the connection successfully.
        if (normalizedSavedUrl.ok && config.baseUrl !== normalizedSavedUrl.url) {
            contentProviderData.update((data) => {
                if (!data.churchtools) data.churchtools = {}
                data.churchtools.baseUrl = normalizedSavedUrl.url
                return data
            })
        }

        if (!config.attachmentOptions) {
            updateConfig("attachmentOptions", getDefaultAttachmentOptions())
        }
        if (config.autoImport === undefined) {
            // default to off: local songs are not auto-imported on startup (opt-in)
            updateConfig("autoImport", false)
        }
        if (config.autoSync === undefined) {
            // Preserve the previous setting, which used autoImport for this toggle.
            updateConfig("autoSync", legacyAutoSync)
        }
        if (config.localSongsFolder === undefined) {
            updateConfig("localSongsFolder", "")
        }
    }

    /**
     * Returns default attachment options
     */
    function getDefaultAttachmentOptions(): AttachmentOptions {
        return {
            importAttachments: true,
            convertPptxToSlides: true,
            convertPdfToSlides: true,
            importImagesAsSlides: true,
            maxAttachmentSizeMB: CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB
        }
    }

    /**
     * Updates a specific configuration key in the store
     * @param key - Configuration key to update
     * @param value - New value
     */
    function updateConfig(key: string, value: unknown): void {
        contentProviderData.update((data) => {
            if (!data.churchtools) data.churchtools = {}
            data.churchtools[key] = value
            return data
        })
        saved.set(false)
    }

    // ========================================================================
    // Error Log Management
    // ========================================================================

    /**
     * Fetches error log from main process via IPC
     */
    async function loadErrorLog(): Promise<void> {
        try {
            const result = await requestMain<Main.GET_ERROR_LOG, { logs: ErrorLogEntry[] }>(Main.GET_ERROR_LOG)
            if (result?.logs) {
                // Old log entries may predate redaction on write.
                errorLog = result.logs.map((log) => ({ ...log, message: redact(log.message || ""), stack: log.stack ? redact(log.stack) : log.stack }))
            }
        } catch (error) {
            console.error("Failed to load error log:", error)
        }
    }

    /**
     * Copies text to clipboard and shows confirmation
     * @param text - Text to copy
     */
    function copyToClipboard(text: string): void {
        navigator.clipboard.writeText(text)
        newToast("settings.copied_to_clipboard")
    }

    /**
     * Clears error log in main process and local state
     */
    function clearErrorLog(): void {
        sendMain(Main.CLEAR_ERROR_LOG)
        errorLog = []
    }

    // ========================================================================
    // Connection Management
    // ========================================================================

    /**
     * Tests ChurchTools connection with provided credentials
     * Supports both OAuth and PAT authentication
     */
    async function testConnection(): Promise<void> {
        if (testing) return
        if (!baseUrl) {
            testResult = {
                success: false,
                message: translateText("churchtools.enter_base_url")
            }
            return
        }

        if (!pat && !hasStoredPat) {
            testResult = {
                success: false,
                message: translateText("churchtools.enter_pat")
            }
            return
        }

        const normalizedInput = normalizeChurchToolsUrl(baseUrl)
        if (!normalizedInput.ok) {
            testResult = {
                success: false,
                message: translateText(normalizedInput.error === "credentials_in_url" ? "churchtools.credentials_in_url" : normalizedInput.error === "insecure_http" ? "churchtools.https_required" : "churchtools.url_invalid")
            }
            return
        }

        testing = true
        retryHttpAvailable = false
        testResult = {
            success: false,
            message: translateText("churchtools.testing_connection")
        }

        try {
            const normalized = normalizedInput
            const payload = { baseUrl: normalized.url, pat: normalizeChurchToolsToken(pat) }
            const result = await requestMain(Main.CHURCHTOOLS_TEST_CONNECTION, payload)
            testResult = result ? { ...result, message: translateChurchToolsMessage(result.message, result.errorCode) } : { success: false, message: translateText("churchtools.no_response") }
            retryHttpAvailable = !!result && !result.success && normalized.ok && normalized.assumedScheme && isPrivateChurchToolsHost(normalized.url)
            if (result && !result.success && normalized.ok && normalized.assumedScheme) {
                testResult.message = translateChurchToolsMessage(translateText("churchtools.https_assumed_failed") + " " + result.message)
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

    async function retryChurchToolsHttp(): Promise<void> {
        const normalized = normalizeChurchToolsUrl(baseUrl)
        if (!normalized.ok || !normalized.assumedScheme || !isPrivateChurchToolsHost(normalized.url)) return
        baseUrl = normalized.url.replace(/^https:/i, "http:")
        retryHttpAvailable = false
        await testConnection()
    }

    /**
     * Verifies the supplied credentials and persists the PAT only after success.
     */
    async function connectChurchTools(): Promise<void> {
        if (connecting) return
        if (!baseUrl) {
            testResult = { success: false, message: translateText("churchtools.enter_base_url") }
            return
        }
        if (!pat && !hasStoredPat) {
            testResult = { success: false, message: translateText("churchtools.enter_pat") }
            return
        }

        const normalizedInput = normalizeChurchToolsUrl(baseUrl)
        if (!normalizedInput.ok) {
            testResult = {
                success: false,
                message: translateText(normalizedInput.error === "credentials_in_url" ? "churchtools.credentials_in_url" : normalizedInput.error === "insecure_http" ? "churchtools.https_required" : "churchtools.url_invalid")
            }
            return
        }

        connecting = true
        try {
            // Verify first; persist credentials only after a successful test.
            const result = await requestMain(Main.CHURCHTOOLS_TEST_CONNECTION, { baseUrl: normalizedInput.url, pat: normalizeChurchToolsToken(pat) })
            testResult = result ? { ...result, message: translateChurchToolsMessage(result.message, result.errorCode) } : { success: false, message: translateText("churchtools.no_response") }
            const normalized = normalizedInput
            retryHttpAvailable = !!result && !result.success && normalized.ok && normalized.assumedScheme && isPrivateChurchToolsHost(normalized.url)
            if (result && !result.success && normalized.ok && normalized.assumedScheme) {
                testResult.message = translateChurchToolsMessage(translateText("churchtools.https_assumed_failed") + " " + result.message)
            }
            if (result?.success) {
                const credentialsSaved = await persistCredentials(normalized.url, normalizeChurchToolsToken(pat))
                if (credentialsSaved) {
                    updateConfig("baseUrl", normalized.url)
                    providerConnections.update((c) => {
                        c.churchtools = true
                        return c
                    })
                    // Establish the actual main-process provider session after saving.
                    // Queued with calendar syncs so both never initialize the provider at once.
                    void queueChurchToolsSync(() =>
                        requestMain(
                            Main.PROVIDER_STARTUP_LOAD,
                            {
                                providerId: "churchtools",
                                scope: "events",
                                data: { config: { ...currentConfig, baseUrl: normalized.url } }
                            },
                            undefined,
                            120000
                        )
                    ).catch((error) => console.warn("ChurchTools provider connect failed:", error))
                }
            } else {
                providerConnections.update((c) => {
                    c.churchtools = false
                    return c
                })
            }
        } catch (error) {
            testResult = { success: false, message: translateChurchToolsErrorDetail(error) || translateText("churchtools.error") }
        } finally {
            connecting = false
        }
    }

    /**
     * Stores the token in the main process (encrypted when available) and removes
     * the plaintext copy from the renderer stores.
     */
    async function persistCredentials(url: string, token: string, allowPlaintext = false): Promise<boolean> {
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

        contentProviderData.update((data) => {
            if (!data.churchtools) data.churchtools = {}
            data.churchtools.baseUrl = url
            delete data.churchtools.pat
            return data
        })
        pat = ""
        hasStoredPat = true
        saved.set(false)
        return true
    }

    /**
     * Checks the permissions of the configured ChurchTools credentials
     * and reports any missing permissions required for importing.
     */
    async function checkPermissions(): Promise<void> {
        if (permissionChecking) return
        const baseUrlToUse = baseUrl || currentConfig.baseUrl
        if (!baseUrlToUse) {
            permissionResult = { success: false, missing: [], message: translateText("churchtools.enter_base_url") }
            return
        }

        permissionChecking = true
        permissionResult = null

        try {
            const payload = { baseUrl: baseUrlToUse, pat: pat || "" }

            const result = await requestMain(Main.CHURCHTOOLS_CHECK_PERMISSIONS, payload)
            permissionResult = result ? { ...result, message: translateChurchToolsMessage(result.message || "", result.errorCode) } : { success: false, missing: [], message: translateText("churchtools.no_response") }
        } catch (error) {
            permissionResult = { success: false, missing: [], message: translateChurchToolsErrorDetail(error) || translateText("churchtools.error") }
        } finally {
            permissionChecking = false
        }
    }

    function permissionMissingLabel(key: string): string {
        const map: Record<string, string> = {
            "churchservice.view": "churchtools.perm_churchservice_view",
            "churchservice.view events": "churchtools.perm_events",
            "churchservice.view agenda": "churchtools.perm_agenda",
            "churchservice.view songcategory": "churchtools.perm_songs",
            "churchservice.view servicegroup": "churchtools.perm_servicegroup",
            "churchcal.view": "churchtools.perm_churchcal_view",
            "churchdb.view": "churchtools.perm_churchdb_view"
        }
        return translateText(map[key] || key)
    }
    async function disconnectChurchTools(): Promise<void> {
        const result = await requestMain(Main.PROVIDER_DISCONNECT, { providerId: "churchtools" })
        if (!result?.success) return
        // Also remove the encrypted token from disk - otherwise it is reused later.
        await requestMain(Main.CHURCHTOOLS_SAVE_CREDENTIALS, { clear: true }).catch(() => null)

        // Preserve the user's non-credential settings (replacements, import options,
        // folders, ...) when disconnecting. Only the auth-related fields are cleared.
        contentProviderData.update((data) => {
            if (!data.churchtools) return data
            const preserved = { ...data.churchtools }
            delete preserved.pat
            delete preserved.baseUrl
            preserved.connected = false
            data.churchtools = preserved
            return data
        })
        saved.set(false)
        providerConnections.update((c) => {
            c.churchtools = false
            return c
        })
        removeChurchToolsEvents()
        activePopup.set(null)
    }

    /**
     * Triggers manual sync with ChurchTools
     */
    function syncChurchTools(): void {
        contentProviderSync()
        activeShow.set(null)
        activePage.set("show")
    }

    /**
     * Syncs ChurchTools upcoming events to the FreeShow calendar
     */
    let syncingCalendar = false
    async function syncCalendar(): Promise<void> {
        if (syncingCalendar) return
        syncingCalendar = true
        try {
            const result = await syncChurchToolsToCalendar()
            if (result.status === "success") {
                newToast(result.count > 0 ? translateText("churchtools.sync_calendar_success", null, [String(result.count)]) : translateText("churchtools.sync_calendar_empty"))
            } else {
                newToast(translateText("churchtools.sync_calendar_failed"))
            }
        } finally {
            syncingCalendar = false
        }
    }

    // ========================================================================
    // Computed Options
    // ========================================================================

    /** Dropdown options for project template selection */
    $: projectTemplateOptions = [
        { value: "", label: translateText("main.none") },
        ...sortByName(keysToID($projectTemplates)).map(({ id, name }) => ({
            value: id,
            label: name
        }))
    ]

    /** Dropdown options for song origin preference */
    $: providerOriginOptions = [
        { value: "", label: translateText("churchtools.ask_when_existing") },
        { value: "local", label: translateText("churchtools.always_local") },
        { value: "online", label: translateText("churchtools.always_online") }
    ]

    /** Whether we're currently connected */
    $: isConnected = $providerConnections.churchtools

    /** Host shown in the connected status badge */
    $: connectedHost = getHost(currentConfig.baseUrl)

    function getHost(url?: string): string {
        if (!url) return "ChurchTools"
        try {
            return new URL(url).host
        } catch {
            return url
        }
    }

    /** Current config from store */
    $: currentConfig = $contentProviderData.churchtools || ({} as ChurchToolsConfig)

    /** Whether form has required fields filled */
    $: canTestConnection = !!baseUrl && (!!pat || hasStoredPat)
    $: canConnect = !!baseUrl && (!!pat || hasStoredPat)
</script>

{#if !isConnected}
    <!-- ChurchTools not connected - show configuration form -->
    <div class="settings-section">
        <div class="provider-header">
            <Title label="settings.churchtools" icon="church" />
            <span class="status-badge disconnected"><Icon id="warning" size={0.7} /> {translateText("churchtools.connection_not_configured")}</span>
        </div>
        <p class="section-description">{translateText("settings.churchtools_info")}</p>

        <!-- Required connection details -->
        <div class="connection-panel">
            <div class="connection-form">
                <InputRow>
                    <MaterialTextInput
                        label="settings.base_url"
                        placeholder="https://your-church.churchtools.de"
                        value={baseUrl}
                        on:input={(e) => (baseUrl = e.detail || "")}
                        on:change={(e) => {
                            const result = normalizeChurchToolsUrl(e.detail || "")
                            if (result.ok) {
                                baseUrl = result.url
                                if (currentConfig.baseUrl !== result.url) updateConfig("baseUrl", result.url)
                            } else {
                                baseUrl = e.detail || ""
                            }
                        }}
                    />
                </InputRow>
                {#if urlPreview.ok}
                    <p class="churchtools-url-preview">{translateText("churchtools.will_connect_to")} {urlPreview.url}</p>
                    {#if urlPreview.assumedScheme}<p class="churchtools-url-note">{translateText("churchtools.assumed_https")}</p>{/if}
                    {#each urlPreview.warnings.filter((warning) => warning.startsWith("removed_suffix:")) as warning}
                        <p class="churchtools-url-note">{translateText("churchtools.removed_suffix")} {warning.slice("removed_suffix:".length)}</p>
                    {/each}
                    {#if urlPreview.warnings.includes("http_public_host")}<p class="churchtools-url-warning">{translateText("churchtools.http_warning")}</p>{/if}
                    {#if suggestedChurchToolsUrl}
                        <div class="churchtools-url-suggestion">
                            <span>{translateText("churchtools.possible_typo")}</span>
                            <MaterialButton
                                variant="outlined"
                                size="small"
                                on:click={() => {
                                    baseUrl = suggestedChurchToolsUrl
                                    updateConfig("baseUrl", suggestedChurchToolsUrl)
                                }}>{suggestedChurchToolsUrl}</MaterialButton
                            >
                        </div>
                    {/if}
                {:else if baseUrl}
                    <p class="churchtools-url-warning">{translateText(urlPreview.error === "credentials_in_url" ? "churchtools.credentials_in_url" : urlPreview.error === "insecure_http" ? "churchtools.https_required" : "churchtools.url_invalid")}</p>
                {/if}

                <InputRow>
                    <MaterialTextInput
                        label="settings.personal_access_token"
                        type="password"
                        placeholder={translateText("churchtools.token_placeholder")}
                        value={pat}
                        on:input={(e) => (pat = e.detail || "")}
                        on:change={(e) => {
                            pat = normalizeChurchToolsToken(e.detail || "")
                        }}
                    />
                </InputRow>
                {#if !encryptionAvailable}
                    <Tip type="warning" value={translateText("churchtools.encryption_unavailable")} />
                {/if}
            </div>

            <!-- Connection actions -->
            <div class="button-group">
                <div class="connection-cta">
                    <MaterialButton variant="contained" on:click={connectChurchTools} icon={connecting ? "refresh" : "login"} disabled={connecting || !canConnect}>
                        <T id={connecting ? "churchtools.testing_connection" : "churchtools.connect_cta"} />
                    </MaterialButton>
                    <MaterialButton variant="outlined" on:click={testConnection} disabled={testing || !canTestConnection}>
                        <Icon id={testing ? "refresh" : "test"} class={testing ? "spin" : ""} />
                        {#if testing}
                            <T id="churchtools.testing_connection" />
                        {:else}
                            <T id="settings.test_connection" />
                        {/if}
                    </MaterialButton>
                </div>
                <p class="cta-hint">{translateText("churchtools.connect_cta_hint")}</p>

                {#if testResult}
                    <Tip type={testResult.success ? "tip" : "warning"} value={testResult.message} />
                    {#if retryHttpAvailable}
                        <MaterialButton variant="outlined" on:click={retryChurchToolsHttp}>{translateText("churchtools.retry_http")}</MaterialButton>
                    {/if}
                    {#if pendingPlaintextSave}
                        <MaterialButton variant="outlined" on:click={() => persistCredentials(urlPreview.ok ? urlPreview.url : baseUrl, pat, true)}>
                            {translateText("churchtools.save_unencrypted")}
                        </MaterialButton>
                    {/if}
                {/if}
            </div>
        </div>

        <!-- Setup Guide (Collapsible) -->
        <Collapsible label={translateText("settings.churchtools_setup_guide")} icon="help" bind:open={showSetupGuide}>
            <ChurchToolsPatHelp baseUrl={baseUrl || currentConfig.baseUrl || ""} />
        </Collapsible>

        <Collapsible title={translateText("churchtools.permission_check")} subtitle={translateText("churchtools.permission_check_desc")} icon="check" defaultOpen={false}>
            <InputRow>
                <MaterialButton on:click={checkPermissions} variant="outlined" disabled={permissionChecking || !canTestConnection}>
                    <Icon id={permissionChecking ? "refresh" : "check"} class={permissionChecking ? "spin" : ""} />
                    <T id="churchtools.permission_check" />
                </MaterialButton>
            </InputRow>
            {#if permissionResult}
                <Tip type={permissionResult.success ? "tip" : "warning"} value={permissionResult.message || ""} />
                {#if permissionResult.missing.length}
                    <div class="permission-missing">
                        <p>{translateText("churchtools.permission_missing")}</p>
                        <ul>
                            {#each permissionResult.missing as missingPermission}
                                <li>{permissionMissingLabel(missingPermission)}</li>
                            {/each}
                        </ul>
                    </div>
                {/if}
            {/if}
        </Collapsible>

        <Tip type="info" value={translateText("churchtools.pat_info")} />

        <!-- Help Links -->
        <div class="helper-actions">
            <MaterialButton variant="outlined" icon="launch" on:click={() => sendMain(Main.URL, "https://api.churchtools.de/")}>
                <T id="churchtools.api_docs" />
            </MaterialButton>
        </div>

        <Tip type="info" value={translateText("churchtools.pat_hint")} />

        <HRule />

        <!-- Advanced Settings (Disconnected) -->
        <Collapsible title={translateText("settings.churchtools_advanced")} icon="settings" defaultOpen={false}>
            <div class="inline-field">
                <MaterialTextInput
                    label="settings.name_replacements"
                    placeholder={placeholderText}
                    value={JSON.stringify(currentConfig.replacements || {}, null, 2)}
                    on:change={(e) => {
                        try {
                            const replacements = JSON.parse(e.detail)
                            updateConfig("replacements", replacements)
                        } catch {
                            // Invalid JSON, ignore
                        }
                    }}
                    multiline
                    rows={3}
                />
                <span class="info-icon" data-title={translateText("churchtools.name_replacements_desc")}><Icon id="info" size={0.85} /></span>
            </div>

            <div class="setting-option">
                <MaterialToggleSwitch label="settings.auto_import" checked={currentConfig.autoImport !== false} on:change={(e) => updateConfig("autoImport", e.detail)} />
                <p class="option-description">{translateText("settings.churchtools_auto_import_tip")}</p>
            </div>

            <InputRow>
                <MaterialFolderPicker label="settings.local_songs_folder" value={currentConfig.localSongsFolder || ""} on:change={(e) => updateConfig("localSongsFolder", e.detail)} allowEmpty={true} />
            </InputRow>
        </Collapsible>
    </div>
{:else}
    <!-- ChurchTools connected - show management interface -->
    <div class="settings-section">
        <div class="provider-header">
            <Title label="settings.churchtools" icon="church" />
            <span class="status-badge connected" data-title={currentConfig.baseUrl || ""}>
                <Icon id="check" size={0.7} />
                {translateText("settings.connected_to", null, [connectedHost])}
            </span>
        </div>

        <div class="action-grid">
            <MaterialButton variant="contained" icon="cloud_sync" on:click={syncChurchTools}>
                <T id="cloud.sync" />
            </MaterialButton>
            <MaterialButton variant="outlined" on:click={syncCalendar} disabled={syncingCalendar} title={translateText("churchtools.sync_calendar")}>
                <Icon id={syncingCalendar ? "refresh" : "calendar"} class={syncingCalendar ? "spin" : ""} />
                {translateText("churchtools.sync_calendar")}
            </MaterialButton>
            <MaterialButton variant="outlined" on:click={() => sendMain(Main.URL, "https://churchtools.de")} title={translateText("churchtools.open_website")}>
                <Icon id="launch" />
                {translateText("churchtools.open_website")}
            </MaterialButton>
        </div>

        <div class="setting-card">
            <div class="setting-card-text">
                <span class="setting-card-label">
                    {translateText("settings.auto_sync_startup")}
                    <span class="info-icon" data-title={translateText("churchtools.auto_sync_startup_desc")}><Icon id="info" size={0.8} /></span>
                </span>
                <p class="setting-card-desc">{translateText("churchtools.auto_sync_startup_desc")}</p>
            </div>
            <MaterialToggleSwitch label="" title="settings.auto_sync_startup" checked={currentConfig.autoSync !== false} on:change={(e) => updateConfig("autoSync", e.detail)} />
        </div>

        <Collapsible title={translateText("churchtools.permission_check")} subtitle={translateText("churchtools.permission_check_desc")} icon="check" defaultOpen={false}>
            <InputRow>
                <MaterialButton on:click={checkPermissions} variant="outlined" disabled={permissionChecking}>
                    <Icon id={permissionChecking ? "refresh" : "check"} class={permissionChecking ? "spin" : ""} />
                    <T id="churchtools.permission_check" />
                </MaterialButton>
            </InputRow>
            {#if permissionResult}
                <Tip type={permissionResult.success ? "tip" : "warning"} value={permissionResult.message || ""} />
                {#if permissionResult.missing.length}
                    <div class="permission-missing">
                        <p>{translateText("churchtools.permission_missing")}</p>
                        <ul>
                            {#each permissionResult.missing as missingPermission}
                                <li>{permissionMissingLabel(missingPermission)}</li>
                            {/each}
                        </ul>
                    </div>
                {/if}
            {/if}
        </Collapsible>

        <!-- Attachment Options -->
        <Collapsible title={translateText("settings.churchtools_attachment_options")} icon="files" defaultOpen={false}>
            {#each [{ key: "importAttachments", label: "settings.import_attachments", description: "churchtools.import_attachments_desc" }, { key: "convertPptxToSlides", label: "settings.convert_pptx_to_slides", description: "churchtools.convert_pptx_desc" }, { key: "convertPdfToSlides", label: "settings.convert_pdf_to_slides", description: "churchtools.convert_pdf_desc" }, { key: "importImagesAsSlides", label: "settings.import_images_as_slides", description: "churchtools.import_images_desc" }] as opt}
                <div class="setting-option">
                    <MaterialToggleSwitch
                        style="width: 100%;"
                        label={opt.label}
                        title={opt.description}
                        checked={currentConfig.attachmentOptions?.[opt.key] !== false}
                        on:change={(e) =>
                            updateConfig("attachmentOptions", {
                                ...(currentConfig.attachmentOptions || {}),
                                [opt.key]: e.detail
                            })}
                    />
                    <p class="option-description">{translateText(opt.description)}</p>
                </div>
            {/each}

            <div class="inline-field">
                <MaterialTextInput
                    label="settings.max_attachment_size_mb"
                    placeholder={String(CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB)}
                    value={currentConfig.attachmentOptions?.maxAttachmentSizeMB || CHURCHTOOLS_DEFAULT_MAX_ATTACHMENT_SIZE_MB}
                    on:change={(e) =>
                        updateConfig("attachmentOptions", {
                            ...(currentConfig.attachmentOptions || {}),
                            maxAttachmentSizeMB: normalizeChurchToolsMaxAttachmentSizeMB(e.detail)
                        })}
                />
                <span class="info-icon" data-title={translateText("churchtools.max_attachment_size_desc")}><Icon id="info" size={0.85} /></span>
            </div>
        </Collapsible>

        <!-- Error Log Viewer -->
        <Collapsible title={translateText("settings.churchtools_error_log")} subtitle={errorLog.length ? String(errorLog.length) : translateText("settings.no_errors_logged")} icon="warning" defaultOpen={false}>
            <div class="error-log-toolbar">
                <MaterialButton variant="outlined" small icon="refresh" on:click={loadErrorLog}>
                    <T id="actions.refresh" />
                </MaterialButton>
                <MaterialButton variant="outlined" small icon="copy" disabled={!errorLog.length} on:click={() => copyToClipboard(JSON.stringify(errorLog, null, 2))}>
                    <T id="actions.copy" />
                </MaterialButton>
                <MaterialButton variant="outlined" small icon="delete" disabled={!errorLog.length} on:click={clearErrorLog}>
                    <T id="actions.clear" />
                </MaterialButton>
            </div>

            {#if errorLog.length === 0}
                <p class="no-errors">{translateText("settings.no_errors_logged")}</p>
            {:else}
                <div class="error-log-list">
                    {#each errorLog as log}
                        <div class="error-log-entry">
                            <div class="error-header">
                                <Icon id="warning" size={0.75} />
                                <span class="error-time">{new Date(log.time).toLocaleString()}</span>
                                <span class="error-type">{log.type || "Error"}</span>
                                {#if log.source}<span class="error-source">{log.source}</span>{/if}
                                <span class="error-spacer" />
                                <button class="icon-action" type="button" data-title={translateText("actions.copy")} on:click={() => copyToClipboard(JSON.stringify(log, null, 2))}>
                                    <Icon id="copy" size={0.8} />
                                </button>
                            </div>
                            <pre class="error-message">{log.message}</pre>
                            {#if log.stack}
                                <details class="error-stack">
                                    <summary>{translateText("settings.show_stack_trace")}</summary>
                                    <pre>{log.stack}</pre>
                                </details>
                            {/if}
                        </div>
                    {/each}
                </div>
            {/if}
        </Collapsible>

        <HRule />

        <!-- Advanced Settings (Connected) -->
        <Collapsible title={translateText("settings.churchtools_advanced")} icon="settings" defaultOpen={false}>
            <div class="inline-field">
                <MaterialTextInput
                    label="settings.name_replacements"
                    placeholder={placeholderText}
                    value={JSON.stringify(currentConfig.replacements || {}, null, 2)}
                    on:change={(e) => {
                        try {
                            const replacements = JSON.parse(e.detail)
                            updateConfig("replacements", replacements)
                        } catch {
                            // Invalid JSON, ignore
                        }
                    }}
                    multiline
                    rows={3}
                />
                <span class="info-icon" data-title={translateText("churchtools.name_replacements_desc")}><Icon id="info" size={0.85} /></span>
            </div>

            <InputRow>
                <MaterialDropdown label="settings.song_origin" options={providerOriginOptions} value={currentConfig.songOrigin || ""} on:change={(e) => updateConfig("songOrigin", e.detail)} />
            </InputRow>

            {#if Object.keys($projectTemplates).length}
                <InputRow>
                    <MaterialDropdown label="actions.project_template" options={projectTemplateOptions} value={currentConfig.projectTemplate || ""} on:change={(e) => updateConfig("projectTemplate", e.detail)} />
                </InputRow>
            {/if}
        </Collapsible>

        <!-- Destructive action, kept away from the everyday sync buttons -->
        <div class="danger-zone">
            <div class="danger-text">
                <span class="danger-title">{translateText("churchtools.disconnect_title")}</span>
                <p>{translateText("churchtools.disconnect_desc")}</p>
            </div>
            <MaterialButton variant="outlined" icon="logout" style="color: var(--error); border-color: var(--error);" on:click={disconnectChurchTools}>
                <T id="settings.disconnect_from" replace={["ChurchTools"]} />
            </MaterialButton>
        </div>
    </div>
{/if}

<style>
    /* ========================================================================
       Layout
       ======================================================================== */
    .settings-section {
        display: flex;
        flex-direction: column;
        gap: 16px;
    }

    .provider-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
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
        max-width: 100%;
        min-width: 0;
    }

    .status-badge.connected {
        background: var(--success-lightest);
        color: var(--success);
    }

    .status-badge.disconnected {
        background: var(--primary-lightest);
        color: var(--secondary-text);
    }

    .section-description {
        margin: -8px 0 4px;
        font-size: 0.88em;
        line-height: 1.45;
        color: var(--secondary-text);
    }

    .connection-panel {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding-bottom: 14px;
        border-bottom: 1px solid var(--primary-lighter);
    }

    :global(.settings-section .collapsible) {
        width: 100%;
    }

    :global(.settings-section .collapsible-content) {
        padding-top: 8px;
    }

    .setting-option {
        display: flex;
        flex-direction: column;
        width: 100%;
        padding: 4px 8px 8px;
        border-radius: 8px;
        transition: background 0.15s ease;
    }

    .setting-option:hover {
        background: var(--hover);
    }

    .option-description {
        position: static;
        margin: 0;
        padding: 0.4rem 0.75rem 0.5rem;
        font-size: 0.8em;
        line-height: 1.4;
        color: var(--secondary-text);
    }

    .churchtools-url-preview {
        margin: 0 0 6px;
        color: var(--secondary-text);
        font-size: 0.82em;
        line-height: 1.35;
        overflow-wrap: anywhere;
    }

    .churchtools-url-note,
    .churchtools-url-warning {
        margin: 0 0 6px;
        font-size: 0.8em;
        line-height: 1.35;
        color: var(--secondary-text);
    }
    .churchtools-url-warning {
        color: var(--warning);
    }
    .churchtools-url-suggestion {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin: -4px 0 6px;
        font-size: 0.82em;
    }

    .connection-form {
        display: flex;
        flex-direction: column;
        gap: 12px;
    }

    .button-group {
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .connection-cta {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
        gap: 8px;
    }

    .connection-cta :global(button),
    .action-grid :global(button),
    .helper-actions :global(button) {
        width: 100%;
        min-width: 0;
        white-space: normal;
        line-height: 1.3;
        text-align: center;
    }

    .cta-hint {
        margin: -2px 0 0;
        font-size: 0.8em;
        line-height: 1.4;
        color: var(--secondary-text);
    }

    /* Everyday actions in a responsive grid so labels never overlap */
    .action-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
        gap: 8px;
    }

    .helper-actions {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: 8px;
    }

    .setting-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 12px 16px;
        border: 1px solid var(--border);
        border-radius: 8px;
        background: var(--primary);
        transition: background 0.15s ease;
    }

    .setting-card:hover {
        background: var(--hover);
    }

    .setting-card-text {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .setting-card-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 0.92em;
        font-weight: 500;
    }

    .setting-card-desc {
        margin: 0;
        font-size: 0.8em;
        line-height: 1.4;
        color: var(--secondary-text);
    }

    .inline-field {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
    }

    .inline-field > :global(*:first-child) {
        flex: 1;
        min-width: 0;
    }

    .info-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        opacity: 0.55;
        cursor: help;
        transition: opacity 0.15s ease;
    }

    .info-icon:hover {
        opacity: 1;
    }

    /* Destructive action kept apart from the everyday buttons */
    .danger-zone {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 12px;
        margin-top: 8px;
        padding: 12px 16px;
        border: 1px solid rgba(255, 0, 0, 0.3);
        border-radius: 8px;
        background: rgba(255, 0, 0, 0.05);
    }

    .danger-text {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
    }

    .danger-title {
        font-size: 0.92em;
        font-weight: 600;
        color: var(--error);
    }

    .danger-text p {
        margin: 0;
        font-size: 0.8em;
        line-height: 1.4;
        color: var(--secondary-text);
    }

    /* ========================================================================
       Error Log Viewer
       ======================================================================== */
    .error-log-toolbar {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 10px;
    }

    .no-errors {
        text-align: center;
        opacity: 0.6;
        padding: 16px;
        margin: 0;
        font-size: 0.85em;
    }

    .error-log-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
        max-height: 360px;
        overflow: auto;
    }

    .error-log-entry {
        background: var(--primary-darkest);
        border: 1px solid var(--primary-lighter);
        border-radius: 6px;
        padding: 8px 10px;
        font-family: monospace;
    }

    .error-header {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        font-size: 0.75em;
        opacity: 0.75;
    }

    .error-time {
        white-space: nowrap;
    }

    .error-type {
        font-weight: 600;
        color: var(--error);
        text-transform: capitalize;
    }

    .error-source {
        opacity: 0.8;
        overflow-wrap: anywhere;
    }

    .error-spacer {
        flex: 1;
    }

    .icon-action {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 4px;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--text);
        cursor: pointer;
        opacity: 0.6;
        transition:
            opacity 0.15s ease,
            background 0.15s ease;
    }

    .icon-action:hover {
        opacity: 1;
        background: var(--hover);
    }

    .error-message {
        margin: 6px 0 0;
        font-family: monospace;
        font-size: 0.78em;
        line-height: 1.4;
        white-space: pre-wrap;
        word-break: break-word;
    }

    .error-stack summary {
        cursor: pointer;
        font-size: 0.75em;
        color: var(--secondary);
        margin: 6px 0;
    }

    .error-stack pre {
        background: var(--primary);
        border-radius: 4px;
        padding: 8px;
        font-size: 0.7em;
        overflow: auto;
        max-height: 200px;
        margin: 0;
    }

    /* ========================================================================
       Toggle Switch Rows
       ======================================================================== */
    .permission-missing {
        background: var(--primary-lightest);
        border: 1px solid var(--primary-lighter);
        border-radius: 8px;
        padding: 12px 16px;
        font-size: 0.9em;
    }

    .permission-missing p {
        margin: 0 0 8px;
        font-weight: 600;
    }

    .permission-missing ul {
        margin: 0;
        padding-left: 20px;
    }

    .permission-missing li {
        margin-bottom: 4px;
    }
</style>
