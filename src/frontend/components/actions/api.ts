import type { ChatPayload } from "../../../types/Chat"
import { Main } from "../../../types/IPC/Main"
import type { MidiValues, TransitionType } from "../../../types/Show"
import { clearAudio } from "../../audio/audioFading"
import { AudioMicrophone } from "../../audio/audioMicrophone"
import { AudioPlayer } from "../../audio/audioPlayer"
import { AudioPlaylist } from "../../audio/audioPlaylist"
import { markItemsAsPlayed } from "../../converters/project"
import { sendMain } from "../../IPC/main"
import { slideTimelineSpeedMultiplier } from "../../stores"
import { getChatMessages, receiveChatMessage } from "../chat/chat"
import { transposeText } from "../../utils/chordTranspose"
import { triggerFunction } from "../../utils/common"
import { obsSetScene, obsStartLivestream, obsStartRecording, obsStopLivestream, obsStopRecording } from "../../utils/obsTalk"
import { save } from "../../utils/save"
import { togglePlayingMedia } from "../../utils/shortcuts"
import { contentProviderSync } from "../../utils/startup"
import { updateTransition } from "../../utils/transitions"
import { startMetronome } from "../drawer/audio/metronome"
import { getInteraction, startInteraction, stopInteraction } from "../drawer/pages/interactions"
import { pauseAllTimers } from "../drawer/timers/timers"
import { getSlideThumbnail, getThumbnail } from "../helpers/media"
import { changeStageOutputLayout, setOutput, startCamera, startRtmpStreaming, startScene, startScreen, startStreaming, stopRtmpStreaming, stopStreaming, toggleOutputs } from "../helpers/output"
import { OutputHelper } from "../helpers/OutputHelper"
import { changeOutputStyle, playSlideTimers, randomSlide, replaceDynamicValues, selectProjectShow, sendMidi, startShow } from "../helpers/showActions"
import { startTimerById, startTimerByName, stopTimers } from "../helpers/timerTick"
import { clearAll, clearBackground, clearDrawing, clearOverlay, clearOverlays, clearScene, clearSlide, clearTimers, restoreOutput } from "../output/clear"
import { fadePause, skipNext, skipPrev, spotifyPause, spotifyPlay } from "../output/preview/SpotifyManager"
import { formatText } from "../show/formatTextEditor"
import { getPlainEditorText } from "../show/getTextEditor"
import { pauseTimeline, setTimelineTime, startTimeline, stopTimeline } from "../timeline/TimelinePlayback"
import { runActionByName, runActionId, toggleAction } from "./actions"
import { getActions, getCategories, getOutput, getOutputGroupName, getOutputSlideText, getPlayingAudioData, getPlayingAudioDuration, getPlayingAudioTime, getPlayingPlaylist, getPlayingVideoDuration, getPlayingVideoState, getPlayingVideoTime, getPlaylists, getProject, getProjects, getShow, getShowLayout, getShows, getSlide, getVariable, getVariables } from "./apiGet"
import {
    addGroup,
    addToProject,
    audioSeekTo,
    changeDrawZoom,
    changeShowLayout,
    changeVariable,
    createProject,
    createShow,
    deleteProject,
    deleteShow,
    disableSlide,
    editTimer,
    getClearedState,
    getMediaLoopState,
    getPDFThumbnails,
    getPlainText,
    getShowGroups,
    getTimersDetailed,
    gotoGroup,
    moveStageConnection,
    muteChannel,
    pauseAudio,
    pauseTimerById,
    pauseTimerByName,
    playAudio,
    playMedia,
    rearrangeGroups,
    removeProjectItem,
    renameProject,
    selectEffectById,
    selectOverlayById,
    selectOverlayByIndex,
    selectOverlayByName,
    selectProjectById,
    selectProjectByIndex,
    selectProjectByName,
    selectShowById,
    selectShowByName,
    selectSlideByIndex,
    selectSlideByName,
    setNextSlideTimer,
    setShowAPI,
    setTemplate,
    startPlaylistByName,
    startProjectItemByName,
    startScripture,
    stopAudio,
    stopTimerById,
    stopTimerByName,
    timerSeekAdd,
    timerSeekTo,
    toggleAudioRecording,
    toggleIcecast,
    toggleLock,
    toggleLogSongUsage,
    toggleMediaLoop,
    toggleMediaMute,
    toggleOutputRecording,
    toggleSttListening,
    updateVolumeValues,
    videoSeekTo
} from "./apiHelper"
import { oscToAPI } from "./apiOSC"
import { emitData } from "./emitters"
import { sendRestCommandSync } from "./rest"

