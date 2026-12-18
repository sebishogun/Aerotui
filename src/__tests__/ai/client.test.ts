/**
 * AI client pure-logic tests — `formatContext` (the context block injected into
 * every chat) and the system prompt. No network / Anthropic SDK is touched.
 */

import { describe, expect, test } from "bun:test";
import { formatContext, SYSTEM_PROMPT, type ChatContext } from "../../ai/client";
import type { Airfoil, AeroResult, Polar, AnalysisSettings } from "../../core/types";

// formatContext only reads a handful of fields off each object, so partial casts
// keep these focused on the formatting behaviour rather than full fixtures.
const airfoil = (name: string, maxThickness?: number, maxCamber?: number) =>
	({ name, metadata: { maxThickness, maxCamber } }) as unknown as Airfoil;

describe("SYSTEM_PROMPT", () => {
	test("is a non-trivial aerodynamics prompt", () => {
		expect(SYSTEM_PROMPT.length).toBeGreaterThan(50);
		expect(SYSTEM_PROMPT.toLowerCase()).toContain("aero");
	});
});

describe("formatContext", () => {
	test("an empty context yields an empty string", () => {
		expect(formatContext({})).toBe("");
	});

	test("wraps any content in a Current Context block", () => {
		const out = formatContext({ selectedAirfoil: airfoil("NACA 2412") });
		expect(out).toContain("**Current Context:**");
		expect(out).toContain("## Current Airfoil: NACA 2412");
	});

	test("renders airfoil thickness/camber as percentages", () => {
		const out = formatContext({ selectedAirfoil: airfoil("NACA 2412", 0.12, 0.02) });
		expect(out).toContain("- Max thickness: 12.0%");
		expect(out).toContain("- Max camber: 2.0%");
	});

	test("omits thickness/camber lines when metadata is absent", () => {
		const out = formatContext({ selectedAirfoil: airfoil("Custom") });
		expect(out).toContain("## Current Airfoil: Custom");
		expect(out).not.toContain("Max thickness");
	});

	test("renders an analysis result with L/D", () => {
		const result = { alpha: 5, CL: 0.8, CD: 0.02, CM: -0.05 } as AeroResult;
		const out = formatContext({ currentResult: result });
		expect(out).toContain("## Latest Analysis Result");
		expect(out).toContain("- Alpha: 5°");
		expect(out).toContain("- CL: 0.8000");
		expect(out).toContain("- CD: 0.02000");
		expect(out).toContain("- L/D: 40.0"); // 0.8 / 0.02
		expect(out).toContain("- CM: -0.0500");
	});

	test("renders unavailable L/D instead of non-finite result values", () => {
		const result = { alpha: 5, CL: 0.8, CD: 0, CM: -0.05 } as AeroResult;
		const out = formatContext({ currentResult: result });
		expect(out).toContain("- L/D: N/A");
		expect(out).not.toMatch(/Infinity|NaN/);
	});

	test("renders polar summary (max L/D and max CL over the points)", () => {
		const polar = {
			Re: 1e6,
			points: [
				{ CL: 0.2, CD: 0.01 }, // L/D 20
				{ CL: 1.0, CD: 0.02 }, // L/D 50  <- max L/D, max CL
			],
		} as unknown as Polar;
		const out = formatContext({ currentPolar: polar });
		expect(out).toContain("## Current Polar");
		expect(out).toContain("- Re: 1.00e+6");
		expect(out).toContain("- Points: 2");
		expect(out).toContain("- Max L/D: 50.0");
		expect(out).toContain("- Max CL: 1.000");
	});

	test("polar summary ignores non-finite and zero-drag ratios", () => {
		const polar = {
			Re: 1e6,
			points: [
				{ CL: 2, CD: 0 },
				{ CL: Number.NaN, CD: 0.01 },
				{ CL: 1, CD: 0.02 },
			],
		} as unknown as Polar;
		const out = formatContext({ currentPolar: polar });
		expect(out).toContain("- Max L/D: 50.0");
		expect(out).toContain("- Max CL: 2.000");
		expect(out).not.toMatch(/Infinity|NaN/);
	});

	test("renders unavailable non-finite polar and settings conditions", () => {
		const polar = {
			Re: Number.POSITIVE_INFINITY,
			points: [{ CL: 1, CD: 0.02 }],
		} as unknown as Polar;
		const settings = {
			Re: Number.NaN,
			Mach: Number.NEGATIVE_INFINITY,
			engine: "xfoil",
		} as AnalysisSettings;
		const out = formatContext({
			selectedAirfoil: airfoil("Invalid metadata", Number.POSITIVE_INFINITY),
			currentPolar: polar,
			analysisSettings: settings,
		});
		expect(out.match(/- Re: N\/A/g)).toHaveLength(2);
		expect(out).toContain("- Mach: N/A");
		expect(out).not.toContain("Max thickness");
		expect(out).not.toMatch(/Infinity|NaN/);
	});

	test("skips an empty polar", () => {
		const polar = { Re: 1e6, points: [] } as unknown as Polar;
		expect(formatContext({ currentPolar: polar })).toBe("");
	});

	test("renders analysis settings", () => {
		const settings = { Re: 2e6, Mach: 0.3, engine: "xfoil" } as AnalysisSettings;
		const out = formatContext({ analysisSettings: settings });
		expect(out).toContain("## Analysis Settings");
		expect(out).toContain("- Re: 2.00e+6");
		expect(out).toContain("- Mach: 0.3");
		expect(out).toContain("- Engine: xfoil");
	});

	test("composes every section together", () => {
		const ctx: ChatContext = {
			selectedAirfoil: airfoil("NACA 0012", 0.12),
			currentResult: { alpha: 3, CL: 0.4, CD: 0.01, CM: 0 } as AeroResult,
			analysisSettings: { Re: 1e6, Mach: 0, engine: "neuralfoil" } as AnalysisSettings,
		};
		const out = formatContext(ctx);
		expect(out).toContain("## Current Airfoil: NACA 0012");
		expect(out).toContain("## Latest Analysis Result");
		expect(out).toContain("## Analysis Settings");
	});

	test("renders CFD, FEA structural load-transfer, and OpenVSP context sections cleanly", () => {
		const out = formatContext({
			cfdResult: {
				airfoilName: "NACA 2412",
				backend: "openfoam",
				preset: "low-speed-steady",
				support: "diagnostic-only",
				converged: true,
				alpha: 5,
				Re: 1e6,
				Mach: 0.1,
				CL: 0.7234,
				CD: 0.01125,
				CM: -0.0512,
				maxYPlus: 0.84,
				cells: 64200,
			},
			feaResult: {
				material: "Aluminum 6061-T6",
				nodes: 1204,
				elements: 512,
				maxVonMisesMPa: 112.4,
				maxDispMm: 34.2,
				safetyFactor: 2.46,
				spanTopology: "full-span",
				rootY: 0,
				appliedFreeLoadN: 2452.5,
				rootBendingMomentNm: 2081.4,
			},
			vspModel: {
				name: "Trainer Wing",
				componentCount: 2,
				componentNames: ["MainWing", "Fuselage"],
			},
		});
		expect(out).toContain("## Latest CFD Result (openfoam · low-speed-steady)");
		expect(out).toContain("diagnostic-only · converged");
		expect(out).toContain("Max wall y+: 0.84");
		expect(out).toContain("Mesh cells: 64200");
		expect(out).toContain("## Latest FEA Structural Solve");
		expect(out).toContain("Peak von Mises stress: 112.40 MPa");
		expect(out).toContain("Yield safety factor: 2.46");
		expect(out).toContain("full-span, root @ y=0.00 m, 2453 N free, M_root=2081.4 N·m");
		expect(out).toContain("## Active OpenVSP Model: Trainer Wing");
		expect(out).toContain("MainWing, Fuselage");
		expect(out).not.toMatch(/Infinity|NaN/);
	});
});
