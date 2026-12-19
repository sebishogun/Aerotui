/**
 * Chat `/help` overlay — the AGENT'S OWN help text, cached by the async
 * prefetch (src/integrations/ai-cli/commands.ts: fetched once at app start /
 * on agent version change, never blocking startup and never round-tripping to
 * the agent when the user types /help).
 *
 * Fixed box size; the text comes from the store ("" = still fetching → the
 * "Fetching agent help…" placeholder flips to the real text the moment the
 * prefetch lands, reactively). Esc/Enter/q close. Registered in
 * BLOCKING_OVERLAYS as "chat-help".
 */

import { TextAttributes } from "@opentui/core";
import { For, Show } from "solid-js";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeChatHelp, state } from "../stores/appStore";
import { getToolDisplayName } from "../../integrations/ai-cli";
import { themedScrollbarOptions } from "./ui";

const OVERLAY_COLS = 72;
const OVERLAY_ROWS = 24;

export function ChatHelpOverlay() {
	const tool = () => state.chatHelpTool;
	const help = () => (tool() ? (state.agentCommandHelp[tool()!] ?? "") : "");

	useGuardedKeyboard("chat-help", (key) => {
		if (key.name === "escape" || key.name === "return" || key.name === "q") {
			closeChatHelp();
		}
	});

	return (
		<box
			width={OVERLAY_COLS}
			height={OVERLAY_ROWS}
			position="absolute"
			bottom={0}
			left={0}
			zIndex={250}
			border
			borderColor="#7aa2f7"
			backgroundColor="#0a0a1a"
			paddingLeft={1}
			paddingRight={1}
			flexDirection="column"
		>
			<box flexShrink={0} flexDirection="column">
			<text fg="#7aa2f7" attributes={TextAttributes.BOLD}>
				{getToolDisplayName((tool() ?? "opencode") as Parameters<typeof getToolDisplayName>[0])} — commands (Esc/Enter/q close)
			</text>
				<box height={1} />
			</box>
			<Show
				when={help()}
				fallback={
					<text fg="#555555">Fetching agent help… (cached once, then instant)</text>
				}
			>
				<scrollbox flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
					<For each={help().split("\n")}>
						{(line) => <text fg="#888888">{line || " "}</text>}
					</For>
				</scrollbox>
			</Show>
		</box>
	);
}