/// STEPS TO CREATE A CUSTOM API ACTION ///

// 1. Create an ID like this: "next_slide" & put it in this file with a custom function
// 2. Assign an existing data type or create a new one if it's needed

// It can now be called with Companion/WebSocket/REST
// Follow the next steps to integrate it into "Actions" in the program as well

// 3. In actionData.ts add an entry with the action ID, "name", "icon" & "input"
// 4. Add a string entry in en.json>"actions">ID, and find a fitting icon in icons.ts
// 5. If it should be excluded from the default slide actions, add the ID in CreateAction.svelte
// 6. If a special custom "input" is needed, add it to CustomInput.svelte

// Now you're all set! :)

/// TYPES ///

interface API {
    action: string
    id?: number
    index?: number
    returnId?: string
}
type API_id = { id: string }
export type API_id_optional = { id?: string }
type API_index = { index: number }
type API_strval = { value: string }
type API_numval = { value: number }
export type API_volume = { volume?: number; channelId?: string; useDB?: boolean }
export type API_id_index = { id: string; index: number }
export type API_slide = { showId?: string | "active"; slideId?: string }
export type API_slide_index = { showId?: string; layoutId?: string; index: number }
export type API_disable_slide = {
    showId?: string
    layoutId?: string
    index: number
    value?: boolean // unset = toggle
}
export type API_id_value = { id: string; value: string }
export type API_rearrange = { showId: string; from: number; to: number }
export type API_group = { showId: string; groupId: string }
export type API_layout = { showId: string; layoutId: string }
export type API_slide_thumbnail = { showId?: string; layoutId?: string; index?: number }
export type API_seek = { id?: string; seconds: number }
export type API_media = { path: string; index?: number; data?: any }
export type API_scripture = { id?: string; reference: string; play?: boolean }
export type API_toggle = { id: string; value?: boolean }
export type API_toggle_specific = { value?: boolean }
export type API_toggle_id = { id?: string; value?: boolean }
export type API_stage_output_layout = { outputId?: string; stageLayoutId: string }
export type API_output_style = { outputId?: string; styleId?: string }
export type API_output_lock = { value?: boolean; outputId?: string }
export type API_camera = { name?: string; id: string; groupId?: string }
export type API_screen = { name?: string; id: string }
export type API_microphone = { name?: string; id: string }
export type API_dynamic_value = { value: string; ref?: any }
export type API_draw_zoom = { size?: number; x?: number; y?: number }
export type API_edit_timer = { id: string; key: string; value: any }
export type API_transition = {
    id?: "text" | "media" // default: "text"
    type?: TransitionType // default: "fade"
    duration?: number // default: 500
    easing?: string // default: "sine"
}
export type API_variable = {
    id?: string
    name?: string
    index?: number
    // no values will toggle on/off:
    key?: "text" | "number" | "random_number" | "text_set" | "value" | "enabled" | "step" | "name" | "type" | "increment" | "decrement" | "expression" | "randomize" | "reset" | "next" | "previous" // default: "enabled"
    value?: string | number | boolean
    variableAction?: "increment" | "decrement"

    text_set?: string
    text_set_number?: number
}

export interface API_midi extends MidiValues {
    type: "noteon" | "noteoff" | "control"
    defaultValues?: boolean // only used by actions
}
export type API_metronome = {
    metadataBPM?: boolean // only used by actions
    tempo?: number
    beats?: number
}
export type API_rest_command = {
    url: string
    method: string
    contentType: string
    payload: string
}
export type API_emitter = {
    emitter: string
    template?: string
    templateValues?: { name: string; value: string | { note?: number; velocity?: number; channel?: number } | { controller?: number; value?: number; channel?: number } }[]
    data?: string // custom (OSC) data
}

// ADD

export type API_add_to_project = { projectId: string; id: string; data?: any }

// CREATE

export type API_create_show = { text: string; name?: string; category?: string; overwrite?: boolean }
export type API_create_project = { name: string; id?: string }

// EDIT

export type API_rename = { id: string; name: string }

/// ACTIONS ///

