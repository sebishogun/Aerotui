/**
 * Chat Tab - AI Assistant Interface
 *
 * Features:
 * - Streaming responses
 * - Context injection (airfoil, polar, settings)
 * - Message history
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createEffect, createSignal, onMount } from "solid-js";
import {
	type ChatMessage,
	isAIAvailable,
	streamChat,
} from "../../ai/client";
import {
	setInputMode,
	setStatusMessage,
	state,
} from "../stores/appStore";
import { isTutorialActive } from "../../tutorials/store";

// =============================================================================
// Chat Message Component
// =============================================================================

function MessageBubble(props: { message: ChatMessage }) {
	const isUser = () => props.message.role === "user";

	return (
		<box flexDirection="column" marginBottom={1} width="100%">
			<text
				fg={isUser() ? "#00aaff" : "#00ff88"}
				attributes={TextAttributes.BOLD}
			>
				{isUser() ? "You" : "Claude"}
			</text>
			<box paddingLeft={2} width="100%" overflow="hidden">
				<text>{props.message.content}</text>
			</box>
		</box>
	);
}

// =============================================================================
// Chat History Panel (Browser)
// =============================================================================

function ChatHistoryPanel(props: {
	messages: ChatMessage[];
	onClear: () => void;
}) {
	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		)
			return;
		if (state.activeTab !== "chat") return;
		if (state.focusedPanel !== "browser") return;

		// Ctrl+L to clear chat
		if (key.ctrl && key.name === "l") {
			props.onClear();
		}
	});

	return (
		<box padding={1} flexDirection="column">
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Chat History
			</text>
			<box height={1} />
			<text fg="#888888">{props.messages.length} messages</text>
			<box flexGrow={1} />
			<text fg="#555555">Ctrl+L: Clear</text>
		</box>
	);
}

// =============================================================================
// Main Chat Panel
// =============================================================================

function MainChatPanel(props: {
	messages: ChatMessage[];
	isStreaming: boolean;
	streamingResponse: string;
	input: string;
	onInputChange: (v: string) => void;
	onSend: () => void;
	apiConfigured: boolean;
}) {
	// Track if input should be focused
	const [inputFocused, setInputFocused] = createSignal(false);

	createEffect(() => {
		if (state.activeTab === "chat" && state.focusedPanel === "main") {
			setInputFocused(true);
			setInputMode(true);
		} else {
			setInputFocused(false);
			setInputMode(false);
		}
	});

	useKeyboard((key) => {
		// Block when overlays are open
		// NOTE: isTutorialActive() intentionally NOT included - tutorial observes actions, doesn't block them
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.exportOpen
		)
			return;
		if (state.activeTab !== "chat") return;
		if (state.focusedPanel !== "main") return;

		if (key.name === "return" && !props.isStreaming && props.input.trim()) {
			props.onSend();
		}
	});

	return (
		<box flexDirection="column" flexGrow={1} padding={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				AI Assistant
			</text>
			<text fg="#888888">
				Ask about airfoils, aerodynamics, and analysis
			</text>
			<box height={1} />

			<Show
				when={props.apiConfigured}
				fallback={
					<box flexDirection="column" padding={2}>
						<text fg="#ff8800" attributes={TextAttributes.BOLD}>
							API Key Required
						</text>
						<box height={1} />
						<text fg="#888888">
							Set ANTHROPIC_API_KEY env variable to enable AI chat.
						</text>
						<box height={1} />
						<text fg="#555555">export ANTHROPIC_API_KEY="sk-ant-..."</text>
					</box>
				}
			>
				{/* Messages */}
				<box flexDirection="column" flexGrow={1}>
					<Show
						when={props.messages.length > 0}
						fallback={
							<box flexDirection="column" padding={2}>
								<text fg="#555555">No messages yet.</text>
								<box height={1} />
								<text fg="#555555">Try asking:</text>
								<text fg="#888888"> - "What is NACA 2412 good for?"</text>
								<text fg="#888888"> - "Explain lift-to-drag ratio"</text>
								<text fg="#888888"> - "Analyze my current airfoil"</text>
							</box>
						}
					>
						<For each={props.messages}>
							{(msg) => <MessageBubble message={msg} />}
						</For>

						{/* Streaming response */}
						<Show when={props.isStreaming}>
							<box flexDirection="column" marginBottom={1}>
								<text fg="#00ff88" attributes={TextAttributes.BOLD}>
									Claude
								</text>
								<box paddingLeft={2}>
									<text>
										{props.streamingResponse || "Thinking..."}
									</text>
								</box>
							</box>
						</Show>
					</Show>
				</box>

				{/* Input */}
				<box border height={3} borderColor={props.isStreaming ? "#555555" : "#00aaff"}>
					<input
						focused={inputFocused()}
						placeholder={props.isStreaming ? "Waiting..." : "Type message (Enter to send)"}
						value={props.input}
						onInput={(v) => props.onInputChange(v)}
					/>
				</box>
			</Show>
		</box>
	);
}

