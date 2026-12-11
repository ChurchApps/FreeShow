<script lang="ts">
    import { tick } from "svelte"
    import Icon from "../../common/components/Icon.svelte"
    import { translate } from "../util/helpers"
    import { send } from "../util/socket"
    import { chatMessages } from "../util/stores"

    export let name: string = "Stage"

    let customName: string = typeof localStorage !== "undefined" ? localStorage.getItem("stageChatName") || "" : ""
    let inputText = ""
    let messagesContainer: HTMLDivElement | null = null

    $: senderName = customName.trim() || name.trim() || "Stage"

    function handleNameInput(e: Event) {
        customName = (e.currentTarget as HTMLInputElement).value
        if (typeof localStorage !== "undefined") {
            if (customName.trim()) localStorage.setItem("stageChatName", customName)
            else localStorage.removeItem("stageChatName")
        }
    }

    $: if ($chatMessages.length) {
        scrollToBottom()
    }

    async function scrollToBottom() {
        await tick()
        if (messagesContainer) {
            messagesContainer.scrollTop = messagesContainer.scrollHeight
        }
    }

    function sendMessage() {
        const text = inputText.trim()
        if (!text) return

        send("CHAT_SEND", { text, sender: senderName })
        inputText = ""
        scrollToBottom()
    }

    // function sendDebugPrompt() {
    //     send("CHAT_SEND", {
    //         text: inputText.trim() || "Ready for the next slide?",
    //         sender: senderName,
    //         options: ["Yes", "No"]
    //     })
    //     inputText = ""
    //     scrollToBottom()
    // }

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault()
            sendMessage()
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
        if (index === 0) return true
        const msg = $chatMessages[index]
        const prev = $chatMessages[index - 1]
        const sameSender = prev.direction === msg.direction && prev.sender === msg.sender
        const closeInTime = msg.timestamp - prev.timestamp < GROUP_WINDOW_MS
        return !(sameSender && closeInTime)
    }
</script>

