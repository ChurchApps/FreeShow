import { get } from "svelte/store"
import type { ContentProviderId } from "../../electron/contentProviders/base/types"
import { OUTPUT, STARTUP } from "../../types/Channels"
import { Main } from "../../types/IPC/Main"
import { checkStartupActions } from "../components/actions/actions"
import { syncIcsCalendars } from "../components/drawer/calendar/calendars"
import { getTimeFromInterval } from "../components/helpers/time"
import { requestMain, requestMainMultiple, sendMain, sendMainMultiple } from "../IPC/main"
import { cameraManager } from "../media/cameraManager"
import { activePopup, activeProfile, alertMessage, cachePath, cloudSyncData, contentProviderData, currentWindow, dataPath, deviceId, driveKeys, isDev, isOptimizedMode, loaded, loadedState, os, outputs, profiles, providerConnections, shows, special, version, windowState } from "../stores"
import { startTracking } from "./analytics"
import { setupCloudSync } from "./cloudSync"
import { wait, waitForStore, waitUntilValueIsDefined } from "./common"
import { getDefaultElements } from "./createData"
import { setLanguage } from "./language"
import { storeSubscriber } from "./listeners"
import { autoOpenLastUsedProfile, openProfileByName } from "./profile"
import { receiveOUTPUTasOUTPUT, remoteListen, setupMainReceivers } from "./receivers"
import { renderSignatureHook } from "./renderSignature"
import { destroy, receive, send, setBeforeOutputSend } from "./request"
import { save, unsavedUpdater } from "./save"
import { initImeGuards } from "./shortcuts"
import { normalizeChurchToolsToken, normalizeChurchToolsUrl } from "../../shared/churchtoolsUrl"
import { queueChurchToolsSync } from "./churchtoolsSync"

let initialized = false
let startupProfile = ""

export async function startup() {
    if (!window.api) {
        // wait for window.api to be available (preload script might not be ready yet) - not likely
        await waitUntilValueIsDefined(() => window.api, 20, 5000)
        if (!window.api) return console.error("window.api is not available after waiting")
    }

    window.api.receive(
        STARTUP,
        (msg) => {
            if (initialized || msg.channel !== "TYPE") return
            initialized = true // only call this once per window
            destroy(STARTUP, "startup")

            const type = msg.data
            currentWindow.set(type)

            if (type) loaded.set(true)

            if (type === "pdf") return
            // a media window takes the same data as an output
            if (type === "output" || type === "media") {
                startupOutput()
                return
            }

            startupProfile = msg.autoProfile

            startupMain()
        },
        "startup"
    )

    window.api.send(STARTUP, { channel: "READY" })
}

async function startupMain() {
    setLanguage("", true)
    setupMainReceivers()
    initImeGuards()
    getMainData()
    getStoredData()

    await waitForStore(loaded, (v) => !!v, 8000)

    if (startupProfile) openProfileByName(startupProfile)
    else autoOpenLastUsedProfile()

    // before storeSubscriber, so the signatures see every message
    setBeforeOutputSend(renderSignatureHook)
    storeSubscriber()
    remoteListen()

    const hasProfiles = Object.keys(get(profiles)).filter((a) => a !== "admin").length > 0
    if (!hasProfiles || get(activeProfile) !== null) checkStartupActions()

    startTracking()
    contentProviderSync(true)

    // custom alert
    // if (Math.random() < 0.01) {
    //     alertMessage.set("")
    //     activePopup.set("alert")
    // }

    await wait(2000)

    autoBackup()
    await wait(3000)

    unsavedUpdater()
    windowFocusListener()
    cameraManager.initializeCameraWarming()
    syncIcsCalendars()

    // CHECK LISTENERS
    // console.log(window.api.getListeners())

    // RAM MONITOR (every 10 minutes)
    setTimeout(() => checkRamUsage(), 10000)
    setInterval(() => checkRamUsage(), 600000)
}

// window focus state
function windowFocusListener() {
    if (typeof window === "undefined") return

    const updateFocus = () => {
        if (document.hasFocus()) document.body.classList.remove("unfocused")
        else document.body.classList.add("unfocused")
    }

    window.addEventListener("focus", updateFocus)
    window.addEventListener("blur", updateFocus)
    updateFocus()
}

let performanceMode = false
async function checkRamUsage() {
    const ram = await requestMain(Main.CHECK_RAM_USAGE)
    performanceMode = ram?.performanceMode ?? performanceMode
    checkOptimizedMode()
}

