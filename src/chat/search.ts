import { inflateMessage } from "./scrollback";

/**
 * Full-history chat search.
 *
 * Search needs the COMPLETE message history once per session, but the store
 * keeps only the newest CHAT_WINDOW_SIZE messages uncompressed (`visible`) and
 * zlib-compresses the rest (`compressed`). The index maps message id →
 * lowercased content, inflating ONLY the compressed messages (visible messages
 * are used as-is — the full history is never materialized).
 *
 * The per-session index is cached by session key + content fingerprint (total
 * count + newest id). While the history is unchanged a rebuild is a no-op —
 * including scroll-up inflation, which moves messages between `compressed` and
 * `visible` without changing the content — so typing a query costs one inflate
 * pass per session, then cheap map scans per keystroke.
 */

export interface SearchableMessage {
	id: string;
	content: string;
}

export interface ChatSearchIndex {
	/** Message ids in full-history order (oldest → newest) — the navigation order. */
	ids: string[];
	/** Lowercased content by message id (case-insensitive matching). */
	lower: Map<string, string>;
}

/** Build the search index over the full history (visible tail + compressed head). */
export function buildIndex(
	visible: SearchableMessage[],
	compressed: Record<string, string>,
): ChatSearchIndex {
	const ids: string[] = [];
	const lower = new Map<string, string>();
	for (const id of Object.keys(compressed)) {
		const msg = inflateMessage<SearchableMessage>(compressed[id]!, id);
		ids.push(id);
		lower.set(id, msg.content.toLowerCase());
	}
	for (const msg of visible) {
		ids.push(msg.id);
		lower.set(msg.id, msg.content.toLowerCase());
	}
	return { ids, lower };
}

/**
 * Case-insensitive substring search over the index. Returns matching message
 * ids in history order (oldest → newest). A blank query matches nothing.
 */
export function searchIndex(index: ChatSearchIndex, query: string): string[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const out: string[] = [];
	for (const id of index.ids) {
		if (index.lower.get(id)?.includes(q)) out.push(id);
	}
	return out;
}

/** Content fingerprint: total message count + newest id (append-only sessions). */
function fingerprint(visible: SearchableMessage[], compressed: Record<string, string>): string {
	const total = Object.keys(compressed).length + visible.length;
	const newest = visible[visible.length - 1]?.id ?? "";
	return `${total}:${newest}`;
}

// Module-level per-session cache — survives ChatTab remounts (the tab unmounts
// on every switch); stale sessions are keyed out by their session id, so a
// session switch (loadSession/clearChat → resetChatScrollback) never sees a
// previous session's index. LRU-capped (touch on access, evict the oldest on
// insert) so long sessions can't pile up decompressed histories indefinitely.
const INDEX_CACHE_MAX = 4;
const indexCache = new Map<string, { fingerprint: string; index: ChatSearchIndex }>();

/** Empty the per-session index cache (test-only; the cache is keyed by session
 *  so runtime code never needs to reset it). */
export function clearSearchIndexCache(): void {
	indexCache.clear();
}

/**
 * The search index for a session, cached. Returns the SAME index object while
 * the history is unchanged; rebuilds when new messages arrive or the session
 * key changes. LRU: re-accessing a session refreshes its position; inserting
 * past the cap evicts the least-recently-used session.
 */
export function cachedIndexFor(
	sessionKey: string,
	visible: SearchableMessage[],
	compressed: Record<string, string>,
): ChatSearchIndex {
	const fp = fingerprint(visible, compressed);
	const cached = indexCache.get(sessionKey);
	if (cached && cached.fingerprint === fp) {
		// Touch — move to the most-recently-used end of the LRU order.
		indexCache.delete(sessionKey);
		indexCache.set(sessionKey, cached);
		return cached.index;
	}
	const index = buildIndex(visible, compressed);
	indexCache.delete(sessionKey);
	indexCache.set(sessionKey, { fingerprint: fp, index });
	while (indexCache.size > INDEX_CACHE_MAX) {
		const oldest = indexCache.keys().next().value as string;
		indexCache.delete(oldest);
	}
	return index;
}

export type JumpStatus = "visible" | "jump" | "cap-hit" | "not-found";

export interface JumpPlan {
	/** "visible": the match is already in the window · "jump": pop this many
	 *  batches to bring it in · "cap-hit": needs more batches than the cap ·
	 *  "not-found": the id is in neither the window nor the compressed head. */
	status: JumpStatus;
	/** Batches of `batchSize` to pop from the compressed head (newest first). */
	batches: number;
}

/**
 * Plan the scroll-up inflation needed to bring a search match into the visible
 * window. Compressed batches pop newest-first, so reaching message at index
 * `pos` in the compressed head requires popping every message after it:
 * `ceil((compressedCount - pos) / batchSize)` batches.
 */
export function planJump(
	targetId: string,
	visible: Array<{ id?: string }>,
	compressed: Record<string, string>,
	batchSize: number,
	cap: number,
): JumpPlan {
	if (visible.some((m) => m.id === targetId)) return { status: "visible", batches: 0 };
	const keys = Object.keys(compressed);
	const pos = keys.indexOf(targetId);
	if (pos < 0) return { status: "not-found", batches: 0 };
	const batches = Math.ceil((keys.length - pos) / batchSize);
	if (batches > cap) return { status: "cap-hit", batches };
	return { status: "jump", batches };
}
