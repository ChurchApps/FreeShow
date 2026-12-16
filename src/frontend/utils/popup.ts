import { onDestroy, type ComponentType } from "svelte"
import { get } from "svelte/store"
import type { Popups } from "../../types/Main"
import AiChat from "../ai/components/floating/AiChat.svelte"
import AiModelManager from "../ai/components/popups/AiModelManager.svelte"
import About from "../components/main/popups/About.svelte"
import Action from "../components/main/popups/Action.svelte"
import ActionHistory from "../components/main/popups/ActionHistory.svelte"
import ActiveLayers from "../components/main/popups/ActiveLayers.svelte"
import AddAudioEffect from "../components/main/popups/AddAudioEffect.svelte"
import Alert from "../components/main/popups/Alert.svelte"
import AspectRatio from "../components/main/popups/AspectRatio.svelte"
import AudioEffect from "../components/main/popups/AudioEffect.svelte"
import AudioStream from "../components/main/popups/AudioStream.svelte"
import CategoryAction from "../components/main/popups/CategoryAction.svelte"
import ChangeIcon from "../components/main/popups/ChangeIcon.svelte"
import ChangeOutputValues from "../components/main/popups/ChangeOutputValues.svelte"
import ChooseChord from "../components/main/popups/ChooseChord.svelte"
import ChooseMediaInput from "../components/main/popups/ChooseMediaInput.svelte"
import ChooseOutput from "../components/main/popups/ChooseOutput.svelte"
import ChooseScreen from "../components/main/popups/ChooseScreen.svelte"
import ChooseStyle from "../components/main/popups/ChooseStyle.svelte"
import ChurchAppsSyncCategories from "../components/main/popups/ChurchAppsSyncCategories.svelte"
import CleaningUtility from "../components/main/popups/CleaningUtility.svelte"
import CloudMethod from "../components/main/popups/CloudMethod.svelte"
import CloudS3 from "../components/main/popups/CloudS3.svelte"
import CloudSync from "../components/main/popups/CloudSync.svelte"
import CloudUpdate from "../components/main/popups/CloudUpdate.svelte"
import Color from "../components/main/popups/Color.svelte"
import ColorGradient from "../components/main/popups/ColorGradient.svelte"
import Conditions from "../components/main/popups/Conditions.svelte"
import Confirm from "../components/main/popups/Confirm.svelte"
import Connect from "../components/main/popups/Connect.svelte"
import CreateCollection from "../components/main/popups/CreateCollection.svelte"
import CreatePlayer from "../components/main/popups/CreatePlayer.svelte"
import CreateShow from "../components/main/popups/createShow/CreateShow.svelte"
import CustomAction from "../components/main/popups/CustomAction.svelte"
import CustomText from "../components/main/popups/CustomText.svelte"
import DeleteDuplicatedShows from "../components/main/popups/DeleteDuplicatedShows.svelte"
import DeleteShow from "../components/main/popups/DeleteShow.svelte"
import DisplayDuration from "../components/main/popups/DisplayDuration.svelte"
import DrawerSearchOptions from "../components/main/popups/DrawerSearchOptions.svelte"
import DynamicValues from "../components/main/popups/DynamicValues.svelte"
import EditChart from "../components/main/popups/EditChart.svelte"
import EditEvent from "../components/main/popups/EditEvent.svelte"
import EffectItems from "../components/main/popups/EffectItems.svelte"
import Emitters from "../components/main/popups/Emitters.svelte"
import Export from "../components/main/popups/export/Export.svelte"
import FindReplace from "../components/main/popups/FindReplace.svelte"
import History from "../components/main/popups/History.svelte"
import Import from "../components/main/popups/Import.svelte"
import ImportCalendar from "../components/main/popups/ImportCalendar.svelte"
import ImportScripture from "../components/main/popups/ImportScripture.svelte"
import Initialize from "../components/main/popups/Initialize.svelte"
import InteractionInput from "../components/main/popups/InteractionInput.svelte"
import Translate from "../components/main/popups/localization/Translate.svelte"
import ManageColors from "../components/main/popups/ManageColors.svelte"
import ManageDynamicValues from "../components/main/popups/ManageDynamicValues.svelte"
import ManageFonts from "../components/main/popups/ManageFonts.svelte"
import ManageGroups from "../components/main/popups/ManageGroups.svelte"
import ManageIcons from "../components/main/popups/ManageIcons.svelte"
import ManageMetadata from "../components/main/popups/ManageMetadata.svelte"
import ManageTags from "../components/main/popups/ManageTags.svelte"
import MaxLines from "../components/main/popups/MaxLines.svelte"
import MediaFit from "../components/main/popups/MediaFit.svelte"
import MetadataDisplay from "../components/main/popups/MetadataDisplay.svelte"
import NewUpdate from "../components/main/popups/NewUpdate.svelte"
import NextTimer from "../components/main/popups/NextTimer.svelte"
import NodeOptions from "../components/main/popups/NodeOptions.svelte"
import NowPlaying from "../components/main/popups/NowPlaying.svelte"
import OutputSelector from "../components/main/popups/OutputSelector.svelte"
import OutputSetup from "../components/main/popups/OutputSetup.svelte"
import PcoServicePicker from "../components/main/popups/PcoServicePicker.svelte"
import ChurchToolsConnect from "../components/main/popups/ChurchToolsConnect.svelte"
import ChurchToolsImportPreview from "../components/main/popups/ChurchToolsImportPreview.svelte"
import ChurchToolsImportResult from "../components/main/popups/ChurchToolsImportResult.svelte"
import ChurchToolsConfig from "../components/main/popups/ChurchToolsConfig.svelte"
import RegexManager from "../components/main/popups/RegexManager.svelte"
import Rename from "../components/main/popups/Rename.svelte"
import ResetAll from "../components/main/popups/ResetAll.svelte"
import Restore from "../components/main/popups/Restore.svelte"
import SelectOverlay from "../components/main/popups/SelectOverlay.svelte"
import SelectShow from "../components/main/popups/SelectShow.svelte"
import SelectStageLayout from "../components/main/popups/SelectStageLayout.svelte"
import SelectStyle from "../components/main/popups/SelectStyle.svelte"
import SelectTemplate from "../components/main/popups/SelectTemplate.svelte"
import SetTime from "../components/main/popups/SetTime.svelte"
import Shortcuts from "../components/main/popups/Shortcuts.svelte"
import SlideMidi from "../components/main/popups/SlideMidi.svelte"
import SlideShortcut from "../components/main/popups/SlideShortcut.svelte"
import SyncFolders from "../components/main/popups/SyncFolders.svelte"
import TemplateInfo from "../components/main/popups/TemplateInfo.svelte"
import TemplateStyleOverrides from "../components/main/popups/TemplateStyleOverrides.svelte"
import Timecode from "../components/main/popups/Timecode.svelte"
import TimelineSettings from "../components/main/popups/TimelineSettings.svelte"
import Timer from "../components/main/popups/Timer.svelte"
import Transition from "../components/main/popups/Transition.svelte"
import Unsaved from "../components/main/popups/Unsaved.svelte"
import UpdateManager from "../components/main/popups/UpdateManager.svelte"
import PerformanceMonitor from "../components/settings/tabs/PerformanceMonitor.svelte"
import Variable from "../components/main/popups/Variable.svelte"
import { activePopup, popupData } from "../stores"