// WIP use these for Stage/Remote..?
// BC = Integrated to Bitfocus Companion.
export const API_ACTIONS = {
    // PROJECT
    id_select_project: (data: API_id) => selectProjectById(data.id),
    index_select_project: (data: API_index) => selectProjectByIndex(data.index), // BC
    name_select_project: (data: API_strval) => selectProjectByName(data.value), // BC
    next_project_item: () => selectProjectShow("next"), // BC
    previous_project_item: () => selectProjectShow("previous"), // BC
    index_select_project_item: (data: API_index) => selectProjectShow(data.index), // BC
    name_start_project_item: (data: API_strval) => startProjectItemByName(data.value),
    mark_active_as_played: (data: API_toggle_specific) => markItemsAsPlayed("active", data.value),
    unmark_all_as_played: () => markItemsAsPlayed("all", false),

    // SHOWS
    id_select_show: (data: API_id) => selectShowById(data.id),
    name_select_show: (data: API_strval) => selectShowByName(data.value), // BC
    start_show: (data: API_id) => startShow(data.id),
    change_layout: (data: API_layout) => changeShowLayout(data),
    set_plain_text: (data: API_id_value) => formatText(data.value, data.id),
    set_show: (data: API_id_value) => setShowAPI(data.id, data.value),
    rearrange_groups: (data: API_rearrange) => rearrangeGroups(data),
    add_group: (data: API_group) => addGroup(data),
    set_template: (data: API_id) => setTemplate(data.id),
    set_next_slide_timer: (data: API_numval) => setNextSlideTimer(data.value),
    change_slide_timeline_speed: (data: API_numval) => slideTimelineSpeedMultiplier.set(data.value ?? 1),
    transpose_show_up: (data: API_id) => formatText(transposeText(getPlainEditorText(data.id), 1), data.id),
    transpose_show_down: (data: API_id) => formatText(transposeText(getPlainEditorText(data.id), -1), data.id),

    // PRESENTATION
    next_slide: (_data?: any, { source }: { source?: string } = {}) => OutputHelper.advanceOutputs("next", source), // BC
    previous_slide: (_data?: any, { source }: { source?: string } = {}) => OutputHelper.advanceOutputs("previous", source), // BC
    random_slide: () => randomSlide(),
    index_select_slide: (data: API_slide_index) => selectSlideByIndex(data), // BC
    name_select_slide: (data: API_strval) => selectSlideByName(data.value), // BC
    id_select_group: (data: API_id) => gotoGroup(data.id), // BC
    disable_slide: (data: API_disable_slide) => disableSlide(data),

    // CLEAR
    restore_output: () => restoreOutput(), // BC
    clear_all: () => clearAll(true), // BC
    clear_background: () => clearBackground(), // BC
    // put a live NDI/OMT source on an output's background
    show_live_source: (data: { id: string; type?: "ndi" | "omt"; outputId?: string }) => setOutput("background", { id: data.id, type: data.type || "omt" }, false, data.outputId || ""),
    clear_slide: () => clearSlide(), // BC
    clear_overlays: () => clearOverlays(), // BC
    clear_overlay: (data: API_id) => clearOverlay(data.id),
    clear_audio: () => clearAudio("", { clearPlaylist: true, commonClear: true }), // BC
    clear_next_timer: () => clearTimers(), // BC
    clear_scene: (data: API_id) => clearScene(data?.id),
    clear_drawing: () => clearDrawing(),

    // MEDIA (Backgrounds)
    start_camera: (data: API_camera) => startCamera(data),
    start_screen: (data: API_screen) => startScreen(data),
    play_media: (data: API_media) => playMedia(data),
    toggle_playing_media: () => togglePlayingMedia(null, false, true),
    toggle_media_loop: () => toggleMediaLoop(),
    toggle_media_mute: () => toggleMediaMute(),
    get_media_loop_state: () => getMediaLoopState(),
    video_seekto: (data: API_seek) => videoSeekTo(data), // BC
    // play / pause playing

    // OVERLAYS
    id_start_effect: (data: API_id) => selectEffectById(data.id),
    index_select_overlay: (data: API_index) => selectOverlayByIndex(data.index), // BC
    name_select_overlay: (data: API_strval) => selectOverlayByName(data.value), // BC
    id_select_overlay: (data: API_id) => selectOverlayById(data.id),

    // SCRIPTURE
    start_scripture: (data: API_scripture) => startScripture(data), // BC
    scripture_next: () => triggerFunction("scripture_next"), // BC
    scripture_previous: () => triggerFunction("scripture_previous"), // BC

    // OUTPUT
    start_scene: (data: API_id) => startScene(data.id),
    start_webrtc_stream: (data: API_id_optional) => startStreaming(data.id),
    stop_webrtc_stream: (data: API_id_optional) => stopStreaming(data.id),
    start_rtmp_stream: (data: API_id_optional) => startRtmpStreaming(data.id),
    stop_rtmp_stream: (data: API_id_optional) => stopRtmpStreaming(data.id),
    start_output_recording: (data: API_id_optional = {}) => toggleOutputRecording({ ...data, value: true }),
    stop_output_recording: (data: API_id_optional = {}) => toggleOutputRecording({ ...data, value: false }),
    lock_output: (data: API_output_lock) => toggleLock(data), // BC
    toggle_output_windows: (data: API_toggle_specific = {}) => toggleOutputs(null, { state: data.value }), // BC
    toggle_output: (data: API_toggle) => toggleOutputs([data.id], { state: data.value }),
    id_select_output_style: (data: API_id) => changeOutputStyle({ styleId: data.id }), // BC
    change_output_style: (data: API_output_style) => changeOutputStyle(data),
    change_stage_output_layout: (data: API_stage_output_layout) => changeStageOutputLayout(data),
    change_transition: (data: API_transition) => updateTransition(data), // BC

    // STAGE
    id_select_stage_layout: (data: API_id) => moveStageConnection(data.id), // BC

    // AUDIO
    play_audio: (data: API_media) => playAudio(data),
    pause_audio: (data: API_media) => pauseAudio(data),
    stop_audio: (data: API_media) => stopAudio(data),
    audio_seekto: (data: API_seek) => audioSeekTo(data), // BC
    change_volume: (data: API_volume) => updateVolumeValues(data), // BC
    mute: (data: API_toggle_id) => muteChannel(data),
    start_audio_stream: (data: API_id) => AudioPlayer.start(data.id, { name: "" }),
    toggle_audio_recording: (data: API_toggle_id = {}) => toggleAudioRecording(data),
    toggle_icecast: (data: API_toggle_specific = {}) => toggleIcecast(data),
    start_playlist: (data: API_id) => AudioPlaylist.start(data.id),
    name_start_playlist: (data: API_strval) => startPlaylistByName(data.value), // BC
    playlist_next: () => AudioPlaylist.next(), // BC
    start_metronome: (data: API_metronome) => startMetronome(data),
    start_audio_effect: (data: API_media) => playAudio(data),
    start_microphone: (data: API_microphone) => AudioMicrophone.start(data.id, { name: data.name || "" }),
    stop_microphone: (data: API_microphone) => AudioMicrophone.stop(data.id),

    // TIMERS
    // control timer time
    name_start_timer: (data: API_strval) => startTimerByName(data.value), // BC
    id_start_timer: (data: API_id) => startTimerById(data.id),
    start_slide_timers: (data: API_slide) => playSlideTimers(data),
    pause_timers: () => pauseAllTimers(), // BC
    stop_timers: () => stopTimers(), // BC
    timer_seekto: (data: API_seek) => timerSeekTo(data), // BC
    timer_seek_add: (data: API_seek) => timerSeekAdd(data),
    edit_timer: (data: API_edit_timer) => editTimer(data),
    id_pause_timer: (data: API_id) => pauseTimerById(data.id),
    name_pause_timer: (data: API_strval) => pauseTimerByName(data.value),
    id_stop_timer: (data: API_id) => stopTimerById(data.id),
    name_stop_timer: (data: API_strval) => stopTimerByName(data.value),

    // TIMELINE (SHOW)
    start_timeline: (data: API_id_optional = {}) => startTimeline("show", data.id),
    stop_timeline: (data: API_id_optional = {}) => stopTimeline("show", data.id),
    pause_timeline: (data: API_id_optional = {}) => pauseTimeline("show", data.id),
    set_timeline_time: (data: API_seek) => setTimelineTime("show", data.seconds * 1000, data.id),

    // FUNCTIONS
    change_variable: (data: API_variable) => changeVariable(data), // BC

    // DRAW
    change_draw_zoom: (data: API_draw_zoom) => changeDrawZoom(data),

    // CONNECTION
    sync_content_provider: () => contentProviderSync(),
    // sync_cloud_now

    // EMIT
    send_midi: (data: API_midi) => sendMidi(data), // DEPRECATED, use emit_action instead
    send_rest_command: (data: API_rest_command) => sendRestCommandSync(data), // DEPRECATED, use emit_action instead
    emit_action: (data: API_emitter) => emitData(data),

    // Interactions
    interaction_start: (data: API_id) => startInteraction(data.id),
    interaction_stop: (data: API_id) => stopInteraction(data.id),
    interaction_next: (data: API_id) => getInteraction(data.id)?.next(),
    interaction_previous: (data: API_id) => getInteraction(data.id)?.previous(),

    // OBS Studio
    obs_set_scene: (data: API_id) => obsSetScene(data.id),
    obs_start_livestream: () => obsStartLivestream(),
    obs_stop_livestream: () => obsStopLivestream(),
    obs_start_recording: () => obsStartRecording(),
    obs_stop_recording: () => obsStopRecording(),

    // Spotify
    spotify_play: () => spotifyPlay(),
    spotify_pause: () => spotifyPause(),
    spotify_fade_out: () => fadePause(),
    spotify_next: () => skipNext(),
    spotify_previous: () => skipPrev(),

    // Smart
    smart_toggle_stt: (data: API_toggle_specific = {}) => toggleSttListening(data),

    // OTHER
    close: () => save(true),
    toggle_log_song_usage: (data: API_toggle_specific) => toggleLogSongUsage(data),

    // ACTION
    name_run_action: (data: API_strval) => runActionByName(data.value, "api"), // BC
    run_action: (data: API_id) => runActionId(data.id, "api"), // BC
    toggle_action: (data: API_toggle) => toggleAction(data),

    // ADD
    add_to_project: (data: API_add_to_project) => addToProject(data),

    // CREATE
    create_show: (data: API_create_show) => createShow(data),
    create_project: (data: API_create_project) => createProject(data),

    // DELETE
    delete_show: (data: API_id) => deleteShow(data.id),
    delete_project: (data: API_id) => deleteProject(data.id),
    remove_project_item: (data: API_id_index) => removeProjectItem(data),

    // EDIT
    rename_project: (data: API_rename) => renameProject(data),

    // GET
    get_shows: () => getShows(),
    get_show: (data: API_id) => getShow(data),
    get_show_layout: (data: API_id) => getShowLayout(data),
    get_projects: () => getProjects(),
    get_project: (data: API_id) => getProject(data),
    get_categories: () => getCategories(),
    get_plain_text: (data: API_id) => getPlainText(data.id),
    get_groups: (data: API_id) => getShowGroups(data.id),

    get_output: (data: API_id_optional) => getOutput(data),
    get_output_slide_text: () => getOutputSlideText(),
    get_output_group_name: () => getOutputGroupName(),
    get_dynamic_value: (data: API_dynamic_value) => replaceDynamicValues(data.value, data.ref || {}),

    get_playing_video_duration: () => getPlayingVideoDuration(),
    get_playing_video_state: () => getPlayingVideoState(),
    get_playing_video_time: () => getPlayingVideoTime(),
    get_playing_video_time_left: () => getPlayingVideoDuration() - getPlayingVideoTime(),
    get_playing_audio_duration: () => getPlayingAudioDuration(),
    get_playing_audio_time: () => getPlayingAudioTime(),
    get_playing_audio_time_left: () => getPlayingAudioDuration() - getPlayingAudioTime(),
    get_playing_audio_data: () => getPlayingAudioData(),

    get_variables: () => getVariables(),
    get_variable: (data: { id?: string; name?: string }) => getVariable(data),

    get_timers: () => getTimersDetailed(),

    get_actions: () => getActions(),

    get_playlists: () => getPlaylists(),
    get_playlist: (data: API_id_optional) => getPlayingPlaylist(data),
    get_slide: (data: API_slide) => getSlide(data),

    get_thumbnail: (data: API_media) => getThumbnail(data),
    get_slide_thumbnail: (data: API_slide_thumbnail) => getSlideThumbnail(data),
    get_pdf_thumbnails: (data: API_media) => getPDFThumbnails(data),
    get_cleared: () => getClearedState(),

    // CHAT
    send_chat_message: (data: ChatPayload) => receiveChatMessage(data),
    get_chat_messages: () => getChatMessages()
}

/// RECEIVER / SENDER ///

export async function triggerAction(data: API) {
    // Open Sound Control format
    if (data.action.startsWith("/")) data = oscToAPI(data)

    const id = data.action

    // API start at 1, code start at 0
    if (data.index !== undefined) data.index--

    if (!API_ACTIONS[id]) return console.error("Missing API ACTION:", id)

    const returnId = data.returnId
    delete data.returnId
    const returnData = await API_ACTIONS[id](data)
    if (!returnId || returnData === undefined) return

    sendMain(Main.API_TRIGGER, { ...data, returnId, data: returnData })
}
