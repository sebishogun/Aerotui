/**
 * Learn reader — reading progress.
 *
 * Tracks which sections have been visited and where the reader last was, so
 * the course behaves like a course: reopen and you resume where you left off,
 * and the nav shows how much of each module you have covered. Persisted to
 * ~/.aerotui/learn-progress.json. The key/merge logic is pure and unit-tested
 * (mirroring notes.ts); only the file read/write touches disk.
 */

import { getDataDir } from "../core/paths";
import { join } from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { atomicWrite } from "../core/atomic-write";

export interface LearnProgress {
	/** Where the reader last was, to resume on reopen. */
	lastModuleId?: string;
	lastSectionId?: string;
	/** Visited sections: `${moduleId}/${sectionId}` → epoch ms of first visit. */
	read: Record<string, number>;
}

export const EMPTY_PROGRESS: LearnProgress = { read: {} };

/** Stable key for a section. */
export function progressKey(moduleId: string, sectionId: string): string {
	return `${moduleId}/${sectionId}`;
}

/** Pure: mark a section visited (first-visit time wins) + update the resume point. */
export function markRead(
	p: LearnProgress,
	moduleId: string,
	sectionId: string,
	now: number,
): LearnProgress {
	const key = progressKey(moduleId, sectionId);
	return {
		lastModuleId: moduleId,
		lastSectionId: sectionId,
		read: key in p.read ? p.read : { ...p.read, [key]: now },
	};
}

export function isRead(p: LearnProgress, moduleId: string, sectionId: string): boolean {
	return progressKey(moduleId, sectionId) in p.read;
}

/** How many of `sectionIds` in a module have been visited. */
export function moduleReadCount(p: LearnProgress, moduleId: string, sectionIds: string[]): number {
	return sectionIds.reduce((n, s) => n + (isRead(p, moduleId, s) ? 1 : 0), 0);
}

/** Serialize to the on-disk JSON shape (versioned for forward-compat). */
export function serializeProgress(p: LearnProgress): string {
	return JSON.stringify({ version: 1, ...p }, null, 2);
}

/** Parse the on-disk JSON, tolerating corruption/old shapes (→ empty). */
export function parseProgress(json: string): LearnProgress {
	try {
		const parsed = JSON.parse(json) as {
			lastModuleId?: unknown;
			lastSectionId?: unknown;
			read?: unknown;
		};
		const read: Record<string, number> = {};
		if (parsed.read && typeof parsed.read === "object") {
			for (const [k, v] of Object.entries(parsed.read as Record<string, unknown>)) {
				if (typeof v === "number") read[k] = v;
			}
		}
		return {
			lastModuleId: typeof parsed.lastModuleId === "string" ? parsed.lastModuleId : undefined,
			lastSectionId: typeof parsed.lastSectionId === "string" ? parsed.lastSectionId : undefined,
			read,
		};
	} catch {
		return { read: {} };
	}
}

/** Path to the progress file (~/.aerotui/learn-progress.json). */
export function progressPath(): string {
	return join(getDataDir(), "learn-progress.json"); // honors AEROTUI_HOME
}

/** Load progress from disk; a missing/corrupt file yields empty progress. */
export async function loadProgress(): Promise<LearnProgress> {
	try {
		return parseProgress(await readFile(progressPath(), "utf8"));
	} catch {
		return { read: {} };
	}
}

/** Persist progress to disk, creating ~/.aerotui if needed. */
export async function persistProgress(p: LearnProgress): Promise<void> {
	await mkdir(getDataDir(), { recursive: true });
	await atomicWrite(progressPath(), serializeProgress(p));
}