// =============================================================================
// Context Panel (Results)
// =============================================================================

function ContextPanel() {
	return (
		<box padding={1} flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Context
			</text>
			<box height={1} />

			<Show
				when={state.selectedAirfoil}
				fallback={<text fg="#555555">No airfoil</text>}
			>
				<text fg="#00aaff">{state.selectedAirfoil?.name}</text>
			</Show>

			<box height={1} />

			<Show when={state.currentResult}>
				<text fg="#888888">Analysis:</text>
				<text fg="#555555">
					CL: {state.currentResult?.CL.toFixed(4)}
				</text>
				<text fg="#555555">
					CD: {state.currentResult?.CD.toFixed(5)}
				</text>
			</Show>

			<box flexGrow={1} />

			<text fg="#555555">Enter: Send</text>
		</box>
	);
}

// =============================================================================
// Main Chat Tab Export
// =============================================================================

export function ChatTab() {
	const [messages, setMessages] = createSignal<ChatMessage[]>([]);
	const [input, setInput] = createSignal("");
	const [isStreaming, setIsStreaming] = createSignal(false);
	const [streamingResponse, setStreamingResponse] = createSignal("");
	const [apiConfigured, setApiConfigured] = createSignal(false);

	onMount(() => {
		setApiConfigured(isAIAvailable());
		if (!isAIAvailable()) {
			setStatusMessage("Set ANTHROPIC_API_KEY to enable AI chat");
		}
	});

	const handleSend = async () => {
		const text = input().trim();
		if (!text || isStreaming()) return;

		// Add user message
		const userMessage: ChatMessage = {
			role: "user",
			content: text,
			timestamp: new Date(),
		};
		setMessages((prev) => [...prev, userMessage]);
		setInput("");
		setIsStreaming(true);
		setStreamingResponse("");

		// Build context
		const context = {
			selectedAirfoil: state.selectedAirfoil ?? undefined,
			currentResult: state.currentResult ?? undefined,
			currentPolar: state.currentPolar ?? undefined,
			analysisSettings: state.analysisSettings,
		};

		// Stream response
		await streamChat([...messages(), userMessage], context, {
			onToken: (token) => {
				setStreamingResponse((prev) => prev + token);
			},
			onComplete: (fullResponse) => {
				const assistantMessage: ChatMessage = {
					role: "assistant",
					content: fullResponse,
					timestamp: new Date(),
				};
				setMessages((prev) => [...prev, assistantMessage]);
				setStreamingResponse("");
				setIsStreaming(false);
			},
			onError: (error) => {
				setStatusMessage(`AI Error: ${error.message}`);
				setIsStreaming(false);
				setStreamingResponse("");
			},
		});
	};

	const clearChat = () => {
		setMessages([]);
		setStreamingResponse("");
		setStatusMessage("Chat cleared");
	};

	return {
		browser: (
			<ChatHistoryPanel
				messages={messages()}
				onClear={clearChat}
			/>
		),
		main: (
			<MainChatPanel
				messages={messages()}
				isStreaming={isStreaming()}
				streamingResponse={streamingResponse()}
				input={input()}
				onInputChange={setInput}
				onSend={handleSend}
				apiConfigured={apiConfigured()}
			/>
		),
		results: <ContextPanel />,
	};
}