export const popups: { [key in Popups]: ComponentType } = {
    initialize: Initialize,
    confirm: Confirm,
    custom_text: CustomText,
    import: Import,
    export: Export,
    show: CreateShow,
    delete_show: DeleteShow,
    select_show: SelectShow,
    select_template: SelectTemplate,
    select_overlay: SelectOverlay,
    select_style: SelectStyle,
    select_stage_layout: SelectStageLayout,
    delete_duplicated_shows: DeleteDuplicatedShows,
    icon: ChangeIcon,
    manage_groups: ManageGroups,
    manage_fonts: ManageFonts,
    manage_icons: ManageIcons,
    manage_colors: ManageColors,
    manage_metadata: ManageMetadata,
    manage_dynamic_values: ManageDynamicValues,
    template_style_overrides: TemplateStyleOverrides,
    regex_manager: RegexManager,
    choose_chord: ChooseChord,
    choose_media_input: ChooseMediaInput,
    create_online: CreatePlayer,
    rename: Rename,
    color: Color,
    color_gradient: ColorGradient,
    find_replace: FindReplace,
    timer: Timer,
    variable: Variable,
    interaction_input: InteractionInput,
    audio_stream: AudioStream,
    audio_effect: AudioEffect,
    add_audio_effect: AddAudioEffect,
    now_playing: NowPlaying,
    aspect_ratio: AspectRatio,
    active_layers: ActiveLayers,
    max_lines: MaxLines,
    transition: Transition,
    media_fit: MediaFit,
    metadata_display: MetadataDisplay,
    import_scripture: ImportScripture,
    import_calendar: ImportCalendar,
    create_collection: CreateCollection,
    edit_event: EditEvent,
    edit_chart: EditChart,
    choose_screen: ChooseScreen,
    choose_output_input: ChooseOutput,
    choose_output_type: OutputSetup,
    choose_style: ChooseStyle,
    change_output_values: ChangeOutputValues,
    output_selector: OutputSelector,
    set_time: SetTime,
    assign_shortcut: SlideShortcut,
    dynamic_values: DynamicValues,
    conditions: Conditions,
    translate: Translate,
    next_timer: NextTimer,
    display_duration: DisplayDuration,
    manage_tags: ManageTags,
    about: About,
    update_manager: UpdateManager,
    performance: PerformanceMonitor,
    shortcuts: Shortcuts,
    unsaved: Unsaved,
    restore: Restore,
    reset_all: ResetAll,
    alert: Alert,
    new_update: NewUpdate,
    history: History,
    action_history: ActionHistory,
    manage_emitters: Emitters,
    action: Action,
    category_action: CategoryAction,
    custom_action: CustomAction,
    slide_midi: SlideMidi,
    connect: Connect,
    cloud_sync: CloudSync,
    cloud_update: CloudUpdate,
    cloud_method: CloudMethod,
    cloud_s3: CloudS3,
    sync_categories: ChurchAppsSyncCategories,
    effect_items: EffectItems,
    timeline: TimelineSettings,
    timecode: Timecode,
    drawer_search_options: DrawerSearchOptions,
    template_info: TemplateInfo,
    cleaning_utility: CleaningUtility,
    pco_picker: PcoServicePicker,
    sync_folders: SyncFolders,
    churchtools_import_preview: ChurchToolsImportPreview as ComponentType,
    churchtools_import_result: ChurchToolsImportResult as ComponentType,
    churchtools_connect: ChurchToolsConnect,
    churchtools_config: ChurchToolsConfig,
    node_options: NodeOptions,
    ai_model_manager: AiModelManager,
    ai_chat: AiChat
}

