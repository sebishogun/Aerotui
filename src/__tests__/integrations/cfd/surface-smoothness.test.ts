import { describe, expect, test } from "bun:test";
import {
	auditSurfacePressureSmoothness,
	LEADING_EDGE_SMOOTHNESS_CRITERION,
	type SurfacePressurePoint,
} from "../../../integrations/cfd/mesh/surface-smoothness";

describe("Leading-Edge Surface Pressure Smoothness Auditor (#416)", () => {
	// Representative smooth LE Cp data measured on AeroTUI's structured NACA 0012 C-grid
	// (OpenFOAM 14, Re=6M, M=0.15, alpha=10 deg, medium grid): single smooth suction peak.
	const smoothUpper: SurfacePressurePoint[] = [
		{ x: 0.00002, z: 0.001, cp: -3.6414 },
		{ x: 0.00009, z: 0.002, cp: -3.983 },
		{ x: 0.00024, z: 0.004, cp: -4.3122 },
		{ x: 0.00048, z: 0.006, cp: -4.6064 },
		{ x: 0.00083, z: 0.008, cp: -4.8506 },
		{ x: 0.0013, z: 0.01, cp: -5.0392 },
		{ x: 0.00188, z: 0.012, cp: -5.1563 },
		{ x: 0.0026, z: 0.014, cp: -5.2072 },
		{ x: 0.00344, z: 0.016, cp: -5.1973 },
		{ x: 0.00443, z: 0.018, cp: -5.1354 },
		{ x: 0.00556, z: 0.02, cp: -5.0326 },
		{ x: 0.00683, z: 0.022, cp: -4.9001 },
		{ x: 0.00824, z: 0.024, cp: -4.7478 },
		{ x: 0.00981, z: 0.026, cp: -4.5837 },
		{ x: 0.02, z: 0.032, cp: -3.72 },
		{ x: 0.05, z: 0.044, cp: -2.55 },
		{ x: 0.1, z: 0.055, cp: -1.85 },
	];

	const smoothLower: SurfacePressurePoint[] = [
		{ x: 0.0001, z: -0.002, cp: 0.15 },
		{ x: 0.001, z: -0.006, cp: 0.65 },
		{ x: 0.003, z: -0.011, cp: 0.96 },
		{ x: 0.008, z: -0.017, cp: 0.99 },
		{ x: 0.018, z: -0.025, cp: 0.88 },
		{ x: 0.04, z: -0.036, cp: 0.62 },
		{ x: 0.08, z: -0.048, cp: 0.35 },
		{ x: 0.14, z: -0.058, cp: 0.12 },
	];

	test("passes ripple-free structured C-grid LE pressure profile with 0 spurious flips", () => {
		const audit = auditSurfacePressureSmoothness(
			[...smoothUpper, ...smoothLower],
			LEADING_EDGE_SMOOTHNESS_CRITERION,
		);
		expect(audit.passed).toBe(true);
		expect(audit.upper.spuriousSlopeFlips).toBe(0);
		expect(audit.lower.spuriousSlopeFlips).toBe(0);
		expect(audit.upper.cpMin).toBeCloseTo(-5.2072, 4);
		expect(audit.upper.totalVariationRatio).toBeCloseTo(1.0, 4);
		expect(audit.reasons).toEqual([]);
	});

	test("rejects polygonal leading-edge facet pressure ripples", () => {
		// Inject classic polygonal facet sawtooth ripples into upper LE recovery
		const rippledUpper = smoothUpper.map((pt, idx) =>
			idx >= 8 && idx <= 13
				? { ...pt, cp: pt.cp + (idx % 2 === 0 ? 0.18 : -0.18) }
				: pt,
		);
		const audit = auditSurfacePressureSmoothness([...rippledUpper, ...smoothLower]);
		expect(audit.passed).toBe(false);
		expect(audit.upper.spuriousSlopeFlips).toBeGreaterThanOrEqual(3);
		expect(audit.upper.totalVariationRatio).toBeGreaterThan(1.1);
		expect(audit.reasons[0]).toContain("upper leading-edge Cp exhibits");
	});
});
