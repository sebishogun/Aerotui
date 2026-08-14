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
	resetChatScrollback,
	setChatHeadlessSessionKey,
	setChatMessages,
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
