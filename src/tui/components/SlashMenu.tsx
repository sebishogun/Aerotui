/**
 * Slash-command menu for the chat input — the opencode/Claude-Code style
 * dropdown: type `/` in the input and the agent's available commands appear,
 * ↑/↓ navigate, Enter selects (the selection fills the input via handleSend's
 * guard — see ChatTab), Esc closes.
 *
 * Keyboard: only ↑/↓/Esc are claimed here; j/k are deliberately left to the
 * input (insert mode types them, vim normal mode moves the cursor). Enter is
 * NOT handled here — the input's submit path (handleSend) applies the
 * selection, so one Enter can't double-fire.
 *
 * Deterministic: fixed box size, fixed text, no timing — golden-safe.
 */

import { TextAttributes } from "@opentui/core";
import { For, onCleanup, onMount } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
	isPanelEngaged,
	setChatSlashMenuIndex,
	setChatSlashMenuOpen,
	state,
} from "../stores/appStore";

/** Pure filter shared with handleSend so the menu and the Enter-guard agree. */
export function filterSlashCommands(commands: readonly string[], input: string): string[] {
	const query = input.slice(1).toLowerCase();
	if (!query) return [...commands];
	return commands.filter((c) => c.toLowerCase().startsWith("/" + query));
}

const MENU_COLS = 34;
const MENU_MAX_ROWS = 10;

export function SlashMenu(props: { input: string; commands: readonly string[] }) {
	const items = () => filterSlashCommands(props.commands, props.input);
	const open = () => state.chatSlashMenuOpen;

	// Mount = open, unmount = closed — the store flag mirrors the Show gate so
	// handleSend's Enter-guard knows whether to apply the selection.
	onMount(() => setChatSlashMenuOpen(true));
	onCleanup(() => setChatSlashMenuOpen(false));

	// Keep the selection index in bounds when the filter shrinks the list.
	const bounded = () => Math.min(state.chatSlashMenuIndex, Math.max(0, items().length - 1));

	useKeyboard((key) => {
		if (state.activeTab !== "chat" || !open() || !isPanelEngaged("main")) return;
		if (key.name === "down") {
			const n = items().length;
			if (n > 0) setChatSlashMenuIndex((state.chatSlashMenuIndex + 1) % n);
			return;
		}
		if (key.name === "up") {
			const n = items().length;
			if (n > 0) setChatSlashMenuIndex((state.chatSlashMenuIndex - 1 + n) % n);
			return;
		}
		if (key.name === "escape") {
			setChatSlashMenuOpen(false);
			setChatSlashMenuIndex(0);
		}
	});

	// Height = items + hint + borders; the hint must fit ONE line (40+ chars
	// would wrap inside MENU_COLS and squeeze the items out of the box).
	return (
		<box
			width={MENU_COLS}
			height={Math.min(MENU_MAX_ROWS, items().length + 3)}
			position="absolute"
			bottom={3}
			left={0}
			zIndex={200}
			border
			borderColor="#7aa2f7"
			backgroundColor="#0a0a1a"
			paddingLeft={1}
			paddingRight={1}
			flexDirection="column"
		>
			<For each={items()}>
				{(cmd, idx) => (
					<text
						fg={idx() === bounded() ? "#00ff88" : "#888888"}
						attributes={idx() === bounded() ? TextAttributes.BOLD : 0}
					>
						{idx() === bounded() ? "> " : "  "}{cmd}
					</text>
				)}
			</For>
			<text fg="#555555">↑/↓ navigate · Enter · Esc</text>
		</box>
	);
}
