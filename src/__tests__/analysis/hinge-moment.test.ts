/**
 * XFOIL FMOM hinge-moment parser tests
 *
 * Guards the regex against XFOIL's quirky number format (negatives printed as
 * "-.0065" with no leading zero) and the no-converge case.
 */

import { describe, test, expect } from "bun:test";
import { parseHingeMomentOutput } from "../../analysis/xfoil/wrapper";

// Verbatim FMOM block from XFOIL (NACA 0012, α=5, hinge x/c=0.75).
const FMOM_OUTPUT = `
  Top    surface:  y =  0.0316     y/t = 1.0
  Bottom surface:  y = -0.0316     y/t = 0.0
 Flap hinge x,y :  0.7500  0.0000
 Hinge moment/span = 0.001009  x  1/2 rho V  c
 x-Force     /span = -.006538  x  1/2 rho V  c
 y-Force     /span = 0.019985  x  1/2 rho V  c
`;

describe("parseHingeMomentOutput", () => {
	test("parses Ch, x-Force, y-Force from a real FMOM block", () => {
		const r = parseHingeMomentOutput(FMOM_OUTPUT, 5, 0.75);
		expect(r.converged).toBe(true);
		expect(r.Ch).toBeCloseTo(0.001009, 6);
		expect(r.xForce).toBeCloseTo(-0.006538, 6); // "-.006538" → -0.006538
		expect(r.yForce).toBeCloseTo(0.019985, 6);
		expect(r.hingeX).toBe(0.75);
		expect(r.alpha).toBe(5);
	});

	test("handles a negative hinge moment in XFOIL's leading-dot format", () => {
		const r = parseHingeMomentOutput(
			" Hinge moment/span = -.012345  x  1/2 rho V  c ",
			3,
			0.7,
		);
		expect(r.Ch).toBeCloseTo(-0.012345, 6);
		expect(r.converged).toBe(true);
	});

	test("not converged when FMOM did not print (NaN Ch)", () => {
		const r = parseHingeMomentOutput("VISCAL:  Convergence failed\n", 8, 0.75);
		expect(r.converged).toBe(false);
		expect(Number.isNaN(r.Ch)).toBe(true);
	});
});
