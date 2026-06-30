/**
 * Learn reader — personal notes / annotations.
 *
 * Students can pin a free-text note to any section (keyed by module/section id).
 * Notes persist to ~/.aerotui/learn-notes.json so they survive across sessions
 * and show as a marker in the nav + a pinned box on the section. The key/merge
 * logic is pure and unit-tested; only the file read/write touches disk.
 */

import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

export interface LearnNote {
	/** The note body. */
	text: string;
	/** Epoch ms of the last edit (for display / ordering). */
	updatedAt: number;
}

/** All notes, keyed by `${moduleId}/${sectionId}`. */
export type NoteMap = Record<string, LearnNote>;

/** Stable key for a section's note. */
export function noteKey(moduleId: string, sectionId: string): string {
	return `${moduleId}/${sectionId}`;
}

/** The note pinned to a section, if any. */
export function getNote(map: NoteMap, moduleId: string, sectionId: string): LearnNote | undefined {
	return map[noteKey(moduleId, sectionId)];
}

/**
 * Pure upsert: returns a NEW map with the section's note set to `text`. An empty
 * / whitespace-only `text` DELETES the note (clear-to-remove). `now` is injected
 * so the function stays pure + testable.
 */
export function setNote(
	map: NoteMap,
	moduleId: string,
	sectionId: string,
	text: string,
	now: number,
): NoteMap {
	const key = noteKey(moduleId, sectionId);
	const next: NoteMap = { ...map };
	if (text.trim().length === 0) {
		delete next[key];
	} else {
		next[key] = { text, updatedAt: now };
	}
	return next;
}

/** How many notes are stored. */
export function countNotes(map: NoteMap): number {
	return Object.keys(map).length;
}

/** Serialise to the on-disk JSON shape (versioned for forward-compat). */
export function serializeNotes(map: NoteMap): string {
	return JSON.stringify({ version: 1, notes: map }, null, 2);
}

/** Parse the on-disk JSON, tolerating corruption/old shapes (→ empty map). */
export function parseNotes(json: string): NoteMap {
	try {
		const parsed = JSON.parse(json) as unknown;
		const notes = (parsed as { notes?: unknown })?.notes;
		if (!notes || typeof notes !== "object") return {};
		const out: NoteMap = {};
		for (const [key, value] of Object.entries(notes as Record<string, unknown>)) {
			const v = value as { text?: unknown; updatedAt?: unknown };
			if (typeof v?.text === "string" && v.text.trim().length > 0) {
				out[key] = { text: v.text, updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0 };
			}
		}
		return out;
	} catch {
		return {};
	}
}

/** Path to the notes file (~/.aerotui/learn-notes.json). */
export function notesPath(): string {
	return join(homedir(), ".aerotui", "learn-notes.json");
}

/** Load notes from disk; a missing/corrupt file yields an empty map. */
export async function loadNotes(): Promise<NoteMap> {
	try {
		return parseNotes(await readFile(notesPath(), "utf8"));
	} catch {
		return {};
	}
}

/** Persist notes to disk, creating ~/.aerotui if needed. */
export async function persistNotes(map: NoteMap): Promise<void> {
	const path = notesPath();
	await mkdir(join(homedir(), ".aerotui"), { recursive: true });
	await writeFile(path, serializeNotes(map), "utf8");
}
