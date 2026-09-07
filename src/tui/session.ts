/**
 * TUI session persistence — the "remember, don't reset" layer.
 *
 * Every launch used to start from constants: tab = airfoils, no airfoil
 * selected (a/p dead until you browse), analysis settings back to defaults.
 * This stores the small session state in ~/.aerotui/session.json (the same
 * pattern as learn-progress.json) and restores it at startup; the first run
 * preselects NACA 2412 so analysis keys work immediately.
 *
 * Pure serialize/parse/merge logic (unit-tested); only load/persist touch
 * disk. Airfoils are stored by NAME and re-created via createAirfoil — NACA
 * sections regenerate exactly; library names regenerate when the database
 * resolves them, else the restore is skipped (never a crash).
 */

import { getDataDir } from "../core/paths";
import { join } from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { atomicWrite } from "../core/atomic-write";
import type { AnalysisSettings, TabId } from "../core/types";
import { DEFAULT_ANALYSIS_SETTINGS } from "../core/types";
import { isEngineType, resolveAutoEngine } from "../core/engines";

export interface TuiSession {
	/** Tab to reopen on. */
	activeTab?: TabId;
	/** Last selected airfoil's name (re-created via createAirfoil on restore). */
	airfoilName?: string;
	/** Analysis settings as last configured. */
	analysisSettings?: Partial<AnalysisSettings>;
	/** Figure styling as last configured (studio edits persist). */
	figureSettings?: Partial<import("../visualization/figure-settings").FigureSettings>;
	/** Global editor Vim mode (chat composer + note editors), last configured. */
	editorVimMode?: boolean;
	/** False only for a new session whose exercise chooser has not been dismissed. */
	exerciseChooserDismissed?: boolean;
}

const TABS: TabId[] = ["airfoils", "analysis", "design", "vault", "vsp", "git", "chat", "cfd"];

/** First-run session: NACA 2412 preselected so a/p work immediately. */
export const FIRST_RUN_SESSION: TuiSession = { airfoilName: "NACA 2412", exerciseChooserDismissed: false };

export function serializeSession(s: TuiSession): string {
	return JSON.stringify({ version: 1, ...s }, null, 2);
}

/** Parse the on-disk JSON, tolerating corruption/unknown fields (→ {}). */
export function parseSession(json: string): TuiSession {
	try {
		const p = JSON.parse(json) as Record<string, unknown>;
		const out: TuiSession = {};
		if (typeof p.activeTab === "string" && (TABS as string[]).includes(p.activeTab))
			out.activeTab = p.activeTab as TabId;
		if (typeof p.airfoilName === "string" && p.airfoilName.length > 0 && p.airfoilName.length < 120)
			out.airfoilName = p.airfoilName;
		// Booleans only — a stringified "true" must not restore into the live flag.
		if (typeof p.editorVimMode === "boolean") out.editorVimMode = p.editorVimMode;
		if (typeof p.exerciseChooserDismissed === "boolean") out.exerciseChooserDismissed = p.exerciseChooserDismissed;
		if (p.figureSettings && typeof p.figureSettings === "object")
			out.figureSettings = p.figureSettings as Partial<
				import("../visualization/figure-settings").FigureSettings
			>;
		if (p.analysisSettings && typeof p.analysisSettings === "object") {
			const src = p.analysisSettings as Record<string, unknown>;
			const merged: Record<string, unknown> = {};
			// only keys the current settings shape knows, only matching types
			for (const [k, dv] of Object.entries(DEFAULT_ANALYSIS_SETTINGS)) {
				if (k in src && typeof src[k] === typeof dv) merged[k] = src[k];
			}
			// panelParams (object) + chordSegments (array) are OPTIONAL and absent from
			// DEFAULT_ANALYSIS_SETTINGS, so the type-matched loop above skips them — a
			// custom PPAR paneling silently vanished across restarts. Restore explicitly.
			if (src.panelParams && typeof src.panelParams === "object") merged.panelParams = src.panelParams;
			if (Array.isArray(src.chordSegments)) merged.chordSegments = src.chordSegments;
			if ("autoEngine" in src) merged.autoEngine = resolveAutoEngine(src.autoEngine);
			if ("engine" in src && !isEngineType(src.engine)) delete merged.engine;
			out.analysisSettings = merged as Partial<AnalysisSettings>;
		}
		return out;
	} catch {
		return {};
	}
}

/** Merge saved settings over the defaults — unknown/missing keys keep defaults. */
export function mergeAnalysisSettings(saved?: Partial<AnalysisSettings>): AnalysisSettings {
	return {
		...DEFAULT_ANALYSIS_SETTINGS,
		...(saved ?? {}),
		engine: isEngineType(saved?.engine) ? saved.engine : DEFAULT_ANALYSIS_SETTINGS.engine,
		autoEngine: resolveAutoEngine(saved?.autoEngine),
	};
}

export function sessionPath(): string {
	// getDataDir honors AEROTUI_HOME — hardcoding homedir() here made
	// "isolated" e2e runs read AND MUTATE the user's real session.
	return join(getDataDir(), "session.json");
}

/** Load the session; missing/corrupt file yields the first-run session. */
export async function loadSession(): Promise<TuiSession> {
	try {
		return parseSession(await readFile(sessionPath(), "utf8"));
	} catch {
		return { ...FIRST_RUN_SESSION };
	}
}

export async function persistSession(s: TuiSession): Promise<void> {
	await mkdir(getDataDir(), { recursive: true });
	await atomicWrite(sessionPath(), serializeSession(s));
}

export interface SessionPersistenceScheduler {
	schedule(session: TuiSession): void;
	flush(): Promise<void>;
}

export function createSessionPersistenceScheduler(
	persist: (session: TuiSession) => Promise<void> = persistSession,
	delayMs = 500,
): SessionPersistenceScheduler {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let latest: TuiSession | null = null;
	let inFlight = Promise.resolve();
	let persistError: unknown;

	const enqueueLatest = (): void => {
		if (!latest) return;
		const snapshot = latest;
		latest = null;
		inFlight = inFlight
			.then(() => persist(snapshot))
			.catch((error) => {
				persistError = error;
			});
	};

	return {
		schedule(session): void {
			latest = session;
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				enqueueLatest();
			}, delayMs);
		},
		async flush(): Promise<void> {
			if (timer) {
				clearTimeout(timer);
				timer = undefined;
			}
			do {
				enqueueLatest();
				await inFlight;
			} while (latest);
			if (persistError !== undefined) {
				const error = persistError;
				persistError = undefined;
				throw error;
			}
		},
	};
}
