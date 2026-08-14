import type { ChatMessage } from "../core/types";
import {
	type ChatHistoryDB,
	type ChatSession,
	getChatHistoryDB,
} from "../data/chat-history-db";
import {
	cancelActiveChatRequest,
	resetChatScrollback,
	setChatHeadlessSessionKey,
	setChatMessages,
	setChatSessionId,
	state,
} from "./stores/appStore";

function publishChatSession(sessionId: number, messages: ChatMessage[]): void {
	setChatSessionId(sessionId);
	resetChatScrollback();
	if (messages.length > 0) setChatMessages(messages);
	setChatHeadlessSessionKey(null);
}

export function startChatSession(
	options: { provider?: string; model?: string } = {},
	db: ChatHistoryDB = getChatHistoryDB(),
): number {
	const sessionId = db.startNewSession(options);
	publishChatSession(sessionId, []);
	return sessionId;
}

export function loadChatSession(
	sessionId: number,
	db: ChatHistoryDB = getChatHistoryDB(),
): ChatSession | null {
	const session = db.getSession(sessionId);
	if (!session) return null;
	const messages = db.getMessages(sessionId);
	db.setCurrentSessionId(sessionId);
	publishChatSession(sessionId, messages);
	return session;
}

export function deleteChatSession(
	sessionId: number,
	db: ChatHistoryDB = getChatHistoryDB(),
): { deleted: boolean; newSessionId?: number } {
	const wasActive = state.chatSessionId === sessionId;
	const deleted = db.deleteSession(sessionId);
	if (!deleted) return { deleted: false };
	return wasActive
		? { deleted: true, newSessionId: startChatSession({}, db) }
		: { deleted: true };
}

export function deleteAllChatSessions(
	db: ChatHistoryDB = getChatHistoryDB(),
): { deleted: number; newSessionId: number } {
	const deleted = db.deleteAllSessions();
	return { deleted, newSessionId: startChatSession({}, db) };
}

export interface InterruptChatRequestOptions {
	sessionId: number | null;
	messages: ChatMessage[];
	partial: string;
	author: string;
	cancel: () => boolean;
	publish: (messages: ChatMessage[]) => void;
	db?: ChatHistoryDB;
}

/**
 * User-initiated interruption: abort first so late callbacks are invalidated,
 * then preserve a non-empty partial response in memory and SQLite.
 */
export function interruptChatRequest(
	options: InterruptChatRequestOptions,
): { interrupted: boolean; preserved: boolean } {
	if (!options.cancel()) return { interrupted: false, preserved: false };
	const content = options.partial.trim();
	if (!content) return { interrupted: true, preserved: false };
	const message: ChatMessage = {
		role: "assistant",
		content,
		timestamp: new Date(),
		author: options.author,
		interrupted: true,
	};
	options.publish([...options.messages, message]);
	if (options.sessionId !== null) {
		(options.db ?? getChatHistoryDB()).addMessage(
			options.sessionId,
			"assistant",
			content,
			{ interrupted: true },
		);
	}
	return { interrupted: true, preserved: true };
}

/** Global keyboard path: uses the active store snapshot and the same atomic action. */
export function interruptActiveChatRequest(
	author = "Assistant",
	db?: ChatHistoryDB,
): { interrupted: boolean; preserved: boolean } {
	return interruptChatRequest({
		sessionId: state.chatSessionId,
		messages: state.chatMessages,
		partial: state.chatStreamingResponse,
		author,
		cancel: cancelActiveChatRequest,
		publish: setChatMessages,
		db,
	});
}
