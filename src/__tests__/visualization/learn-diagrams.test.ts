/**
 * Learn diagram renderers — sanity: correct buffer dims and actual ink drawn.
 */

import { describe, test, expect } from "bun:test";
import { DIAGRAMS } from "../../visualization/learn-diagrams";

const W = 400;
const H = 240;

describe("DIAGRAMS", () => {
	test("every diagram renders a correctly-sized RGBA buffer", () => {
		for (const [id, draw] of Object.entries(DIAGRAMS)) {
			const buf = draw(W, H);
			expect(buf.width, id).toBe(W);
			expect(buf.height, id).toBe(H);
			expect(buf.data.length, id).toBe(W * H * 4);
		}
	});

	test("every diagram is robust at degenerate sizes (no out-of-bounds throws)", () => {
		// KittyPlotImage probes renderBuffer(1,1) to track deps, so a diagram MUST
		// not throw at tiny sizes (this regressed: stagnation accessed pts[3] when
		// the streamline array was shorter than that).
		for (const [id, draw] of Object.entries(DIAGRAMS)) {
			for (const [w, h] of [
				[1, 1],
				[2, 2],
				[8, 8],
				[20, 12],
			] as const) {
				expect(() => draw(w, h), `${id} threw at ${w}x${h}`).not.toThrow();
			}
		}
	});

	test("each diagram actually draws ink (not just the background)", () => {
		for (const [id, draw] of Object.entries(DIAGRAMS)) {
			const { data } = draw(W, H);
			// Count pixels that differ from the dark background (10,10,26).
			let ink = 0;
			for (let i = 0; i < data.length; i += 4) {
				if (Math.abs(data[i] - 10) + Math.abs(data[i + 1] - 10) + Math.abs(data[i + 2] - 26) > 30) ink++;
			}
			expect(ink, `${id} drew no ink`).toBeGreaterThan(50);
		}
	});

	test("ids match the diagramIds used in content", () => {
		expect(Object.keys(DIAGRAMS).sort()).toEqual(
			["actuatorDisc","approxLadder","bem","bernoulli","blThickness","boundaryLayer","cadPipeline","calculus","circulation","curl","curvature","divergence","downwash","dragPolar","flightForces","forces","ga","gitFlow","glide","gradient","liftCurve","machCone","matrices","mesh","reynolds","rk4","saddle","separation","stagnation","streamlines","transonic","unitCircle","vectors"],
		);
	});
});