export function waitForPopupData(popupId: Popups): Promise<any> {
    const promise = new Promise((resolve) => {
        let unsubscribe = () => {}

        // check that popup is still active
        const interval = setInterval(() => {
            if (get(activePopup) !== popupId) finish(undefined)
        }, 300)

        unsubscribe = popupData.subscribe((a) => {
            if (!a || a.id !== popupId) return
            activePopup.set(null)
            finish(a.value)
        })

        function finish(value) {
            if (unsubscribe) unsubscribe()
            clearInterval(interval)
            setTimeout(() => {
                resolve(value)
            }, 50)
        }
    })

    popupData.set({ ...get(popupData), id: "", value: "" })
    activePopup.set(popupId)

    return promise
}

export async function confirmCustom(prompt: string) {
    popupData.set({ prompt })
    const data = await waitForPopupData("confirm")
    return !!data
}

export async function promptCustom(prompt: string, inputType: string = "text", message: string = "") {
    popupData.set({ prompt, inputType, message })
    const data = (await waitForPopupData("confirm")) || ""
    return data as string
}

// Enter to submit

let activeSubmit: (() => void) | null = null

export function registerPopupSubmit(submit: () => void) {
    activeSubmit = submit

    onDestroy(() => {
        if (activeSubmit === submit) activeSubmit = null
    })
}

export function triggerPopupSubmit(e?: KeyboardEvent): boolean {
    if (!activeSubmit) return false

    const target = e?.target as HTMLElement | null
    if (target?.closest("textarea, [contenteditable='true'], button, [role], .editItem")) return false

    activeSubmit()
    return true
}

export function clearPopupSubmit() {
    activeSubmit = null
}