export function checkOptimizedMode() {
    let shouldBeEnabled = get(special).optimizedMode
    if (performanceMode) shouldBeEnabled = true
    if (Object.values(get(outputs) || {}).some((o) => !!o?.rtmpData?.streaming || !!o?.webrtcData?.streaming)) shouldBeEnabled = true
    isOptimizedMode.set(shouldBeEnabled)
}

function autoBackup() {
    const interval = get(special).autoBackup || "weekly"
    if (interval === "never" || get(activePopup) === "initialize") return

    const now = Date.now()
    const lastBackup = get(special).autoBackupPrevious || 0
    const minTimeToBackup = getTimeFromInterval(interval)

    if (now - lastBackup > minTimeToBackup) {
        save(false, { backup: true, isAutoBackup: true })
    }
}

const lastProviderSyncs: Partial<Record<ContentProviderId, number>> = {}
export async function contentProviderSync(startup = false, remainingOnly = false) {
    const isCloudSyncEnabled = get(cloudSyncData).enabled && get(cloudSyncData).id

    if (isCloudSyncEnabled && !remainingOnly) {
        setupCloudSync(startup)
        return
    }

    // on startup, wait until data is loaded
    if (!Object.keys(get(shows)).length) {
        await waitForStore(loadedState, (s) => s.includes("synced_settings"), 8000) // same await in getStoredData
        await waitForStore(shows, (s) => Object.keys(s).length > 0, 2000)
    }

    const providers = [
        { providerId: "planningcenter" as ContentProviderId, scope: "services", data: { syncFolderIds: get(contentProviderData).planningcenter?.syncFolderIds || [], songOrigin: get(contentProviderData).planningcenter?.songOrigin || "" }, autoSync: get(contentProviderData).planningcenter?.autoSync !== false },
        { providerId: "churchApps" as ContentProviderId, scope: "plans", data: { shows: get(shows), categories: get(contentProviderData).churchApps?.syncCategories || [] } },
        { providerId: "amazinglife" as ContentProviderId, scope: "openid profile email" },
        { providerId: "onstage" as ContentProviderId, scope: "presenter", data: get(contentProviderData).onstage || {}, autoSync: get(contentProviderData).onstage?.autoSync !== false }
    ]

    // ChurchTools: auto-connect on startup if credentials are saved.
    // Local songs folder is only passed if autoImport is explicitly enabled.
    const ctConfig = get(contentProviderData).churchtools || {}
    const normalizedChurchToolsUrl = normalizeChurchToolsUrl(ctConfig.baseUrl || "")
    const normalizedChurchToolsPat = normalizeChurchToolsToken(ctConfig.pat || "")
    if (normalizedChurchToolsUrl.ok && ctConfig.baseUrl !== normalizedChurchToolsUrl.url) {
        contentProviderData.update((data) => {
            if (!data.churchtools) data.churchtools = {}
            data.churchtools.baseUrl = normalizedChurchToolsUrl.url
            return data
        })
    }
    if (normalizedChurchToolsUrl.ok) ctConfig.baseUrl = normalizedChurchToolsUrl.url
    // The token may only exist encrypted in the main process after a restart.
    const churchToolsStatus = ctConfig.baseUrl ? await requestMain(Main.CHURCHTOOLS_GET_STATUS).catch(() => null) : null
    const hasChurchToolsCredentials = !!(normalizedChurchToolsPat || churchToolsStatus?.hasStoredPat)
    if (churchToolsStatus?.hasStoredPat && ctConfig.pat) {
        // The main process already owns the token: drop the plaintext renderer copy.
        contentProviderData.update((data) => {
            if (data.churchtools) delete data.churchtools.pat
            return data
        })
        delete ctConfig.pat
    }
    const churchtoolsAutoSync = ctConfig.autoSync ?? ctConfig.autoImport !== false
    if (ctConfig.baseUrl && hasChurchToolsCredentials) {
        providers.push({
            providerId: "churchtools" as ContentProviderId,
            scope: "events",
            data: { config: { ...ctConfig, pat: normalizedChurchToolsPat || undefined }, syncFolderIds: [], localSongsFolder: ctConfig.autoImport ? ctConfig.localSongsFolder || "" : "", credentialsInMain: !normalizedChurchToolsPat },
            autoSync: churchtoolsAutoSync
        })
    }

    // ChurchTools: sync upcoming events to the official calendar on startup.
    // The sync is queued behind any provider load and skipped when a manual
    // calendar sync already ran recently, so the two can never run in parallel.
    if (ctConfig.baseUrl && hasChurchToolsCredentials && churchtoolsAutoSync) {
        setTimeout(() => {
            import("../components/drawer/calendar/churchtoolsCalendar")
                .then(({ syncChurchToolsToCalendar, getLastChurchToolsCalendarSyncAt }) => {
                    if (Date.now() - getLastChurchToolsCalendarSyncAt() < 10000) return
                    return syncChurchToolsToCalendar()
                })
                .catch((err) => console.warn("ChurchTools calendar sync failed:", err))
        }, 1000)
    }

    providers.forEach(({ providerId, scope, data, autoSync }) => {
        if (startup && autoSync === false) return

        // make sure the same provider does not run multiple times at once
        const now = Date.now()
        const lastSync = lastProviderSyncs[providerId] || 0
        if (now - lastSync < 5000) return
        lastProviderSyncs[providerId] = now

        const cloudOnly = providerId === "churchApps" && get(special).churchAppsCloudOnly
        const payload = { providerId, scope, data, cloudOnly }
        if (providerId === "churchtools") {
            // ChurchTools provider loads, calendar syncs and manual syncs share one
            // queue; waiting for the acknowledgement keeps them strictly sequential.
            // Generous timeout: a slow ChurchTools instance must not make the queue
            // hand over to the calendar sync while the provider is still connecting.
            void queueChurchToolsSync(() => requestMain(Main.PROVIDER_STARTUP_LOAD, payload, undefined, 120000)).catch((error) => console.warn("ChurchTools provider sync failed:", error))
            return
        }
        sendMain(Main.PROVIDER_STARTUP_LOAD, payload)
    })

    setTimeout(() => {
        if (get(cloudSyncData).id) return

        const hasDriveSync = typeof get(driveKeys) === "object" && Object.keys(get(driveKeys)).length
        if (!Object.keys(get(providerConnections)).length && !get(activePopup) && Math.random() < (hasDriveSync ? 0.2 : 0.001)) {
            alertMessage.set("You can now set up free cloud sync with ChurchApps! Go to Settings>Files to log in." + (hasDriveSync ? "<br>It's recommended to switch over from your current Google Sync!" : ""))
            activePopup.set("alert")
        }
    }, 2000)
}

