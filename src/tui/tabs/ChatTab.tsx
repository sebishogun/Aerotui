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

import { type ScrollBoxRenderable, SyntaxStyle, TextAttributes } from "@opentui/core";
import { logError } from "../logger";
import { useKeyboard, useRenderer } from "@opentui/solid";
import {
	type JSX,
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onMount,
} from "solid-js";
import { formatContext, type ChatContext } from "../../ai/client";
import type {
	ChatToolCall,
	ChatToolDefinition,
	ChatToolExecutionResult,
	ChatToolRuntime,
	ToolApprovalDecision,
	ToolApprovalPolicy,
} from "../../ai/tools";
import type { ChatMessage } from "../../core/types";
import { interruptChatRequest } from "../chat-session-actions";
import {
	LLM_SLASH_COMMANDS,
	exportChatTranscript,
	formatLlmHelpMarkdown,
	formatToolPolicyLabel,
	parseLlmSlashCommand,
	parseToolPolicyArg,
} from "../../chat/llm-commands";
import {
	CHAT_TOOL_DEFINITIONS,
	executeChatTool,
	formatToolCallPreview,
	formatToolProvenanceLines,
	shouldAutoApprove,
} from "../../chat/tool-runtime";
import { cfdControls } from "../stores/cfdControlsStore";
import { feaSolve } from "../stores/vspStore";
import { safetyFactor as feaSafetyFactor } from "../../integrations/openvsp/fea-solve";
import {
	type ChatArtifact,
	type ChatArtifactDiff,
	type ChatArtifactModelState,
	attachArtifactsToMessage,
	collectTurnArtifacts,
	restoreParametric,
	restoreVsp3,
	snapshotWorkspace,
	type WorkspaceSnapshot,
} from "../../chat/artifacts";
import { CHAT_INFLATE_BATCH } from "../../chat/scrollback";
import { planJump } from "../../chat/search";
import { ChatSearchOverlay } from "../components/ChatSearchOverlay";
import { ChatHelpOverlay } from "../components/ChatHelpOverlay";
import { themedScrollbarOptions } from "../components/ui";
import { SlashMenu, filterSlashCommands } from "../components/SlashMenu";
import {
	type ModelArtifactRender,
	artifactPairLabels,
	artifactStageLabel,
	chatTimeLabel,
	groupModelArtifacts,
} from "../../chat/artifact-render";
import { ArtifactDiffBlock } from "../components/ArtifactDiffBlock";
import { ArtifactImage } from "../components/ArtifactImage";
import { KittySceneImage, type SceneLayer } from "../components/KittySceneImage";
import { findCommand, parseInput } from "../components/CommandMode";
import { computeBounds } from "../../visualization/gpu-renderer";
import { orientSpanHorizontal, trianglesToPositions } from "../../visualization/fea-preview";
import type { Triangle } from "../../visualization/stl-wireframe";

// Detection cache — module-level, so it survives the tab's remounts (the tab
// unmounts on every switch). Backends are probed ONCE per app session, on the
// first Chat-tab visit; `r` (refresh) and a post-install force a re-run.
let detectionCache: {
	providers: ProviderStatus[];
	cliTools: AICliStatus[];
} | null = null;

// Built-in LLM tool approval policy persists across tab remounts.
const [llmToolPolicy, setLlmToolPolicy] = createSignal<ToolApprovalPolicy>("ask");

export interface PendingToolApproval {
	readonly call: ChatToolCall;
	readonly definition: ChatToolDefinition;
	readonly preview: string;
}
import {
	type ProviderType,
	type ProviderStatus,
	PROVIDER_DISPLAY_NAMES,
	defaultModelForProvider,
	getProviderConfig,
	getProviderStatuses,
	createProvider,
	setDefaultProvider,
	getDefaultProvider,
} from "../../ai/providers";
import {
	deselectPanel,
	openModelPalette,
	agentModels,
	agentEfforts,
	setActiveTab,
	setAgentEffort,
	focusAndEngagePanel,
	setInputMode,
	setStatusMessage,
	setTabKeyLocal,
	isPanelEngaged,
	setChatSlashMenuDismissed,
	setChatSlashMenuOpen,
	state,
	// Chat actions for persistent state
	addChatMessage,
	setChatMessages,
	clearChatMessages,
	inflateOlderChatBatch,
	setChatInput,
	openChatSearch,
	setChatMode as setGlobalChatMode,
	setChatStreaming,
	setChatStreamingResponse,
	appendChatStreamingResponse,
	WORKING_SPINNER_GLYPHS,
	appendChatThinking,
	resetChatThinking,
	advanceWorkingFrame,
	setEditorVimMode,
	isAnyOverlayOpen,
	// Backend choice + agent session key live in the STORE so they survive tab
	// switches (the tab unmounts per visit; local signals reset and silently
	// re-selected the first LLM / restarted agent sessions).
	setChatProvider,
	setChatHeadlessSessionKey,
	beginChatRequest,
	cancelActiveChatRequest,
	completeChatRequest,
	isChatRequestActive,
	openWingDesigner,
	setVspDesignerPreload,
	openChatHelp,
	closeChatHelp,
} from "../stores/appStore";
import { VimInput } from "../components/VimInput";
import { isTutorialActive } from "../../tutorials/store";
import {
	type AICliStatus,
	type AICliTool,
	type AICliStreamCallbacks,
	type AICliStage,
	AGENTS,
	getAgent,
	checkAllTools,
	installAICliTool,
	getToolDisplayName,
	createAICliProvider,
	buildContextFromState,
} from "../../integrations/ai-cli";
import { prefetchAgentCommandHelp } from "../../integrations/ai-cli/commands";
import { getChatHistoryDB, type ChatSession } from "../../data/chat-history-db";
import {
	deleteChatSession as deleteStoredChatSession,
	loadChatSession as loadStoredChatSession,
	startChatSession,
} from "../chat-session-actions";
import { generateChatName } from "../../core/chat-auto-namer";
import { spawn as nodeSpawn, spawnSync as nodeSpawnSync } from "node:child_process";

// =============================================================================
// Types
// =============================================================================

type ChatMode = "llm" | AICliTool;

// =============================================================================
// Chat Message Component
// =============================================================================

// One shared syntax style per renderer for markdown code highlighting. Created lazily
// (it needs the active renderer's native context) and cached; `false` means it failed → plain text.
const _mdStyles = new WeakMap<object, SyntaxStyle | false>();
function mdStyle(renderer: ReturnType<typeof useRenderer>): SyntaxStyle | undefined {
	let cached = _mdStyles.get(renderer);
	if (cached === undefined) {
		try {
			cached = SyntaxStyle.create(renderer.nativeScene);
		} catch {
			cached = false;
		}
		_mdStyles.set(renderer, cached);
	}
	return cached || undefined;
}

/** Render a string as markdown (bold, headings, tables, code), or plain text if
 *  the markdown renderer isn't available. */
function MarkdownText(props: { content: string; streaming?: boolean }) {
	const renderer = useRenderer();
	const style = mdStyle(renderer);
	return (
		<Show when={style} fallback={<text>{props.content}</text>}>
			<markdown
				content={props.content}
				syntaxStyle={style as SyntaxStyle}
				// Wrap/shrink tables to the (narrow) chat panel instead of overflowing
				// it; word-wrap long cells. streaming=true tolerates half-written
				// tables/markdown while tokens are still arriving.
				tableOptions={{ widthMode: "full", wrapMode: "word" }}
				streaming={props.streaming}
			/>
		</Show>
	);
}

/** Shared assistant bubble shell: soft background + border (opencode-style). */
function AssistantBlock(props: { children: JSX.Element }): JSX.Element {
	return (
		<box
			border
			borderColor="#333333"
			backgroundColor="#0d0d22"
			paddingLeft={1}
			paddingRight={1}
			flexDirection="column"
			width="100%"
		>
			{props.children}
		</box>
	);
}

/** Exported for the golden-frame harness (Task 13) — the chat bubble surface. */
export function MessageBubble(props: { message: ChatMessage }) {
	const isUser = () => props.message.role === "user";
	const author = () => (isUser() ? "You" : (props.message.author ?? "Assistant"));
	const artifacts = () => props.message.artifacts ?? [];
	const modelImages = createMemo(() => groupModelArtifacts(artifacts()));
	const diffArtifacts = () =>
		artifacts().filter((a): a is ChatArtifactDiff => a.kind === "diff");
	const showTimestamps = () => state.chatShowTimestamps;
	const boxActive = () => state.activeTab === "chat";
	const timestampLabel = (ms: number): string | null =>
		showTimestamps() ? chatTimeLabel(ms) : null;

	// Deterministic per-image ids: `at` + list index + side. Unique per image
	// instance, stable across renders (golden-test friendly).
	const baseId = (render: ModelArtifactRender, idx: number): string =>
		`chat-art-${render.kind === "pair" ? render.pair.after.at : render.state.at}-${idx}`;
	const kittyImageId = (boxId: string): number => {
		let h = 0;
		for (let i = 0; i < boxId.length; i++) h = (h * 31 + boxId.charCodeAt(i)) >>> 0;
		return h;
	};
	const captionFor = (stageLabel: string, label: string | undefined, at: number): string => {
		const bits = [stageLabel];
		if (label) bits.push(label);
		const t = timestampLabel(at);
		if (t) bits.push(t);
		return bits.join(" · ");
	};

	// Deterministic id per message — search jumps find the bubble in the
	// message scrollbox via scrollChildIntoView. Id-less messages (mid-stream
	// bypass) don't get one: they can't be jump targets.
	const bubbleId = () => (props.message.id ? `chat-msg-${props.message.id}` : undefined);

	return (
		<box id={bubbleId()} flexDirection="column" marginBottom={1} width="100%">
			{/* Meta row: author · time (time only when the timestamp toggle is on). */}
			<box flexDirection="row" flexShrink={0}>
				<text
					fg={isUser() ? "#00aaff" : "#00ff88"}
					attributes={TextAttributes.BOLD}
				>
					{author()}
				</text>
				<Show when={timestampLabel(props.message.timestamp.getTime())}>
					{(t: () => string) => <text fg="#555555"> · {t()}</text>}
				</Show>
				<Show when={props.message.interrupted}>
					<text fg="#ffaa00"> · Interrupted</text>
				</Show>
			</box>
			{/* Assistant: bordered block with embedded artifacts; user: plain text. */}
			<Show when={!isUser()} fallback={<text>{props.message.content}</text>}>
				<AssistantBlock>
					{/* Model before/after pairs + singles, then diff blocks. */}
					<For each={modelImages()}>
						{(render, idx) => {
							if (render.kind === "pair") {
								const [labelBefore, labelAfter] = artifactPairLabels(render.pair);
								const base = baseId(render, idx());
								return (
									<box flexDirection="row" gap={2} flexShrink={0}>
										<box flexDirection="column" flexShrink={0}>
											<ArtifactImage
												artifact={render.pair.before}
												boxId={`${base}-b`}
												imageId={kittyImageId(`${base}-b`)}
												active={boxActive}
											/>
											<text fg="#888888">
												{captionFor(labelBefore, render.pair.label, render.pair.before.at)}
											</text>
										</box>
										<box flexDirection="column" flexShrink={0}>
											<ArtifactImage
												artifact={render.pair.after}
												boxId={`${base}-a`}
												imageId={kittyImageId(`${base}-a`)}
												active={boxActive}
											/>
											<text fg="#888888">
												{captionFor(labelAfter, render.pair.label, render.pair.after.at)}
											</text>
										</box>
									</box>
								);
							}
							const base = baseId(render, idx());
							return (
								<box flexDirection="column" flexShrink={0}>
									<ArtifactImage
										artifact={render.state}
										boxId={base}
										imageId={kittyImageId(base)}
										active={boxActive}
									/>
									<text fg="#888888">
										{captionFor(
											artifactStageLabel(render.state.stage),
											render.state.label,
											render.state.at,
										)}
									</text>
								</box>
							);
						}}
					</For>
					<For each={diffArtifacts()}>
						{(diff) => <ArtifactDiffBlock artifact={diff} />}
					</For>
					{/* Render assistant replies as markdown (bold, headings, tables, code);
					    keep the user's own text literal so their `*`/`#` aren't reformatted. */}
					<MarkdownText content={props.message.content} />
				</AssistantBlock>
			</Show>
		</box>
	);
}

