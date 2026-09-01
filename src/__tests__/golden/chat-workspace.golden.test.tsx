/**
 * Golden frames for the overhauled chat/workspace surfaces (plan Task 13).
 *
 * Locks how the overhaul LOOKS at fixed size (120×40, text mode, TZ UTC)
 * before the Task 14 toolchain upgrade — a regression after the bump fails
 * with the exact golden line that changed (text row or fg/bg/attr run).
 *
 * The goldens are committed in tests/golden/*.golden. Regenerate on a
 * deliberate visual change:
 *
 *   GOLDEN_UPDATE=1 bun test src/__tests__/golden/
 *
 * Surfaces are rendered through @opentui/solid's testRender headless — the
 * kitty/sixel painters are disabled (mode "text"), so the frames show the
 * deterministic in-box fallbacks, exactly like a graphics-less CI run.
 *
 * Skipped states (documented): nothing renderable headless was skipped — all
 * six plan states are locked, plus the workspace panel's populated variant.
 */

import { describe, test } from "bun:test";
import { MessageBubble, MainChatPanel, WorkspacePanel } from "../../tui/tabs/ChatTab";
import { AirfoilsTab } from "../../tui/tabs/AirfoilsTab";
import { Layout } from "../../tui/components/Layout";
import {
	expectGolden,
	fixtureAssistantMessage,
	fixtureModelState,
	fixtureSearchMessages,
	fixtureTriangles,
	fixtureUserMessage,
	resetAirfoilDatabase,
	resetChatStore,
} from "../../../tests/golden/renderFrame";
import {
	openChatHelp,
	setChatMode,
	openChatSearch,
	setAgentCommandHelp,
	publishModelTriangles,
	setActiveTab,
	setChatMessages,
	setChatShowTimestamps,
} from "../../tui/stores/appStore";

