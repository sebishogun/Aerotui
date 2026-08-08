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

const MENU_MAX_ROWS = 12;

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

	const height = () => Math.min(MENU_MAX_ROWS, items().length + 4);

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
		>
			{/* Header — like opencode's "Commands" header. */}
			<box flexShrink={0} paddingLeft={1} paddingRight={1} backgroundColor="#1a1a3a">
				<text fg="#7aa2f7" attributes={TextAttributes.BOLD}>
					Commands
				</text>
				<text fg="#555555">{" "}({items().length})</text>
			</box>
			{/* Items: name + dimmed description, selection highlighted. */}
			<box flexShrink={0} flexDirection="column" paddingTop={1} paddingBottom={1}>
				<For each={items()}>
					{(cmd, idx) => (
						<box
							flexDirection="row"
							flexShrink={0}
							backgroundColor={idx() === bounded() ? "#1a2a4a" : "transparent"}
							paddingLeft={1}
							paddingRight={1}
						>
							<text
								fg={idx() === bounded() ? "#00ff88" : "#00aaff"}
								attributes={idx() === bounded() ? TextAttributes.BOLD : 0}
							>
								{idx() === bounded() ? ">" : " "} {cmd.name}
							</text>
							<text fg={idx() === bounded() ? "#9ece6a" : "#555555"}>
								{"  "}{cmd.description}
							</text>
						</box>
					)}
				</For>
			</box>
			{/* Footer hint. */}
			<box flexShrink={0} paddingLeft={1} paddingRight={1} border={["top"]} borderColor="#333333">
				<text fg="#555555">↑/↓ navigate · Enter select · Esc close</text>
			</box>
		</box>
	);
}