// =============================================================================
// Provider Selection Panel (Browser)
// =============================================================================

type PanelSection = "providers" | "ai-tools";

export function ProviderPanel(props: {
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
	onCycleEffort: (tool: AICliTool) => void;
	onRefresh: () => void;
	onClear: () => void;
}) {
	// Default to the AI agents (OpenCode is the recommended default).
	const [section, setSection] = createSignal<PanelSection>("ai-tools");
	let detailsScroll: ScrollBoxRenderable | undefined;
	let revealTimer: ReturnType<typeof setTimeout> | undefined;
	const revealSelection = () => {
		if (revealTimer) clearTimeout(revealTimer);
		revealTimer = setTimeout(() => {
			const index = section() === "providers" ? props.selectedIdx : props.selectedCliIdx;
			detailsScroll?.scrollChildIntoView(`chat-${section()}-${index}`);
		}, 0);
	};
	createEffect(() => {
		section();
		props.selectedIdx;
		props.selectedCliIdx;
		props.detecting;
		revealSelection();
	});
	onCleanup(() => { if (revealTimer) clearTimeout(revealTimer); });

	const totalProviderItems = () => props.providers.length;
	const totalCliItems = () => props.aiCliTools.length;

	// While the browser OR results panel is engaged, claim Tab (and h/l) for in-panel
	// use — section switching + agent actions — instead of switching app tabs/panels.
	// Released the moment you Esc out, so free-nav works again. (Esc itself is handled
	// by the global handler, which deselects an engaged non-input panel.) Managed here
	// once — the browser panel is always mounted — to avoid two effects racing.
	createEffect(() => {
		setTabKeyLocal(
			state.activeTab === "chat" &&
				(isPanelEngaged("browser") || isPanelEngaged("results")),
		);
	});

	useKeyboard((key) => {
		// Block when overlays are open — derived from the overlay registry
		// (hand-written boolean lists here missed every newly added overlay).
		if (isAnyOverlayOpen()) return;
		if (state.activeTab !== "chat") return;
		// Act whenever the panel is engaged — one step (focus + Enter), no inner lock.
		if (!isPanelEngaged("browser")) return;

		switch (key.name) {
			case "pageup":
			case "pagedown":
				key.stopPropagation();
				detailsScroll?.scrollBy((key.name === "pageup" ? -1 : 1) * Math.max(1, (detailsScroll?.viewport.height ?? 1) - 1));
				break;
			case "tab":
				setSection(section() === "providers" ? "ai-tools" : "providers");
				detailsScroll?.scrollTo(0);
				break;
			case "return":
				// Providers: select. Agents: explicit o/h launch (Enter is a no-op so
				// the keypress that engaged the panel doesn't trip an action).
				if (section() === "providers") {
					const provider = props.providers[props.selectedIdx];
					if (provider?.available) props.onSelectProvider(provider.type);
				}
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
			case "m":
				// Open the model palette for the selected agent.
				if (section() === "ai-tools") {
					const tool = props.aiCliTools[props.selectedCliIdx];
					if (tool?.installed) openModelPalette(tool.tool);
				}
				break;
			case "e":
				// Cycle the reasoning/thinking effort for the selected agent.
				if (section() === "ai-tools") {
					const tool = props.aiCliTools[props.selectedCliIdx];
					if (tool?.installed) props.onCycleEffort(tool.tool);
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
		if (p.type === "aerotui-cloud") return "in dev";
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
		<box padding={1} flexDirection="column" flexGrow={1} minHeight={0}>
			{/* Section Tabs */}
			<box flexDirection="row" flexShrink={0}>
				<text flexShrink={0}
					fg={section() === "providers" ? "#00aaff" : "#555555"}
					attributes={section() === "providers" ? TextAttributes.BOLD : 0}
				>
					[LLM]
				</text>
				<text flexShrink={0} fg="#555555"> </text>
				<text flexShrink={0}
					fg={section() === "ai-tools" ? "#ffaa00" : "#555555"}
					attributes={section() === "ai-tools" ? TextAttributes.BOLD : 0}
				>
					[AI CLI]
				</text>
			</box>
			<box height={1} flexShrink={0} />

			{/* Scroll the (variable-height) provider/agent content so a long agent
			    description scrolls instead of compressing or overlapping the rows.
			    Paging and a visible scrollbar make the full agent guide reachable. */}
			<scrollbox
				id="chat-provider-details"
				ref={(node: ScrollBoxRenderable) => { detailsScroll = node; }}
				onSizeChange={revealSelection}
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
			<Show when={props.detecting}>
				<text flexShrink={0} fg="#ffaa00">Detecting...</text>
			</Show>

			{/* LLM Providers Section */}
			<Show when={!props.detecting && section() === "providers"}>
				<text flexShrink={0} fg="#888888">LLM Providers:</text>
				<For each={props.providers}>
					{(provider, idx) => (
						<box id={`chat-providers-${idx()}`} flexDirection="column" flexShrink={0}>
							<text flexShrink={0}
								fg={idx() === props.selectedIdx ? getStatusColor(provider) : "#666666"}
								attributes={idx() === props.selectedIdx ? TextAttributes.BOLD : 0}
							>
								{idx() === props.selectedIdx ? ">" : " "}[{getStatusIcon(provider)}] {provider.displayName}
							</text>
							<Show when={idx() === props.selectedIdx && provider.baseUrl}>
								<text flexShrink={0} fg="#555555"> :{provider.baseUrl?.split(":").pop()}</text>
							</Show>
						</box>
					)}
				</For>

				<Show when={props.providers.some(p => p.available && p.models?.length)}>
					<box height={1} flexShrink={0} />
					<text flexShrink={0} fg="#555555">Models:</text>
					<For each={props.providers.filter(p => p.type === props.selectedProvider && p.models?.length)}>
						{(p) => (
							<For each={p.models?.slice(0, 3)}>
								{(model) => <text flexShrink={0} fg="#666666">  {model}</text>}
							</For>
						)}
					</For>
				</Show>
			</Show>

			{/* AI CLI Tools Section */}
			<Show when={!props.detecting && section() === "ai-tools"}>
				<text flexShrink={0} fg="#888888">AI Coding Agents:</text>
				<For each={props.aiCliTools}>
					{(tool, idx) => (
						<box id={`chat-ai-tools-${idx()}`} flexDirection="column" flexShrink={0}>
							<text flexShrink={0}
								fg={idx() === props.selectedCliIdx ? getCliColor(tool) : "#666666"}
								attributes={idx() === props.selectedCliIdx ? TextAttributes.BOLD : 0}
							>
								{idx() === props.selectedCliIdx ? ">" : " "}[{getCliIcon(tool)}] {AGENTS[tool.tool].displayName}
							</text>
							<text flexShrink={0} fg="#555555">
								{tool.installed ? `    v${tool.version || "?"}` : "    not installed"}
							</text>
						</box>
					)}
				</For>

				{/* Description of the selected agent (what it is + how it works) */}
				<Show when={props.aiCliTools.at(props.selectedCliIdx)}>
					{(tool: () => AICliStatus) => {
						const meta = () => AGENTS[tool().tool];
						return (
							<box flexDirection="column" flexShrink={0} marginTop={1}>
								<box flexDirection="column" flexShrink={0}>
									<text flexShrink={0} fg={getCliColor(tool())} attributes={TextAttributes.BOLD}>
										{meta().displayName}
									</text>
									<Show when={meta().recommended}>
										<text flexShrink={0} fg="#00ff88"> · recommended</text>
									</Show>
								</box>
								<text flexShrink={0} fg="#aaaaaa">{meta().tagline}</text>
								<box height={1} flexShrink={0} />
								<text flexShrink={0} fg="#888888">{meta().description}</text>
								<box height={1} flexShrink={0} />
								<text flexShrink={0} fg="#666666" attributes={TextAttributes.BOLD}>How it works</text>
								<text flexShrink={0} fg="#777777">{meta().howItWorks}</text>
								<box height={1} flexShrink={0} />
								<text flexShrink={0} fg="#666666" attributes={TextAttributes.BOLD}>
									In-chat commands (type them in your message)
								</text>
								<text flexShrink={0} fg="#777777">{meta().slashCommands.map((c) => c.name).join("  ")}</text>
								<box height={1} flexShrink={0} />
								<text flexShrink={0} fg="#00ff88">model: {agentModels()[tool().tool] ?? "default (tool's own)"}</text>
								<Show when={meta().effort}>
									<text flexShrink={0} fg="#00ff88">thinking: {agentEfforts()[tool().tool] ?? "default"}</text>
								</Show>
								<text flexShrink={0} fg="#555555">{meta().homepage}</text>
								<Show when={!tool().installed}>
									<text flexShrink={0} fg="#ffaa00">install: {meta().installCommand}</text>
								</Show>
							</box>
						);
					}}
				</Show>
			</Show>

			<box height={1} flexShrink={0} />
			<text flexShrink={0} fg="#555555">───────────</text>
			<text flexShrink={0} fg="#888888">{props.messages.length} messages</text>
			</scrollbox>

			{/* Fixed footer (stays put while the content above scrolls) — the agent
			    action keys live here so they're always visible, not scrolled away. */}
			<box flexShrink={0} flexDirection="column">
				<text flexShrink={0} fg="#888888">PgUp/PgDn: Details</text>
				<Show when={!props.detecting && section() === "ai-tools"}>
					<Show
						when={!props.installing}
						fallback={<text flexShrink={0} fg="#ffaa00">Installing...</text>}
					>
						{/* Two compact lines — one wide row overflowed the narrow panel
						    and the labels overlapped ("headlessmodel"). */}
						<text flexShrink={0} fg="#888888">[o]launch [h]headless</text>
						<text flexShrink={0} fg="#888888">[m]model [e]effort [i]install</text>
					</Show>
				</Show>
				<Show when={isPanelEngaged("browser")} fallback={<text flexShrink={0} fg="#ffaa00">[Enter] engage panel</text>}>
					<text flexShrink={0} fg="#00ff88">[Tab] section · j/k move · [Esc] back</text>
				</Show>
			</box>
		</box>
	);
}

// =============================================================================
// Main Chat Panel
// =============================================================================

/** Exported for the golden-frame harness (Task 13) — the chat main surface. */
export function MainChatPanel(props: {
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
	onToggleVim: () => void;
	/** Messages compressed out of the visible window (scrollback) — >0 shows the
	 *  "older messages" affordance above the list. */
	olderCount: number;
	/** True while a scroll-up batch is inflating — renders the … marker. */
	inflatingOlder: boolean;
	/** Load the previous batch of compressed messages into the window. */
	onLoadOlder: () => void;
	/** Jump the message list to a search match (inflates scrollback as needed). */
	onJumpToMessage: (id: string) => void;
	/** Render the agent's thinking stream (stderr status) while streaming. */
	showThinking: boolean;
	/** User stop: abort the run and preserve any partial response. */
	onInterrupt: () => void;
	/** Active interactive tool-call approval prompt (direct LLM mode). */
	pendingApproval?: PendingToolApproval | null;
	/** Resolve the active tool-call approval prompt. */
	onResolveApproval?: (decision: ToolApprovalDecision) => void;
	/** Tool currently executing in-process during this turn. */
	activeToolLabel?: string | null;
	/** Completed tool calls in the active streaming turn. */
	turnToolResults?: readonly ChatToolExecutionResult[];
}) {
	// The chat input is "engaged" when its panel is selected (focus the centre
	// panel with `l`, press Enter to engage). While engaged, the textbox is focused
	// and captures typing; Enter sends, Esc exits back to free panel navigation.
	// This replaces the old two-step lock (engage + an inner inputLocked) that made
	// you press Enter twice to start typing — modelled on opencode's prompt, where
	// the input is simply focused while active.
	const engaged = () => isPanelEngaged("main");
	const canCompose = () => props.apiConfigured || props.chatMode !== "llm";
	let setupScroll: ScrollBoxRenderable | undefined;

	// The slash menu anchors to the input box (opencode's pattern) — the menu
	// glues itself to this renderable's top edge, following it as the input
	// grows/shrinks.
	let inputAnchor: { x: number; y: number; width: number; parent?: { x: number; y: number } | null } | null =
		null;
	let mainPanel: { height: number } | null = null;
	const [mainPanelHeight, setMainPanelHeight] = createSignal(0);
	const inputMaxRows = () => Math.max(1, Math.floor((mainPanelHeight() - 8) / 2));

	// Esc-dismissed slash menu reopens on the next input change (opencode's
	// behavior: Esc closes, typing brings it back).
	createEffect(() => {
		void props.input;
		setChatSlashMenuDismissed(false);
	});

	createEffect(() => {
		// Tell the global handler to let keystrokes through to the focused input
		// (or active tool-call approval prompt so global hotkeys never hijack y/a/n/Esc).
		setInputMode(
			state.activeTab === "chat" &&
				((engaged() && canCompose()) || Boolean(props.pendingApproval)),
		);
	});

	// In vim mode a single Esc means "insert → normal" (handled inside VimInput),
	// so it must NOT also leave the chat — otherwise you can never reach normal
	// mode. Leaving then needs a quick DOUBLE Esc. Track the last Esc time.
	let lastEscAt = 0;
	const DOUBLE_ESC_MS = 500;

	useKeyboard((key) => {
		// Block when overlays are open (tutorial observes, doesn't block) —
		// derived from the overlay registry.
		if (isAnyOverlayOpen())
			return;
		if (state.activeTab !== "chat") return;

		// Interactive tool-call approval prompt owns y / a / n / Enter / Esc while visible.
		if (props.pendingApproval && !key.ctrl && !key.meta) {
			const tier = props.pendingApproval.definition.tier;
			if (key.name === "y" || key.name === "return") {
				key.stopPropagation();
				props.onResolveApproval?.("allow");
				return;
			}
			if (key.name === "a" && tier !== "mutating") {
				key.stopPropagation();
				props.onResolveApproval?.("allow-read-only");
				return;
			}
			if (key.name === "n" || key.name === "escape") {
				key.stopPropagation();
				props.onResolveApproval?.("deny");
				return;
			}
			return;
		}

		if (!canCompose() && state.focusedPanel === "main" && (key.name === "pageup" || key.name === "pagedown")) {
			key.stopPropagation();
			setupScroll?.scrollBy((key.name === "pageup" ? -1 : 1) * Math.max(1, (setupScroll?.viewport.height ?? 1) - 1));
			return;
		}
		if (!engaged()) return;
		if (!canCompose()) {
			if (key.name === "escape") deselectPanel();
			return;
		}

		// Scroll-up at the top of the history: inflate the previous batch of
		// compressed messages into the window (no-op when nothing is compressed).
		if (key.name === "pageup") {
			props.onLoadOlder();
			return;
		}

		// Esc while the slash menu is open closes ONLY the menu — the menu's own
		// handler owns that Esc; this handler must not ALSO leave the panel in
		// the same press (the "Esc closes menu, next Escs leave" flow).
		if (key.name === "escape" && state.chatSlashMenuOpen) {
			return;
		}

		// Esc while streaming INTERRUPTS the model (kills the agent, discards
		// the partial output — the message is never received). Must win over the
		// leave-input behavior below, or Esc would just exit the chat while the
		// model keeps running.
		if (key.name === "escape" && props.isStreaming) {
			props.onInterrupt();
			return;
		}

		// Esc leaves the input back to free panel navigation. In vim mode the first
		// Esc is consumed by VimInput (→ normal mode); only a quick second Esc
		// actually leaves, so vim's Esc stays usable.
		if (key.name === "escape") {
			if (props.vimMode) {
				const now = Date.now();
				if (now - lastEscAt < DOUBLE_ESC_MS) {
					lastEscAt = 0;
					deselectPanel();
				} else {
					lastEscAt = now;
					setStatusMessage("Normal mode — press Esc again to leave chat");
				}
			} else {
				deselectPanel();
			}
			return;
		}

		// Enter sends — handled inside VimInput for BOTH modes (it owns the input
		// now); a second handler here would double-send in insert mode.
	});

	const getModeDisplay = () => {
		const mode = props.chatMode;
		if (mode === "llm") return props.providerName || "LLM";
		return AGENTS[mode].displayName;
	};

	const getModeColor = () => {
		const mode = props.chatMode;
		if (mode === "llm") return "#00ff88";
		// agent accent colours
		const colors: Record<AICliTool, string> = {
			opencode: "#ffaa00",
			crush: "#ff79c6",
			pi: "#8be9fd",
			"claude-code": "#ff88ff",
		};
		return colors[mode];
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
		<box
			ref={(renderable) => {
				mainPanel = renderable;
				setMainPanelHeight(renderable.height);
			}}
			onSizeChange={() => setMainPanelHeight(mainPanel?.height ?? 0)}
			flexDirection="column"
			flexGrow={1}
			padding={1}
		>
			<box flexDirection="row" flexShrink={0}>
				<text flexGrow={1} flexShrink={0} fg="#00aaff" attributes={TextAttributes.BOLD}>
					AI Assistant
				</text>
				<Show when={canCompose()}>
					<box onMouseDown={() => props.onToggleVim()} width={5} flexShrink={0}>
						<text fg={props.vimMode ? "#7aa2f7" : "#777777"} attributes={TextAttributes.BOLD}>
							{props.vimMode ? "[VIM]" : "[INS]"}
						</text>
					</box>
				</Show>
			</box>
			<Show when={props.chatMode !== "llm" || props.providerName}>
				<text flexShrink={0} fg={getModeColor()}>{getModeDisplay()}{props.chatMode !== "llm" ? " · headless" : ""}</text>
			</Show>
			<text flexShrink={0} fg="#888888">AI aerodynamics assistant.</text>
			<box height={1} flexShrink={0} />

			<Show
				when={props.apiConfigured || props.chatMode !== "llm"}
				fallback={
					<box flexDirection="column" flexGrow={1} minHeight={0}>
						<scrollbox id="chat-setup-guide" ref={(node: ScrollBoxRenderable) => { setupScroll = node; }}
							flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ paddingRight: 1 }}
							verticalScrollbarOptions={themedScrollbarOptions({ paddingLeft: 1 })}>
							<text flexShrink={0} fg="#ff8800" attributes={TextAttributes.BOLD}>No AI Provider Available</text>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg="#00ff88" attributes={TextAttributes.BOLD}>Use an AI CLI agent</text>
							<text flexShrink={0} fg="#aaaaaa">1. Focus Browser; press Enter.</text>
							<text flexShrink={0} fg="#aaaaaa">2. Choose an agent with j/k.</text>
							<text flexShrink={0} fg="#aaaaaa">3. Press h to chat, or i to install a missing agent.</text>
							<text flexShrink={0} fg="#888888">Agents use their own model access. In Browser: m selects a model; r checks availability.</text>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg="#00aaff" attributes={TextAttributes.BOLD}>Connect a model provider</text>
							<text flexShrink={0} fg="#aaaaaa">Start a local provider or configure your cloud credentials. In Browser, press Tab for LLM, then r to check. Select an available provider with Enter.</text>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg="#00aaff">Local providers</text>
							<For each={[
								{ type: "ollama", instruction: "With a model installed, run: ollama serve" },
								{ type: "llamacpp", instruction: "Run: llama-server -m model.gguf (use your GGUF file path)." },
								{ type: "lmstudio", instruction: "Load a model. In Developer, turn on Start server." },
								{ type: "vllm", instruction: "Run: vllm serve MODEL (replace MODEL with your model ID)." },
							] satisfies { type: ProviderType; instruction: string }[]}>{(provider) => (
								<box flexDirection="column" flexShrink={0} paddingBottom={1}>
									<text flexShrink={0} fg="#aaaaaa">{PROVIDER_DISPLAY_NAMES[provider.type]}</text>
									<text flexShrink={0} fg="#888888">{provider.instruction}</text>
								</box>
							)}</For>
							<box height={1} flexShrink={0} />
							<text flexShrink={0} fg="#00aaff">Cloud providers</text>
							<For each={[
								{ type: "anthropic", instruction: "Set ANTHROPIC_API_KEY in the environment before starting AeroTUI." },
								{ type: "openai", instruction: "Set OPENAI_API_KEY (optional: OPENAI_BASE_URL, OPENAI_MODEL)." },
								{ type: "gemini", instruction: "Set GEMINI_API_KEY or GOOGLE_API_KEY (optional: GEMINI_MODEL)." },
							] satisfies { type: ProviderType; instruction: string }[]}>{(provider) => (
								<box flexDirection="column" flexShrink={0} paddingBottom={1}>
									<text flexShrink={0} fg="#aaaaaa">{PROVIDER_DISPLAY_NAMES[provider.type]}</text>
									<text flexShrink={0} fg="#888888">{provider.instruction}</text>
								</box>
							)}</For>
							<text flexShrink={0} fg="#888888">Restart if you add it outside this session.</text>
						</scrollbox>
						<text flexShrink={0} fg="#888888">PgUp/PgDn: Setup</text>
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
						{/* Scrollback: when older messages are compressed out of the
						    window, show the affordance above the list — click or PgUp
						    inflates the previous batch; the … marker shows while the
						    batch inflates (fixed text = deterministic for goldens). */}
						<Show when={props.olderCount > 0 || props.inflatingOlder}>
							<box onMouseDown={props.onLoadOlder} flexShrink={0}>
								<Show
									when={props.inflatingOlder}
									fallback={
										<text fg="#555555">
											… {props.olderCount} older messages — PgUp / click to load
										</text>
									}
								>
									<text fg="#888888">… loading older messages</text>
								</Show>
							</box>
						</Show>
						{/* The message list scrolls (scrollbox — hidden scrollbars) so a
						    search jump can bring any message into view. stickyScroll +
						    stickyStart="bottom" makes the list FOLLOW the newest content
						    (streamed tokens, newly pushed messages) while the user is at
						    the bottom — a manual scroll-up disables the follow until the
						    user scrolls back down (OpenTUI's _hasManualScroll logic).
						    Without this, replies below the fold were invisible. */}
						<scrollbox
							id={CHAT_MESSAGES_SCROLLBOX_ID}
							flexGrow={1}
							minHeight={0}
							scrollX={false}
							focusable={false}
							stickyScroll
							stickyStart="bottom"
							verticalScrollbarOptions={themedScrollbarOptions({ paddingLeft: 1 })}
							horizontalScrollbarOptions={{ visible: false }}
						>
							<box flexDirection="column">
								<For each={props.messages}>
									{(msg) => <MessageBubble message={msg} />}
								</For>

								{/* Streaming response */}
								<Show when={props.isStreaming}>
									<box flexDirection="column" marginBottom={1}>
										<box flexDirection="row" flexShrink={0}>
											<text fg={getModeColor()} attributes={TextAttributes.BOLD}>
												{getModeDisplay()}
											</text>
											{/* Working indicator: spinner + stage/state while the model
											    is still outputting. Frame comes from the store (advanced
											    by the chat tab's interval) so headless frames are
											    deterministic. */}
											<text fg="#9ece6a" attributes={TextAttributes.BOLD}>
												{" "}{WORKING_SPINNER_GLYPHS[state.chatWorkingFrame % WORKING_SPINNER_GLYPHS.length]}
											</text>
											<Show when={props.chatMode === "llm"}>
												<text fg="#9ece6a" attributes={TextAttributes.BOLD}>
													{" "}Working…
												</text>
											</Show>
											<Show when={props.chatMode !== "llm"}>
												<text fg={getStageColor(props.currentStage)} attributes={TextAttributes.BOLD}>
													{" "}[{getStageLabel(props.currentStage)}]
												</text>
											</Show>
											<text fg="#555555">{" "}Esc / Ctrl+C</text>
											<box
												onMouseDown={props.onInterrupt}
												border
												borderColor="#ff5555"
												paddingLeft={1}
												paddingRight={1}
												marginLeft={1}
											>
												<text fg="#ff7777">Stop</text>
											</box>
										</box>
										{/* Thinking stream (headless agents): the stderr status lines,
										    dimmed, only when the :set thinking toggle is on. */}
										<Show when={props.showThinking && state.chatThinking.trim()}>
											<box border borderColor="#333333" paddingLeft={1} paddingRight={1} marginTop={1} marginBottom={1}>
												<text fg="#666666">
													{state.chatThinking.slice(-6000)}
												</text>
											</box>
										</Show>
										{/* Live in-process tool provenance for this turn (direct LLM mode). */}
										<Show when={(props.turnToolResults?.length ?? 0) > 0 || props.activeToolLabel}>
											<box flexDirection="column" marginTop={1} marginBottom={1}>
												<For each={props.turnToolResults ?? []}>
													{(res) => (
														<text fg={res.denied ? "#ffaa00" : res.ok ? "#00ff88" : "#ff6666"}>
															{res.denied ? "⊘" : res.ok ? "⚙" : "✗"} {res.name} — {res.summary}
														</text>
													)}
												</For>
												<Show when={props.activeToolLabel}>
													<text fg="#00aaff">⚙ Running {props.activeToolLabel}…</text>
												</Show>
											</box>
										</Show>
										{/* Same block styling as finished assistant bubbles. */}
										<AssistantBlock>
											{/* Render the live stream as markdown too, so it doesn't show
											    raw bold/heading/table syntax and then snap when done. */}
											<Show
												when={props.streamingResponse}
												fallback={<text fg="#888888"> </text>}
											>
												<MarkdownText content={props.streamingResponse} streaming />
											</Show>
										</AssistantBlock>
									</box>
								</Show>
							</box>
						</scrollbox>
					</Show>
				</box>

				{/* Headless explainer — what headless means, and that it runs right
				    HERE (no separate window). The agent's own /commands work in the
				    input too, so students know they can use the tool directly. */}
				<Show when={props.chatMode !== "llm"}>
					<text fg="#555555">
						Headless: {AGENTS[props.chatMode as AICliTool]?.displayName ?? props.chatMode} runs HERE in this panel — type a
						message and Enter sends it straight to the agent (no separate window). Its
						/commands work too ({AGENTS[props.chatMode as AICliTool]?.slashCommands.slice(0, 3).map((c) => c.name).join(" ")} …).
					</text>
				</Show>

				{/* Interactive tool-call approval banner (direct LLM mode). */}
				<Show when={props.pendingApproval}>
					{(pending: () => PendingToolApproval) => {
						const isMutating = () => pending().definition.tier === "mutating";
						return (
							<box
								id="chat-tool-approval"
								border
								borderColor={isMutating() ? "#ff5555" : "#ffaa00"}
								backgroundColor="#14122b"
								paddingLeft={1}
								paddingRight={1}
								marginBottom={1}
								flexDirection="column"
								flexShrink={0}
							>
								<text fg={isMutating() ? "#ff7777" : "#ffaa00"} attributes={TextAttributes.BOLD}>
									Tool approval · {pending().call.name} [{pending().definition.tier}]
								</text>
								<text fg="#cccccc">{pending().preview}</text>
								<box flexDirection="row" gap={2} flexShrink={0}>
									<box onMouseDown={() => props.onResolveApproval?.("allow")}>
										<text fg="#00ff88" attributes={TextAttributes.BOLD}>[y/Enter] Allow</text>
									</box>
									<Show when={!isMutating()}>
										<box onMouseDown={() => props.onResolveApproval?.("allow-read-only")}>
											<text fg="#00aaff" attributes={TextAttributes.BOLD}>[a] Auto read/analysis</text>
										</box>
									</Show>
									<box onMouseDown={() => props.onResolveApproval?.("deny")}>
										<text fg="#ff6666" attributes={TextAttributes.BOLD}>[n/Esc] Deny</text>
									</box>
								</box>
							</box>
						);
					}}
				</Show>

				{/* Input — VimInput owns the border, the wrapped rows, the scrollbar
				    and BOTH editing modes (vimMode=false = plain insert-only). The
				    wrapper box is the slash menu's ANCHOR (opencode pattern): the
				    menu renders glued to its top edge. */}
				<box ref={(r) => (inputAnchor = r)}>
					<VimInput
						value={props.input}
						onInput={props.onInputChange}
						onSubmit={props.onSend}
						enabled={engaged() && !props.pendingApproval}
						focused={engaged() && !props.pendingApproval}
						placeholder={engaged() ? "Type a message — Enter to send · Esc to exit" : "Press Enter to type"}
						isStreaming={props.isStreaming}
						vimMode={props.vimMode}
						maxRows={inputMaxRows()}
					/>
				</box>
				<Show when={!engaged()}>
					<text fg="#555555">l → focus · Enter → type · Alt+V or click [VIM] to toggle vim · / → search</text>
				</Show>

				{/* Slash-command menu: input starts with `/` → agent commands or built-in LLM commands.
				    Rendered INSIDE the same parent as the input wrapper, so anchor math stays exact. */}
				<Show
					when={
						props.input.startsWith("/") &&
						!props.input.match(/\s/) &&
						!state.chatSlashMenuDismissed
					}
				>
					<SlashMenu
						input={props.input}
						commands={
							props.chatMode === "llm"
								? LLM_SLASH_COMMANDS
								: (AGENTS[props.chatMode as AICliTool]?.slashCommands ?? [])
						}
						anchor={() => inputAnchor}
					/>
				</Show>
			</Show>

			{/* Full-history search overlay (`/`, `:chatsearch <q>`) — anchored to
			    the bottom of the chat panel; a blocking overlay while open. */}
			<Show when={state.chatSearchOpen}>
				<ChatSearchOverlay onJumpToId={props.onJumpToMessage} />
			</Show>

			{/* Agent command help (`/help` in the input — cached, see ChatHelpOverlay). */}
			<Show when={state.chatHelpOpen}>
				<ChatHelpOverlay />
			</Show>

		</box>
	);
}

// =============================================================================
// Results Panel (Context + Workspace + Chat History)
// =============================================================================

/** Host-box id/image for the live model preview (fixed ids = deterministic). */
const WORKSPACE_LIVE_BOX_ID = "chat-workspace-live";
const WORKSPACE_LIVE_IMAGE_ID = 4800;
/** Live-model box width at a 120-col terminal (the golden-harness size). The
 *  RENDERED width shrinks with the terminal via liveModelCols() — the constant
 *  stays for determinism at the golden size. */
const WORKSPACE_LIVE_COLS = 28;
const WORKSPACE_LIVE_ROWS = 6;
/** Id of the center message list scrollbox — search jumps scroll it into view. */
const CHAT_MESSAGES_SCROLLBOX_ID = "chat-messages-scroll";
/** Filmstrip thumb size (cells) — compact so the narrow Results column fits a
 *  paging window of thumbs. Fixed sizes keep the layout deterministic. */
const WORKSPACE_THUMB_COLS = 10;
const WORKSPACE_THUMB_ROWS = 6;
const WORKSPACE_THUMBS_VISIBLE = 2;

/**
 * Right-column Workspace: live 3D model of the current VSP state (mirrored
 * triangles), the evolution filmstrip (every captured model state, click or
 * Enter to restore), and shortcut buttons that run the same actions as their
 * `:` commands. Fixed sizes throughout — nothing depends on timing/layout.
 *
 * The filmstrip reads the store's all-time artifact index (chatAllArtifactStates)
 * rather than scanning the message window — compressed scrollback must never
 * make a captured state vanish from the strip.
 */
/** Exported for the golden-frame harness (Task 13) — the workspace surface. */
export function WorkspacePanel(props: {
	selectedThumb: number;
	onSelectThumb: (idx: number) => void;
	onRunCommand: (line: string) => void;
	onRefresh: () => void;
	onOpenGui: () => void;
	onRestore: (state: ChatArtifactModelState) => void;
}) {
	const states = createMemo(() => state.chatAllArtifactStates);
	// Clamp the selection whenever the strip shrinks (cleared chat, dedup).
	createEffect(() => {
		if (props.selectedThumb > states().length - 1) {
			props.onSelectThumb(Math.max(0, states().length - 1));
		}
	});
	const boxActive = () => state.activeTab === "chat";

	// Live model preview — the VSP tab's Model view render path (same
	// orientation/colour), fed by the mirrored triangles so it needs no VSP tab.
	const tris = () => state.chatLastModelTriangles as Triangle[];
	const positions = createMemo(() => {
		const t = tris();
		return t.length ? orientSpanHorizontal(trianglesToPositions(t)) : new Float32Array(0);
	});
	const bounds = createMemo(() => (positions().length ? computeBounds(positions()) : null));
	const layers = (): SceneLayer[] =>
		positions().length
			? [{ mesh: { positions: positions() }, color: [0.64, 0.68, 0.74], shade: true }]
			: [];
	const triCount = () => tris().length;

	// Deterministic per-thumb kitty ids (same hash scheme as the bubble images).
	const thumbImageId = (at: number, idx: number): number => {
		const key = `ws-thumb-${at}-${idx}`;
		let h = 0;
		for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
		return h;
	};

	// Paging window: up to WORKSPACE_THUMBS_VISIBLE thumbs, following the
	// selection so h/l scrolls the strip instead of clipping the focus.
	const windowStart = createMemo(() => {
		const n = states().length;
		if (n <= WORKSPACE_THUMBS_VISIBLE) return 0;
		return Math.min(Math.max(0, props.selectedThumb - 1), n - WORKSPACE_THUMBS_VISIBLE);
	});
	const visibleStates = createMemo(() =>
		states().slice(windowStart(), windowStart() + WORKSPACE_THUMBS_VISIBLE),
	);
	const restoreGlyph = (s: ChatArtifactModelState): string =>
		s.vsp3 ? "▣" : s.parametric ? "◇" : "·";

	// The results panel is ~25% of the terminal (minus borders/padding), so a
	// fixed 28-col live box clipped on every narrower window ("weird when
	// minimized"). Shrink with the renderer width, clamped 16..28; at the
	// golden-harness size (120 cols) this resolves to 28 exactly, so the
	// workspace-model golden is unchanged.
	const renderer = useRenderer();
	const liveModelCols = () =>
		Math.max(16, Math.min(WORKSPACE_LIVE_COLS, renderer.width - 92));

	const button = (label: string, run: () => void): JSX.Element => (
		<box
			onMouseDown={run}
			border
			borderColor="#444444"
			paddingLeft={1}
			paddingRight={1}
			flexShrink={0}
		>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>{label}</text>
		</box>
	);

	return (
		<box flexDirection="column" flexShrink={0}>
			<text fg="#888888">Live model</text>
			<box
				id={WORKSPACE_LIVE_BOX_ID}
				width={liveModelCols()}
				height={WORKSPACE_LIVE_ROWS}
				flexShrink={0}
				flexDirection="column"
			>
				<Show when={triCount() > 0} fallback={<text fg="#555555">no model yet</text>}>
					<text fg="#555555">live model</text>
				</Show>
			</box>
			<KittySceneImage
				layers={layers}
				boxId={WORKSPACE_LIVE_BOX_ID}
				imageId={WORKSPACE_LIVE_IMAGE_ID}
				active={boxActive}
				yaw={() => 0.6}
				pitch={() => 0.5}
				fitBounds={bounds}
			/>
			<text fg="#777777">
				{triCount() > 0 ? `${triCount()} triangles` : "build one in the VSP tab"}
			</text>

			<box height={1} />
			{/* Shortcut buttons — the actions of the matching `:` commands. The
			    analyze/polar buttons switch to the Analysis tab so the run, the
			    spinner and the result are VISIBLE — running them from the chat
			    panel alone produced no visible feedback ("not working"). */}
			<box flexDirection="row" gap={1} flexShrink={0}>
				{button("analyze", () => {
					props.onRunCommand(":analyze");
					setActiveTab("analysis");
				})}
				{button("polar", () => {
					props.onRunCommand(":polar");
					setActiveTab("analysis");
				})}
				{button("vsp status", () => props.onRunCommand(":vspstatus"))}
			</box>
			<box flexDirection="row" gap={1} flexShrink={0} marginTop={1}>
				{button("refresh", () => props.onRefresh())}
				{button("open in VSP GUI", () => props.onOpenGui())}
			</box>

			<box height={1} />
			<text fg="#888888">Evolution ({states().length} states)</text>
			<Show
				when={states().length > 0}
				fallback={<text fg="#555555">no model states captured yet</text>}
			>
				<box flexDirection="row" gap={1} flexShrink={0}>
					<For each={visibleStates()}>
						{(st, idx) => {
							const absIdx = () => windowStart() + idx();
							const isSelected = () => absIdx() === props.selectedThumb;
							const at = st.at;
							return (
								<box
									onMouseDown={() => props.onRestore(st)}
									border
									borderColor={isSelected() ? "#00ff88" : "#333333"}
									flexShrink={0}
									flexDirection="column"
								>
									<ArtifactImage
										artifact={st}
										boxId={`ws-thumb-${at}-${absIdx()}`}
										imageId={thumbImageId(at, absIdx())}
										active={boxActive}
										cols={WORKSPACE_THUMB_COLS}
										rows={WORKSPACE_THUMB_ROWS}
									/>
									<text fg={isSelected() ? "#00ff88" : "#777777"}>
										{isSelected() ? "▸" : " "}{chatTimeLabel(at)} {restoreGlyph(st)}
									</text>
								</box>
							);
						}}
					</For>
				</box>
				<text fg="#555555">click or [Enter] restores the state</text>
			</Show>
		</box>
	);
}

type ResultsSection = "context" | "workspace" | "history";

export function ResultsPanel(props: {
	messages: ChatMessage[];
	selectedMsgIdx: number;
	onSelectMsgIdx: (idx: number) => void;
	storedSessions: ChatSession[];
	onLoadSession: (id: number) => void;
	onDeleteSession: (id: number) => void;
	onSaveSession: () => void;
	selectedThumb: number;
	onSelectThumb: (idx: number) => void;
	onRunCommand: (line: string) => void;
	onRefreshWorkspace: () => void;
	onOpenVspGui: () => void;
	onRestoreState: (s: ChatArtifactModelState) => void;
}) {
	const [section, setSection] = createSignal<ResultsSection>("context");
	const [selectedSessionIdx, setSelectedSessionIdx] = createSignal(0);

	// The workspace filmstrip states — the store's all-time artifact index
	// (append-only + deduped), so compressed scrollback never drops a state.
	const modelStates = createMemo(() => state.chatAllArtifactStates);

	useKeyboard((key) => {
		// Block when overlays are open — derived from the overlay registry.
		if (isAnyOverlayOpen()) return;
		if (state.activeTab !== "chat") return;
		// Act whenever the panel is engaged — one step, no inner lock.
		if (!isPanelEngaged("results")) return;

		switch (key.name) {
			case "tab":
				setSection(
					section() === "context"
						? "workspace"
						: section() === "workspace"
							? "history"
							: "context",
				);
				break;
			case "return":
				// History: load the highlighted session. Workspace: restore the
				// selected filmstrip state.
				if (section() === "history" && props.storedSessions.length > 0) {
					const session = props.storedSessions[selectedSessionIdx()];
					if (session) props.onLoadSession(session.id);
				} else if (section() === "workspace" && modelStates().length > 0) {
					const st = modelStates()[props.selectedThumb] ?? modelStates()[modelStates().length - 1];
					if (st) props.onRestoreState(st);
				}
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
			case "h":
			case "left":
				// Filmstrip: move the selection backwards along the strip.
				if (section() === "workspace") {
					props.onSelectThumb(Math.max(0, props.selectedThumb - 1));
				}
				break;
			case "l":
			case "right":
				// Filmstrip: move the selection forwards along the strip.
				if (section() === "workspace") {
					props.onSelectThumb(
						Math.min(props.selectedThumb + 1, Math.max(0, modelStates().length - 1)),
					);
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
			{/* Section Tabs — compact labels so the row fits the ~24-col results
			    panel (the old "[Context] [Workspace] [History]" = 31 chars WRAPPED,
			    pushing [Workspace] onto a second line: "workspace is lower"). */}
			<box flexDirection="row" flexShrink={0}>
				<text
					flexShrink={0}
					fg={section() === "context" ? "#00aaff" : "#555555"}
					attributes={section() === "context" ? TextAttributes.BOLD : 0}
				>
					[Ctx]
				</text>
				<text flexShrink={0} fg="#555555"> </text>
				<text
					flexShrink={0}
					fg={section() === "workspace" ? "#ffaa00" : "#555555"}
					attributes={section() === "workspace" ? TextAttributes.BOLD : 0}
				>
					[WS]
				</text>
				<text flexShrink={0} fg="#555555"> </text>
				<text
					flexShrink={0}
					fg={section() === "history" ? "#00ff88" : "#555555"}
					attributes={section() === "history" ? TextAttributes.BOLD : 0}
				>
					[Hist]
				</text>
			</box>
			<box height={1} />

			{/* Workspace Section — live model + evolution filmstrip + shortcuts. */}
			<Show when={section() === "workspace"}>
				<WorkspacePanel
					selectedThumb={props.selectedThumb}
					onSelectThumb={props.onSelectThumb}
					onRunCommand={props.onRunCommand}
					onRefresh={props.onRefreshWorkspace}
					onOpenGui={props.onOpenVspGui}
					onRestore={props.onRestoreState}
				/>
			</Show>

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
								<box
									onMouseDown={() => props.onSelectMsgIdx(idx())}
								>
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
									<box
										onMouseDown={() => {
											setSelectedSessionIdx(idx());
											props.onLoadSession(session.id);
										}}
									>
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
			<Show when={isPanelEngaged("results")} fallback={<text fg="#ffaa00">[Enter] engage panel</text>}>
				<text fg="#00ff88">[Tab] switch · [j/k] move</text>
				<Show when={section() === "history"}>
					<text fg="#555555">[s] save · [Enter] load · [d] delete</text>
				</Show>
				<Show when={section() === "workspace"}>
					<text fg="#555555">[h/l] state · [Enter] restore</text>
				</Show>
				<text fg="#555555">[Esc] back</text>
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

	// =========================================================================
	// Compressed scrollback: older messages live zlib-compressed in the store;
	// scrolling up (PgUp on the engaged panel, or clicking the affordance row)
	// inflates the previous batch into the visible window. The … marker renders
	// for one frame while the batch inflates (deferred via setTimeout(0)).
	// =========================================================================
	const compressedCount = () => state.chatOldestVisible;
	const [inflatingOlder, setInflatingOlder] = createSignal(false);
	const loadOlder = () => {
		if (inflatingOlder() || compressedCount() === 0) return;
		setInflatingOlder(true);
		setTimeout(() => {
			inflateOlderChatBatch(CHAT_INFLATE_BATCH);
			setInflatingOlder(false);
		}, 0);
	};

	// =========================================================================
	// Local UI State (doesn't need to persist across tab switches)
	// =========================================================================
	const [apiConfigured, setApiConfigured] = createSignal(false);

	// Provider state
	const [providers, setProviders] = createSignal<ProviderStatus[]>([]);
	// The chosen LLM provider lives in the STORE (survives tab switches). The old
	// local signal reset per visit, and the auto-select then silently re-picked the
	// first available LLM — hijacking agent conversations and discarding explicit
	// choices on every return to the tab.
	const activeProvider = () => state.chatProvider as ProviderType | null;
	const setActiveProvider = (type: ProviderType | null) => setChatProvider(type);
	const [providerIdx, setProviderIdx] = createSignal(0);
	const [detecting, setDetecting] = createSignal(true);

	// AI CLI Tools state
	const [aiCliTools, setAiCliTools] = createSignal<AICliStatus[]>([]);
	const [cliIdx, setCliIdx] = createSignal(0);
	const [installing, setInstalling] = createSignal(false);

	// Per-agent chosen model lives in the global store (the model palette renders
	// above the layout and writes it). Undefined → the tool uses ITS OWN configured
	// default — the fix for landing on a junk model.
	const modelFor = (tool: AICliTool): string | undefined => agentModels()[tool];
	const effortFor = (tool: AICliTool): string | undefined => agentEfforts()[tool];
	// Cycle the reasoning-effort level for an agent through [default, ...its levels].
	const cycleEffort = (tool: AICliTool): void => {
		const meta = AGENTS[tool].effort;
		if (!meta) {
			setStatusMessage(`${AGENTS[tool].displayName} has no thinking-effort control.`);
			return;
		}
		const opts = [undefined, ...meta.levels];
		const cur = effortFor(tool);
		const next = opts[(opts.indexOf(cur) + 1) % opts.length];
		setAgentEffort(tool, next);
		setStatusMessage(`${AGENTS[tool].displayName} effort: ${next ?? "default"}`);
	};

	// Native session continuation for headless agents: once an agent has answered in
	// this chat, the next turn passes --continue so it keeps the conversation (and
	// autocompacts it) itself. The key is the AGENT only (not the model) — the agents
	// keep their session across a model change (verified: `opencode run --continue -m
	// other` still remembers), so switching models mid-chat preserves awareness. The
	// session resets only when the agent changes or a new/cleared/loaded chat starts.
	// Headless-agent session key lives in the STORE — the old local signal reset on
	// every tab visit, so turn 2 after a tab switch always started a FRESH agent
	// session (the agent forgot the conversation).
	const headlessSessionKey = () => state.chatHeadlessSessionKey;
	const setHeadlessSessionKey = (key: string | null) => setChatHeadlessSessionKey(key);
	const sessionKeyFor = (mode: ChatMode): string => (mode === "llm" ? "" : mode);

	// Stage tracking for headless mode
	const [currentStage, setCurrentStage] = createSignal<AICliStage>("idle");

	// Interactive tool-call approval & provenance for direct LLM mode
	const [pendingApproval, setPendingApproval] = createSignal<PendingToolApproval | null>(null);
	const [activeToolLabel, setActiveToolLabel] = createSignal<string | null>(null);
	const [turnToolResults, setTurnToolResults] = createSignal<ChatToolExecutionResult[]>([]);
	let resolvePendingApprovalFn: ((decision: ToolApprovalDecision) => void) | null = null;

	const resolveToolApproval = (decision: ToolApprovalDecision): void => {
		const resolver = resolvePendingApprovalFn;
		resolvePendingApprovalFn = null;
		setPendingApproval(null);
		if (decision === "allow-read-only") {
			setLlmToolPolicy("auto-read");
			setStatusMessage("Tools: auto-allow read/analysis enabled (vault writes still confirm)");
		}
		resolver?.(decision);
	};

	const resetTurnToolState = (): void => {
		if (resolvePendingApprovalFn) {
			const resolver = resolvePendingApprovalFn;
			resolvePendingApprovalFn = null;
			setPendingApproval(null);
			resolver("deny");
		} else {
			setPendingApproval(null);
		}
		setActiveToolLabel(null);
		setTurnToolResults([]);
	};

	onCleanup(() => {
		resetTurnToolState();
	});

	// The controller lives in the store module so tab unmounts cannot orphan an
	// in-flight provider or agent process.
	const interruptStream = (): void => {
		resetTurnToolState();
		const result = interruptChatRequest({
			sessionId: currentSessionId(),
			messages: messages(),
			partial: streamingResponse(),
			author: assistantLabel(),
			cancel: cancelActiveChatRequest,
			publish: setChatMessages,
		});
		if (!result.interrupted) return;
		setCurrentStage("idle");
		setStatusMessage(result.preserved ? "Interrupted — partial response saved" : "Interrupted");
	};

	// Message selection for history panel
	const [selectedMsgIdx, setSelectedMsgIdx] = createSignal(0);

	// =========================================================================
	// Full-history search: `/` opens the overlay. Jumping to a match inflates
	// scrollback batches until the match's message is in the visible window
	// (a jump target can sit arbitrarily deep in the compressed history), then
	// selects + scrolls to it. `userJumpedTo` pins the auto-select effect to
	// the jumped message — without it, the "select newest on change" effect
	// re-runs after the inflation and snaps the highlight back to the latest
	// message, so the jump visibly never happened. The pin clears when the
	// user sends a message, navigates manually, or the jumped message leaves
	// the window (re-compressed by a later push) — selection falls back to
	// newest, so a jump is never silently undone by a window change.
	// =========================================================================
	const [userJumpedTo, setUserJumpedTo] = createSignal<string | null>(null);

	// Jump cap: batches × CHAT_INFLATE_BATCH (25) — 10k messages, a ~700ms
	// worst-case synchronous inflate on an explicit user jump. Bounded so a
	// pathological history can't freeze the UI forever.
	const JUMP_MAX_BATCHES = 400;

	useKeyboard((key) => {
		if (isAnyOverlayOpen()) return;
		if (state.activeTab !== "chat") return;
		// While the input is engaged, "/" types into it (VimInput owns it) —
		// search only opens from free navigation.
		if (state.inputMode) return;
		if (key.name === "/") openChatSearch();
	});

	const renderer = useRenderer();

	const jumpToMessageId = (id: string): void => {
		const plan = planJump(
			id,
			state.chatMessages,
			state.chatCompressedOld,
			CHAT_INFLATE_BATCH,
			JUMP_MAX_BATCHES,
		);
		if (plan.status === "cap-hit") {
			setStatusMessage(
				`Match is deeper than the load cap (${JUMP_MAX_BATCHES * CHAT_INFLATE_BATCH} messages) — scroll up with PgUp to reach it`,
			);
			return;
		}
		if (plan.status === "not-found") {
			setUserJumpedTo(null);
			setStatusMessage("Search match is no longer in the history");
			return;
		}
		if (plan.status === "jump") {
			for (let i = 0; i < plan.batches; i++) inflateOlderChatBatch(CHAT_INFLATE_BATCH);
		}
		const idx = state.chatMessages.findIndex((m) => m.id === id);
		if (idx < 0) {
			setUserJumpedTo(null);
			setStatusMessage("Search match is no longer in the history");
			return;
		}
		setUserJumpedTo(id);
		setSelectedMsgIdx(idx);
		setStatusMessage(`Jumped to message ${idx + 1} of ${state.chatMessages.length}`);
		// Bring the match into view: the message list is an OpenTUI scrollbox;
		// scrollChildIntoView is deferred a tick so the windowed list has
		// re-rendered (same deferred-scroll pattern as the Learn reader).
		setTimeout(() => {
			const sb = renderer.root.findDescendantById(CHAT_MESSAGES_SCROLLBOX_ID) as unknown as
				| { scrollChildIntoView: (childId: string) => void }
				| null;
			sb?.scrollChildIntoView(`chat-msg-${id}`);
		}, 0);
	};

	// Manual selection (Results Context j/k) ends any jump pin — the user took
	// over navigation; the next append goes back to auto-select newest.
	const selectMessageIdx = (idx: number): void => {
		setUserJumpedTo(null);
		setSelectedMsgIdx(idx);
	};

	// Filmstrip selection for the Workspace panel (persists across tab switches
	// like the other chat state — the tab unmounts on every visit).
	const [selectedThumb, setSelectedThumb] = createSignal(0);

	// =========================================================================
	// Workspace panel actions
	// =========================================================================

	// Run a `:` command through the shared command registry — the exact actions
	// the command palette executes (close/quit are no-ops: no palette is open).
	const runCommand = (line: string): void => {
		try {
			const { command, args } = parseInput(line);
			const cmd = findCommand(command);
			if (cmd) {
				cmd.action(args, () => undefined, () => undefined);
			} else {
				setStatusMessage(`Unknown command: ${command}`);
			}
		} catch (err) {
			setStatusMessage(`Command failed: ${err instanceof Error ? err.message : String(err)}`);
		}
	};

	// `refresh`: re-check OpenVSP availability (the VSP tab's `r` action). The
	// live model + filmstrip re-read reactively from the store/messages.
	const refreshWorkspace = (): void => {
		setStatusMessage("Checking OpenVSP...");
		void (async () => {
			try {
				const { VSPService, clearStatusCache } = await import("../../integrations/openvsp/service");
				clearStatusCache();
				const s = await new VSPService().checkAvailability();
				setStatusMessage(s.available ? "OpenVSP ready" : "OpenVSP not found");
			} catch (err) {
				setStatusMessage(`Error: ${err}`);
			}
		})();
	};

	// `open in VSP GUI`: launch the desktop OpenVSP GUI with the session model —
	// the same launch path the VSP tab's `o` uses.
	const openVspGui = (): void => {
		void (async () => {
			try {
				const { VSPService, VSP_TEMP_MODEL_PATH } = await import("../../integrations/openvsp/service");
				const s = await new VSPService().checkAvailability();
				if (!s.available || !s.executablePath) {
					setStatusMessage("OpenVSP GUI not installed — VSP tab: press i to install");
					setActiveTab("vsp");
					return;
				}
				const { launchVSPWithFixes } = await import("../../integrations/openvsp/display-fix");
				const { existsSync } = await import("node:fs");
				const openArgs = existsSync(VSP_TEMP_MODEL_PATH) ? [VSP_TEMP_MODEL_PATH] : [];
				await launchVSPWithFixes(s.executablePath, openArgs);
				setStatusMessage("OpenVSP GUI launched");
			} catch (err) {
				setStatusMessage(`OpenVSP GUI launch failed: ${err instanceof Error ? err.message : String(err)}`);
			}
		})();
	};

	// Filmstrip restore. File-only states restore exactly: the captured .vsp3
	// copy is inflated back to bytes, written to a temp file, published as the
	// session model, and the VSP tab opened (its Model view shows the restored
	// geometry). Parametric states restore EDITABLY: the captured WingDefinition
	// is validated and preloaded into the Wing Designer, which opens with the
	// definition ready to rebuild (b/Enter) or edit — the designer consumes and
	// clears the preload on open.
	const restoreState = (modelState: ChatArtifactModelState): void => {
		const vsp3 = modelState.vsp3;
		if (vsp3) {
			void (async () => {
				const { writeFileSync, mkdtempSync, rmSync } = await import("node:fs");
				const { join } = await import("node:path");
				const { tmpdir } = await import("node:os");
				const dir = mkdtempSync(join(tmpdir(), "aerotui-restore-"));
				try {
					const { publishModelToSession } = await import("../../integrations/openvsp/service");
					const copyPath = join(dir, "restore.vsp3");
					writeFileSync(copyPath, restoreVsp3(vsp3));
					publishModelToSession(copyPath);
					setActiveTab("vsp");
					setStatusMessage("Restored model state — VSP tab");
				} catch (err) {
					setStatusMessage(`Restore failed: ${err instanceof Error ? err.message : String(err)}`);
				} finally {
					rmSync(dir, { recursive: true, force: true });
				}
			})();
			return;
		}
		if (modelState.parametric) {
			try {
				const def = restoreParametric(modelState.parametric);
				setVspDesignerPreload(def);
				setActiveTab("vsp");
				openWingDesigner();
				setStatusMessage("Restored design in the Wing Designer — press b to rebuild");
			} catch (err) {
				setStatusMessage(
					`Parametric restore failed (${err instanceof Error ? err.message : String(err)}) — opening VSP tab`,
				);
				setActiveTab("vsp");
			}
			return;
		}
		setStatusMessage("This state has no restore payload (parametric or .vsp3)");
	};

	// Chat history state (SQLite-backed)
	const [storedSessions, setStoredSessions] = createSignal<ChatSession[]>([]);
	const chatDB = getChatHistoryDB();

	// Auto-select: keep the selection on the newest message whenever the window
	// changes — EXCEPT while a search jump is pinned: the jumped message stays
	// selected through window changes (re-inflation, re-windowing) and the pin
	// is only released when the message leaves the window (a later push
	// re-compressed it) or the user takes over (send / manual navigation).
	createEffect(() => {
		const msgCount = messages().length;
		if (msgCount === 0) return;
		const jumped = userJumpedTo();
		if (jumped) {
			const idx = state.chatMessages.findIndex((m) => m.id === jumped);
			if (idx >= 0) {
				setSelectedMsgIdx(idx);
				return;
			}
			// The jumped message re-compressed out of the window — the jump is
			// over; fall through to newest instead of leaving a dangling index.
			setUserJumpedTo(null);
		}
		setSelectedMsgIdx(msgCount - 1);
	});

	// Working spinner: advance the store frame while streaming; reset on stop.
	createEffect(() => {
		if (!isStreaming()) {
			resetChatThinking();
			return;
		}
		const id = setInterval(advanceWorkingFrame, 150);
		onCleanup(() => clearInterval(id));
	});

	// Load stored sessions from SQLite
	const loadStoredSessions = () => {
		try {
			const sessions = chatDB.listSessions();
			setStoredSessions(sessions);
		} catch (err) {
			/* session list load failure is non-fatal — UI shows empty list */
			logError("Load chat sessions", err);
		}
	};

	// Start a new chat session
	const startNewSession = () => {
		const provider = activeProvider();
		return startChatSession({
			provider: provider || undefined,
		}, chatDB);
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

	const detectProviders = async (force = false) => {
		// Detection runs ONCE per app session (first Chat-tab visit), not on every
		// visit — the tab remounts on each switch and used to re-probe every LLM
		// server + agent binary every time. The backends aren't going to change
		// mid-session; `r` (refresh) and a post-install force a re-run.
		if (!force && detectionCache) {
			setProviders(detectionCache.providers);
			setAiCliTools(detectionCache.cliTools);
			setApiConfigured(detectionCache.providers.some((p) => p.available));
			setDetecting(false);
			return;
		}
		setDetecting(true);
		try {
			// Detect both LLM providers and AI CLI tools in parallel
			const [statuses, cliStatuses] = await Promise.all([
				getProviderStatuses(),
				checkAllTools(),
			]);
			detectionCache = { providers: statuses, cliTools: cliStatuses };

			setProviders(statuses);
			setAiCliTools(cliStatuses);

			// Auto-select the first available LLM ONLY when the user has neither
			// picked a provider nor chosen an agent backend — never hijack an
			// agent conversation or override an explicit choice on a tab revisit.
			if (!activeProvider() && state.chatMode === "llm") {
				const firstAvailable = statuses.find(p => p.available);
				if (firstAvailable) {
					selectProvider(firstAvailable.type);
				}
			}

			setApiConfigured(statuses.some(p => p.available));
			// The agents' installed set may have changed — re-fetch their cached
			// --help text in the background (fire-and-forget, non-blocking).
			void prefetchAgentCommandHelp();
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

		setActiveProvider(type); // explicit choice (store) — auto-select won't override it
		setChatMode("llm"); // Switch to LLM mode when selecting a provider

		// Configure the provider with discovered baseUrl for local/custom-gateway providers
		try {
			const model = defaultModelForProvider(type, provider.models);
			setDefaultProvider({
				type,
				model,
				baseUrl: provider.baseUrl,
			});
			setStatusMessage(
				`Switched to ${provider.displayName} (${model})${provider.baseUrl && !["openai", "gemini"].includes(type) ? ` · ${provider.baseUrl}` : ""}`,
			);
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

	// Who an assistant reply is from — the agent's name (OpenCode/Crush/pi/Claude
	// Code) or the LLM provider — so message bubbles aren't all mislabelled "Claude".
	const assistantLabel = (): string => {
		const mode = chatMode();
		if (mode === "llm") return getActiveProviderName() || "Assistant";
		return AGENTS[mode].displayName;
	};

	onMount(async () => {
		detectProviders(); // cached — probes only on the first visit
		loadStoredSessions();

		// Only start a new session if there isn't one active (preserves state across tab switches)
		if (!currentSessionId()) {
			startNewSession();
		}
	});

	// =========================================================================
	// Workspace artifacts: snapshot the pre-turn state once per send, then build
	// the assistant message WITH its artifacts BEFORE it is pushed to the store.
	// (Attaching after the push is unreliable — the app's Solid store build
	// proxies stored objects, so identity matching can never find the message.)
	// =========================================================================
	const attachTurnArtifacts = async (
		before: WorkspaceSnapshot,
		beforeTris: Triangle[],
		baseMessage: ChatMessage,
		signal?: AbortSignal,
	): Promise<ChatMessage> => {
		try {
			const after = await snapshotWorkspace();
			const captured = await collectTurnArtifacts(
				before,
				after,
				beforeTris,
				state.chatLastModelTriangles as Triangle[],
				state.chatLastParametric ?? undefined,
				undefined,
				undefined,
				{ signal },
			);
			const artifacts = [captured.diff, captured.modelBefore, captured.modelAfter].filter(
				(a): a is ChatArtifact => a !== null,
			);
			return attachArtifactsToMessage(baseMessage, artifacts);
		} catch (err) {
			// Artifacts are best-effort — a capture failure must never fail the turn.
			logError("Capture chat artifacts", err);
			return baseMessage;
		}
	};

	const buildLiveChatContext = (): ChatContext => {
		const cfd = cfdControls.result();
		const fea = feaSolve();
		const vsp = state.vspModel;
		return {
			selectedAirfoil: state.selectedAirfoil ?? undefined,
			currentResult: state.currentResult ?? undefined,
			currentPolar: state.currentPolar ?? undefined,
			analysisSettings: state.analysisSettings,
			cfdResult: cfd
				? {
						airfoilName: cfd.airfoil.name,
						backend: cfd.result.backend,
						preset: cfd.request.preset,
						support: cfd.result.support,
						converged: cfd.result.convergence.state === "converged",
						alpha: cfd.request.alpha,
						Re: cfd.request.reynolds,
						Mach: cfd.request.mach,
						CL: cfd.result.CL,
						CD: cfd.result.CD,
						CM: cfd.result.CM,
						maxYPlus: cfd.result.yPlus?.maximum,
						cells: cfd.result.mesh?.cellCount,
					}
				: undefined,
			feaResult:
				fea && fea.success
					? {
							material: fea.material?.name,
							nodes: fea.nodes,
							elements: fea.elements,
							maxVonMisesMPa: fea.maxVonMises != null ? fea.maxVonMises / 1e6 : undefined,
							maxDispMm: fea.maxDisp != null ? fea.maxDisp * 1000 : undefined,
							safetyFactor: feaSafetyFactor(fea),
							spanTopology: fea.loadTransfer?.spanTopology,
							rootY: fea.loadTransfer?.rootY,
							appliedFreeLoadN: fea.loadTransfer?.appliedFreeLoadN,
							rootBendingMomentNm: fea.loadTransfer?.rootBendingMomentNm,
						}
					: undefined,
			vspModel: vsp
				? {
						name: vsp.name,
						componentCount: vsp.components.length,
						componentNames: vsp.components.map((c) => c.name),
					}
				: undefined,
		};
	};

	const pushLocalNotice = (content: string, status?: string): void => {
		setMessages((prev) => [
			...prev,
			{ role: "assistant", content, timestamp: new Date(), author: "AeroTUI" },
		]);
		if (status) setStatusMessage(status);
	};

	const handleSend = async () => {
		const text = input().trim();
		if (!text || isStreaming()) return;
		// A new message ends any search-jump pin — auto-select resumes tracking
		// the newest message through this turn's stream.
		setUserJumpedTo(null);

		const mode = chatMode();

		// Direct LLM built-in slash commands (/context, /model, /tools, /export, /clear, /help).
		if (mode === "llm") {
			const parsedCmd = parseLlmSlashCommand(text);
			if (state.chatSlashMenuOpen && !parsedCmd) {
				const cmds = filterSlashCommands(LLM_SLASH_COMMANDS, text);
				const cmd = cmds[state.chatSlashMenuIndex];
				if (cmd) {
					setInput(cmd.name === "/model" || cmd.name === "/tools" ? `${cmd.name} ` : cmd.name);
					setChatSlashMenuDismissed(true);
					setChatSlashMenuOpen(false);
					return;
				}
			}
			if (parsedCmd) {
				setInput("");
				setChatSlashMenuDismissed(true);
				setChatSlashMenuOpen(false);
				if (parsedCmd.name === "/clear") {
					clearChat();
					return;
				}
				if (parsedCmd.name === "/help") {
					pushLocalNotice(formatLlmHelpMarkdown(), "Built-in LLM commands");
					return;
				}
				if (parsedCmd.name === "/context") {
					const formatted = formatContext(buildLiveChatContext()).trim();
					pushLocalNotice(
						formatted || "No active workspace context yet (select an airfoil or run an analysis first).",
						"Showing live workspace context",
					);
					return;
				}
				if (parsedCmd.name === "/export") {
					try {
						const active = activeProvider();
						const cfg = getProviderConfig();
						const sid = currentSessionId();
						const sessionLabel =
							storedSessions().find((s) => s.id === sid)?.name ?? (sid != null ? `session-${sid}` : undefined);
						const filePath = await exportChatTranscript(messages(), {
							sessionName: sessionLabel,
							provider: active ? PROVIDER_DISPLAY_NAMES[active] : undefined,
							model: cfg?.model,
						});
						pushLocalNotice(`Exported transcript to \`${filePath}\``, `Exported chat to ${filePath}`);
					} catch (err) {
						setStatusMessage(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
					}
					return;
				}
				if (parsedCmd.name === "/model") {
					const active = activeProvider();
					const cfg = getProviderConfig();
					const statusEntry = active ? providers().find((p) => p.type === active) : undefined;
					if (!parsedCmd.arg) {
						const modelList = statusEntry?.models?.length
							? `\nAvailable models: ${statusEntry.models.map((m) => `\`${m}\``).join(", ")}`
							: "";
						pushLocalNotice(
							`Active provider: **${active ? PROVIDER_DISPLAY_NAMES[active] : "none"}**\nActive model: \`${cfg?.model ?? "unset"}\`${modelList}\n\nSwitch with \`/model <model-id>\`.`,
							cfg?.model ? `Model: ${cfg.model}` : "No model configured",
						);
						return;
					}
					if (!active) {
						setStatusMessage("Select an available LLM provider before switching models");
						return;
					}
					try {
						setDefaultProvider({
							type: active,
							model: parsedCmd.arg,
							baseUrl: cfg?.baseUrl ?? statusEntry?.baseUrl,
						});
						pushLocalNotice(
							`Switched **${PROVIDER_DISPLAY_NAMES[active]}** model to \`${parsedCmd.arg}\`.`,
							`Model switched to ${parsedCmd.arg}`,
						);
					} catch (err) {
						setStatusMessage(`Failed to switch model: ${err instanceof Error ? err.message : String(err)}`);
					}
					return;
				}
				if (parsedCmd.name === "/tools") {
					if (!parsedCmd.arg) {
						const toolRows = CHAT_TOOL_DEFINITIONS.map(
							(t) => `- \`${t.name}\` \`[${t.tier}]\` — ${t.description}`,
						);
						pushLocalNotice(
							[
								`**LLM Tool Approval Policy:** ${formatToolPolicyLabel(llmToolPolicy())}`,
								"",
								"Switch with `/tools ask`, `/tools auto`, or `/tools off`.",
								"",
								"**Built-in tools:**",
								...toolRows,
							].join("\n"),
							`Tools policy: ${llmToolPolicy()}`,
						);
						return;
					}
					const nextPolicy = parseToolPolicyArg(parsedCmd.arg);
					if (!nextPolicy) {
						setStatusMessage("Usage: /tools ask | auto | off");
						return;
					}
					setLlmToolPolicy(nextPolicy);
					pushLocalNotice(
						`Updated LLM tool approval policy to **${formatToolPolicyLabel(nextPolicy)}**.`,
						`Tools policy: ${nextPolicy}`,
					);
					return;
				}
			}
		}

		// Slash-command menu open (input starts with `/` in agent mode): Enter
		// APPLIES the highlighted command to the input instead of sending the
		// raw "/..." line (the menu itself never handles Enter, so no double).
		if (state.chatSlashMenuOpen && mode !== "llm") {
			const cmds = filterSlashCommands(
				AGENTS[mode as AICliTool]?.slashCommands ?? [],
				text,
			);
			const cmd = cmds[state.chatSlashMenuIndex];
			if (cmd) {
				setInput(cmd.name + " ");
				setChatSlashMenuDismissed(true);
				setChatSlashMenuOpen(false);
				return;
			}
		}

		// `/help` in headless mode shows the AGENT'S OWN cached help instead of
		// sending the line to the agent (the async prefetch fetched it once —
		// see src/integrations/ai-cli/commands.ts). Instant, no round-trip.
		// MUST run before the user-message push below — pushing first would
		// leave a phantom "/help" message + isStreaming stuck true.
		if (mode !== "llm" && text === "/help") {
			openChatHelp(mode);
			setStatusMessage("Agent help — cached from startup");
			return;
		}

		// Ensure we have a session
		let sessionId = currentSessionId();
		if (!sessionId) {
			sessionId = startNewSession();
		}
		const requestController = beginChatRequest();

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
		resetChatThinking();
		setCurrentStage("thinking"); // Reset stage for headless mode

		// Save user message to DB
		chatDB.addMessage(sessionId, "user", text);

		// Workspace artifacts: snapshot BEFORE the turn so the post-turn capture
		// can diff what the turn changed. The mirror holds the pre-turn VSP
		// triangles (published by the VSP tab's setModelTris sites).
		const before = await snapshotWorkspace();
		const beforeTris = state.chatLastModelTriangles as Triangle[];

		// Handle AI CLI agents (OpenCode, Crush, pi, Claude Code) in headless mode
		if (mode !== "llm") {
			try {
				const provider = createAICliProvider(mode);
				const context = buildContextFromState();
				const key = sessionKeyFor(mode);
				// Continue the agent's session (native memory + autocompaction) once
				// it's been started for this agent+model in this chat.
				const continueSession = headlessSessionKey() === key;

				await provider.streamExecute(
					{
						prompt: text,
						context,
						model: modelFor(mode),
						continueSession,
						effort: effortFor(mode),
						// Esc, session replacement, and tab changes abort this run.
						signal: requestController.signal,
					},
					{
						onToken: (token) => {
							if (!isChatRequestActive(requestController)) return;
							setStreamingResponse((prev) => prev + token);
						},
						onComplete: async (response) => {
							// Session changed mid-stream (clearChat) — discard, don't splice
							// the old reply into the new chat. Same guard as the LLM path.
							if (!isChatRequestActive(requestController) || currentSessionId() !== sessionId) return;
							const content = response.content || "";
							if (!content.trim()) {
								setStatusMessage("Agent returned no text — only tool/status output");
							}
							const assistantMessage: ChatMessage = {
								role: "assistant",
								content,
								timestamp: new Date(),
								author: assistantLabel(),
							};
							// Capture workspace artifacts BEFORE the push (the app's store
							// proxies objects, so post-push identity matching never finds
							// the message). ~10-20ms; the stream text is a separate signal.
							const final = await attachTurnArtifacts(before, beforeTris, assistantMessage, requestController.signal);
							// Session changed while capturing (clearChat / loadSession mid-
							// capture) — same discard as the entry guard, don't splice the
							// old reply into the new chat.
							if (!isChatRequestActive(requestController) || currentSessionId() !== sessionId) return;
							setMessages((prev) => [...prev, final]);
							// Agent now has a session for this agent+model — continue it next turn.
							setHeadlessSessionKey(key);
							setStreamingResponse("");
							setIsStreaming(false);
							setCurrentStage("idle");
							completeChatRequest(requestController);

							// Save to DB and try auto-naming
							const sid = currentSessionId();
							if (sid) {
								chatDB.addMessage(sid, "assistant", content);
								tryAutoName(sid);
								loadStoredSessions();
							}
						},
						onError: (error) => {
							if (!isChatRequestActive(requestController)) return;
							completeChatRequest(requestController);
							setStatusMessage(`${getToolDisplayName(mode as AICliTool)} Error: ${error.message}`);
							setIsStreaming(false);
							setStreamingResponse("");
							setCurrentStage("idle");
						},
						onToolCall: (toolCall) => {
							if (!isChatRequestActive(requestController)) return;
							setStatusMessage(`Tool call: ${toolCall.name}`);
						},
						onStageChange: (stage) => {
							if (!isChatRequestActive(requestController)) return;
							setCurrentStage(stage);
						},
						onThinking: (text) => {
							if (!isChatRequestActive(requestController)) return;
							appendChatThinking(text);
						},
					} as AICliStreamCallbacks,
				);
			} catch (err) {
				if (!isChatRequestActive(requestController)) return;
				completeChatRequest(requestController);
				setStatusMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
				setIsStreaming(false);
				setStreamingResponse("");
			}
			return;
		}

		// Standard LLM provider mode
		const provider = getDefaultProvider();
		if (!provider) {
			completeChatRequest(requestController);
			setStatusMessage("No AI provider configured. Select a provider first.");
			setIsStreaming(false);
			return;
		}

		const context: ChatContext = buildLiveChatContext();
		resetTurnToolState();

		const toolRuntime: ChatToolRuntime | undefined =
			llmToolPolicy() === "off"
				? undefined
				: {
						tools: CHAT_TOOL_DEFINITIONS,
						maxRounds: 5,
						requestApproval: (call, definition, signal) => {
							if (signal?.aborted) return Promise.resolve("deny");
							if (shouldAutoApprove(llmToolPolicy(), definition.tier)) {
								return Promise.resolve("allow");
							}
							return new Promise<ToolApprovalDecision>((resolve) => {
								let settled = false;
								const settle = (decision: ToolApprovalDecision): void => {
									if (settled) return;
									settled = true;
									signal?.removeEventListener("abort", onAbort);
									resolvePendingApprovalFn = null;
									setPendingApproval(null);
									resolve(decision);
								};
								const onAbort = (): void => settle("deny");
								signal?.addEventListener("abort", onAbort, { once: true });
								resolvePendingApprovalFn = settle;
								setPendingApproval({
									call,
									definition,
									preview: formatToolCallPreview(call, 96),
								});
								setStatusMessage(
									`Tool approval required: ${call.name} ([y] allow · [n] deny)`,
								);
							});
						},
						execute: (call, signal) => executeChatTool(call, signal),
						onToolStart: (call) => {
							if (!isChatRequestActive(requestController)) return;
							setActiveToolLabel(call.name);
							setStatusMessage(`Running tool: ${call.name}…`);
						},
						onToolResult: (result) => {
							if (!isChatRequestActive(requestController)) return;
							setActiveToolLabel(null);
							setTurnToolResults((prev) => [...prev, result]);
							setStatusMessage(
								result.denied
									? `Denied tool: ${result.name}`
									: `${result.name}: ${result.summary}`,
							);
						},
					};

		// Stream response using the active provider. messages() ALREADY includes
		// userMessage (setMessages above is synchronous) — don't append it again or
		// the prompt is sent twice (2x provider cost).
		// Guard the whole call: streamChat can reject (a context-format error, a
		// fetch failure outside the provider's internal try) — an unguarded rejection
		// left isStreaming=true forever ("Waiting…" with Enter silently swallowed).
		try {
			await provider.streamChat(messages(), context, {
			onToken: (token) => {
				if (!isChatRequestActive(requestController)) return;
				setStreamingResponse((prev) => prev + token);
			},
			onComplete: async (fullResponse) => {
				// If the session changed while streaming (clearChat started a new one),
				// discard this completion — don't splice the old reply into the new chat.
				if (!isChatRequestActive(requestController) || currentSessionId() !== sessionId) return;
				const provenance = formatToolProvenanceLines(turnToolResults());
				const combinedContent = provenance
					? fullResponse.trim()
						? `${provenance}\n\n${fullResponse}`
						: provenance
					: fullResponse;
				if (!combinedContent.trim()) {
					setStatusMessage("Model returned no text");
				}
				const assistantMessage: ChatMessage = {
					role: "assistant",
					content: combinedContent,
					timestamp: new Date(),
					author: assistantLabel(),
				};
				// Capture workspace artifacts BEFORE the push (the app's store proxies
				// objects, so post-push identity matching never finds the message).
				// ~10-20ms; the stream text is a separate signal.
				const final = await attachTurnArtifacts(before, beforeTris, assistantMessage, requestController.signal);
				// Session changed while capturing (clearChat / loadSession mid-capture) —
				// same discard as the entry guard, don't splice the old reply in.
				if (!isChatRequestActive(requestController) || currentSessionId() !== sessionId) return;
				setMessages((prev) => [...prev, final]);
				setStreamingResponse("");
				setIsStreaming(false);
				resetTurnToolState();
				completeChatRequest(requestController);

				// Save to DB and try auto-naming
				const sid = currentSessionId();
				if (sid) {
					chatDB.addMessage(sid, "assistant", combinedContent);
					tryAutoName(sid);
					loadStoredSessions();
				}
			},
			onError: (error) => {
				if (!isChatRequestActive(requestController)) return;
				resetTurnToolState();
				completeChatRequest(requestController);
				setStatusMessage(`AI Error: ${error.message}`);
				setIsStreaming(false);
				setStreamingResponse("");
			},
		}, { signal: requestController.signal, tools: toolRuntime });
		} catch (err) {
			// streamChat rejected outside its onError path — never leave the chat stuck.
			if (!isChatRequestActive(requestController)) return;
			resetTurnToolState();
			completeChatRequest(requestController);
			setStatusMessage(`AI Error: ${err instanceof Error ? err.message : String(err)}`);
			setIsStreaming(false);
			setStreamingResponse("");
		}
	};

	const clearChat = () => {
		resetTurnToolState();
		cancelActiveChatRequest();
		setMessages([]);
		setStreamingResponse("");
		resetChatThinking();
		closeChatHelp(); // a stale /help overlay from the old session must not linger
		setIsStreaming(false); // reset the flag — a mid-stream clear otherwise stayed "streaming"
		startNewSession(); // Start fresh session (the in-flight onComplete now sees the id changed and bails)
		setStatusMessage("Chat cleared");
	};

	// Save current chat (it's already saved, just update the name if needed).
	// Messages persist on every send, so "save" only NAMES the session — and no
	// caller ever passes a name, so the old "Session saved" message was a lie.
	// Point at the real rename surface (:savechat <name> in command mode).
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
			setStatusMessage(
				name
					? `Session renamed: ${session?.name || "Chat"}`
					: "Session already saved automatically — rename it with `:savechat <name>`",
			);
		} catch (err) {
			setStatusMessage(`Failed to save session: ${err}`);
		}
	};

	// Load a stored session
	const loadSession = (sessionId: number) => {
		try {
			const session = loadStoredChatSession(sessionId, chatDB);
			if (session) {
				setStatusMessage(`Loaded: ${session.name}`);
			}
		} catch (err) {
			setStatusMessage(`Failed to load session: ${err}`);
		}
	};

	// Delete a stored session
	const deleteSession = (sessionId: number) => {
		try {
			const result = deleteStoredChatSession(sessionId, chatDB);
			loadStoredSessions();
			setStatusMessage(result.deleted ? "Session deleted" : "Session not found");
		} catch (err) {
			setStatusMessage(`Failed to delete: ${err}`);
		}
	};

	const handleInstallTool = async (tool: AICliTool) => {
		setInstalling(true);
		setStatusMessage(`Installing ${getToolDisplayName(tool)}...`);

		try {
			const result = await installAICliTool(tool, {
				onProgress: (msg) => setStatusMessage(msg),
				onError: (err) => setStatusMessage(`Error: ${err}`),
			});

			if (result.success) {
				setStatusMessage(`${getToolDisplayName(tool)} installed successfully!`);
				// Refresh to update status — a real install invalidates the cache.
				await detectProviders(true);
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
			// Land the user in the input so they can type immediately — the old
			// flow left focus on the browser panel after `h`, requiring
			// h/l → Enter before typing.
			focusAndEngagePanel("main");
			setStatusMessage(`Chat mode: ${getToolDisplayName(tool)} (headless) — type below`);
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
		// Launch the agent in the project directory (set via the terminal's cwd).
		// Each agent picks up the working directory; we do NOT pass it as a
		// positional — Crush/pi would read a path arg as a prompt/@file.
		const cmd = AGENTS[tool].command;
		const cmdArgs = AGENTS[tool].interactiveArgs(modelFor(tool), effortFor(tool));

		// Try $TERMINAL env var first (user's preferred terminal).
		// Spawn DETACHED (new session) + unref so the terminal is fully independent
		// of AeroTUI — a non-detached Bun.spawn keeps the child in our TTY/session,
		// which kills the agent (and can corrupt our renderer) right after launch.
		// This mirrors the proven GUI-launch idiom used for ParaView/OpenVSP.
		const defaultTerminal = process.env.TERMINAL;
		if (defaultTerminal) {
			try {
				// xdg-terminal-exec: just pass command directly, no -- needed
				const child = nodeSpawn(defaultTerminal, [cmd, ...cmdArgs], {
					cwd,
					detached: true,
					stdio: "ignore",
				});
				child.unref();
				setStatusMessage(`Launched ${getToolDisplayName(tool)} in ${cwd}`);
				return;
			} catch {
				/* default terminal launch failed — fall through to try other terminal emulators */
			}
		}

		// Fallback terminal emulators
		const terminalCmds: [string, string[]][] = [
			// XDG default - just pass command directly
			["xdg-terminal-exec", [cmd, ...cmdArgs]],
			// Ghostty
			["ghostty", ["-e", cmd, ...cmdArgs]],
			// GNOME Terminal
			["gnome-terminal", ["--", cmd, ...cmdArgs]],
			// Konsole
			["konsole", ["-e", cmd, ...cmdArgs]],
			// Kitty
			["kitty", ["--detach", cmd, ...cmdArgs]],
			// xterm fallback
			["xterm", ["-e", cmd, ...cmdArgs]],
		];

		for (const [terminal, args] of terminalCmds) {
			try {
				const which = nodeSpawnSync("which", [terminal]);
				if (which.status !== 0) continue;

				const child = nodeSpawn(terminal, args, {
					cwd,
					detached: true,
					stdio: "ignore",
				});
				child.unref();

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
				onCycleEffort={cycleEffort}
				onRefresh={() => detectProviders(true)}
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
				vimMode={state.editorVimMode}
				currentStage={currentStage()}
				onToggleVim={() => {
					const next = !state.editorVimMode;
					setEditorVimMode(next);
					setStatusMessage(next ? "Vim mode ON" : "Vim mode OFF");
				}}
				olderCount={compressedCount()}
				inflatingOlder={inflatingOlder()}
				onLoadOlder={loadOlder}
				onJumpToMessage={jumpToMessageId}
				showThinking={state.chatShowThinking}
				onInterrupt={interruptStream}
				pendingApproval={pendingApproval()}
				onResolveApproval={resolveToolApproval}
				activeToolLabel={activeToolLabel()}
				turnToolResults={turnToolResults()}
			/>
		),
		results: (
			<ResultsPanel
				messages={messages()}
				selectedMsgIdx={selectedMsgIdx()}
				onSelectMsgIdx={selectMessageIdx}
				storedSessions={storedSessions()}
				onLoadSession={loadSession}
				onDeleteSession={deleteSession}
				onSaveSession={() => saveSession()}
				selectedThumb={selectedThumb()}
				onSelectThumb={setSelectedThumb}
				onRunCommand={runCommand}
				onRefreshWorkspace={refreshWorkspace}
				onOpenVspGui={openVspGui}
				onRestoreState={restoreState}
			/>
		),
	};
}
