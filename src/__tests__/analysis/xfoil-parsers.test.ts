/**
 * Golden-file tests for the pure XFOIL output parsers.
 *
 * The fixtures under __tests__/fixtures/xfoil/ are verbatim stdout captures
 * from a real `xfoil` 6.99 run (NACA 2412, Re = 10⁶) — so these tests pin the
 * parsers to the binary's actual text format, the part that silently breaks
 * when regexes drift. Notable real-world quirk these tests document: XFOIL's
 * single-point result block prints "a =  5.000", NOT "alpha = …", so the
 * alpha regex never matches and the parser falls back to the requested alpha.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	parseAnalysisOutput,
	parseInviscidOutput,
	parsePolarOutput,
} from "../../analysis/xfoil/parsers";

const FIX = "src/__tests__/fixtures/xfoil";
const singlePoint = readFileSync(`${FIX}/single-point.txt`, "utf8");
const polarSweep = readFileSync(`${FIX}/polar-sweep.txt`, "utf8");

describe("parseAnalysisOutput (golden: real XFOIL 6.99 stdout)", () => {
	test("extracts the converged single-point coefficients", () => {
		const r = parseAnalysisOutput(singlePoint, { alpha: 5, Re: 1e6 });
		// From the fixture's result block:
		//    a =  5.000      CL =  0.8094
		//   Cm = -0.0540     CD =  0.00775  =>  CDf = 0.00497  CDp = 0.00278
		expect(r.CL).toBeCloseTo(0.8094, 4);
		expect(r.CD).toBeCloseTo(0.00775, 5);
		expect(r.CDp).toBeCloseTo(0.00278, 5);
		expect(r.CM).toBeCloseTo(-0.054, 4);
		expect(r.converged).toBe(true);
		// Documented quirk: XFOIL prints "a =", so alpha falls back to the request.
		expect(r.alpha).toBe(5);
	});

	test("flags a convergence failure", () => {
		const r = parseAnalysisOutput("VISCAL:  Convergence failed\n", { alpha: 9, Re: 1e6 });
		expect(r.converged).toBe(false);
		expect(r.alpha).toBe(9);
		expect(Number.isNaN(r.CL)).toBe(true);
	});

	test("parses Side 1/Side 2 transition lines into Top_Xtr/Bot_Xtr (XFOIL 6.99 format)", () => {
		const r = parseAnalysisOutput(singlePoint, { alpha: 5, Re: 1e6 });
		// The fixture's LAST converged iteration prints:
		//   Side 1  free  transition at x/c =  0.3155   46
		//   Side 2 forced transition at x/c =  1.0000   73
		// (Side 1 = upper/Top, Side 2 = lower/Bot.)
		expect(Number.isFinite(r.Top_Xtr)).toBe(true);
		expect(Number.isFinite(r.Bot_Xtr)).toBe(true);
		expect(r.Top_Xtr).toBeCloseTo(0.3155, 4);
		expect(r.Bot_Xtr).toBeCloseTo(1.0, 4);
	});

	test("still parses the old 'Xtr = … (Top/Bot)' single-line format", () => {
		const out = [
			"       a =  5.000      CL =  0.8094",
			"      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278",
			" Xtr =  0.3155 (Top)    Xtr =  1.0000 (Bot)",
		].join("\n");
		const r = parseAnalysisOutput(out, { alpha: 5, Re: 1e6 });
		expect(r.Top_Xtr).toBeCloseTo(0.3155, 4);
		expect(r.Bot_Xtr).toBeCloseTo(1.0, 4);
	});

	test("reports NOT converged when the viscous result is incomplete (CL without CD)", () => {
		// The inviscid result line carries CL + CM but no CD — it is not a
		// complete viscous result, so it must not pass as converged.
		const r = parseAnalysisOutput(
			"alpha =  5.000    CL =  0.6543    CM = -0.0890",
			{ alpha: 5, Re: 1e6 },
		);
		expect(r.converged).toBe(false);
		expect(r.CL).toBeCloseTo(0.6543, 4);
	});

	test("reports NOT converged on unparseable output (no finite result at all)", () => {
		const r = parseAnalysisOutput("%%%% totally unparseable nonsense %%%%", {
			alpha: 5,
			Re: 1e6,
		});
		expect(r.converged).toBe(false);
		expect(Number.isNaN(r.CL)).toBe(true);
		expect(Number.isNaN(r.CD)).toBe(true);
	});
});

describe("parsePolarOutput (golden: real PACC/PLIS sweep)", () => {
	test("parses every table row with exact values", () => {
		const p = parsePolarOutput(polarSweep, 1e6, {}, { start: 2, end: 4, step: 1 });
		expect(p.points).toHaveLength(3);
		expect(p.points[0]).toMatchObject({ alpha: 2.0, CL: 0.4496, CD: 0.00578, CM: -0.0481 });
		expect(p.points[0].Top_Xtr).toBeCloseTo(0.5256, 4);
		expect(p.points[2]).toMatchObject({ alpha: 4.0, CL: 0.7146, CD: 0.00693 });
		expect(p.converged).toBe(true);
		expect(p.convergenceStats).toMatchObject({
			totalPoints: 3,
			convergedPoints: 3,
			failedAlphas: [],
		});
		expect(p.Re).toBe(1e6);
		expect(p.Ncrit).toBe(9); // default when unspecified
	});

	test("anchored-sweep run order comes back sorted and deduped (the plot-loop bug)", () => {
		// real PLIS order from the outward anchor: 0..2, then the re-anchored 0, then negatives
		const rows = [0, 1, 2, 0, -1, -2]
			.map(
				(a) =>
					`   ${a.toFixed(3).padStart(6)}   0.${(50 + a).toFixed(0).padStart(2, "0")}00   0.00600   0.00090  -0.0500   0.5000   0.9000  30.0000 150.0000`,
			)
			.join("\n");
		const out = `   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr  Top_Itr  Bot_Itr\n  ------ -------- --------- --------- -------- -------- -------- -------- --------\n${rows}\n`;
		const p = parsePolarOutput(out, 1e6, {});
		expect(p.points.map((q) => q.alpha)).toEqual([-2, -1, 0, 1, 2]); // sorted, one α=0
	});

	test("collects failed alphas and reports non-convergence", () => {
		const out = `${polarSweep}\nVISCAL:  Convergence failed for alpha =  15.000\n`;
		const p = parsePolarOutput(out, 1e6, {});
		expect(p.convergenceStats.failedAlphas).toEqual([15]);
		expect(p.converged).toBe(false);
	});
});

describe("parseInviscidOutput", () => {
	test("parses the documented 'alpha = … CL = … CM = …' line", () => {
		const r = parseInviscidOutput("alpha =  5.000    CL =  0.6543    CM = -0.0890", 5);
		expect(r).toEqual({ alpha: 5, CL: 0.6543, CM: -0.089 });
	});

	test("falls back to the PLIS table (real xfoil never prints the inviscid result line)", () => {
		const out = [
			"   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr  Top_Itr  Bot_Itr",
			"  ------ -------- --------- --------- -------- -------- -------- -------- --------",
			"   5.000   0.6033   0.00000  -0.00110  -0.0070   0.0000   0.0000   0.0000   0.0000",
			"",
		].join("\n");
		const r = parseInviscidOutput(out, 5);
		expect(r.CL).toBeCloseTo(0.6033, 4);
		expect(r.CM).toBeCloseTo(-0.007, 4);
	});

	test("falls back to the requested alpha when nothing matches", () => {
		const r = parseInviscidOutput("no results here", 3);
		expect(r.alpha).toBe(3);
		expect(Number.isNaN(r.CL)).toBe(true);
	});
});
