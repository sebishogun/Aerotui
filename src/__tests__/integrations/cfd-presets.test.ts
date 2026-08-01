/** CFD validation presets — well-formed cases + the verify-against-reference logic. */
import { describe, expect, test } from "bun:test";
import {
	CFD_PRESETS,
	getCfdPreset,
	verifyAgainstPreset,
} from "../../integrations/openfoam/cfd-presets";

describe("CFD presets", () => {
	test("every preset is well-formed (airfoil, positive Re, sane ranges, source)", () => {
		expect(CFD_PRESETS.length).toBeGreaterThan(0);
		for (const p of CFD_PRESETS) {
			expect(p.id).toMatch(/^[a-z0-9-]+$/);
			expect(p.airfoil.length).toBeGreaterThan(0);
			expect(p.re).toBeGreaterThan(0);
			expect(p.source.length).toBeGreaterThan(0);
			// ranges are ordered lo ≤ hi and drag is positive
			expect(p.expect.cl[0]).toBeLessThanOrEqual(p.expect.cl[1]);
			expect(p.expect.cd[0]).toBeLessThanOrEqual(p.expect.cd[1]);
			expect(p.expect.cd[0]).toBeGreaterThan(0);
		}
	});

	test("ids are unique and looked up case-insensitively", () => {
		const ids = CFD_PRESETS.map((p) => p.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(getCfdPreset("NACA0012-A0-RE6E6")?.alpha).toBe(0);
		expect(getCfdPreset("nope")).toBeUndefined();
	});

	test("symmetric NACA 0012 at α=0 expects ~zero lift", () => {
		const p = getCfdPreset("naca0012-a0-re6e6")!;
		expect(p.expect.cl[0]).toBeLessThanOrEqual(0);
		expect(p.expect.cl[1]).toBeGreaterThanOrEqual(0);
	});

	describe("verifyAgainstPreset", () => {
		const p = getCfdPreset("naca0012-a10-re6e6")!; // cl [0.9,1.2], cd [0.01,0.022]
		test("a result inside the ranges passes", () => {
			const v = verifyAgainstPreset(p, { cl: 1.05, cd: 0.015 });
			expect(v.cl.ok).toBe(true);
			expect(v.cd.ok).toBe(true);
			expect(v.pass).toBe(true);
		});
		test("out-of-range lift fails, and reports the offending coefficient", () => {
			const v = verifyAgainstPreset(p, { cl: 0.4, cd: 0.015 });
			expect(v.cl.ok).toBe(false);
			expect(v.pass).toBe(false);
			expect(v.cl.range).toEqual([0.9, 1.2]);
		});
		test("cm only checked when both the preset and the result provide it", () => {
			const v = verifyAgainstPreset(p, { cl: 1.0, cd: 0.015, cm: -0.5 });
			expect(v.cm).toBeUndefined(); // this preset has no cm reference
			expect(v.pass).toBe(true);
		});
	});
});
