/**
 * TUI session persistence — pure logic tests (same pattern as progress.test.ts).
 */

import { describe, expect, test } from "bun:test";
import {
	FIRST_RUN_SESSION,
	mergeAnalysisSettings,
	parseSession,
	serializeSession,
} from "../../tui/session";
import { DEFAULT_ANALYSIS_SETTINGS } from "../../core/types";

describe("tui session", () => {
	test("serialize → parse round-trips the known fields", () => {
		const s = {
			activeTab: "analysis" as const,
			airfoilName: "NACA 2412",
			analysisSettings: { Re: 5e5, alphaMax: 12 },
		};
		const back = parseSession(serializeSession(s));
		expect(back.activeTab).toBe("analysis");
		expect(back.airfoilName).toBe("NACA 2412");
		expect(back.analysisSettings?.Re).toBe(5e5);
		expect(back.analysisSettings?.alphaMax).toBe(12);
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
});
