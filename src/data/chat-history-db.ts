/**
 * SQLite-based Chat History Manager
 *
 * Persists chat sessions to ~/.aerotui/chat.db
 * Features:
 * - SQLite storage for reliability and querying
 * - Auto-generated chat names via LLM
 * - Provider tracking
 * - Full message history with timestamps
 */

import { Database } from "bun:sqlite";
import { join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import type { ChatMessage } from "../ai/client";
import { getConfigDir } from "../integrations/ai-cli/context";

// =============================================================================
// Constants
// =============================================================================

const DB_FILENAME = "chat.db";
const SCHEMA_VERSION = 2;

// SQLite's datetime('now') stores a bare UTC string ("2026-08-03 12:34:56", no
// zone); `new Date()` would parse that as LOCAL time, offsetting every displayed
// timestamp by the machine's TZ. Normalize to UTC (works for old + new rows).
function parseSqliteUtc(s: string | null | undefined): Date {
	if (!s) return new Date(Number.NaN);
	if (/[zZ]$|[+-]\d\d:?\d\d$/.test(s)) return new Date(s); // already zoned
	return new Date(`${s.replace(" ", "T")}Z`);
}

// =============================================================================
// Types
// =============================================================================

export interface ChatSession {
	id: number;
	name: string;
	provider: string | null;
	model: string | null;
	createdAt: Date;
	updatedAt: Date;
	messageCount: number;
}

export interface ChatMessageRecord {
	id: number;
	sessionId: number;
	role: "user" | "assistant" | "system";
	content: string;
	timestamp: Date;
	interrupted: boolean;
}

interface SessionRow {
	id: number;
	name: string;
	provider: string | null;
	model: string | null;
	created_at: string;
	updated_at: string;
}

interface MessageRow {
	id: number;
	session_id: number;
	role: string;
	content: string;
	timestamp: string;
	interrupted?: number;
}

interface CountRow {
	count: number;
}

// =============================================================================
// Database Schema
// =============================================================================

const SCHEMA_SQL = `
-- Chat sessions table
CREATE TABLE IF NOT EXISTS chat_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT 'New Chat',
    provider TEXT,
    model TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Chat messages table
CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    timestamp TEXT NOT NULL DEFAULT (datetime('now')),
    interrupted INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);

-- Indexes for fast lookups
CREATE INDEX IF NOT EXISTS idx_messages_session ON chat_messages(session_id);
CREATE INDEX IF NOT EXISTS idx_sessions_updated ON chat_sessions(updated_at DESC);

-- Schema version tracking
CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER PRIMARY KEY
);
`;

// =============================================================================
// Chat History Database Manager
// =============================================================================

export class ChatHistoryDB {
	private db: Database;
	private dbPath: string;

	constructor() {
		const configDir = getConfigDir();
		if (!existsSync(configDir)) {
			mkdirSync(configDir, { recursive: true });
		}

		this.dbPath = join(configDir, DB_FILENAME);
		this.db = new Database(this.dbPath);

		// Enable foreign keys and WAL mode for better performance
		this.db.run("PRAGMA foreign_keys = ON");
		this.db.run("PRAGMA journal_mode = WAL");

		this.initSchema();
		// Each launch used to leave an empty session behind, growing the DB unbounded.
		// Clean up message-less sessions from prior launches on startup (currentSessionId
		// isn't set yet here, so this only touches old empties, not the live one).
		this.pruneEmptySessions();
	}

	private initSchema(): void {
		// Check current schema version
		try {
			const row = this.db.query("SELECT version FROM schema_version LIMIT 1").get() as { version: number } | null;
			if (row && row.version >= SCHEMA_VERSION) {
				return; // Schema is up to date
			}
			if (row?.version === 1) {
				const columns = this.db.query("PRAGMA table_info(chat_messages)").all() as Array<{ name: string }>;
				this.db.transaction(() => {
					if (!columns.some((column) => column.name === "interrupted")) {
						this.db.run("ALTER TABLE chat_messages ADD COLUMN interrupted INTEGER NOT NULL DEFAULT 0");
					}
					this.db.run("CREATE INDEX IF NOT EXISTS idx_messages_session ON chat_messages(session_id)");
					this.db.run("CREATE INDEX IF NOT EXISTS idx_sessions_updated ON chat_sessions(updated_at DESC)");
					this.db.run("UPDATE schema_version SET version = 2");
				})();
				return;
			}
		} catch {
			/* schema_version table doesn't exist yet — proceed to create full schema below */
		}

		// Apply schema
		this.db.run(SCHEMA_SQL);

		// Update schema version
		this.db.run("INSERT OR REPLACE INTO schema_version (version) VALUES (" + SCHEMA_VERSION + ")");
	}

	// =========================================================================
	// Session Management
	// =========================================================================

	/**
	 * Create a new chat session
	 */
	createSession(options?: {
		name?: string;
		provider?: string;
		model?: string;
	}): number {
		const stmt = this.db.prepare(
			"INSERT INTO chat_sessions (name, provider, model) VALUES (?, ?, ?)"
		);

		const result = stmt.run(
			options?.name || "New Chat",
			options?.provider || null,
			options?.model || null
		);

		return Number(result.lastInsertRowid);
	}

	/**
	 * Update session name (for auto-naming)
	 */
	updateSessionName(sessionId: number, name: string): void {
		this.db.prepare(
			"UPDATE chat_sessions SET name = ?, updated_at = datetime('now') WHERE id = ?"
		).run(name, sessionId);
	}

	/**
	 * Update session provider/model
	 */
	updateSessionProvider(sessionId: number, provider: string, model?: string): void {
		this.db.prepare(
			"UPDATE chat_sessions SET provider = ?, model = ?, updated_at = datetime('now') WHERE id = ?"
		).run(provider, model || null, sessionId);
	}

	/**
	 * Get a session by ID
	 */
	getSession(sessionId: number): ChatSession | null {
		const row = this.db.prepare(`
			SELECT s.*, COUNT(m.id) as message_count
			FROM chat_sessions s
			LEFT JOIN chat_messages m ON s.id = m.session_id
			WHERE s.id = ?
			GROUP BY s.id
		`).get(sessionId) as (SessionRow & { message_count: number }) | null;

		if (!row) return null;

		return {
			id: row.id,
			name: row.name,
			provider: row.provider,
			model: row.model,
			createdAt: parseSqliteUtc(row.created_at),
			updatedAt: parseSqliteUtc(row.updated_at),
			messageCount: row.message_count,
		};
	}

	/**
	 * List all sessions (most recent first)
	 */
	listSessions(limit = 50, offset = 0): ChatSession[] {
		const rows = this.db.prepare(`
			SELECT s.*, COUNT(m.id) as message_count
			FROM chat_sessions s
			LEFT JOIN chat_messages m ON s.id = m.session_id
			GROUP BY s.id
			ORDER BY s.updated_at DESC
			LIMIT ? OFFSET ?
		`).all(limit, offset) as (SessionRow & { message_count: number })[];

		return rows.map(row => ({
			id: row.id,
			name: row.name,
			provider: row.provider,
			model: row.model,
			createdAt: parseSqliteUtc(row.created_at),
			updatedAt: parseSqliteUtc(row.updated_at),
			messageCount: row.message_count,
		}));
	}

	/**
	 * Delete a session and all its messages
	 */
	deleteSession(sessionId: number): boolean {
		const result = this.db.prepare("DELETE FROM chat_sessions WHERE id = ?").run(sessionId);
		return result.changes > 0;
	}

	/**
	 * Delete sessions that have no messages (except the current one). Called on startup
	 * to clean up the empty session each prior launch left behind.
	 */
	pruneEmptySessions(): number {
		const keep = this.currentSessionId ?? -1;
		const result = this.db
			.prepare(
				`DELETE FROM chat_sessions
				 WHERE id != ?
				   AND id NOT IN (SELECT DISTINCT session_id FROM chat_messages)`,
			)
			.run(keep);
		return result.changes;
	}

	/**
	 * Delete all sessions
	 */
	deleteAllSessions(): number {
		const result = this.db.prepare("DELETE FROM chat_sessions").run();
		return result.changes;
	}

	/**
	 * Get session count
	 */
	getSessionCount(): number {
		const row = this.db.prepare("SELECT COUNT(*) as count FROM chat_sessions").get() as CountRow;
		return row.count;
	}

	// =========================================================================
	// Message Management
	// =========================================================================

	/**
	 * Add a message to a session
	 */
	addMessage(
		sessionId: number,
		role: "user" | "assistant" | "system",
		content: string,
		options: { interrupted?: boolean } = {},
	): number {
		const stmt = this.db.prepare(
			"INSERT INTO chat_messages (session_id, role, content, interrupted) VALUES (?, ?, ?, ?)"
		);

		const result = stmt.run(sessionId, role, content, options.interrupted ? 1 : 0);

		// Update session's updated_at
		this.db.prepare(
			"UPDATE chat_sessions SET updated_at = datetime('now') WHERE id = ?"
		).run(sessionId);

		return Number(result.lastInsertRowid);
	}

	/**
	 * Add multiple messages at once (for restoring sessions)
	 */
	addMessages(sessionId: number, messages: ChatMessage[]): void {
		const stmt = this.db.prepare(
			"INSERT INTO chat_messages (session_id, role, content, timestamp, interrupted) VALUES (?, ?, ?, ?, ?)"
		);

		const insertMany = this.db.transaction((msgs: ChatMessage[]) => {
			for (const msg of msgs) {
				stmt.run(
					sessionId,
					msg.role,
					msg.content,
					// Match SQLite's datetime('now') format ("YYYY-MM-DD HH:MM:SS") that the
					// DEFAULT (and addMessage) use, NOT toISOString()'s "…THH:MM:SS.sssZ".
					// The space sorts before 'T', so mixing formats in one ORDER BY timestamp
					// column put every default-stamped row ahead of every ISO row.
					msg.timestamp.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, ""),
					msg.interrupted ? 1 : 0,
				);
			}
		});

		insertMany(messages);

		// Update session's updated_at
		this.db.prepare(
			"UPDATE chat_sessions SET updated_at = datetime('now') WHERE id = ?"
		).run(sessionId);
	}

	/**
	 * Get all messages for a session
	 */
	getMessages(sessionId: number): ChatMessage[] {
		const rows = this.db.prepare(`
			SELECT * FROM chat_messages
			WHERE session_id = ?
			ORDER BY timestamp ASC, id ASC
		`).all(sessionId) as MessageRow[];

		return rows.map(row => ({
			role: row.role as "user" | "assistant",
			content: row.content,
			timestamp: parseSqliteUtc(row.timestamp),
			interrupted: row.interrupted === 1,
		}));
	}

	/**
	 * Get first user message (for auto-naming)
	 */
	getFirstUserMessage(sessionId: number): string | null {
		const row = this.db.prepare(`
			SELECT content FROM chat_messages
			WHERE session_id = ? AND role = 'user'
			ORDER BY timestamp ASC, id ASC
			LIMIT 1
		`).get(sessionId) as { content: string } | null;

		return row?.content || null;
	}

	/**
	 * Get message count for a session
	 */
	getMessageCount(sessionId: number): number {
		const row = this.db.prepare(
			"SELECT COUNT(*) as count FROM chat_messages WHERE session_id = ?"
		).get(sessionId) as CountRow;
		return row.count;
	}

	// =========================================================================
	// Current Session Management (for auto-backup)
	// =========================================================================

	private currentSessionId: number | null = null;

	/**
	 * Get or create the current active session
	 */
	getCurrentSessionId(): number {
		if (this.currentSessionId === null) {
			this.currentSessionId = this.createSession();
		}
		return this.currentSessionId;
	}

	/**
	 * Set the current session (when loading a previous one)
	 */
	setCurrentSessionId(sessionId: number | null): void {
		this.currentSessionId = sessionId;
	}

	/**
	 * Start a new session (clears current)
	 */
	startNewSession(options?: { provider?: string; model?: string }): number {
		this.currentSessionId = this.createSession(options);
		return this.currentSessionId;
	}

	/**
	 * Check if we need to auto-name (after first exchange)
	 */
	needsAutoName(sessionId: number): boolean {
		const session = this.getSession(sessionId);
		if (!session) return false;

		// Need auto-name if still "New Chat" and has at least 2 messages (user + assistant)
		return session.name === "New Chat" && session.messageCount >= 2;
	}

	// =========================================================================
	// Search
	// =========================================================================

	/**
	 * Search sessions by name or message content
	 */
	searchSessions(query: string, limit = 20): ChatSession[] {
		const searchTerm = "%" + query + "%";

		const rows = this.db.prepare(`
			SELECT DISTINCT s.*, COUNT(m.id) as message_count
			FROM chat_sessions s
			LEFT JOIN chat_messages m ON s.id = m.session_id
			WHERE s.name LIKE ? OR s.id IN (
				SELECT DISTINCT session_id FROM chat_messages WHERE content LIKE ?
			)
			GROUP BY s.id
			ORDER BY s.updated_at DESC
			LIMIT ?
		`).all(searchTerm, searchTerm, limit) as (SessionRow & { message_count: number })[];

		return rows.map(row => ({
			id: row.id,
			name: row.name,
			provider: row.provider,
			model: row.model,
			createdAt: parseSqliteUtc(row.created_at),
			updatedAt: parseSqliteUtc(row.updated_at),
			messageCount: row.message_count,
		}));
	}

	// =========================================================================
	// Cleanup
	// =========================================================================

	/**
	 * Close the database connection
	 */
	close(): void {
		this.db.close();
	}

	/**
	 * Prune old sessions keeping only the most recent N
	 */
	pruneOldSessions(keepCount = 100): number {
		const result = this.db.prepare(`
			DELETE FROM chat_sessions
			WHERE id NOT IN (
				SELECT id FROM chat_sessions
				ORDER BY updated_at DESC
				LIMIT ?
			)
		`).run(keepCount);

		return result.changes;
	}

	/**
	 * Delete empty sessions (no messages)
	 */
	deleteEmptySessions(): number {
		const result = this.db.prepare(`
			DELETE FROM chat_sessions
			WHERE id NOT IN (
				SELECT DISTINCT session_id FROM chat_messages
			)
		`).run();

		return result.changes;
	}
}

// =============================================================================
// Singleton Instance
// =============================================================================

let _db: ChatHistoryDB | null = null;

/**
 * Get the chat history database instance
 */
export function getChatHistoryDB(): ChatHistoryDB {
	if (!_db) {
		_db = new ChatHistoryDB();
	}
	return _db;
}

export default {
	ChatHistoryDB,
	getChatHistoryDB,
};
