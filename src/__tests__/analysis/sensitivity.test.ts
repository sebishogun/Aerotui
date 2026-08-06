/**
 * Sensitivity module — the finite-difference logic shared by the MCP
 * `sensitivity_analysis` tool and the CLI `sensitivity` command (extracted so they
 * can't drift). Uses the always-available analytical engine (no bridge needed).
 */
import { describe, expect, test } from "bun:test";
import { computeSensitivity } from "../../analysis/sensitivity";

describe("computeSensitivity", () => {
	test("returns finite derivatives for each requested NACA variable", async () => {
		const r = await computeSensitivity("NACA 2412", 5, 1e6, ["thickness", "camber", "camber_pos"]);
		expect(r.sensitivities).toHaveLength(3);
		for (const s of r.sensitivities) {
			expect(Number.isFinite(s.dCL)).toBe(true);
			expect(Number.isFinite(s.dCD)).toBe(true);
			expect(Number.isFinite(s.dLD)).toBe(true);
		}
		expect(Number.isFinite(r.baseline.CL)).toBe(true);
		expect(r.baseline.CD).toBeGreaterThan(0);
	});

	test("camber drives lift more than thickness does (dCL/d(camber) > dCL/d(thickness))", async () => {
		const r = await computeSensitivity("NACA 2412", 4, 1e6, ["thickness", "camber"]);
		const cam = r.sensitivities.find((s) => s.variable === "camber");
		const thick = r.sensitivities.find((s) => s.variable === "thickness");
		expect(Math.abs(cam?.dCL ?? 0)).toBeGreaterThan(Math.abs(thick?.dCL ?? 0));
	});

	test("divides by the delta ACTUALLY applied (appliedDelta is non-zero when the digit moved)", async () => {
		const r = await computeSensitivity("NACA 2412", 5, 1e6, ["camber_pos"], 0.001);
		// camber_pos quantizes to a single digit — the applied step is forced to move it.
		expect(Math.abs(r.sensitivities[0].appliedDelta)).toBeGreaterThan(0);
	});

	test("rejects non-NACA-4-digit airfoils", async () => {
		await expect(computeSensitivity("e423", 5, 1e6, ["thickness"])).rejects.toThrow(/NACA 4-digit/);
	});
});
