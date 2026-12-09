<script lang="ts">
    import { getEditItems } from "../../../components/edit/scripts/itemHelpers"
    import Icon from "../../../components/helpers/Icon.svelte"
    import { getLayoutRef } from "../../../components/helpers/show"
    import T from "../../../components/helpers/T.svelte"
    import MaterialButton from "../../../components/inputs/MaterialButton.svelte"
    import ChatView from "../../../components/chat/ChatView.svelte"
    import Center from "../../../components/system/Center.svelte"
    import { activeEdit, activeShow, ai, popupData } from "../../../stores"
    import { translateText } from "../../../utils/language"
    import { chatSessions, getLLMManager } from "../../llm/llmManager"
    import { getSlideChatSystemPrompt } from "../../llm/prompts"
    import { ChatAction, chatActionLabels } from "../../manager/ChatAction"
    import AiRing from "./AiRing.svelte"

    export let sessionKey: string = ""

    $: activeSessionKey = sessionKey || $popupData?.sessionKey || getActiveSlideSessionKey($activeEdit, $activeShow)
    $: targetType = ($popupData?.targetType || ($activeEdit?.type === "overlay" ? "overlay" : $activeEdit?.type === "template" ? "template" : "slide")) as "slide" | "overlay" | "template"

    function getActiveSlideSessionKey(editState: any, showState: any): string {
        if (editState?.type === "overlay" && editState.id) {
            return `overlay_${editState.id}`
        }
        if (editState?.type === "template" && editState.id) {
            return `template_${editState.id}`
        }
        if (editState?.slide !== undefined && editState?.slide !== null) {
            const showId = showState?.id || editState.showId || ""
            const ref = getLayoutRef(showId)
            const slideId = ref[editState.slide]?.id || `slide_${editState.slide}`
            return `show_${showId}_slide_${slideId}`
        }
        return "default"
    }

    let isSending = false
    let chatView: ChatView | undefined

    $: rawMessages = $chatSessions[activeSessionKey] || []
    $: sharedMessages = rawMessages.map((msg) => ({
        id: msg.id,
        text: msg.content,
        isOutgoing: msg.role === "user",
        raw: msg
    }))

    async function sendChatMessage(e: CustomEvent<string>) {
        const inputPrompt = e.detail.trim()
        if (!inputPrompt || isSending) return

        const llm = getLLMManager()
        if (!llm) return

        isSending = true
        chatView?.scrollToBottom()

        try {
            const currentItems = getEditItems()
            const promptToUse = getSlideChatSystemPrompt(targetType, currentItems)
            const res = await llm.sendMessage(activeSessionKey, inputPrompt, { systemPrompt: promptToUse })
            if (res?.action && res.action.type === "APPLY_TO_SLIDE") {
                ChatAction.handle(res.action)
            }
            chatView?.scrollToBottom()
        } catch (err) {
            console.error("Failed to send message:", err)
        } finally {
            isSending = false
            chatView?.scrollToBottom()
        }
    }

    function getActionIcon(actionType: string): string {
        switch (actionType) {
            case "APPLY_TO_SLIDE":
                return "check"
            case "CREATE_TEMPLATE":
                return "template"
            case "CREATE_OVERLAY":
                return "overlay"
            default:
                return "slide"
        }
    }
</script>

<div class="chat-container">
    {#if $ai?.llm?.provider && $ai?.llm?.provider !== "none"}
        <ChatView bind:this={chatView} messages={sharedMessages} disabled={isSending} autoFocus on:send={sendChatMessage}>
            <Center slot="empty" faded>
                <div class="empty-state">
                    <Icon id="ai" size={2.2} gradient />
                    <p class="placeholder"><T id="chat.ask" /></p>
                </div>
            </Center>

            <svelte:fragment slot="message-extra" let:msg>
                {#if msg.raw?.action}
                    <MaterialButton title="Execute Action" style="margin-top: 10px;padding: 0;border-radius: 50px;" on:click={() => ChatAction.handle(msg.raw.action)}>
                        <AiRing opacity={0.85}>
                            <div style="display: flex;align-items: center;justify-content: space-between;gap: 8px;padding: 8px 14px;">
                                <Icon id={getActionIcon(msg.raw.action.type)} size={1.1} white />

                                <span>{translateText(chatActionLabels[msg.raw.action.type] || "timer.create")}{msg.raw.action.data?.name ? `: ${msg.raw.action.data.name}` : ""}</span>
                            </div>
                        </AiRing>
                    </MaterialButton>
                {/if}
            </svelte:fragment>

            <svelte:fragment slot="footer-messages">
                {#if isSending}
                    <div class="processing-bubble">
                        <p><T id="ai.processing" /></p>
                    </div>
                {/if}
            </svelte:fragment>
        </ChatView>
    {:else}
        <Center faded>
            <p class="placeholder">No LLM provider configured in Settings > Smart</p>
        </Center>
    {/if}
</div>

<style>
    .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
        opacity: 0.8;
    }

    .placeholder {
        font-style: italic;
        font-size: 0.95rem;
    }

    .chat-container {
        display: flex;
        flex-direction: column;
        height: 480px;
        max-height: calc(75vh - 80px);
        width: 560px;
        max-width: calc(85vw - 40px);
        overflow: hidden;
    }

    .processing-bubble {
        align-self: flex-start;
        max-width: 85%;
        padding: 10px 14px;
        border-radius: 12px;
        border-bottom-left-radius: 4px;
        background-color: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #e2e8f0;
        font-style: italic;
        font-size: 0.92rem;
    }

    .processing-bubble p {
        margin: 0;
    }
</style>
