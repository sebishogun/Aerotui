/**
 * Slash-command menu for the chat input — modelled on opencode's menu: type
 * `/` in the input and the agent's commands appear with names + descriptions,
 * ↑/↓ navigate, Enter applies the selection (via handleSend's guard — the
 * menu itself never handles Enter, so one keypress can't double-fire), Esc
 * closes. Filters as you type (by command name).
 *
 * Keyboard: only ↑/↓/Esc are claimed here; j/k stay with the input (insert
 * mode types them, vim normal mode moves the cursor).
 */

import { TextAttributes } from "@opentui/core";
import { For, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
	isPanelEngaged,
	setChatSlashMenuDismissed,
	setChatSlashMenuIndex,
	setChatSlashMenuOpen,
	state,
} from "../stores/appStore";

export interface SlashCommand {
	name: string;
	description: string;
}

/** Minimal anchor shape — the input box the menu glues itself to. */
export interface Anchor {
	x: number;
	y: number;
	width: number;
	parent?: { x: number; y: number } | null;
}

/** Pure filter shared with handleSend so the menu and the Enter-guard agree. */
export function filterSlashCommands(commands: readonly SlashCommand[], input: string): SlashCommand[] {
	const query = input.slice(1).toLowerCase();
	if (!query) return [...commands];
	return commands.filter((c) => c.name.toLowerCase().startsWith("/" + query));
}

const MENU_MAX_ROWS = 10;

export function SlashMenu(props: {
	input: string;
	commands: readonly SlashCommand[];
	anchor: () => Anchor | null;
}) {
	const items = () => filterSlashCommands(props.commands, props.input);
	const open = () => state.chatSlashMenuOpen;

	// Mount = open, unmount = closed — the store flag mirrors the Show gate so
	// handleSend's Enter-guard knows whether to apply the selection.
	onMount(() => setChatSlashMenuOpen(true));
	onCleanup(() => setChatSlashMenuOpen(false));
	createEffect(() => {
		void props.input;
		setChatSlashMenuIndex(0);
	});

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
			// Dismiss — the menu stays closed while this input line is unchanged
			// (any further keystroke reopens it, like opencode). The flag lives
			// in the store because the Show gate would otherwise re-mount the
			// menu instantly (the input still starts with "/").
			setChatSlashMenuDismissed(true);
			setChatSlashMenuOpen(false);
			setChatSlashMenuIndex(0);
		}
	});

	// opencode's positioning: poll the anchor (the input box) so the menu stays
	// glued to it as the input grows/shrinks, then render at the input's
	// top-left with the input's width — the menu always sits directly ABOVE the
	// prompt, never "too low".
	const [positionTick, setPositionTick] = createSignal(0);
	createEffect(() => {
		if (!open()) return;
		let last = { x: -1, y: -1, width: -1 };
		const interval = setInterval(() => {
			const anchor = props.anchor();
			if (anchor && (anchor.x !== last.x || anchor.y !== last.y || anchor.width !== last.width)) {
				last = { x: anchor.x, y: anchor.y, width: anchor.width };
				setPositionTick((t) => t + 1);
			}
		}, 50);
		onCleanup(() => clearInterval(interval));
	});

	const position = createMemo(() => {
		positionTick();
		const anchor = props.anchor();
		if (!anchor) return { x: 0, y: 0, width: 56 };
		return {
			x: anchor.x - (anchor.parent?.x ?? 0),
			y: anchor.y - (anchor.parent?.y ?? 0),
			width: anchor.width,
		};
	});

	const visibleRowCount = () => {
		const availableAboveInput = Math.max(1, Math.floor(position().y) - 2);
		return Math.min(MENU_MAX_ROWS, Math.max(1, items().length), availableAboveInput);
	};
	const visibleItems = createMemo(() => {
		const all = items();
		const count = visibleRowCount();
		const start = Math.min(
			Math.max(0, bounded() - count + 1),
			Math.max(0, all.length - count),
		);
		return all.slice(start, start + count).map((command, offset) => ({
			command,
			index: start + offset,
		}));
	});
	const commandWidth = () => Math.max(0, ...items().map((command) => command.name.length));
	const height = () => visibleRowCount() + 2;

	return (
		<box
			width={position().width}
			height={height()}
			position="absolute"
			top={position().y - height()}
			left={position().x}
			zIndex={200}
			border
			borderColor="#7aa2f7"
			backgroundColor="#0a0a1a"
			flexDirection="column"
			overflow="hidden"
		>
			{/* A bounded option window, matching opencode's autocomplete: at most
			    ten rows, shifted as the highlighted command moves. */}
			<box flexDirection="column" height={visibleRowCount()} overflow="hidden">
				<For
					each={visibleItems()}
					fallback={
						<box height={1} paddingLeft={1} paddingRight={1}>
							<text fg="#555555">No matching commands</text>
						</box>
					}
				>
					{(item) => (
						<box
							flexDirection="row"
							flexShrink={0}
							height={1}
							overflow="hidden"
							backgroundColor={item.index === bounded() ? "#1a2a4a" : "transparent"}
							paddingLeft={1}
							paddingRight={1}
						>
							<text
								fg={item.index === bounded() ? "#00ff88" : "#00aaff"}
								attributes={item.index === bounded() ? TextAttributes.BOLD : 0}
								flexShrink={0}
							>
								{item.index === bounded() ? ">" : " "} {item.command.name.padEnd(commandWidth() + 2)}
							</text>
							<text
								fg={item.index === bounded() ? "#9ece6a" : "#555555"}
								wrapMode="none"
							>
								{item.command.description}
							</text>
						</box>
					)}
				</For>
			</box>
		</box>
	);
}
