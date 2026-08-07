/**
 * Full-history chat search overlay (`/` in the chat tab, `:chatsearch <q>`).
 *
 * A compact box anchored to the bottom of the chat main panel: a query input,
 * a live match count + cursor position, and Enter-to-jump. The search index
 * covers the WHOLE history — compressed scrollback included — built once per
 * session (chat/search.ts caches it by session id + content fingerprint), so
 * per-keystroke searches are cheap map scans, not re-inflations.
 *
 * Keyboard is scoped via useGuardedKeyboard("chat-search") — it only fires
 * while this is the top open overlay (registered in appStore's
 * BLOCKING_OVERLAYS), and every other handler is suppressed meanwhile.
 *
 * Fixed box size and text — nothing depends on timing or layout, so golden
 * frames (Task 13) are deterministic.
 */

import { TextAttributes } from "@opentui/core";
import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { cachedIndexFor, searchIndex, type SearchableMessage } from "../../chat/search";
import type { ChatMessage } from "../../core/types";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeChatSearch, state } from "../stores/appStore";

const OVERLAY_COLS = 64;
const OVERLAY_ROWS = 6;

export function ChatSearchOverlay(props: { onJumpToId: (id: string) => void }) {
	// Initialized from the one-shot store field (`:chatsearch <q>`), cleared on
	// close — so the overlay opens empty on a plain `/`.
	const [query, setQuery] = createSignal(state.chatSearchInitialQuery);
	const [cursor, setCursor] = createSignal(0);

	const sessionKey = () => String(state.chatSessionId ?? "pending");
	const visible = () =>
		(state.chatMessages as Array<ChatMessage & { id: string }>).filter(
			(m): m is ChatMessage & { id: string } => m.id != null,
		);
	const compressed = () => state.chatCompressedOld;

	// While a stream is in flight the store bypasses windowing: chatMessages is
	// replaced with raw (id-less) messages the index skips anyway, and every
	// stream push would re-inflate the whole history for nothing (~80ms at
	// 10k). Feed the index the last STABLE snapshot instead — the index is
	// rebuilt once when the stream ends and the next stable state lands.
	const [stableState, setStableState] = createSignal<{
		visible: SearchableMessage[];
		compressed: Record<string, string>;
	}>({ visible: visible(), compressed: compressed() });
	createEffect(() => {
		if (state.chatStreaming) return;
		setStableState({ visible: visible(), compressed: compressed() });
	});

	// The per-session index over the full history. Built once on the first
	// query (the expensive step — inflating the compressed head); every later
	// keystroke is a cache hit while the history is unchanged.
	const index = createMemo(() => {
		const s = stableState();
		return cachedIndexFor(sessionKey(), s.visible, s.compressed);
	});

	const matches = createMemo(() => {
		const q = query().trim().toLowerCase();
		if (!q) return [];
		return searchIndex(index(), q);
	});

	// Keep the cursor on a valid match when the result set shrinks (typing or
	// backspacing past the current match).
	createEffect(() => {
		const n = matches().length;
		if (n > 0 && cursor() > n - 1) setCursor(n - 1);
	});

	useGuardedKeyboard("chat-search", (key) => {
		switch (key.name) {
			case "escape":
				closeChatSearch();
				break;
			case "return": {
				const id = matches()[cursor()];
				if (id) props.onJumpToId(id);
				break;
			}
			case "up":
			case "k":
				// Plain j/k type into the query, so only arrow keys (and
				// Ctrl+j/k, mirroring the global finder) move the cursor.
				if (key.ctrl || key.name === "up") setCursor((c) => Math.max(0, c - 1));
				break;
			case "down":
			case "j":
				if (key.ctrl || key.name === "down") {
					setCursor((c) => Math.min(c + 1, Math.max(0, matches().length - 1)));
				}
				break;
		}
	});

	const count = () => matches().length;

	return (
		<box
			position="absolute"
			bottom={0}
			left={0}
			width={OVERLAY_COLS}
			height={OVERLAY_ROWS}
			zIndex={250}
			border
			borderColor="#00aaff"
			backgroundColor="#0a0a1a"
			flexDirection="column"
			padding={1}
			title=" search — full history "
		>
			<box flexDirection="row" flexShrink={0}>
				<text fg="#00aaff" attributes={TextAttributes.BOLD}>
					/{" "}
				</text>
				<input
					focused
					placeholder="search messages…"
					value={query()}
					onInput={(value: string) => {
						setQuery(value);
						setCursor(0);
					}}
					cursorColor="#00aaff"
				/>
			</box>
			<Show when={query().trim().length > 0} fallback={<text fg="#555555">type to search the full history</text>}>
				<text fg={count() > 0 ? "#888888" : "#ff8866"}>
					{count() > 0
						? `${count()} match${count() === 1 ? "" : "es"} · ${cursor() + 1}/${count()} — Enter jump · ↑/↓ move · Esc close`
						: "no matches"}
				</text>
			</Show>
		</box>
	);
}
