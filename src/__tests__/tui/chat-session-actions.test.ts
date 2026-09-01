import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "aerotui-chat-actions-"));
const previousHome = process.env.AEROTUI_HOME;
process.env.AEROTUI_HOME = home;

import type { ChatMessage } from "../../core/types";
import { ChatHistoryDB } from "../../data/chat-history-db";
import {
	deleteChatSession,
	interruptChatRequest,
	loadChatSession,
	startChatSession,
} from "../../tui/chat-session-actions";
import {
	appendChatStreamingResponse,
	beginChatRequest,
	cancelActiveChatRequest,
	completeChatRequest,
	hasActiveChatRequest,
	isChatRequestActive,
	resetChatScrollback,
	setChatHeadlessSessionKey,
	setChatMessages,
	setChatSessionId,
	setChatStreaming,
	setChatStreamingResponse,
	state,
} from "../../tui/stores/appStore";

const db = new ChatHistoryDB();

afterAll(() => {
	db.close();
	if (previousHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = previousHome;
	rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
	db.deleteAllSessions();
	db.setCurrentSessionId(null);
	// Store hygiene: no leftover request controller or streaming state from a
	// previous test (shared module state across test files).
	cancelActiveChatRequest();
	setChatSessionId(null);
	setChatStreaming(false);
	setChatStreamingResponse("");
	resetChatScrollback();
	setChatHeadlessSessionKey(null);
});

const message = (content: string): ChatMessage => ({
	role: "user",
	content,
	timestamp: new Date("2026-01-01T00:00:00Z"),
});

describe("atomic chat session actions", () => {
	test("loading synchronizes DB, store, visible history, scrollback, and continuation", () => {
		startChatSession({}, db);
		setChatMessages(Array.from({ length: 100 }, (_, index) => message(`old-${index}`)));
		setChatHeadlessSessionKey("opencode");
		const target = db.createSession({ name: "Target" });
		db.addMessages(target, [message("loaded-one"), message("loaded-two")]);

		const loaded = loadChatSession(target, db);

		expect(loaded?.id).toBe(target);
		expect(db.getCurrentSessionId()).toBe(target);
		expect(state.chatSessionId).toBe(target);
		expect(state.chatMessages.map((entry) => entry.content)).toEqual([
			"loaded-one",
			"loaded-two",
		]);
		expect(Object.keys(state.chatCompressedOld)).toHaveLength(0);
		expect(state.chatHeadlessSessionKey).toBeNull();
	});

	test("deleting the active session publishes a fresh empty session", () => {
		const active = startChatSession({}, db);
		db.addMessage(active, "user", "old message");
		setChatMessages([message("old message")]);
		setChatHeadlessSessionKey("claude-code");

		const result = deleteChatSession(active, db);

		expect(result.deleted).toBe(true);
		expect(result.newSessionId).toBeNumber();
		expect(result.newSessionId).not.toBe(active);
		expect(db.getCurrentSessionId()).toBe(result.newSessionId!);
		expect(state.chatSessionId).toBe(result.newSessionId!);
		expect(state.chatMessages).toEqual([]);
		expect(state.chatHeadlessSessionKey).toBeNull();
		expect(db.getSession(active)).toBeNull();
	});
});

describe("user chat interruption", () => {
	test("preserves and persists non-empty partial assistant output", () => {
		const sessionId = startChatSession({}, db);
		const current = [message("question")];
		let cancelled = 0;

		const result = interruptChatRequest({
			sessionId,
			messages: current,
			partial: "useful partial answer",
			author: "OpenCode",
			cancel: () => {
				cancelled++;
				return true;
			},
			publish: setChatMessages,
			db,
		});

		expect(result).toEqual({ interrupted: true, preserved: true });
		expect(cancelled).toBe(1);
		expect(state.chatMessages.at(-1)).toMatchObject({
			role: "assistant",
			content: "useful partial answer",
			author: "OpenCode",
			interrupted: true,
		});
		expect(db.getMessages(sessionId).at(-1)).toMatchObject({
			role: "assistant",
			content: "useful partial answer",
			interrupted: true,
		});
	});

	test("aborts but does not persist whitespace-only partial output", () => {
		const sessionId = startChatSession({}, db);
		let published = false;

		const result = interruptChatRequest({
			sessionId,
			messages: [message("question")],
			partial: "   ",
			author: "Assistant",
			cancel: () => true,
			publish: () => {
				published = true;
			},
			db,
		});

		expect(result).toEqual({ interrupted: true, preserved: false });
		expect(published).toBe(false);
		expect(db.getMessages(sessionId)).toEqual([]);
	});

	test("does nothing when no request is active", () => {
		const result = interruptChatRequest({
			sessionId: null,
			messages: [],
			partial: "partial",
			author: "Assistant",
			cancel: () => false,
			publish: () => {
				throw new Error("must not publish");
			},
			db,
		});
		expect(result).toEqual({ interrupted: false, preserved: false });
	});
});

describe("F4: loading a stored session settles the active request", () => {
	// The stream consumer guards mirror ChatTab's callbacks exactly: a token /
	// completion / error only mutates state while ITS controller is still the
	// store's active request. Late callbacks from a replaced request must be
	// dropped, never spliced into the new session.
	const guarded = (controller: AbortController, sessionId: number) => {
		const dropped = { tokens: 0, completions: 0 };
		return {
			dropped,
			onToken: (token: string) => {
				if (!isChatRequestActive(controller)) {
					dropped.tokens++;
					return;
				}
				appendChatStreamingResponse(token);
			},
			onComplete: (content: string) => {
				if (!isChatRequestActive(controller) || state.chatSessionId !== sessionId) {
					dropped.completions++;
					return;
				}
				setChatMessages([
					...state.chatMessages,
					{ role: "assistant", content, timestamp: new Date() },
				]);
			},
		};
	};

	test("load mid-token: aborts the old request, drops late tokens/completions, clears the spinner, allows an immediate new send", async () => {
		// Session A is live and streaming a deterministic fake stream.
		const current = startChatSession({}, db);
		const controller = beginChatRequest();
		setChatStreaming(true);

		let abortObserved = false;
		controller.signal.addEventListener("abort", () => {
			abortObserved = true;
		});
		const callbacks = guarded(controller, current);

		// The fake stream: token 1 immediately, then a gate. The gate resolves
		// only AFTER the load, so the late token is deterministically "in
		// flight" while the session is replaced — no wall-clock timing.
		let releaseGate = () => {};
		const gate = new Promise<void>((resolve) => {
			releaseGate = resolve;
		});
		const stream = (async () => {
			callbacks.onToken("first-");
			await gate;
			callbacks.onToken("late!");
			callbacks.onComplete("late reply");
		})();

		// Token 1 lands before the load (the stream runs synchronously to its first await).
		expect(state.chatStreamingResponse).toBe("first-");
		expect(hasActiveChatRequest()).toBe(true);

		// Load a stored session mid-token.
		const target = db.createSession({ name: "Target" });
		db.addMessages(target, [message("loaded-one"), message("loaded-two")]);
		loadChatSession(target, db);

		// Cancel/settle happened BEFORE the replacement: abort observed, no
		// request active, spinner off, streaming response cleared.
		expect(abortObserved).toBe(true);
		expect(controller.signal.aborted).toBe(true);
		expect(hasActiveChatRequest()).toBe(false);
		expect(state.chatStreaming).toBe(false);
		expect(state.chatStreamingResponse).toBe("");
		expect(state.chatSessionId).toBe(target);
		expect(db.getCurrentSessionId()).toBe(target);
		expect(state.chatMessages.map((entry) => entry.content)).toEqual([
			"loaded-one",
			"loaded-two",
		]);

		// The delayed token + completion arrive after the load: dropped.
		releaseGate();
		await stream;
		expect(callbacks.dropped.tokens).toBe(1);
		expect(callbacks.dropped.completions).toBe(1);
		expect(state.chatStreamingResponse).toBe("");
		expect(state.chatMessages.map((entry) => entry.content)).toEqual([
			"loaded-one",
			"loaded-two",
		]);

		// Immediate new send: a fresh request starts cleanly and is active.
		const fresh = beginChatRequest();
		expect(fresh.signal.aborted).toBe(false);
		expect(isChatRequestActive(fresh)).toBe(true);
		expect(completeChatRequest(fresh)).toBe(true);
	});

	test("loading a nonexistent session leaves an active request untouched", () => {
		startChatSession({}, db);
		const controller = beginChatRequest();
		expect(hasActiveChatRequest()).toBe(true);

		expect(loadChatSession(999_999, db)).toBeNull();

		expect(controller.signal.aborted).toBe(false);
		expect(hasActiveChatRequest()).toBe(true);
		expect(isChatRequestActive(controller)).toBe(true);
		expect(state.chatSessionId).not.toBe(999_999);
	});

	test("reloading the current session aborts the request and replaces messages from storage", () => {
		const current = startChatSession({}, db);
		db.addMessage(current, "user", "persisted-only");
		const controller = beginChatRequest();
		setChatStreaming(true);
		setChatStreamingResponse("partial");
		// The in-memory stream shows a user message the DB never saw.
		setChatMessages([message("in-memory only")]);

		const loaded = loadChatSession(current, db);

		expect(loaded?.id).toBe(current);
		expect(controller.signal.aborted).toBe(true);
		expect(hasActiveChatRequest()).toBe(false);
		expect(state.chatStreaming).toBe(false);
		expect(state.chatStreamingResponse).toBe("");
		expect(state.chatSessionId).toBe(current);
		expect(state.chatMessages.map((entry) => entry.content)).toEqual(["persisted-only"]);
	});
});
