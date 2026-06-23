/**
 * Chat Tab - AI Assistant Interface
 *
 * Features:
 * - Multi-provider support (Anthropic, Ollama, llama.cpp, LM Studio, vLLM)
 * - OpenCode / Claude Code integration
 * - Provider selection with status indicators
 * - Streaming responses
 * - Context injection (airfoil, polar, settings)
 * - Message history
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createEffect, createSignal, onMount } from "solid-js";
import type { ChatContext } from "../../ai/client";
import type { ChatMessage } from "../../core/types";
import {
	type ProviderType,
	type ProviderStatus,
	getProviderStatuses,
	createProvider,
	setDefaultProvider,
	getDefaultProvider,
} from "../../ai/providers";
import {
	setFocusedPanel,
	setInputMode,
	setStatusMessage,
	setTabKeyLocal,
	isPanelEngaged,
	state,
	// Chat actions for persistent state
	addChatMessage,
	setChatMessages,
	clearChatMessages,
	setChatSessionId,
	setChatInput,
	setChatMode as setGlobalChatMode,
	setChatStreaming,
	setChatStreamingResponse,
	appendChatStreamingResponse,
	setChatVimMode,
} from "../stores/appStore";
import { VimInput } from "../components/VimInput";
import { isTutorialActive } from "../../tutorials/store";
import {
	type AICliStatus,
	type AICliTool,
	type AICliStreamCallbacks,
	type AICliStage,
	checkAllTools,
	installOpenCode,
	installClaudeCode,
	getToolDisplayName,
	createAICliProvider,
	buildContextFromState,
} from "../../integrations/ai-cli";
import { getChatHistoryDB, type ChatSession } from "../../core/chat-history-db";
import { generateChatName } from "../../core/chat-auto-namer";

// =============================================================================
// Types
// =============================================================================

type ChatMode = "llm" | "opencode" | "claude-code";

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
// Provider Selection Panel (Browser)
// =============================================================================

type PanelSection = "providers" | "ai-tools";

function ProviderPanel(props: {
	providers: ProviderStatus[];
	selectedProvider: ProviderType | null;
	selectedIdx: number;
	detecting: boolean;
	messages: ChatMessage[];
	aiCliTools: AICliStatus[];
	selectedCliIdx: number;
	installing: boolean;
	onSelectIdx: (idx: number) => void;
	onSelectCliIdx: (idx: number) => void;
	onSelectProvider: (type: ProviderType) => void;
	onInstallTool: (tool: AICliTool) => void;
	onLaunchTool: (tool: AICliTool) => void;
	onLaunchInteractive: (tool: AICliTool) => void;
	onRefresh: () => void;
	onClear: () => void;
}) {
	const [section, setSection] = createSignal<PanelSection>("providers");
	const [locked, setLocked] = createSignal(false);
	const [lastEscTime, setLastEscTime] = createSignal(0);

	const totalProviderItems = () => props.providers.length;
	const totalCliItems = () => props.aiCliTools.length;

	// Reset lock when panel loses focus
	createEffect(() => {
		if (!isPanelEngaged("browser")) {
			setLocked(false);
		}
	});

	useKeyboard((key) => {
		// Block when overlays are open
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.guideOpen ||
			state.exportOpen
		)
			return;
		if (state.activeTab !== "chat") return;
		if (!isPanelEngaged("browser")) return;

		// Enter to lock panel or select LLM provider
		if (key.name === "return") {
			if (!locked()) {
				setLocked(true);
				setTabKeyLocal(true); // Block global tab while locked
				return;
			}
			// If locked and on providers section, select provider
			if (section() === "providers") {
				const provider = props.providers[props.selectedIdx];
				if (provider?.available) {
					props.onSelectProvider(provider.type);
				}
			}
			// For AI CLI tools, use 'h' for headless, 'o' for interactive
			return;
		}

		// Escape to unlock
		if (key.name === "escape") {
			if (locked()) {
				const now = Date.now();
				if (now - lastEscTime() < 500) {
					setLocked(false);
					setTabKeyLocal(false);
					setFocusedPanel("main");
				} else {
					setLastEscTime(now);
				}
			} else {
				setFocusedPanel("main");
			}
			return;
		}

		// Only allow navigation when locked
		if (!locked()) return;

		switch (key.name) {
			case "tab":
				setSection(section() === "providers" ? "ai-tools" : "providers");
				break;
			case "j":
			case "down":
				if (section() === "providers") {
					props.onSelectIdx(Math.min(props.selectedIdx + 1, totalProviderItems() - 1));
				} else {
					props.onSelectCliIdx(Math.min(props.selectedCliIdx + 1, totalCliItems() - 1));
				}
				break;
			case "k":
			case "up":
				if (section() === "providers") {
					props.onSelectIdx(Math.max(props.selectedIdx - 1, 0));
				} else {
					props.onSelectCliIdx(Math.max(props.selectedCliIdx - 1, 0));
				}
				break;
			case "i":
				if (section() === "ai-tools") {
					const tool = props.aiCliTools[props.selectedCliIdx];
					if (tool && !tool.installed && !props.installing) {
						props.onInstallTool(tool.tool);
					}
				}
				break;
			case "o":
				// Launch tool interactively (full TUI in new terminal)
				if (section() === "ai-tools") {
					const tool = props.aiCliTools[props.selectedCliIdx];
					if (tool?.installed) {
						props.onLaunchInteractive(tool.tool);
					}
				}
				break;
			case "h":
				// Use tool in headless mode (chat within AeroTUI)
				if (section() === "ai-tools") {
					const tool = props.aiCliTools[props.selectedCliIdx];
					if (tool?.installed) {
						props.onLaunchTool(tool.tool);
					}
				}
				break;
			case "r":
				props.onRefresh();
				break;
			case "l":
				if (key.ctrl) {
					props.onClear();
				}
				break;
		}
	});

	const getStatusIcon = (p: ProviderStatus) => {
		if (p.type === props.selectedProvider) return "*";
		if (p.available) return "+";
		if (p.type === "aerotui-cloud") return "~";
		return "x";
	};

	const getStatusColor = (p: ProviderStatus) => {
		if (p.type === props.selectedProvider) return "#00ff88";
		if (p.available) return "#00aaff";
		if (p.type === "aerotui-cloud") return "#888888";
		return "#ff4444";
	};

	const getStatusText = (p: ProviderStatus) => {
		if (p.type === props.selectedProvider) return "Active";
		if (p.available) return "Online";
		if (p.type === "aerotui-cloud") return "Soon";
		return "Offline";
	};

	const getCliIcon = (t: AICliStatus) => {
		if (t.installed) return "+";
		return "x";
	};

	const getCliColor = (t: AICliStatus) => {
		if (t.installed) return "#00ff88";
		return "#ff4444";
	};

	return (
		<box padding={1} flexDirection="column">
			{/* Section Tabs */}
			<box flexDirection="row">
				<text
					fg={section() === "providers" ? "#00aaff" : "#555555"}
					attributes={section() === "providers" ? TextAttributes.BOLD : 0}
				>
					[LLM]
				</text>
				<text fg="#555555"> </text>
				<text
					fg={section() === "ai-tools" ? "#ffaa00" : "#555555"}
					attributes={section() === "ai-tools" ? TextAttributes.BOLD : 0}
				>
					[AI CLI]
				</text>
			</box>
			<box height={1} />

			<Show when={props.detecting}>
				<text fg="#ffaa00">Detecting...</text>
			</Show>

			{/* LLM Providers Section */}
			<Show when={!props.detecting && section() === "providers"}>
				<text fg="#888888">LLM Providers:</text>
				<For each={props.providers}>
					{(provider, idx) => (
						<box flexDirection="row">
							<text
								fg={idx() === props.selectedIdx ? getStatusColor(provider) : "#666666"}
								attributes={idx() === props.selectedIdx ? TextAttributes.BOLD : 0}
							>
								{idx() === props.selectedIdx ? ">" : " "}[{getStatusIcon(provider)}] {provider.displayName}
							</text>
							<Show when={idx() === props.selectedIdx && provider.baseUrl}>
								<text fg="#555555"> :{provider.baseUrl?.split(":").pop()}</text>
							</Show>
						</box>
					)}
				</For>

				<Show when={props.providers.some(p => p.available && p.models?.length)}>
					<box height={1} />
					<text fg="#555555">Models:</text>
					<For each={props.providers.filter(p => p.type === props.selectedProvider && p.models?.length)}>
						{(p) => (
							<For each={p.models?.slice(0, 3)}>
								{(model) => <text fg="#666666">  {model}</text>}
							</For>
						)}
					</For>
				</Show>
			</Show>

			{/* AI CLI Tools Section */}
			<Show when={!props.detecting && section() === "ai-tools"}>
				<text fg="#888888">AI Coding Assistants:</text>
				<For each={props.aiCliTools}>
					{(tool, idx) => (
						<box flexDirection="column">
							<box flexDirection="row">
								<text
									fg={idx() === props.selectedCliIdx ? getCliColor(tool) : "#666666"}
									attributes={idx() === props.selectedCliIdx ? TextAttributes.BOLD : 0}
								>
									{idx() === props.selectedCliIdx ? ">" : " "}[{getCliIcon(tool)}] {getToolDisplayName(tool.tool)}
								</text>
								<text fg="#555555">
									{tool.installed ? ` v${tool.version || "?"}` : " Not installed"}
								</text>
							</box>
							<Show when={idx() === props.selectedCliIdx && tool.tool === "opencode"}>
								<text fg="#555555" paddingLeft={3}>Recommended (OSS)</text>
							</Show>
						</box>
					)}
				</For>

				<box height={1} />
				<Show when={props.installing}>
					<text fg="#ffaa00">Installing...</text>
				</Show>
				<Show when={!props.installing}>
					<text fg="#555555">[i] Install</text>
					<text fg="#00aaff">[o] Launch</text>
					<text fg="#ffaa00">[h] Headless</text>
				</Show>
			</Show>

			<box height={1} />
			<text fg="#555555">───────────</text>
			<text fg="#888888">{props.messages.length} messages</text>

			<box flexGrow={1} />
			<Show when={!locked()}>
				<text fg="#ffaa00">[Enter] Lock panel</text>
			</Show>
			<Show when={locked()}>
				<text fg="#00ff88">[Tab] Switch section</text>
				<text fg="#555555">[Esc×2] Unlock</text>
			</Show>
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
	activeProvider: ProviderType | null;
	providerName: string;
	chatMode: ChatMode;
	vimMode: boolean;
	currentStage: AICliStage;
}) {
	// Input lock mechanism: Enter to lock, double-Esc to exit
	const [inputLocked, setInputLocked] = createSignal(false);
	const [lastEscapeTime, setLastEscapeTime] = createSignal(0);

	// Only enable input mode when locked (and not in vim mode - vim handles its own input)
	createEffect(() => {
		if (state.activeTab === "chat" && isPanelEngaged("main")) {
			// Only set input mode if locked and not using vim mode
			if (inputLocked() && !props.vimMode) {
				setInputMode(true);
			} else {
				setInputMode(false);
			}
		} else {
			// Reset lock when leaving panel
			setInputLocked(false);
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
			state.guideOpen ||
			state.exportOpen
		)
			return;
		if (state.activeTab !== "chat") return;
		if (!isPanelEngaged("main")) return;

		// Vim mode handles its own keyboard input when locked
		if (props.vimMode && inputLocked()) {
			// Still handle double-escape to exit
			if (key.name === "escape") {
				const now = Date.now();
				if (now - lastEscapeTime() < 500) {
					setInputLocked(false);
					setFocusedPanel("browser");
				} else {
					setLastEscapeTime(now);
				}
			}
			return;
		}

		// Ctrl+V to toggle vim mode
		if (key.ctrl && key.name === "v") {
			setChatVimMode(!props.vimMode);
			setStatusMessage(props.vimMode ? "Vim mode OFF" : "Vim mode ON");
			return;
		}

		// Enter key: lock input or send message
		if (key.name === "return") {
			if (!inputLocked()) {
				// Lock in to input mode
				setInputLocked(true);
				if (!props.vimMode) {
					setInputMode(true);
				}
				return;
			}
			// If locked and has content, send message
			if (!props.isStreaming && props.input.trim()) {
				props.onSend();
			}
			return;
		}

		// Escape key: clear input or double-escape to exit
		if (key.name === "escape") {
			if (inputLocked()) {
				const now = Date.now();
				const lastEsc = lastEscapeTime();

				if (props.input.trim()) {
					// First escape clears input
					props.onInputChange("");
					setLastEscapeTime(now);
				} else if (now - lastEsc < 500) {
					// Double escape (within 500ms) - exit lock
					setInputLocked(false);
					setInputMode(false);
					setFocusedPanel("browser");
				} else {
					// Single escape on empty - record time for double-escape detection
					setLastEscapeTime(now);
				}
			} else {
				// Not locked, just move to browser
				setFocusedPanel("browser");
			}
			return;
		}
	});

	const getModeDisplay = () => {
		const mode = props.chatMode;
		if (mode === "opencode") return "OpenCode";
		if (mode === "claude-code") return "Claude Code";
		return props.providerName || "LLM";
	};

	const getModeColor = () => {
		const mode = props.chatMode;
		if (mode === "opencode") return "#ffaa00";
		if (mode === "claude-code") return "#ff88ff";
		return "#00ff88";
	};

	// Stage colors for headless mode
	const getStageColor = (stage: AICliStage) => {
		switch (stage) {
			case "thinking": return "#7aa2f7"; // Blue
			case "responding": return "#9ece6a"; // Green
			case "tool_use": return "#e0af68"; // Yellow/Orange
			case "idle": return "#565f89"; // Gray
			default: return "#888888";
		}
	};

	const getStageLabel = (stage: AICliStage) => {
		switch (stage) {
			case "thinking": return "THINKING";
			case "responding": return "RESPONDING";
			case "tool_use": return "TOOL USE";
			case "idle": return "IDLE";
			default: return "...";
		}
	};

	return (
		<box flexDirection="column" flexGrow={1} padding={1}>
			<box flexDirection="row">
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					AI Assistant
				</text>
				<Show when={props.apiConfigured}>
					<text fg={getModeColor()}> ({getModeDisplay()})</text>
				</Show>
				<Show when={props.chatMode !== "llm"}>
					<text fg="#555555"> [headless]</text>
				</Show>
			</box>
			<text fg="#888888">
				Ask about airfoils, aerodynamics, and analysis
			</text>
			<box height={1} />

			<Show
				when={props.apiConfigured}
				fallback={
					<box flexDirection="column" padding={2}>
						<text fg="#ff8800" attributes={TextAttributes.BOLD}>
							No AI Provider Available
						</text>
						<box height={1} />
						<text fg="#888888">
							Configure one of these providers:
						</text>
						<box height={1} />
						<text fg="#00aaff">Local (recommended):</text>
						<text fg="#555555">  • Ollama: ollama serve</text>
						<text fg="#555555">  • llama.cpp: ./server -m model.gguf</text>
						<text fg="#555555">  • LM Studio: Start server</text>
						<text fg="#555555">  • vLLM: python -m vllm.entrypoints.openai.api_server</text>
						<box height={1} />
						<text fg="#00aaff">Cloud:</text>
						<text fg="#555555">  • export ANTHROPIC_API_KEY="sk-ant-..."</text>
						<box height={1} />
						<text fg="#888888">Press 'r' in browser panel to refresh</text>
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
								<box flexDirection="row">
									<text fg={getModeColor()} attributes={TextAttributes.BOLD}>
										{getModeDisplay()}
									</text>
									<Show when={props.chatMode !== "llm"}>
										<text fg={getStageColor(props.currentStage)} attributes={TextAttributes.BOLD}>
											{" "}[{getStageLabel(props.currentStage)}]
										</text>
									</Show>
								</box>
								<box paddingLeft={2}>
									<text>
										{props.streamingResponse || (props.chatMode === "llm" ? "Thinking..." : "")}
									</text>
								</box>
							</box>
						</Show>
					</Show>
				</box>

				{/* Input */}
				<box border height={3} borderColor={inputLocked() ? (props.vimMode ? "#7aa2f7" : "#00aaff") : "#555555"}>
					<Show
						when={props.vimMode}
						fallback={
							<input
								focused={inputLocked()}
								placeholder={
									props.isStreaming
										? "Waiting..."
										: inputLocked()
											? "Type message... (Enter to send, Esc×2 to exit)"
											: "Press Enter to start typing"
								}
								value={props.input}
								onInput={(v) => {
									// Only accept input when locked (prevents keyboard bleed)
									if (inputLocked()) {
										props.onInputChange(v);
									}
								}}
							/>
						}
					>
						<VimInput
							value={props.input}
							onInput={props.onInputChange}
							onSubmit={props.onSend}
							enabled={inputLocked()}
							focused={inputLocked()}
							placeholder={inputLocked() ? "Type message... (Esc×2 to exit)" : "Press Enter to start typing"}
							isStreaming={props.isStreaming}
						/>
					</Show>
				</box>
				<Show when={!inputLocked()}>
					<text fg="#555555">Ctrl+V: Toggle vim mode ({props.vimMode ? "ON" : "OFF"})</text>
				</Show>
			</Show>
		</box>
	);
}

// =============================================================================
// Results Panel (Context + Chat History)
// =============================================================================

type ResultsSection = "context" | "history";

function ResultsPanel(props: {
	messages: ChatMessage[];
	selectedMsgIdx: number;
	onSelectMsgIdx: (idx: number) => void;
	storedSessions: ChatSession[];
	onLoadSession: (id: number) => void;
	onDeleteSession: (id: number) => void;
	onSaveSession: () => void;
}) {
	const [section, setSection] = createSignal<ResultsSection>("context");
	const [selectedSessionIdx, setSelectedSessionIdx] = createSignal(0);
	const [locked, setLocked] = createSignal(false);
	const [lastEscTime, setLastEscTime] = createSignal(0);

	// Reset lock when panel loses focus
	createEffect(() => {
		if (!isPanelEngaged("results")) {
			setLocked(false);
		}
	});

	useKeyboard((key) => {
		// Block when overlays are open
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.guideOpen ||
			state.exportOpen
		)
			return;
		if (state.activeTab !== "chat") return;
		if (!isPanelEngaged("results")) return;

		// Enter to lock or perform action
		if (key.name === "return") {
			if (!locked()) {
				setLocked(true);
				setTabKeyLocal(true);
				return;
			}
			// If locked in history, load session
			if (section() === "history" && props.storedSessions.length > 0) {
				const session = props.storedSessions[selectedSessionIdx()];
				if (session) {
					props.onLoadSession(session.id);
				}
			}
			return;
		}

		// Escape to unlock
		if (key.name === "escape") {
			if (locked()) {
				const now = Date.now();
				if (now - lastEscTime() < 500) {
					setLocked(false);
					setTabKeyLocal(false);
					setFocusedPanel("main");
				} else {
					setLastEscTime(now);
				}
			} else {
				setFocusedPanel("main");
			}
			return;
		}

		// Only allow navigation when locked
		if (!locked()) return;

		switch (key.name) {
			case "tab":
				setSection(section() === "context" ? "history" : "context");
				break;
			case "j":
			case "down":
				if (section() === "context" && props.messages.length > 0) {
					props.onSelectMsgIdx(Math.min(props.selectedMsgIdx + 1, props.messages.length - 1));
				} else if (section() === "history" && props.storedSessions.length > 0) {
					setSelectedSessionIdx(Math.min(selectedSessionIdx() + 1, props.storedSessions.length - 1));
				}
				break;
			case "k":
			case "up":
				if (section() === "context" && props.messages.length > 0) {
					props.onSelectMsgIdx(Math.max(props.selectedMsgIdx - 1, 0));
				} else if (section() === "history" && props.storedSessions.length > 0) {
					setSelectedSessionIdx(Math.max(selectedSessionIdx() - 1, 0));
				}
				break;
			case "g":
				// Shift+G (bottom) arrives as name "g" + shift, not "G".
				if (key.shift) {
					if (section() === "context" && props.messages.length > 0) {
						props.onSelectMsgIdx(props.messages.length - 1);
					} else if (section() === "history" && props.storedSessions.length > 0) {
						setSelectedSessionIdx(props.storedSessions.length - 1);
					}
				} else if (section() === "context") {
					props.onSelectMsgIdx(0);
				} else if (section() === "history") {
					setSelectedSessionIdx(0);
				}
				break;
			case "d":
				if (section() === "history" && props.storedSessions.length > 0) {
					const session = props.storedSessions[selectedSessionIdx()];
					if (session) {
						props.onDeleteSession(session.id);
						if (selectedSessionIdx() >= props.storedSessions.length - 1) {
							setSelectedSessionIdx(Math.max(0, props.storedSessions.length - 2));
						}
					}
				}
				break;
			case "s":
				if (section() === "history") {
					props.onSaveSession();
				}
				break;
		}
	});

	return (
		<box padding={1} flexDirection="column">
			{/* Section Tabs */}
			<box flexDirection="row">
				<text
					fg={section() === "context" ? "#00aaff" : "#555555"}
					attributes={section() === "context" ? TextAttributes.BOLD : 0}
				>
					[Context]
				</text>
				<text fg="#555555"> </text>
				<text
					fg={section() === "history" ? "#00ff88" : "#555555"}
					attributes={section() === "history" ? TextAttributes.BOLD : 0}
				>
					[History]
				</text>
			</box>
			<box height={1} />

			{/* Context Section */}
			<Show when={section() === "context"}>
				<Show
					when={state.selectedAirfoil}
					fallback={<text fg="#555555">No airfoil</text>}
				>
					<text fg="#00aaff">{state.selectedAirfoil?.name}</text>
				</Show>

				<Show when={state.currentResult}>
					<text fg="#555555">
						CL: {state.currentResult?.CL.toFixed(4)} CD: {state.currentResult?.CD.toFixed(5)}
					</text>
				</Show>

				<Show when={state.analysisSettings}>
					<text fg="#555555">
						Re: {state.analysisSettings?.Re.toExponential(1)}
					</text>
				</Show>

				<box height={1} />
				<text fg="#888888">Messages ({props.messages.length}):</text>

				<Show
					when={props.messages.length > 0}
					fallback={<text fg="#555555">No messages yet</text>}
				>
					<For each={props.messages}>
						{(msg, idx) => {
							const isSelected = () => idx() === props.selectedMsgIdx;
							const isUser = () => msg.role === "user";
							const preview = () => {
								const content = msg.content;
								return content.length > 22 ? content.slice(0, 22) + "..." : content;
							};

							return (
								<box>
									<text
										fg={isSelected() ? (isUser() ? "#00aaff" : "#00ff88") : "#555555"}
										attributes={isSelected() ? TextAttributes.BOLD : 0}
									>
										{isSelected() ? ">" : " "}{isUser() ? "U" : "A"}: {preview()}
									</text>
								</box>
							);
						}}
					</For>
				</Show>
			</Show>

			{/* History Section - Stored Sessions */}
			<Show when={section() === "history"}>
				<text fg="#888888">Saved Sessions:</text>
				<Show
					when={props.storedSessions.length > 0}
					fallback={
						<box flexDirection="column" paddingTop={1}>
							<text fg="#555555">No saved sessions</text>
							<text fg="#555555">[s] Save current</text>
						</box>
					}
				>
					<For each={props.storedSessions}>
						{(session, idx) => {
							const isSelected = () => idx() === selectedSessionIdx();
							const formatDate = () => {
								const d = session.updatedAt;
								return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
							};

							return (
								<box flexDirection="column">
									<box>
										<text
											fg={isSelected() ? "#00ff88" : "#666666"}
											attributes={isSelected() ? TextAttributes.BOLD : 0}
										>
											{isSelected() ? ">" : " "}{session.name.slice(0, 20)}
										</text>
									</box>
									<Show when={isSelected()}>
										<box paddingLeft={2}>
											<text fg="#555555">
												{session.messageCount} msgs • {formatDate()}
											</text>
										</box>
									</Show>
								</box>
							);
						}}
					</For>
				</Show>
			</Show>

			<box flexGrow={1} />
			<text fg="#555555">───────────</text>
			<Show when={!locked()}>
				<text fg="#ffaa00">[Enter] Lock panel</text>
			</Show>
			<Show when={locked()}>
				<text fg="#00ff88">[Tab] Switch</text>
				<Show when={section() === "context" && props.messages.length > 0}>
					<text fg="#555555">[j/k] Navigate</text>
				</Show>
				<Show when={section() === "history"}>
					<text fg="#555555">[s] Save [Enter] Load</text>
					<Show when={props.storedSessions.length > 0}>
						<text fg="#555555">[d] Delete</text>
					</Show>
				</Show>
				<text fg="#555555">[Esc×2] Unlock</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Main Chat Tab Export
// =============================================================================

export function ChatTab() {
	// =========================================================================
	// Global State Accessors (persisted across tab switches)
	// =========================================================================
	// Use global state for messages, input, streaming - these persist
	const messages = () => state.chatMessages;
	const setMessages = (msgs: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => {
		if (typeof msgs === "function") {
			setChatMessages(msgs(state.chatMessages));
		} else {
			setChatMessages(msgs);
		}
	};
	const input = () => state.chatInput;
	const setInput = (val: string) => setChatInput(val);
	const isStreaming = () => state.chatStreaming;
	const setIsStreaming = (val: boolean) => setChatStreaming(val);
	const streamingResponse = () => state.chatStreamingResponse;
	const setStreamingResponse = (val: string | ((prev: string) => string)) => {
		if (typeof val === "function") {
			setChatStreamingResponse(val(state.chatStreamingResponse));
		} else {
			setChatStreamingResponse(val);
		}
	};
	const chatMode = () => state.chatMode;
	const setChatMode = (mode: ChatMode) => setGlobalChatMode(mode);
	const currentSessionId = () => state.chatSessionId;
	const setCurrentSessionId = (id: number | null) => setChatSessionId(id);

	// =========================================================================
	// Local UI State (doesn't need to persist across tab switches)
	// =========================================================================
	const [apiConfigured, setApiConfigured] = createSignal(false);

	// Provider state
	const [providers, setProviders] = createSignal<ProviderStatus[]>([]);
	const [activeProvider, setActiveProvider] = createSignal<ProviderType | null>(null);
	const [providerIdx, setProviderIdx] = createSignal(0);
	const [detecting, setDetecting] = createSignal(true);

	// AI CLI Tools state
	const [aiCliTools, setAiCliTools] = createSignal<AICliStatus[]>([]);
	const [cliIdx, setCliIdx] = createSignal(0);
	const [installing, setInstalling] = createSignal(false);

	// Stage tracking for headless mode
	const [currentStage, setCurrentStage] = createSignal<AICliStage>("idle");

	// Message selection for history panel
	const [selectedMsgIdx, setSelectedMsgIdx] = createSignal(0);

	// Chat history state (SQLite-backed)
	const [storedSessions, setStoredSessions] = createSignal<ChatSession[]>([]);
	const chatDB = getChatHistoryDB();

	// Auto-select latest message when messages change
	createEffect(() => {
		const msgCount = messages().length;
		if (msgCount > 0) {
			setSelectedMsgIdx(msgCount - 1);
		}
	});

	// Load stored sessions from SQLite
	const loadStoredSessions = () => {
		try {
			const sessions = chatDB.listSessions();
			setStoredSessions(sessions);
		} catch (err) {
			/* session list load failure is non-fatal — UI shows empty list */
			console.error("Failed to load stored chat sessions:", err);
		}
	};

	// Start a new chat session
	const startNewSession = () => {
		const provider = activeProvider();
		const sessionId = chatDB.startNewSession({
			provider: provider || undefined,
		});
		setCurrentSessionId(sessionId);
		setMessages([]);
		return sessionId;
	};

	// Auto-name session after first exchange
	const tryAutoName = async (sessionId: number) => {
		if (!chatDB.needsAutoName(sessionId)) return;

		const firstMessage = chatDB.getFirstUserMessage(sessionId);
		if (!firstMessage) return;

		try {
			const name = await generateChatName(firstMessage);
			chatDB.updateSessionName(sessionId, name);
			loadStoredSessions(); // Refresh list
		} catch {
			/* auto-naming is best-effort — fallback name is already set by generateChatName */
		}
	};

	const detectProviders = async () => {
		setDetecting(true);
		try {
			// Detect both LLM providers and AI CLI tools in parallel
			const [statuses, cliStatuses] = await Promise.all([
				getProviderStatuses(),
				checkAllTools(),
			]);

			setProviders(statuses);
			setAiCliTools(cliStatuses);

			// Auto-select first available provider if none selected
			if (!activeProvider()) {
				const firstAvailable = statuses.find(p => p.available);
				if (firstAvailable) {
					selectProvider(firstAvailable.type);
				}
			}

			setApiConfigured(statuses.some(p => p.available));
		} catch (err) {
			setStatusMessage(`Provider detection failed: ${err}`);
		} finally {
			setDetecting(false);
		}
	};

	const selectProvider = (type: ProviderType) => {
		const provider = providers().find(p => p.type === type);
		if (!provider?.available) {
			setStatusMessage(`${provider?.displayName || type} is not available`);
			return;
		}

		setActiveProvider(type);
		setChatMode("llm"); // Switch to LLM mode when selecting a provider

		// Configure the provider with discovered baseUrl for local providers
		try {
			setDefaultProvider({
				type,
				model: type === "anthropic" ? "claude-sonnet-4-20250514" : "default",
				baseUrl: provider.baseUrl, // Pass the discovered URL (e.g., port 9999 for llama.cpp)
			});
			setStatusMessage(`Switched to ${provider.displayName}${provider.baseUrl ? ` (${provider.baseUrl})` : ""}`);
			setApiConfigured(true);
		} catch (err) {
			setStatusMessage(`Failed to configure ${provider.displayName}: ${err}`);
		}
	};

	const getActiveProviderName = () => {
		const active = activeProvider();
		if (!active) return "";
		const provider = providers().find(p => p.type === active);
		return provider?.displayName || active;
	};

	onMount(async () => {
		detectProviders();
		loadStoredSessions();

		// Only start a new session if there isn't one active (preserves state across tab switches)
		if (!currentSessionId()) {
			startNewSession();
		}
	});

	const handleSend = async () => {
		const text = input().trim();
		if (!text || isStreaming()) return;

		// Ensure we have a session
		let sessionId = currentSessionId();
		if (!sessionId) {
			sessionId = startNewSession();
		}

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
		setCurrentStage("thinking"); // Reset stage for headless mode

		// Save user message to DB
		chatDB.addMessage(sessionId, "user", text);

		const mode = chatMode();

		// Handle AI CLI tools (OpenCode, Claude Code) in headless mode
		if (mode === "opencode" || mode === "claude-code") {
			try {
				const provider = createAICliProvider(mode as AICliTool);
				const context = buildContextFromState();

				await provider.streamExecute(
					{
						prompt: text,
						context,
					},
					{
						onToken: (token) => {
							setStreamingResponse((prev) => prev + token);
						},
						onComplete: (response) => {
							const content = response.content || "";
							const assistantMessage: ChatMessage = {
								role: "assistant",
								content,
								timestamp: new Date(),
							};
							setMessages((prev) => [...prev, assistantMessage]);
							setStreamingResponse("");
							setIsStreaming(false);
							setCurrentStage("idle");

							// Save to DB and try auto-naming
							const sid = currentSessionId();
							if (sid) {
								chatDB.addMessage(sid, "assistant", content);
								tryAutoName(sid);
								loadStoredSessions();
							}
						},
						onError: (error) => {
							setStatusMessage(`${getToolDisplayName(mode as AICliTool)} Error: ${error.message}`);
							setIsStreaming(false);
							setStreamingResponse("");
							setCurrentStage("idle");
						},
						onToolCall: (toolCall) => {
							setStatusMessage(`Tool call: ${toolCall.name}`);
						},
						onStageChange: (stage) => {
							setCurrentStage(stage);
						},
					} as AICliStreamCallbacks,
				);
			} catch (err) {
				setStatusMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
				setIsStreaming(false);
				setStreamingResponse("");
			}
			return;
		}

		// Standard LLM provider mode
		const provider = getDefaultProvider();
		if (!provider) {
			setStatusMessage("No AI provider configured. Select a provider first.");
			setIsStreaming(false);
			return;
		}

		const context: ChatContext = {
			selectedAirfoil: state.selectedAirfoil ?? undefined,
			currentResult: state.currentResult ?? undefined,
			currentPolar: state.currentPolar ?? undefined,
			analysisSettings: state.analysisSettings,
		};

		// Stream response using the active provider
		await provider.streamChat([...messages(), userMessage], context, {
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

				// Save to DB and try auto-naming
				const sid = currentSessionId();
				if (sid) {
					chatDB.addMessage(sid, "assistant", fullResponse);
					tryAutoName(sid);
					loadStoredSessions();
				}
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
		startNewSession(); // Start fresh session
		setStatusMessage("Chat cleared");
	};

	// Save current chat (it's already saved, just update the name if needed)
	const saveSession = async (name?: string) => {
		const sid = currentSessionId();
		if (!sid || messages().length === 0) {
			setStatusMessage("No messages to save");
			return;
		}

		try {
			if (name) {
				chatDB.updateSessionName(sid, name);
			}
			loadStoredSessions();
			const session = chatDB.getSession(sid);
			setStatusMessage(`Session saved: ${session?.name || "Chat"}`);
		} catch (err) {
			setStatusMessage(`Failed to save session: ${err}`);
		}
	};

	// Load a stored session
	const loadSession = (sessionId: number) => {
		try {
			const msgs = chatDB.getMessages(sessionId);
			const session = chatDB.getSession(sessionId);
			if (session) {
				setCurrentSessionId(sessionId);
				chatDB.setCurrentSessionId(sessionId);
				setMessages(msgs);
				setStatusMessage(`Loaded: ${session.name}`);
			}
		} catch (err) {
			setStatusMessage(`Failed to load session: ${err}`);
		}
	};

	// Delete a stored session
	const deleteSession = (sessionId: number) => {
		try {
			// If deleting current session, start a new one
			if (sessionId === currentSessionId()) {
				startNewSession();
			}
			chatDB.deleteSession(sessionId);
			loadStoredSessions();
			setStatusMessage("Session deleted");
		} catch (err) {
			setStatusMessage(`Failed to delete: ${err}`);
		}
	};

	const handleInstallTool = async (tool: AICliTool) => {
		setInstalling(true);
		setStatusMessage(`Installing ${getToolDisplayName(tool)}...`);

		try {
			const result = tool === "opencode"
				? await installOpenCode({
					onProgress: (msg) => setStatusMessage(msg),
					onError: (err) => setStatusMessage(`Error: ${err}`),
				})
				: await installClaudeCode({
					onProgress: (msg) => setStatusMessage(msg),
					onError: (err) => setStatusMessage(`Error: ${err}`),
				});

			if (result.success) {
				setStatusMessage(`${getToolDisplayName(tool)} installed successfully!`);
				// Refresh to update status
				await detectProviders();
			} else {
				setStatusMessage(`Failed to install: ${result.error}`);
			}
		} catch (err) {
			setStatusMessage(`Installation failed: ${err}`);
		} finally {
			setInstalling(false);
		}
	};

	const handleLaunchTool = (tool: AICliTool) => {
		// Set the chat mode to use this AI CLI tool in headless mode
		const toolStatus = aiCliTools().find(t => t.tool === tool);
		if (toolStatus?.installed) {
			setChatMode(tool as ChatMode);
			setActiveProvider(null); // Clear LLM provider when using CLI tool
			setStatusMessage(`Chat mode: ${getToolDisplayName(tool)} (headless)`);
		} else {
			setStatusMessage(`${getToolDisplayName(tool)} is not installed. Press [i] to install.`);
		}
	};

	const handleLaunchInteractive = async (tool: AICliTool) => {
		// Launch the tool interactively in a NEW terminal window with project context
		const toolStatus = aiCliTools().find(t => t.tool === tool);
		if (!toolStatus?.installed) {
			setStatusMessage(`${getToolDisplayName(tool)} is not installed. Press [i] to install.`);
			return;
		}

		const cwd = process.cwd();
		// Pass project path to opencode/claude so it opens with project context
		const cmd = tool === "opencode" ? "opencode" : "claude";

		// Try $TERMINAL env var first (user's preferred terminal)
		const defaultTerminal = process.env.TERMINAL;
		if (defaultTerminal) {
			try {
				// xdg-terminal-exec: just pass command directly, no -- needed
				Bun.spawn([defaultTerminal, cmd, cwd], {
					cwd,
					stdin: "ignore",
					stdout: "ignore",
					stderr: "ignore",
				});
				setStatusMessage(`Launched ${getToolDisplayName(tool)} in ${cwd}`);
				return;
			} catch {
				/* default terminal launch failed — fall through to try other terminal emulators */
			}
		}

		// Fallback terminal emulators
		const terminalCmds: [string, string[]][] = [
			// XDG default - just pass command directly
			["xdg-terminal-exec", [cmd, cwd]],
			// Ghostty
			["ghostty", ["-e", cmd, cwd]],
			// GNOME Terminal
			["gnome-terminal", ["--", cmd, cwd]],
			// Konsole
			["konsole", ["-e", cmd, cwd]],
			// Kitty
			["kitty", ["--detach", cmd, cwd]],
			// xterm fallback
			["xterm", ["-e", cmd, cwd]],
		];

		for (const [terminal, args] of terminalCmds) {
			try {
				const which = Bun.spawnSync(["which", terminal]);
				if (which.exitCode !== 0) continue;

				Bun.spawn([terminal, ...args], {
					cwd,
					stdin: "ignore",
					stdout: "ignore",
					stderr: "ignore",
				});

				setStatusMessage(`Launched ${getToolDisplayName(tool)} in new terminal`);
				return;
			} catch {
				/* this terminal emulator failed or not found — try next one in list */
			}
		}

		setStatusMessage(`No terminal emulator found to launch ${getToolDisplayName(tool)}`);
	};

	return {
		browser: (
			<ProviderPanel
				providers={providers()}
				selectedProvider={activeProvider()}
				selectedIdx={providerIdx()}
				detecting={detecting()}
				messages={messages()}
				aiCliTools={aiCliTools()}
				selectedCliIdx={cliIdx()}
				installing={installing()}
				onSelectIdx={setProviderIdx}
				onSelectCliIdx={setCliIdx}
				onSelectProvider={selectProvider}
				onInstallTool={handleInstallTool}
				onLaunchTool={handleLaunchTool}
				onLaunchInteractive={handleLaunchInteractive}
				onRefresh={detectProviders}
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
				apiConfigured={apiConfigured() || chatMode() !== "llm"}
				activeProvider={activeProvider()}
				providerName={getActiveProviderName()}
				chatMode={chatMode()}
				vimMode={state.chatVimMode}
				currentStage={currentStage()}
			/>
		),
		results: (
			<ResultsPanel
				messages={messages()}
				selectedMsgIdx={selectedMsgIdx()}
				onSelectMsgIdx={setSelectedMsgIdx}
				storedSessions={storedSessions()}
				onLoadSession={loadSession}
				onDeleteSession={deleteSession}
				onSaveSession={() => saveSession()}
			/>
		),
	};
}
