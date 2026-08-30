import { describe, expect, test } from "bun:test";
import type { ChatMessage } from "../../core/types";
import { CHAT_WINDOW_SIZE, messageKey } from "../../chat/scrollback";
import {
	inflateOlderChatBatch,
	resetChatScrollback,
	setChatMessages,
	setChatStreaming,
	state,
} from "../../tui/stores/appStore";

/**
 * F13: an ordinary push must move at most the newly evicted visible entries
 * into compressed storage — never scan or copy thousands of preexisting
 * compressed keys. The structural proof counts the number of keys Object.keys
 * enumerates during one push with 10k preexisting compressed entries: the old
 * implementation enumerated the whole map 4x (~40k keys); the incremental one
 * enumerates only the small partials/arrays it actually touches.
 */
describe("setChatMessages push complexity (compressed history)", () => {
	test("one push with 10k preexisting compressed entries enumerates O(1) keys", () => {
		setChatStreaming(false);
		resetChatScrollback();

		const base = 1_700_000_000_000;
		const all = Array.from({ length: 10_100 }, (_, i): ChatMessage => ({
			role: i % 2 === 0 ? "user" : "assistant",
			content: `message ${i} `.repeat(8),
			timestamp: new Date(base + i),
		}));
		setChatMessages(all);

		expect(state.chatOldestVisible).toBe(10_000);
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(10_000);
		expect(state.chatMessages).toHaveLength(CHAT_WINDOW_SIZE);

		const headKey = messageKey(all[0]!);

		const origKeys = Object.keys;
		let totalEnumerated = 0;
		let largeObjectKeys = 0;
		Object.keys = ((obj: object) => {
			const keys = origKeys(obj);
			totalEnumerated += keys.length;
			// the discriminator: keys enumerated on LARGE objects — i.e. the
			// preexisting compressed map itself. The old implementation scanned
			// the 10k-key map 4x per push (~40k keys); the incremental one never
			// enumerates it at all (Solid mutates the map node in place).
			if (keys.length >= 1000) largeObjectKeys += keys.length;
			return keys;
		}) as typeof Object.keys;
		try {
			// the chat tab's push: full visible window + one new message
			const push: ChatMessage[] = [...all.slice(10_000), {
				role: "user",
				content: "fresh question",
				timestamp: new Date(base + 10_100),
			}];
			expect(push).toHaveLength(CHAT_WINDOW_SIZE + 1);
			setChatMessages(push);
		} finally {
			Object.keys = origKeys;
		}

		// ZERO old-key scans: nothing enumerates the 10k-key compressed map
		expect(largeObjectKeys).toBe(0);
		// and the total enumeration is bounded by the window itself (the
		// incoming ~100 messages), never by the history size
		expect(totalEnumerated).toBeLessThan(10_000);

		// window + compressed map moved exactly the one evicted entry
		expect(state.chatOldestVisible).toBe(10_001);
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(10_001);
		expect(state.chatMessages).toHaveLength(CHAT_WINDOW_SIZE);
		// oldest→newest key order preserved: the old head stays first, the
		// newly evicted message is appended last
		const ids = Object.keys(state.chatCompressedOld);
		expect(ids[0]).toBe(headKey);
		expect(ids.at(-1)).toBe(messageKey(all[10_000]!));
		// the fresh message is the newest visible
		expect(state.chatMessages.at(-1)?.content).toBe("fresh question");
	});

	test("the incremental path never drops or reorders preexisting compressed entries", () => {
		setChatStreaming(false);
		resetChatScrollback();

		const base = 1_700_000_000_000;
		const all = Array.from({ length: 10_100 }, (_, i): ChatMessage => ({
			role: i % 2 === 0 ? "user" : "assistant",
			content: `message ${i} `.repeat(8),
			timestamp: new Date(base + i),
		}));
		setChatMessages(all);
		const before = Object.keys(state.chatCompressedOld);

		setChatMessages([
			...all.slice(10_000),
			{ role: "user", content: "more", timestamp: new Date(base + 10_100) },
		]);

		const after = Object.keys(state.chatCompressedOld);
		expect(after.length).toBe(before.length + 1);
		expect(after.slice(0, before.length)).toEqual(before);
	});
});