<!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
<div class="stage-chat" on:click|stopPropagation>
    <div class="chat-header">
        <span class="header-label">{translate("inputs.name")}:</span>
        <input type="text" class="name-input" value={customName} placeholder={name.trim() || "Stage"} on:input={handleNameInput} />
    </div>

    <div class="messages" bind:this={messagesContainer}>
        {#if !$chatMessages.length}
            <!-- <div class="empty">No messages yet</div> -->
        {:else}
            {#each $chatMessages as msg, i (msg.id)}
                {@const isSelf = msg.direction === "incoming"}
                {@const isGrouped = !showMeta(i)}
                <div class="msg-group" class:outgoing={isSelf} class:incoming={!isSelf} class:grouped={isGrouped}>
                    {#if !isGrouped}
                        <div class="meta">
                            <span class="sender">{msg.sender}</span>
                            <span class="time">{formatTime(msg.timestamp)}</span>
                        </div>
                    {/if}
                    <div class="msg" class:outgoing={isSelf} class:incoming={!isSelf} title={formatExactTime(msg.timestamp)}>
                        <div class="text">{msg.text}</div>

                        {#if msg.options?.length}
                            <div class="options">
                                {#each msg.options as opt}
                                    {@const isSelected = msg.response?.value === opt}
                                    <span class="opt-btn" class:selected={isSelected} class:dimmed={!!msg.response && !isSelected}>
                                        {opt}
                                    </span>
                                {/each}
                            </div>
                            {#if !msg.response}
                                <div class="responded">Waiting for response...</div>
                            {/if}
                        {/if}
                    </div>
                </div>
            {/each}
        {/if}
    </div>

    <div class="input-row">
        <input type="text" bind:value={inputText} on:keydown={handleKeydown} placeholder={translate("chat.type_message")} />
        <!-- <button class="debug-btn" on:click={sendDebugPrompt} title="Debug: send with Yes/No options">Yes/No</button> -->
        <button class="send-btn" disabled={!inputText.trim()} on:click={sendMessage} title={translate("chat.send")}>
            <Icon id="send" size={1.1} white />
        </button>
    </div>
</div>

<style>
    .stage-chat {
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        background-color: transparent;
        color: var(--text, #f0f0ff);
        border: 1px solid var(--primary-lighter, #363945);
        border-radius: 16px;
        overflow: hidden;
        font-size: 24px;
        text-shadow: none;
        text-align: left;
        box-sizing: border-box;
        pointer-events: auto;
    }

    .chat-header {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 14px;
        background-color: var(--primary-darkest, #191923);
        border-bottom: 1px solid var(--primary-lighter, #363945);
        flex-shrink: 0;
    }

    .header-label {
        font-size: 0.78em;
        opacity: 0.75;
        white-space: nowrap;
        flex-shrink: 0;
    }

    .name-input {
        flex: 1;
        min-width: 0;
        font-family: inherit;
        background-color: var(--primary, #292c36);
        color: var(--text, #f0f0ff);
        border: 1px solid var(--primary-lighter, #363945);
        border-radius: 6px;
        padding: 4px 10px;
        font-size: 0.8em;
        outline: none;
    }

    .name-input:focus {
        border-color: var(--secondary, #f0008c);
    }

    .messages {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .msg-group {
        max-width: 85%;
        display: flex;
        flex-direction: column;
        gap: 4px;
    }

    .msg-group.grouped {
        margin-top: -6px;
    }

    .msg-group.incoming {
        align-self: flex-start;
        align-items: flex-start;
    }

    .msg-group.outgoing {
        align-self: flex-end;
        align-items: flex-end;
    }

    .msg {
        padding: 10px 14px;
        border-radius: 12px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        line-height: 1.4;
    }

    .msg.incoming {
        background-color: var(--primary, #292c36);
        border: 1px solid var(--primary-lighter, #363945);
        border-bottom-left-radius: 4px;
    }

    .msg.outgoing {
        background-color: var(--secondary-opacity, rgb(240 0 140 / 0.25));
        border: 1px solid var(--secondary, #f0008c);
        border-bottom-right-radius: 4px;
    }

    .meta {
        display: flex;
        gap: 5px;
        font-size: 0.7em;
        opacity: 0.5;
    }

    .sender {
        font-weight: 600;
    }

    .text {
        white-space: pre-wrap;
        word-break: break-word;
    }

    .options {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 6px;
    }

    .opt-btn {
        background-color: var(--primary-lighter, #363945);
        color: var(--text, #f0f0ff);
        border: 1px solid rgb(255 255 255 / 0.15);
        border-radius: 6px;
        padding: 5px 10px;
        font-size: 0.85em;
        font-weight: 600;
    }

    .opt-btn.dimmed {
        opacity: 0.45;
    }

    .opt-btn.selected {
        opacity: 1;
        border-color: var(--secondary, #f0008c);
        box-shadow: 0 0 0 1px var(--secondary, #f0008c);
    }

    .responded {
        font-size: 0.76em;
        opacity: 0.75;
        margin-top: 4px;
    }

    .input-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 12px;
        background-color: var(--primary-darkest, #191923);
        border-top: 1px solid var(--primary-lighter, #363945);
        flex-shrink: 0;
    }

    .input-row input {
        flex: 1;
        min-width: 0;
        font-family: inherit;
        background-color: var(--primary, #292c36);
        color: var(--text, #f0f0ff);
        border: 1px solid var(--primary-lighter, #363945);
        border-radius: 6px;
        padding: 8px 12px;
        font-size: 0.85em;
        outline: none;
    }

    .input-row input:focus {
        border-color: var(--secondary, #f0008c);
    }

    .send-btn {
        flex-shrink: 0;
        background-color: var(--secondary, #f0008c);
        color: #fff;
        border: none;
        border-radius: 6px;
        padding: 8px 12px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
    }

    .send-btn:disabled {
        opacity: 0.4;
        cursor: default;
    }

    @media (max-width: 1000px) {
        .stage-chat {
            font-size: 18px;
            border-radius: 12px;
        }
    }

    @media (max-width: 600px) {
        .stage-chat {
            font-size: 16px;
            border-radius: 10px;
        }

        .chat-header {
            gap: 8px;
            padding: 8px 10px;
        }

        .name-input {
            padding: 4px 8px;
            font-size: 16px;
        }

        .messages {
            padding: 8px;
            gap: 8px;
        }

        .msg-group {
            max-width: 90%;
        }

        .msg {
            padding: 8px 11px;
            border-radius: 10px;
        }

        .input-row {
            gap: 6px;
            padding: 8px;
        }

        .input-row input {
            padding: 6px 10px;
            font-size: 16px;
        }

        .send-btn {
            padding: 6px 10px;
        }
    }
</style>