describe("chat workspace golden frames", () => {
	test("chat messages: bubble pair with model before/after + diff artifact, timestamps off", async () => {
		await expectGolden("chat-messages", () => (
			<box width="100%" height="100%" flexDirection="column" backgroundColor="#0a0a1a">
				<MessageBubble message={fixtureUserMessage()} />
				<MessageBubble message={fixtureAssistantMessage()} />
			</box>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
			},
			waitFor: (frame) => frame.includes("polar now peaks"),
		});
	}, 15_000);

	test("chat messages with timestamps on (meta row shape)", async () => {
		await expectGolden("chat-messages-timestamps", () => (
			<box width="100%" height="100%" flexDirection="column" backgroundColor="#0a0a1a">
				<MessageBubble message={fixtureUserMessage()} />
				<MessageBubble message={fixtureAssistantMessage()} />
			</box>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
				setChatShowTimestamps(true);
			},
			waitFor: (frame) => frame.includes("polar now peaks"),
		});
	}, 15_000);

	test("interrupted assistant message: partial output marker", async () => {
		await expectGolden("chat-message-interrupted", () => (
			<box width="100%" height="100%" flexDirection="column" backgroundColor="#0a0a1a">
				<MessageBubble
					message={{
						role: "assistant",
						content: "This partial response was preserved.",
						timestamp: new Date(Date.UTC(2026, 7, 7, 9, 32)),
						author: "OpenCode",
						interrupted: true,
					}}
				/>
			</box>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
			},
			waitFor: (frame) => frame.includes("partial response"),
		});
	}, 15_000);

	test("chat streaming: Thinking… block (llm mode, empty stream)", async () => {
		await expectGolden("chat-streaming", () => (
			<MainChatPanel
				messages={[fixtureUserMessage()]}
				isStreaming={true}
				streamingResponse={""}
				input={""}
				onInputChange={() => {}}
				onSend={() => {}}
				apiConfigured={true}
				activeProvider="anthropic"
				providerName="Ollama"
				chatMode="llm"
				vimMode={false}
				currentStage="idle"
				onToggleVim={() => {}}
				olderCount={0}
				inflatingOlder={false}
				onLoadOlder={() => {}}
				showThinking={false}
				onInterrupt={() => {}}
				onJumpToMessage={() => {}}
			/>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
			},
		});
	});

	test("chat scroll-follow: a long history shows the NEWEST messages (sticky bottom)", async () => {
		// Bug A regression: the message list is a sticky-bottom scrollbox — when
		// content overflows the viewport, the newest messages (not the head) must
		// be visible. Without stickyStart="bottom" this frame shows "msg 01" and
		// the model's reply is invisible below the fold.
		const long = Array.from({ length: 20 }, (_, i) => ({
			role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
			content: `msg ${String(i + 1).padStart(2, "0")} — reply number ${i + 1} with enough text to wrap`,
			timestamp: new Date(Date.UTC(2026, 7, 7, 9, 0, i)),
			author: i % 2 === 0 ? "You" : "OpenCode",
		}));
		await expectGolden("chat-scroll-follow", () => (
			<MainChatPanel
				messages={long}
				isStreaming={false}
				streamingResponse={""}
				input={""}
				onInputChange={() => {}}
				onSend={() => {}}
				apiConfigured={true}
				activeProvider="anthropic"
				providerName="Ollama"
				chatMode="llm"
				vimMode={false}
				currentStage="idle"
				onToggleVim={() => {}}
				olderCount={0}
				inflatingOlder={false}
				onLoadOlder={() => {}}
				showThinking={false}
				onInterrupt={() => {}}
				onJumpToMessage={() => {}}
			/>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
			},
			waitFor: (frame) => frame.includes("msg 20"),
		});
	}, 15_000);

	test("workspace panel: empty-model placeholder (no triangles, no filmstrip)", async () => {
		await expectGolden("workspace-empty", () => (
			<WorkspacePanel
				selectedThumb={0}
				onSelectThumb={() => {}}
				onRunCommand={() => {}}
				onRefresh={() => {}}
				onOpenGui={() => {}}
				onRestore={() => {}}
			/>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
			},
		});
	});

	test("workspace panel: live model + 2-state filmstrip", async () => {
		await expectGolden("workspace-model", () => (
			<WorkspacePanel
				selectedThumb={0}
				onSelectThumb={() => {}}
				onRunCommand={() => {}}
				onRefresh={() => {}}
				onOpenGui={() => {}}
				onRestore={() => {}}
			/>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
				publishModelTriangles(fixtureTriangles());
				// The filmstrip reads the store's all-time artifact index —
				// populated through the same setChatMessages funnel as a real turn.
				setChatMessages([
					{
						role: "assistant",
						content: "Two captured states.",
						timestamp: new Date(Date.UTC(2026, 7, 7, 9, 31)),
						author: "OpenCode",
						artifacts: [
							fixtureModelState("before", Date.UTC(2026, 7, 7, 9, 30), 0),
							fixtureModelState("after", Date.UTC(2026, 7, 7, 9, 31), 1),
						],
					},
				]);
			},
		});
	});

	test("chat search overlay open with a match", async () => {
		await expectGolden("chat-search-overlay", () => (
			<MainChatPanel
				messages={fixtureSearchMessages()}
				isStreaming={false}
				streamingResponse={""}
				input={""}
				onInputChange={() => {}}
				onSend={() => {}}
				apiConfigured={true}
				activeProvider="anthropic"
				providerName="Ollama"
				chatMode="llm"
				vimMode={false}
				currentStage="idle"
				onToggleVim={() => {}}
				olderCount={0}
				inflatingOlder={false}
				onLoadOlder={() => {}}
				onJumpToMessage={() => {}}
				showThinking={false}
				onInterrupt={() => {}}
			/>
		)		, {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
				// The overlay reads the store directly (window + compressed map).
				setChatMessages(fixtureSearchMessages());
				openChatSearch("sweep");
			},
			waitFor: (frame) => frame.includes("sweep analysis"),
		});
	}, 15_000);

	test("chat help overlay: agent's cached --help text (prefetch net)", async () => {
		await expectGolden("chat-help-overlay", () => (
			<MainChatPanel
				messages={fixtureSearchMessages()}
				isStreaming={false}
				streamingResponse={""}
				input={""}
				onInputChange={() => {}}
				onSend={() => {}}
				apiConfigured={true}
				activeProvider="anthropic"
				providerName="Ollama"
				chatMode="llm"
				vimMode={false}
				currentStage="idle"
				onToggleVim={() => {}}
				olderCount={0}
				inflatingOlder={false}
				onLoadOlder={() => {}}
				onJumpToMessage={() => {}}
				showThinking={false}
				onInterrupt={() => {}}
			/>
		), {
			setup: () => {
				resetChatStore();
				setActiveTab("chat");
				setAgentCommandHelp("opencode", "COMMANDS:\n  run       Run an agent\n  auth      Manage authentication");
				openChatHelp("opencode");
			},
			waitFor: (frame) => frame.includes("sweep analysis"),
		});
	}, 15_000);

	test("airfoils tab baseline — non-chat surface, harness-breakage guard", async () => {
		await expectGolden("airfoils-tab", () => {
			// The tab must be built INSIDE the render (its hooks need the renderer
			// context) — same shape as App's untrack(AirfoilsTab) mount.
			const panels = AirfoilsTab();
			return (
				<Layout
					leftPanel={panels.browser}
					centerPanel={panels.main}
					rightPanel={panels.results}
				/>
			);
		}, {
			setup: async () => {
				resetChatStore();
				setActiveTab("airfoils");
				// Fresh airfoil store — `bun test` reuses worker processes, and
				// other files close the shared SQLite connection / poison
				// AEROTUI_DB_DIR. Seeded before render, so the frame shows the
				// bundled catalogue deterministically.
				await resetAirfoilDatabase();
			},
			// Belt-and-braces: capture only the fully loaded frame (the DB load
			// is async inside the browser resource), never a mid-load layout.
			waitFor: (frame) => frame.includes("/ to search...") && frame.includes("2032c"),
			waitForTimeoutMs: 30_000,
		});
	}, 35_000);
});
