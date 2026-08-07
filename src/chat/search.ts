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
// previous session's index.
const indexCache = new Map<string, { fingerprint: string; index: ChatSearchIndex }>();

/**
 * The search index for a session, cached. Returns the SAME index object while
 * the history is unchanged; rebuilds when new messages arrive or the session
 * key changes.
 */
export function cachedIndexFor(
	sessionKey: string,
	visible: SearchableMessage[],
	compressed: Record<string, string>,
): ChatSearchIndex {
	const fp = fingerprint(visible, compressed);
	const cached = indexCache.get(sessionKey);
	if (cached && cached.fingerprint === fp) return cached.index;
	const index = buildIndex(visible, compressed);
	indexCache.set(sessionKey, { fingerprint: fp, index });
	return index;
}
