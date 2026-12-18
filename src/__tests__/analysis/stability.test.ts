import { describe, expect, test } from "bun:test";
import {
	analyzeLongitudinalStability,
	formatStabilityReport,
	glauertElevatorEffectiveness,
} from "../../analysis/stability";

describe("Longitudinal Static Stability & Trim Analyzer", () => {
	test("exact neutral point, static margin, Cm_α, and coupled 2x2 trim equilibrium", async () => {
		const S = 16.0;
		const mac = 1.5;
		const AR = 7.5;
		const aW = 4.8;
		const St = 3.2;
		const lt = 4.5;
		const aT = 3.8;
		const etaT = 0.9;
		const deps = 0.35;
		const cg = 0.3;

		const report = await analyzeLongitudinalStability({
			wing: {
				areaM2: S,
				macM: mac,
				aspectRatio: AR,
				clAlphaPerRad: aW,
				alphaZeroLiftDeg: -2,
				cmAc: -0.05,
				acPositionMac: 0.25,
			},
			tail: {
				areaM2: St,
				armM: lt,
				aspectRatio: 4.5,
				efficiency: etaT,
				incidenceDeg: -2,
				clAlphaPerRad: aT,
				downwashSlope: deps,
				elevatorChordRatio: 0.3,
				elevatorSpanFraction: 0.9,
			},
			cgPositionMac: cg,
			fuselageCmAlphaPerRad: 0.1,
			targetCl: 0.5,
		});

		const expectedVH = (St * lt) / (S * mac);
		const expectedClAlpha = aW + etaT * (St / S) * aT * (1 - deps);
		const expectedNp = 0.25 + (etaT * expectedVH * aT * (1 - deps) - 0.1) / expectedClAlpha;
		const expectedSm = expectedNp - cg;
		const expectedCmAlpha = expectedClAlpha * (cg - expectedNp);

		expect(report.configuration).toBe("conventional-tail");
		expect(report.geometry.tailVolumeVH).toBeCloseTo(expectedVH, 4);
		expect(report.derivatives.totalClAlphaPerRad).toBeCloseTo(expectedClAlpha, 4);
		expect(report.stability.neutralPointMac).toBeCloseTo(expectedNp, 4);
		expect(report.stability.staticMargin).toBeCloseTo(expectedSm, 4);
		expect(report.derivatives.cmAlphaPerRad).toBeCloseTo(expectedCmAlpha, 4);
		expect(report.stability.isStaticallyStable).toBe(true);

		// Coupled trim must satisfy CL_total = CL_wing + tailLiftShare = targetCl exactly!
		expect(report.trim.wingCl + report.trim.tailLiftShare).toBeCloseTo(0.5, 3);
		expect(report.trim.trimDragCd).toBeGreaterThanOrEqual(0);
		expect(report.stability.forwardCgLimitMac).toBeLessThan(report.stability.aftCgLimitMac);
	});

	test("classifies CG aft of neutral point as statically unstable (Cm_α > 0)", async () => {
		const report = await analyzeLongitudinalStability({
			wing: { areaM2: 14, macM: 1.4, aspectRatio: 7.5 },
			tail: { areaM2: 2.4, armM: 4.0 },
			cgPositionMac: 0.72,
			targetCl: 0.5,
		});

		expect(report.stability.staticMargin).toBeLessThan(0);
		expect(report.derivatives.cmAlphaPerRad).toBeGreaterThan(0);
		expect(report.stability.isStaticallyStable).toBe(false);
		expect(report.stability.classification).toContain("unstable");
		expect(report.stability.cgWithinEnvelope).toBe(false);
	});

	test("handles canard configuration (negative tail arm, zero downwash, CG forward of wing AC)", async () => {
		const report = await analyzeLongitudinalStability({
			wing: { areaM2: 12, macM: 1.2, aspectRatio: 9.0, cmAc: -0.04 },
			tail: { areaM2: 2.2, armM: -3.2, incidenceDeg: 2.5 },
			cgPositionMac: -0.2,
			targetCl: 0.5,
		});

		expect(report.configuration).toBe("canard");
		expect(report.geometry.tailVolumeVH).toBeLessThan(0);
		expect(report.derivatives.downwashSlope).toBe(0);
		expect(report.stability.neutralPointMac).toBeLessThan(0.25);
		expect(report.stability.isStaticallyStable).toBe(true);
		// Canard uploads at cruise trim (positive lift share)
		expect(report.trim.tailCl).toBeGreaterThan(0);
		expect(report.trim.wingCl + report.trim.tailLiftShare).toBeCloseTo(0.5, 3);
	});

	test("Glauert elevator effectiveness matches analytical limits (0 -> 0, 1 -> spanFraction)", () => {
		expect(glauertElevatorEffectiveness(1.0, 1.0)).toBeCloseTo(1.0, 4);
		expect(glauertElevatorEffectiveness(1.0, 0.8)).toBeCloseTo(0.8, 4);
		const e30 = glauertElevatorEffectiveness(0.3, 0.9);
		expect(e30).toBeGreaterThan(0.45);
		expect(e30).toBeLessThan(0.6);
	});

	test("couples live 3D NACA 2412 Lifting-Line wing and renders formatted ASCII report", async () => {
		const report = await analyzeLongitudinalStability({
			wing: {
				llt: {
					span: 10.5,
					aspectRatio: 7.5,
					taperRatio: 0.6,
					airfoil: "NACA 2412",
					engine: "analytical",
				},
			},
			tail: { areaM2: 2.8, armM: 4.2, incidenceDeg: -2 },
			cgPositionMac: 0.3,
			fuselageCmAlphaPerRad: 0.1,
			targetCl: 0.5,
		});

		expect(report.wingSource).toContain("wing-llt");
		expect(report.wingSource).toContain("NACA 2412");
		expect(report.stability.isStaticallyStable).toBe(true);
		expect(report.trimCurve.length).toBe(7);

		const text = formatStabilityReport(report);
		expect(text).toContain("Longitudinal Static Stability & Trim");
		expect(text).toContain("CG Envelope");
		expect(text).toContain("α_trim");
	});
});
