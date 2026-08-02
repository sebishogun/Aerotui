/**
 * Airfoil Picker — a full-catalogue chooser that opens ON TOP of a designer so you
 * can pick ANY of the ~1,681 library airfoils (NACA + UIUC: Eppler, Selig, Clark-Y,
 * Wortmann, …), not just a hardcoded shortlist. Type to filter, ↑/↓ to move, Enter
 * to pick, Esc to cancel. Registered in BLOCKING_OVERLAYS; opened via
 * requestAirfoilPick(current, onPick) and resolves through resolveAirfoilPick.
 */
import { TextAttributes } from "@opentui/core";
import { For, Show, createMemo, createResource, createSignal } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
import { CATEGORY_NAMES, ensureDatabaseInitialized, getAirfoilDatabase } from "../../data/airfoil-database";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import {
	closeAirfoilPicker,
	getAirfoilPickCurrent,
	isAirfoilPickerArmed,
	resolveAirfoilPick,
	state,
} from "../stores/appStore";

interface Entry { name: string; category: string }

async function loadNames(): Promise<Entry[]> {
	await ensureDatabaseInitialized();
	return getAirfoilDatabase().map((e) => ({ name: e.name, category: e.category }));
}

export function AirfoilPickerOverlay() {
	const [all] = createResource(loadNames);
	const [query, setQuery] = createSignal("");
	const [idx, setIdx] = createSignal(0);
	const term = useTerminalDimensions();

	const list = createMemo<Entry[]>(() => {
		const q = query().trim().toLowerCase();
		const entries = all() ?? [];
		if (!q) return entries;
		// Rank exact/prefix matches first, then substring — so "naca 2412" and "e423"
		// land at the top instead of buried among incidental substring hits.
		const scored = entries
			.map((e) => {
				const n = e.name.toLowerCase();
				const score = n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : 3;
				return { e, score };
			})
			.filter((s) => s.score < 3)
			.sort((a, b) => a.score - b.score);
		return scored.map((s) => s.e);
	});

	// Rows that fit (overlay height minus chrome), keeping the selection in view.
	const rows = createMemo(() => Math.max(6, term().height - 12));
	const clampedIdx = createMemo(() => Math.min(idx(), Math.max(0, list().length - 1)));
	const windowStart = createMemo(() => {
		const r = rows();
		const i = clampedIdx();
		return Math.max(0, Math.min(i - Math.floor(r / 2), Math.max(0, list().length - r)));
	});
	const visible = createMemo(() => list().slice(windowStart(), windowStart() + rows()));

	const pick = (): void => {
		const sel = list()[clampedIdx()];
		if (sel) resolveAirfoilPick(sel.name);
	};

	useGuardedKeyboard("airfoil-picker", (key) => {
		// Ignore the very keypress that opened us (Enter from the designer's airfoil
		// field) — otherwise it would instantly "pick" item 0 and close.
		if (!isAirfoilPickerArmed()) return;
		if (key.name === "escape") return closeAirfoilPicker();
		if (key.name === "return") return pick();
		if (key.name === "up") return void setIdx((i) => Math.max(0, i - 1));
		if (key.name === "down") return void setIdx((i) => Math.min(list().length - 1, i + 1));
		if (key.name === "pageup") return void setIdx((i) => Math.max(0, i - rows()));
		if (key.name === "pagedown") return void setIdx((i) => Math.min(list().length - 1, i + rows()));
		if (key.name === "backspace") {
			setQuery((q) => q.slice(0, -1));
			setIdx(0);
			return;
		}
		// Any single printable char filters (this is a search box — j/k type, not nav).
		const ch = key.sequence;
		if (ch && ch.length === 1 && !key.ctrl && !key.meta && ch >= " ") {
			setQuery((q) => q + ch);
			setIdx(0);
		}
	});

	return (
		<Show when={state.airfoilPickerOpen}>
			<box
				position="absolute"
				top={3}
				left={12}
				right={12}
				bottom={3}
				zIndex={300}
				border
				borderColor="#00d0ff"
				backgroundColor="#0a0a1a"
				flexDirection="column"
				padding={1}
			>
				<box flexDirection="row" flexShrink={0}>
					<text fg="#00d0ff" attributes={TextAttributes.BOLD}>Pick an airfoil</text>
					<box flexGrow={1} />
					<text fg="#556677">type to filter · ↑/↓ move · Enter pick · Esc cancel</text>
				</box>
				<box flexDirection="row" flexShrink={0}>
					<text fg="#8a94a4">was: </text>
					<text fg="#aaaaaa">{getAirfoilPickCurrent() || "—"}</text>
					<box flexGrow={1} />
					<text fg="#667">{list().length} / {(all() ?? []).length}</text>
				</box>
				<box height={1} flexShrink={0} />
				<box flexDirection="row" flexShrink={0}>
					<text fg="#00ff88" attributes={TextAttributes.BOLD}>search: </text>
					<text fg="#ffffff">{query()}</text>
					<text fg="#00ff88">█</text>
				</box>
				<box height={1} flexShrink={0} />
				<Show
					when={list().length > 0}
					fallback={<text fg="#ff6666">no airfoil matches "{query()}"</text>}
				>
					<box flexDirection="column" flexGrow={1}>
						<For each={visible()}>
							{(e, i) => {
								const absolute = () => windowStart() + i();
								const on = () => absolute() === clampedIdx();
								return (
									<box flexDirection="row">
										<text
											fg={on() ? "#ffffff" : "#cccccc"}
											attributes={on() ? TextAttributes.BOLD : undefined}
										>
											{on() ? "▸ " : "  "}{e.name}
										</text>
										<box flexGrow={1} />
										<text fg={on() ? "#88aaff" : "#556677"}>
											{CATEGORY_NAMES[e.category as keyof typeof CATEGORY_NAMES] ?? e.category}
										</text>
									</box>
								);
							}}
						</For>
					</box>
				</Show>
			</box>
		</Show>
	);
}
