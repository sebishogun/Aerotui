/**
 * Chat Auto-Namer
 *
 * Uses the LLM to generate short, descriptive names for chat sessions
 * based on the first user prompt.
 */

import { getDefaultProvider } from "../ai/providers";

const MAX_NAME_LENGTH = 40;

/**
 * Generate a chat name from the first user message
 */
export async function generateChatName(firstUserMessage: string): Promise<string> {
	const provider = getDefaultProvider();

	// Only ask a provider that can actually answer. A non-functional provider
	// (e.g. the aerotui-cloud dev stub, or an unreachable local server) returns a
	// canned "service unavailable" string from .chat(), which would otherwise be
	// sanitized into the session name ("AeroTUI Cloud Is In Development …").
	if (!provider || !(await provider.isAvailable().catch(() => false))) {
		return generateFallbackName(firstUserMessage);
	}

	try {
		const response = await provider.chat(
			[
				{
					role: "user",
					content: `Generate a very short title (2-5 words, max 40 chars) for a chat that starts with: "${firstUserMessage.slice(0, 200)}". Reply with ONLY the title, nothing else.`,
					timestamp: new Date(),
				},
			],
			{},
		);

		const name = response
			.trim()
			.replace(/^["']|["']$/g, "")
			.replace(/[^\w\s\-]/g, " ")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, MAX_NAME_LENGTH);

		return name || generateFallbackName(firstUserMessage);
	} catch {
		/* LLM-based naming failed (provider unavailable, timeout, etc.) — use fallback */
		return generateFallbackName(firstUserMessage);
	}
}

function generateFallbackName(message: string): string {
	const words = message
		.replace(/[^\w\s]/g, " ")
		.split(/\s+/)
		.filter((w) => w.length > 0)
		.slice(0, 5);

	if (words.length === 0) {
		return `Chat ${new Date().toLocaleDateString()}`;
	}

	return words
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
		.join(" ")
		.slice(0, MAX_NAME_LENGTH);
}

export function isDefaultName(name: string): boolean {
	return name === "New Chat" || name.startsWith("Chat ") || name === "";
}
