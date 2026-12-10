<script lang="ts">
    import { createEventDispatcher, onMount, tick } from "svelte"
    import { translateText } from "../../utils/language"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialTextInput from "../inputs/MaterialTextInput.svelte"

    interface SharedChatMessage {
        id: string
        text: string
        isOutgoing: boolean
        sender?: string
        timestamp?: number
        raw?: any
    }

    export let messages: SharedChatMessage[] = []
    export let placeholder: string = ""
    export let disabled: boolean = false
    export let autoFocus: boolean = false

    const dispatch = createEventDispatcher<{ send: string }>()

    let inputText = ""
    let messagesContainer: HTMLDivElement | null = null

    $: if (messages.length) {
        scrollToBottom()
    }

    onMount(() => {
        scrollToBottom()
    })

    export async function scrollToBottom() {
        await tick()
        if (messagesContainer) {
            messagesContainer.scrollTop = messagesContainer.scrollHeight
        }
    }

    function handleSend() {
        const trimmed = inputText.trim()
        if (!trimmed || disabled) return
        dispatch("send", trimmed)
        inputText = ""
        scrollToBottom()
    }

    function handleKeyDown(e: KeyboardEvent) {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault()
            handleSend()
        }
    }

    function formatTime(ts: number): string {
        return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    }

    function formatExactTime(ts: number): string {
        return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    }

    const GROUP_WINDOW_MS = 5 * 60 * 1000
    function showMeta(index: number): boolean {
        const msg = messages[index]
        if (!msg.sender && !msg.timestamp) return false
        if (index === 0) return true
        const prev = messages[index - 1]
        const sameSender = prev.isOutgoing === msg.isOutgoing && (prev.sender || "") === (msg.sender || "")
        const closeInTime = prev.timestamp && msg.timestamp ? msg.timestamp - prev.timestamp < GROUP_WINDOW_MS : false
        return !(sameSender && closeInTime)
    }
</script>

<div class="chat">
    <div class="chat-messages" bind:this={messagesContainer}>
        {#if messages.length === 0}
            <slot name="empty" />
        {:else}
            {#each messages as msg, i (msg.id)}
                {@const isGrouped = !showMeta(i)}
                <div class="message-group" class:outgoing={msg.isOutgoing} class:incoming={!msg.isOutgoing} class:grouped={isGrouped}>
                    {#if !isGrouped}
                        <div class="message-meta">
                            {#if msg.sender}<span class="sender">{msg.sender}</span>{/if}
                            {#if msg.timestamp}<span class="time">{formatTime(msg.timestamp)}</span>{/if}
                        </div>
                    {/if}

                    <div class="chat-message" class:outgoing={msg.isOutgoing} class:incoming={!msg.isOutgoing} data-title={msg.timestamp ? formatExactTime(msg.timestamp) : ""}>
                        <p>{msg.text}</p>

                        <slot name="message-extra" {msg} />
                    </div>
                </div>
            {/each}
            <slot name="footer-messages" />
        {/if}
    </div>

    <div class="chat-input-row">
        <MaterialTextInput label="" noLabel style="flex: 1;" placeholder={placeholder || translateText("chat.type_message")} bind:value={inputText} autofocus={autoFocus} on:keydown={handleKeyDown} />
        <MaterialButton icon="send" title="chat.send" on:click={handleSend} disabled={!inputText.trim() || disabled} />
    </div>
</div>

<style>
    .chat {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        overflow: hidden;
    }

    .chat-messages {
        display: flex;
        flex-direction: column;
        gap: 10px;
        flex: 1;
        padding: 12px;
        overflow-y: auto;
    }

    .message-group {
        max-width: 85%;
        display: flex;
        flex-direction: column;
        gap: 3px;
    }

    .message-group.grouped {
        margin-top: -6px;
    }

    .message-group.outgoing {
        align-self: flex-end;
        align-items: flex-end;
    }

    .message-group.incoming {
        align-self: flex-start;
        align-items: flex-start;
    }

    .chat-message {
        padding: 10px 14px;
        border-radius: 12px;
        font-size: 0.92rem;
        line-height: 1.45;
        display: flex;
        flex-direction: column;
        gap: 4px;
    }

    .chat-message p {
        margin: 0;
        white-space: pre-wrap;
        word-break: break-word;
        user-select: text;
    }

    .chat-message.outgoing {
        background-color: var(--secondary-opacity);
        border: 1px solid var(--secondary);
        color: var(--text);
        border-bottom-right-radius: 4px;
    }

    .chat-message.incoming {
        background-color: var(--primary);
        border: 1px solid var(--primary-lighter);
        color: var(--text);
        border-bottom-left-radius: 4px;
    }

    .message-meta {
        display: flex;
        align-items: center;
        gap: 5px;
        font-size: 0.7rem;
        opacity: 0.5;
    }

    .sender {
        font-weight: 600;
    }

    .chat-input-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        border-top: 1px solid var(--primary-lighter);
        background-color: var(--primary-darkest);
    }
</style>
