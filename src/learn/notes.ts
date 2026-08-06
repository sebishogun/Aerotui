/**
 * Learn reader — personal notes / annotations.
 *
 * Students can pin a free-text note to any section (keyed by module/section id).
 * Notes persist to ~/.aerotui/learn-notes.json so they survive across sessions
 * and show as a marker in the nav + a pinned box on the section. The key/merge
 * logic is pure and unit-tested; only the file read/write touches disk.
 */

import { getDataDir } from "../core/paths";
import { join } from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { atomicWrite } from "../core/atomic-write";

export interface LearnNote {
	/** The note body. */
	text: string;
	/** Epoch ms of the last edit (for display / ordering). */
	updatedAt: number;
}

/** All notes, keyed by `${moduleId}/${sectionId}`. */
export type NoteMap = Record<string, LearnNote>;

/**
 * Stable key for a note. Section-level notes key on `module/section`; a note
 * anchored to a specific block (where the reader's cursor is) appends `#index`,
 * so both coexist and old section notes keep their key.
 */
export function noteKey(moduleId: string, sectionId: string, blockIndex?: number): string {
	const base = `${moduleId}/${sectionId}`;
	return typeof blockIndex === "number" ? `${base}#${blockIndex}` : base;
}

/** The note pinned to a section (or a specific block), if any. */
export function getNote(
	map: NoteMap,
	moduleId: string,
	sectionId: string,
	blockIndex?: number,
): LearnNote | undefined {
	return map[noteKey(moduleId, sectionId, blockIndex)];
}

/** True if the section has ANY note — section-level or on any of its blocks. */
export function sectionHasNote(map: NoteMap, moduleId: string, sectionId: string): boolean {
	const base = `${moduleId}/${sectionId}`;
	return base in map || Object.keys(map).some((k) => k.startsWith(`${base}#`));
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
	blockIndex?: number,
): NoteMap {
	const key = noteKey(moduleId, sectionId, blockIndex);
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
	return join(getDataDir(), "learn-notes.json"); // honors AEROTUI_HOME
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
	await mkdir(getDataDir(), { recursive: true });
	await atomicWrite(path, serializeNotes(map));
}
