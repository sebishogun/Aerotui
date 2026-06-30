/**
 * XFOIL .plr polar file reader/writer tests
 */

import { describe, test, expect } from "bun:test";
import { formatPolarFile, parsePolarFile } from "../../core/polar-file";
import type { AeroResult } from "../../core/types";

// Verbatim XFOIL 6.99 PACC output (NACA 2412, Re 1e6) — note the spaced
// "1.000 e 6" Reynolds form and the extra Top_Itr/Bot_Itr columns.
const REAL_PLR = `
       XFOIL         Version 6.99

 Calculated polar for: NACA 2412

 1 1 Reynolds number fixed          Mach number fixed

 xtrf =   1.000 (top)        1.000 (bottom)
 Mach =   0.000     Re =     1.000 e 6     Ncrit =   9.000  9.000

   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr  Top_Itr  Bot_Itr
  ------ -------- --------- --------- -------- -------- -------- -------- --------
   0.000   0.2411   0.00563   0.00036  -0.0517   0.6570   0.6818  40.9035 162.9205
   2.000   0.4528   0.00578   0.00066  -0.0476   0.5261   0.9658  49.3814 189.2280
   4.000   0.7174   0.00701   0.00093  -0.0568   0.3859   0.9999  58.3096 201.0000
   6.000   0.9016   0.00935   0.00165  -0.0495   0.1854   0.9999  72.4185 201.0000
`;

describe("parsePolarFile", () => {
	test("parses the header of a real XFOIL .plr", () => {
		const p = parsePolarFile(REAL_PLR);
		expect(p.airfoilName).toBe("NACA 2412");
		expect(p.Re).toBeCloseTo(1e6, 0); // "1.000 e 6"
		expect(p.Mach).toBe(0);
		expect(p.Ncrit).toBe(9);
		expect(p.xtrf.top).toBe(1);
	});

	test("parses every data row (ignoring extra Itr columns)", () => {
		const p = parsePolarFile(REAL_PLR);
		expect(p.points).toHaveLength(4);
		expect(p.points[0].alpha).toBe(0);
		expect(p.points[0].CL).toBeCloseTo(0.2411, 4);
		expect(p.points[0].CD).toBeCloseTo(0.00563, 5);
		expect(p.points[0].CDp).toBeCloseTo(0.00036, 5);
		expect(p.points[0].CM).toBeCloseTo(-0.0517, 4);
		expect(p.points[3].alpha).toBe(6);
		expect(p.points[3].CL).toBeCloseTo(0.9016, 4);
	});

	test("skips header/separator lines, no NaN points", () => {
		const p = parsePolarFile(REAL_PLR);
		for (const pt of p.points) {
			expect(Number.isFinite(pt.alpha)).toBe(true);
			expect(Number.isFinite(pt.CL)).toBe(true);
		}
	});
});

describe("formatPolarFile", () => {
	const points: AeroResult[] = [
		{ alpha: 0, CL: 0.24, CD: 0.0056, CDp: 0.0004, CM: -0.05, Top_Xtr: 0.65, Bot_Xtr: 0.68, source: "xfoil" },
		{ alpha: 5, CL: 0.83, CD: 0.0081, CDp: 0.0012, CM: -0.052, Top_Xtr: 0.28, Bot_Xtr: 0.99, source: "xfoil" },
	];
	const polar = { airfoil: { name: "NACA 2412" }, Re: 1e6, Mach: 0, Ncrit: 9, points };

	test("writes XFOIL's spaced Reynolds form + header", () => {
		const txt = formatPolarFile(polar);
		expect(txt).toContain("Calculated polar for: NACA 2412");
		expect(txt).toContain("1.000 e 6");
		expect(txt).toContain("alpha    CL");
	});

	test("round-trips: format → parse recovers the data", () => {
		const txt = formatPolarFile(polar);
		const back = parsePolarFile(txt);
		expect(back.airfoilName).toBe("NACA 2412");
		expect(back.Re).toBeCloseTo(1e6, 0);
		expect(back.Ncrit).toBe(9);
		expect(back.points).toHaveLength(2);
		expect(back.points[0].CL).toBeCloseTo(0.24, 4);
		expect(back.points[1].alpha).toBe(5);
		expect(back.points[1].Top_Xtr).toBeCloseTo(0.28, 4);
	});

	test("Reynolds round-trips across magnitudes", () => {
		for (const Re of [5e4, 2e5, 1e6, 3e6, 9e6]) {
			const txt = formatPolarFile({ ...polar, Re });
			expect(parsePolarFile(txt).Re).toBeCloseTo(Re, 0);
		}
	});
});
