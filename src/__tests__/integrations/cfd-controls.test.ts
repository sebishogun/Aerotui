/**
 * CFD control helpers — the inlet-turbulence model behind the turbulence-intensity
 * knob (k = 1.5(I·U)², ω = √k/(Cμ^¼·L)).
 */
import { parseYPlusLine } from "../../integrations/openfoam/service";
import { describe, expect, it } from "bun:test";
import { inletTurbulence } from "../../integrations/openfoam/service";

describe("inletTurbulence", () => {
	it("computes k and omega from speed + intensity", () => {
		// 50 m/s, 5% intensity → k = 1.5·(0.05·50)² = 1.5·6.25 = 9.375
		const { k, omega } = inletTurbulence(50, 5);
		expect(k).toBeCloseTo(9.375, 3);
		// omega = √k / (0.09^0.25 · 0.1) = √9.375 / (0.5477·0.1)
		expect(omega).toBeCloseTo(Math.sqrt(9.375) / (0.09 ** 0.25 * 0.1), 3);
		expect(omega).toBeGreaterThan(0);
	});

	it("scales k with the square of intensity and speed", () => {
		const a = inletTurbulence(50, 5).k;
		expect(inletTurbulence(50, 10).k).toBeCloseTo(a * 4, 3); // 2× intensity → 4× k
		expect(inletTurbulence(100, 5).k).toBeCloseTo(a * 4, 3); // 2× speed → 4× k
	});

	it("is positive for any positive inputs", () => {
		const { k, omega } = inletTurbulence(1, 0.1);
		expect(k).toBeGreaterThan(0);
		expect(omega).toBeGreaterThan(0);
	});
});

describe("parseYPlusLine (CFD numerics round)", () => {
	it("parses foamPostProcess's report line", () => {
		expect(parseYPlusLine("    y+ : min = 0.31, max = 4.72, average = 1.85")).toEqual({
			min: 0.31,
			max: 4.72,
			average: 1.85,
		});
	});
	it("ignores unrelated lines", () => {
		expect(parseYPlusLine("Time = 200")).toBeNull();
		expect(parseYPlusLine("y+ something else")).toBeNull();
	});
});
