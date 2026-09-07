/**
 * TUI session persistence — pure logic tests (same pattern as progress.test.ts).
 */

import { describe, expect, test } from "bun:test";
import {
	FIRST_RUN_SESSION,
	createSessionPersistenceScheduler,
	mergeAnalysisSettings,
	parseSession,
	serializeSession,
} from "../../tui/session";
import { type AnalysisSettings, DEFAULT_ANALYSIS_SETTINGS } from "../../core/types";

describe("tui session", () => {
	test("serialize → parse round-trips the known fields", () => {
		const s = {
			activeTab: "analysis" as const,
			airfoilName: "NACA 2412",
			analysisSettings: { Re: 5e5, alphaMax: 12 },
			editorVimMode: true,
		};
		const back = parseSession(serializeSession(s));
		expect(back.activeTab).toBe("analysis");
		expect(back.airfoilName).toBe("NACA 2412");
		expect(back.analysisSettings?.Re).toBe(5e5);
		expect(back.analysisSettings?.alphaMax).toBe(12);
		expect(back.editorVimMode).toBe(true);
	});

	test("editorVimMode round-trips false (an explicit off persists)", () => {
		const back = parseSession(serializeSession({ editorVimMode: false }));
		expect(back.editorVimMode).toBe(false);
	});

	test("parse rejects a non-boolean editorVimMode", () => {
		const p = parseSession(JSON.stringify({ editorVimMode: "yes", activeTab: "chat" }));
		expect(p.editorVimMode).toBeUndefined();
		expect(p.activeTab).toBe("chat");
	});

	test("parse tolerates corruption and rejects junk values", () => {
		expect(parseSession("not json")).toEqual({});
		const p = parseSession(
			JSON.stringify({
				activeTab: "not-a-tab",
				airfoilName: 42,
				analysisSettings: { Re: "huge", alphaMin: -3, bogusKey: 1 },
			}),
		);
		expect(p.activeTab).toBeUndefined(); // unknown tab dropped
		expect(p.airfoilName).toBeUndefined(); // wrong type dropped
		expect(p.analysisSettings?.Re).toBeUndefined(); // wrong type dropped
		expect(p.analysisSettings?.alphaMin).toBe(-3); // valid key survives
		expect("bogusKey" in (p.analysisSettings ?? {})).toBe(false);
	});

	test("mergeAnalysisSettings: saved values over defaults, missing keys keep defaults", () => {
		const merged = mergeAnalysisSettings({ Re: 2e6 });
		expect(merged.Re).toBe(2e6);
		expect(merged.Ncrit).toBe(DEFAULT_ANALYSIS_SETTINGS.Ncrit);
		expect(merged.engine).toBe("auto");
		expect(mergeAnalysisSettings(undefined)).toEqual(DEFAULT_ANALYSIS_SETTINGS);
	});

	test("first-run session preselects NACA 2412", () => {
		expect(FIRST_RUN_SESSION.airfoilName).toBe("NACA 2412");
	});

	test("flush persists the latest debounced snapshot exactly once", async () => {
		const persisted: Array<{ activeTab?: string; airfoilName?: string }> = [];
		const scheduler = createSessionPersistenceScheduler(async (session) => {
			persisted.push(session);
		}, 60_000);

		scheduler.schedule({ activeTab: "airfoils", airfoilName: "NACA 0012" });
		scheduler.schedule({ activeTab: "design", airfoilName: "NACA 2412" });
		await scheduler.flush();
		await scheduler.flush();

		expect(persisted).toEqual([
			{ activeTab: "design", airfoilName: "NACA 2412" },
		]);
	});

	test("flush persists the latest editorVimMode with the snapshot", async () => {
		const persisted: Array<{ editorVimMode?: boolean }> = [];
		const scheduler = createSessionPersistenceScheduler(async (session) => {
			persisted.push(session);
		}, 60_000);

		scheduler.schedule({ editorVimMode: true });
		scheduler.schedule({ editorVimMode: false });
		await scheduler.flush();

		expect(persisted).toEqual([{ editorVimMode: false }]);
	});
});


test("legacy CFD auto targets normalize on restore without dropping other settings", () => {
	for (const autoEngine of ["openfoam", "su2", "auto", "invalid"]) {
		const parsed = parseSession(JSON.stringify({ analysisSettings: { engine: "openfoam", autoEngine, Re: 2e6 } }));
		expect(parsed.analysisSettings?.autoEngine).toBe("neuralfoil");
		const merged = mergeAnalysisSettings({ engine: "openfoam", autoEngine, Re: 2e6 } as unknown as Partial<AnalysisSettings>);
		expect(merged.autoEngine).toBe("neuralfoil");
		expect(merged.engine).toBe("openfoam");
		expect(merged.Re).toBe(2e6);
	}
});


test("first-run dismissal persists while legacy sessions do not acquire an onboarding flag", () => {
	expect(FIRST_RUN_SESSION.exerciseChooserDismissed).toBe(false);
	for (const exerciseChooserDismissed of [false, true]) {
		expect(parseSession(serializeSession({ exerciseChooserDismissed })).exerciseChooserDismissed).toBe(exerciseChooserDismissed);
	}
	expect(parseSession('{"version":1,"activeTab":"cfd"}').exerciseChooserDismissed).toBeUndefined();
	expect(parseSession('{"exerciseChooserDismissed":"false"}').exerciseChooserDismissed).toBeUndefined();
});
