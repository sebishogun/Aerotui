import { compressText, decompressText } from "./artifacts";

/**
 * Compressed scrollback for chat history.
 *
 * The session store keeps only the newest `CHAT_WINDOW_SIZE` messages
 * uncompressed (`visible`); everything older is zlib-compressed into a
 * `Record<id, payload>` map (`compressed`) and inflated lazily on scroll-up.
 * Compression is stateless: recompressing the full history yields the same
 * window + map, so the store can window on every push without bookkeeping.
 *
 * Order contract: compressed keys are inserted oldest→newest, and callers rely
 * on `Object.keys()` insertion order — ids MUST NOT look like array indices
 * (integer-like keys are re-sorted numerically). The store's `messageKey`
 * produces `role:epoch:hash` ids, which are plain string keys.
 */

export const CHAT_WINDOW_SIZE = 100;
export const CHAT_INFLATE_BATCH = 25;

export interface ScrollbackWindow<T> {
	/** Newest messages kept uncompressed for immediate rendering. */
	visible: T[];
	/** Older messages: id → zlib payload (JSON of the message without its id). */
	compressed: Record<string, string>;
}

/** Deterministic scrollback identity for a chat message (role + time + content). */
export function messageKey(msg: { role: string; content: string; timestamp: Date }): string {
	return `${msg.role}:${msg.timestamp.getTime()}:${fnv1a(msg.content)}`;
}

function fnv1a(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

/** zlib payload for a single message — the compressed-map value format
 *  (message JSON minus the id; Date timestamps stringify as ISO and are
 *  revived by `inflateMessage`). */
export function messagePayload<T extends { id: string }>(msg: T): string {
	return compressText(JSON.stringify(omitId(msg)));
}

/**
 * Split messages into the visible tail window + compressed head. Messages in
 * the compressed head keep their identity via `id`; the payload is the message
 * JSON minus the id (Date timestamps stringify as ISO and are revived by
 * `inflateMessage`).
 */
export function compressWindow<T extends { id: string }>(
	messages: T[],
	windowSize: number = CHAT_WINDOW_SIZE,
): ScrollbackWindow<T> {
	const keepFrom = Math.max(0, messages.length - windowSize);
	const visible = messages.slice(keepFrom);
	const compressed: Record<string, string> = {};
	for (let i = 0; i < keepFrom; i++) {
		const m = messages[i]!;
		compressed[m.id] = messagePayload(m);
	}
	return { visible, compressed };
}

function omitId<T extends { id: string }>(msg: T): Omit<T, "id"> {
	const { id: _dropped, ...rest } = msg;
	return rest;
}

/** Inflate one compressed payload back into a message (id comes from the map key). */
export function inflateMessage<T extends { id: string }>(payload: string, id: string): T {
	const obj = JSON.parse(decompressText(payload)) as Record<string, unknown>;
	if (typeof obj.timestamp === "string" && !Number.isNaN(Date.parse(obj.timestamp))) {
		obj.timestamp = new Date(obj.timestamp as string);
	}
	return { ...obj, id } as T;
}

/**
 * View [start, start+count) of the FULL history (compressed head + visible
 * tail), inflating compressed messages on demand. Bounds clamp to the ends.
 */
export function windowForView<T extends { id: string }>(
	visible: T[],
	compressed: Record<string, string>,
	start: number,
	count: number,
): T[] {
	const compressedIds = Object.keys(compressed);
	const fullLength = compressedIds.length + visible.length;
	const from = Math.max(0, start);
	const to = Math.min(fullLength, from + count);
	const out: T[] = [];
	for (let i = from; i < to; i++) {
		out.push(
			i < compressedIds.length
				? inflateMessage(compressed[compressedIds[i]!]!, compressedIds[i]!)
				: visible[i - compressedIds.length]!,
		);
	}
	return out;
}

/**
 * Pop the newest `batchSize` compressed messages (the batch immediately before
 * the visible window — a scroll-up page) — returns them inflated plus the map
 * of what remains compressed.
 */
export function popOlderBatch<T extends { id: string }>(
	compressed: Record<string, string>,
	batchSize: number,
	inflate: (payload: string, id: string) => T = inflateMessage,
): { loaded: T[]; remaining: Record<string, string> } {
	const ids = Object.keys(compressed);
	const requested = Number.isFinite(batchSize)
		? Math.max(0, Math.floor(batchSize))
		: batchSize === Number.POSITIVE_INFINITY
			? ids.length
			: 0;
	const take = Math.min(ids.length, requested);
	const split = ids.length - take;
	const remaining: Record<string, string> = {};
	for (let i = 0; i < split; i++) {
		const id = ids[i]!;
		remaining[id] = compressed[id]!;
	}
	const loaded = new Array<T>(take);
	for (let i = split; i < ids.length; i++) {
		const id = ids[i]!;
		loaded[i - split] = inflate(compressed[id]!, id);
	}
	return {
		loaded,
		remaining,
	};
}

// `decompressText` is re-exported so scrollback consumers (and future search
// over the full history) can reach the payload format from one place.
export { decompressText };
