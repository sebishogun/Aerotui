import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatHistoryDB } from "../../data/chat-history-db";

const previousHome = process.env.AEROTUI_HOME;
let home: string | undefined;

afterEach(() => {
	if (previousHome === undefined) delete process.env.AEROTUI_HOME;
	else process.env.AEROTUI_HOME = previousHome;
	if (home) rmSync(home, { recursive: true, force: true });
	home = undefined;
});

describe("ChatHistoryDB migrations", () => {
	test("upgrades schema v1 and reloads interrupted messages", () => {
		home = mkdtempSync(join(tmpdir(), "aerotui-chat-v1-"));
		process.env.AEROTUI_HOME = home;
		const path = join(home, "chat.db");
		const legacy = new Database(path);
		legacy.run(`
			CREATE TABLE chat_sessions (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				name TEXT NOT NULL DEFAULT 'New Chat',
				provider TEXT,
				model TEXT,
				created_at TEXT NOT NULL DEFAULT (datetime('now')),
				updated_at TEXT NOT NULL DEFAULT (datetime('now'))
			);
			CREATE TABLE chat_messages (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				session_id INTEGER NOT NULL,
				role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
				content TEXT NOT NULL,
				timestamp TEXT NOT NULL DEFAULT (datetime('now')),
				FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
			);
			CREATE TABLE schema_version (version INTEGER PRIMARY KEY);
			INSERT INTO schema_version (version) VALUES (1);
			INSERT INTO chat_sessions (id, name) VALUES (1, 'Legacy');
			INSERT INTO chat_messages (session_id, role, content) VALUES (1, 'assistant', 'legacy reply');
		`);
		legacy.close();

		const db = new ChatHistoryDB();
		expect(db.getMessages(1)).toEqual([
			expect.objectContaining({ content: "legacy reply", interrupted: false }),
		]);
		db.addMessage(1, "assistant", "partial reply", { interrupted: true });
		db.close();

		const reopened = new ChatHistoryDB();
		expect(reopened.getMessages(1).at(-1)).toMatchObject({
			content: "partial reply",
			interrupted: true,
		});
		reopened.close();

		const migrated = new Database(path, { readonly: true });
		expect(
			migrated.query("PRAGMA table_info(chat_messages)").all().some(
				(column) => (column as { name: string }).name === "interrupted",
			),
		).toBe(true);
		expect(
			(migrated.query("SELECT version FROM schema_version").get() as { version: number }).version,
		).toBe(2);
		expect(
			migrated.query("PRAGMA index_list(chat_messages)").all().some(
				(index) => (index as { name: string }).name === "idx_messages_session",
			),
		).toBe(true);
		migrated.close();
	});
});

describe("ChatHistoryDB deterministic reload order", () => {
	test("messages sharing one second-precision timestamp reload in stable insertion (id) order", () => {
		home = mkdtempSync(join(tmpdir(), "aerotui-chat-ties-"));
		process.env.AEROTUI_HOME = home;
		const db = new ChatHistoryDB();
		try {
			const sessionId = db.createSession();
			// addMessages stores second-precision strings — all four rows share
			// the SAME timestamp, so reload order must fall back to the rowid/id.
			db.addMessages(sessionId, [
				{ role: "user", content: "first user", timestamp: new Date(1750000000000) },
				{ role: "assistant", content: "first assistant", timestamp: new Date(1750000000400) },
				{ role: "user", content: "second user", timestamp: new Date(1750000000600) },
				{ role: "assistant", content: "second assistant", timestamp: new Date(1750000000900) },
			]);

			const reloaded = db.getMessages(sessionId);
			expect(reloaded.map((m) => m.role)).toEqual([
				"user",
				"assistant",
				"user",
				"assistant",
			]);
			expect(reloaded.map((m) => m.content)).toEqual([
				"first user",
				"first assistant",
				"second user",
				"second assistant",
			]);
			// every row is a valid parsed date
			for (const m of reloaded) expect(m.timestamp.getTime()).toBe(1750000000000);
		} finally {
			db.close();
		}
	});

	test("first user message is deterministic under identical timestamps", () => {
		home = mkdtempSync(join(tmpdir(), "aerotui-chat-ties-first-"));
		process.env.AEROTUI_HOME = home;
		const db = new ChatHistoryDB();
		try {
			const sessionId = db.createSession();
			db.addMessages(sessionId, [
				{ role: "assistant", content: "eager assistant", timestamp: new Date(1750000000000) },
				{ role: "user", content: "actual first question", timestamp: new Date(1750000000300) },
			]);
			expect(db.getFirstUserMessage(sessionId)).toBe("actual first question");
		} finally {
			db.close();
		}
	});
});