describe("overlap/duplicate pushes keep the count exact (finding 6)", () => {
	const base = 1_700_000_000_000;
	const all = Array.from({ length: 10_100 }, (_, i): ChatMessage => ({
		role: i % 2 === 0 ? "user" : "assistant",
		content: `message ${i} `.repeat(8),
		timestamp: new Date(base + i),
	}));
	const fresh = (content: string, at: number): ChatMessage => ({
		role: "user",
		content,
		timestamp: new Date(base + at),
	});

	function seed10k(): void {
		setChatStreaming(false);
		resetChatScrollback();
		setChatMessages(all);
		expect(state.chatOldestVisible).toBe(10_000);
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(10_000);
	}

	test("re-pushing the same window does not inflate the count or touch the map", () => {
		seed10k();
		const window: ChatMessage[] = [...all.slice(10_000), fresh("q1", 10_100)];
		setChatMessages(window);
		expect(state.chatOldestVisible).toBe(10_001);
		const mapAfterFirst = Object.keys(state.chatCompressedOld);

		// duplicate push: the evicted id is ALREADY in compressed storage
		setChatMessages(window);

		expect(state.chatOldestVisible).toBe(10_001); // not 10_002
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(10_001); // count == map size
		expect(Object.keys(state.chatCompressedOld)).toEqual(mapAfterFirst); // nothing reordered/replaced
		expect(state.chatMessages).toHaveLength(CHAT_WINDOW_SIZE);
		expect(state.chatMessages.at(-1)?.content).toBe("q1");
	});

	test("an overlap push adds only the ids absent from compressed storage", () => {
		seed10k();
		// 106 entries: of the 6 evicted (m9995..m10000), five are already in
		// compressed storage and only m10000 is new
		const push: ChatMessage[] = [...all.slice(9_995, 10_100), fresh("q2", 10_100)];
		expect(push).toHaveLength(CHAT_WINDOW_SIZE + 6);

		const origKeys = Object.keys;
		let totalEnumerated = 0;
		let largeObjectKeys = 0;
		Object.keys = ((obj: object) => {
			const keys = origKeys(obj);
			totalEnumerated += keys.length;
			// the O(overflow) discriminator: nothing may enumerate the 10k map
			if (keys.length >= 1000) largeObjectKeys += keys.length;
			return keys;
		}) as typeof Object.keys;
		try {
			setChatMessages(push);
		} finally {
			Object.keys = origKeys;
		}

		// O(overflow): no full-map enumeration, total work bounded by the window
		expect(largeObjectKeys).toBe(0);
		expect(totalEnumerated).toBeLessThan(10_000);

		// exactly ONE id was new: count and map both grew by 1
		expect(state.chatOldestVisible).toBe(10_001);
		const ids = Object.keys(state.chatCompressedOld);
		expect(ids).toHaveLength(10_001);
		// preexisting keys keep their original positions (no reordering) …
		expect(ids.slice(0, 10_000)).toEqual(
			Array.from({ length: 10_000 }, (_, i) => messageKey(all[i]!)),
		);
		// … and the single new id is appended last
		expect(ids.at(-1)).toBe(messageKey(all[10_000]!));
		expect(state.chatMessages.at(-1)?.content).toBe("q2");
		expect(state.chatMessages).toHaveLength(CHAT_WINDOW_SIZE);
	});

	test("count and map size stay equal through push/inflate/load/reset cycles", () => {
		seed10k();
		setChatMessages([...all.slice(10_000), fresh("q3", 10_100)]);
		expect(state.chatOldestVisible).toBe(10_001);
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(10_001);

		// scroll-up inflate: the count tracks the remaining map exactly
		inflateOlderChatBatch(25);
		expect(state.chatOldestVisible).toBe(9_976);
		expect(state.chatOldestVisible).toBe(Object.keys(state.chatCompressedOld).length);

		// full reload: the count is re-derived from the map
		setChatMessages(all);
		expect(state.chatOldestVisible).toBe(10_000);
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(10_000);

		// reset: both go to zero together
		resetChatScrollback();
		expect(state.chatOldestVisible).toBe(0);
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(0);
	});
});