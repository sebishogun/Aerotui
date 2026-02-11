/**
 * Chat History Manager
 *
 * Persists chat sessions to ~/.aerotui/chat-history/
 * Provides auto-backup, named sessions, and session management.
 */

import { join } from "node:path";
import { existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import type { ChatMessage } from "../ai/client";
import { getConfigDir } from "../integrations/ai-cli/context";

// =============================================================================
// Constants
// =============================================================================

const CHAT_HISTORY_DIR = "chat-history";
const CHAT_HISTORY_VERSION = "1.0.0";
const MAX_SESSIONS = 50;
const BACKUP_FILENAME = ".backup.json";

// =============================================================================
// Types
// =============================================================================

export interface ChatSession {
	id: string;
	name: string;
	messages: ChatMessage[];
	createdAt: Date;
	lastModified: Date;
	metadata?: {
		provider?: string;
		model?: string;
	};
}

interface BackupData {
	version: string;
	timestamp: Date;
	messages: ChatMessage[];
}

// =============================================================================
// Chat History Manager
// =============================================================================

export class ChatHistoryManager {
	private historyDir: string;

	constructor() {
		const configDir = getConfigDir();
		this.historyDir = join(configDir, CHAT_HISTORY_DIR);
		this.ensureDirectory();
	}

	private ensureDirectory(): void {
		if (!existsSync(this.historyDir)) {
			mkdirSync(this.historyDir, { recursive: true });
		}
	}

	/**
	 * Save current messages as a named session
	 */
	async saveSession(name: string, messages: ChatMessage[], metadata?: ChatSession["metadata"]): Promise<string> {
		const sessionId = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
		const session: ChatSession = {
			id: sessionId,
			name: name || `Chat - ${new Date().toLocaleString()}`,
			messages,
			createdAt: new Date(),
			lastModified: new Date(),
			metadata,
		};

		const filePath = join(this.historyDir, `${sessionId}.json`);
		await Bun.write(filePath, JSON.stringify(session, null, 2));

		// Prune old sessions
		await this.pruneOldSessions();

		return sessionId;
	}

	/**
	 * Update an existing session
	 */
	async updateSession(sessionId: string, messages: ChatMessage[]): Promise<boolean> {
		const session = await this.loadSession(sessionId);
		if (!session) return false;

		session.messages = messages;
		session.lastModified = new Date();

		const filePath = join(this.historyDir, `${sessionId}.json`);
		await Bun.write(filePath, JSON.stringify(session, null, 2));
		return true;
	}

	/**
	 * Load a specific session
	 */
	async loadSession(sessionId: string): Promise<ChatSession | null> {
		const filePath = join(this.historyDir, `${sessionId}.json`);

		if (!existsSync(filePath)) {
			return null;
		}

		try {
			const content = await Bun.file(filePath).text();
			const session = JSON.parse(content) as ChatSession;

			// Restore Date objects
			session.createdAt = new Date(session.createdAt);
			session.lastModified = new Date(session.lastModified);

			// Restore message timestamps
			session.messages = session.messages.map((msg) => ({
				...msg,
				timestamp: new Date(msg.timestamp),
			}));

			return session;
	} catch (err) {
			/* corrupted or incompatible session file — return null so caller skips it */
			console.error(`Failed to load chat session file:`, err);
			return null;
		}
	}

	/**
	 * List all sessions (sorted by last modified, newest first)
	 */
	async listSessions(): Promise<ChatSession[]> {
		if (!existsSync(this.historyDir)) {
			return [];
		}

		const entries = readdirSync(this.historyDir);
		const sessions: ChatSession[] = [];

		for (const entry of entries) {
			if (!entry.endsWith(".json") || entry === BACKUP_FILENAME) continue;

			try {
				const sessionId = entry.replace(".json", "");
				const session = await this.loadSession(sessionId);
				if (session) {
					sessions.push(session);
				}
		} catch {
				/* skip corrupted/unreadable session files — continue listing others */
			}
		}

		// Sort by last modified descending
		return sessions.sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
	}

	/**
	 * Delete a session
	 */
	async deleteSession(sessionId: string): Promise<boolean> {
		const filePath = join(this.historyDir, `${sessionId}.json`);

		try {
			if (existsSync(filePath)) {
				unlinkSync(filePath);
				return true;
			}
	} catch (err) {
		/* file deletion may fail due to permissions or concurrent access — non-fatal */
		console.error(`Failed to delete chat session ${sessionId}:`, err);
		}

		return false;
	}

	/**
	 * Delete all sessions
	 */
	async deleteAllSessions(): Promise<number> {
		const sessions = await this.listSessions();
		let deleted = 0;

		for (const session of sessions) {
			if (await this.deleteSession(session.id)) {
				deleted++;
			}
		}

		return deleted;
	}

	/**
	 * Save auto-backup of current chat
	 */
	async saveAutoBackup(messages: ChatMessage[]): Promise<void> {
		if (messages.length === 0) return;

		const backupPath = join(this.historyDir, BACKUP_FILENAME);
		const backup: BackupData = {
			version: CHAT_HISTORY_VERSION,
			timestamp: new Date(),
			messages,
		};
		await Bun.write(backupPath, JSON.stringify(backup, null, 2));
	}

	/**
	 * Load auto-backup
	 */
	async loadAutoBackup(): Promise<ChatMessage[] | null> {
		const backupPath = join(this.historyDir, BACKUP_FILENAME);

		if (!existsSync(backupPath)) {
			return null;
		}

		try {
			const content = await Bun.file(backupPath).text();
			const backup = JSON.parse(content) as BackupData;

			return backup.messages.map((msg) => ({
				...msg,
				timestamp: new Date(msg.timestamp),
			}));
	} catch (err) {
			/* backup file may be corrupted or from incompatible version — return null */
			console.error("Failed to load chat auto-backup:", err);
			return null;
		}
	}

	/**
	 * Clear auto-backup
	 */
	async clearAutoBackup(): Promise<void> {
		const backupPath = join(this.historyDir, BACKUP_FILENAME);
		if (existsSync(backupPath)) {
			unlinkSync(backupPath);
		}
	}

	/**
	 * Prune old sessions keeping only MAX_SESSIONS
	 */
	private async pruneOldSessions(): Promise<void> {
		const sessions = await this.listSessions();

		if (sessions.length > MAX_SESSIONS) {
			const toDelete = sessions.slice(MAX_SESSIONS);
			for (const session of toDelete) {
				await this.deleteSession(session.id);
			}
		}
	}

	/**
	 * Get session count
	 */
	async getSessionCount(): Promise<number> {
		const sessions = await this.listSessions();
		return sessions.length;
	}
}

// =============================================================================
// Singleton Instance
// =============================================================================

let _manager: ChatHistoryManager | null = null;

/**
 * Get the chat history manager instance
 */
export function getChatHistoryManager(): ChatHistoryManager {
	if (!_manager) {
		_manager = new ChatHistoryManager();
	}
	return _manager;
}

export default {
	ChatHistoryManager,
	getChatHistoryManager,
};