function getMainData() {
    requestMainMultiple({
        [Main.VERSION]: (a) => (a ? version.set(a) : null),
        [Main.IS_DEV]: (a) => isDev.set(a || false),
        [Main.GET_OS]: (a) => (a ? os.set(a) : null),
        [Main.GET_CACHE_PATH]: (a) => cachePath.set(a || ""),
        [Main.DEVICE_ID]: (a) => deviceId.set(a || ""),
        [Main.MAXIMIZED]: (a) => windowState.set({ ...get(windowState), maximized: a ?? false }),
        [Main.DATA_PATH]: (a) => (a ? dataPath.set(a) : null),
        // get connected providers, even before the first sync of the session
        [Main.PROVIDER_CONNECTIONS]: (a) => {
            if (!a) return
            providerConnections.update((c) => {
                Object.keys(a).forEach((providerId) => {
                    // churchApps is handled separately, due to cloud sync
                    if (providerId === "churchApps") return

                    c[providerId as ContentProviderId] = true
                })
                return c
            })
        }
    })
}

async function getStoredData() {
    sendMainMultiple([Main.SYNCED_SETTINGS, Main.THEMES, Main.PROJECTS, Main.STAGE, Main.OVERLAYS, Main.TEMPLATES, Main.EVENTS])

    await waitForStore(loadedState, (s) => s.includes("synced_settings"), 8000)
    sendMain(Main.SETTINGS)

    // LOAD SHOWS FROM FOLDER
    sendMain(Main.SHOWS)

    getDefaultElements()

    // load these (larger cache) stores after the main window is already visible
    await waitForStore(loaded, (v) => !!v, 8000)
    sendMainMultiple([Main.MEDIA, Main.HISTORY, Main.CACHE, Main.USAGE, Main.DRIVE_API_KEY])
}

async function startupOutput() {
    setLanguage() // this is only needed for the context menu (and stage display)
    receive(OUTPUT, receiveOUTPUTasOUTPUT)

    // wait a bit on slow computers
    await wait(200)

    send(OUTPUT, ["REQUEST_DATA_MAIN"])
}
