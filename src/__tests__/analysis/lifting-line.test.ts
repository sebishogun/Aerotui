import { describe, expect, test } from "bun:test";
import {
	analyzeWingLLT,
	formatWingReport,
	resolveWingGeometry,
} from "../../analysis/lifting-line";

describe("Prandtl Lifting-Line 3D Finite-Wing Analyzer", () => {
	test("elliptic wing matches exact analytical Prandtl lift slope, e=1, and η_CP=4/(3π)", async () => {
		const a0 = 2 * Math.PI;
		const AR = 8.0;
		const alphaDeg = 5.0;
		const cd0 = 0.009;

		const report = await analyzeWingLLT({
			geometry: {
				span: 12.0,
				aspectRatio: AR,
				planform: "elliptic",
				twistDeg: 0,
			},
			section: {
				clAlphaPerRad: a0,
				alphaZeroLiftDeg: 0,
				cd0,
				clMax: 1.5,
			},
			alphaDeg,
			modes: 25,
		});

		const expectedClAlpha3D = a0 / (1 + a0 / (Math.PI * AR));
		const expectedCL = expectedClAlpha3D * ((alphaDeg * Math.PI) / 180);
		const expectedCDi = (expectedCL * expectedCL) / (Math.PI * AR);
		const expectedCmRoot = expectedCL / (3 * Math.PI);
		const expectedEtaCp = 4 / (3 * Math.PI);

		expect(report.point.CL).toBeCloseTo(expectedCL, 5);
		expect(report.point.CDi).toBeCloseTo(expectedCDi, 6);
		expect(report.point.CDp).toBeCloseTo(cd0, 4);
		expect(report.point.spanEfficiency).toBeCloseTo(1.0, 5);
		expect(report.point.inducedDragFactor).toBeCloseTo(0.0, 5);
		expect(report.point.rootBendingCoeff).toBeCloseTo(expectedCmRoot, 5);
		expect(report.point.spanwiseCpEta).toBeCloseTo(expectedEtaCp, 5);

		// Local section cl is uniform along an untwisted elliptic wing
		for (const st of report.point.stations) {
			expect(st.cl).toBeCloseTo(expectedCL, 4);
		}
	});

	test("tapered wing λ=0.4 achieves higher span efficiency than rectangular wing at same AR", async () => {
		const rect = await analyzeWingLLT({
			geometry: { span: 10, aspectRatio: 6, taperRatio: 1.0 },
			section: { clAlphaPerRad: 2 * Math.PI, alphaZeroLiftDeg: 0, cd0: 0.008, clMax: 1.4 },
			alphaDeg: 5,
			modes: 30,
		});
		const tapered = await analyzeWingLLT({
			geometry: { span: 10, aspectRatio: 6, taperRatio: 0.4 },
			section: { clAlphaPerRad: 2 * Math.PI, alphaZeroLiftDeg: 0, cd0: 0.008, clMax: 1.4 },
			alphaDeg: 5,
			modes: 30,
		});

		// Classical Glauert / Prandtl result for AR=6: rect e ~ 0.953, tapered(0.4) e ~ 0.988
		expect(rect.point.spanEfficiency!).toBeGreaterThan(0.94);
		expect(rect.point.spanEfficiency!).toBeLessThan(0.97);
		expect(tapered.point.spanEfficiency!).toBeGreaterThan(0.98);
		expect(tapered.point.spanEfficiency!).toBeGreaterThan(rect.point.spanEfficiency!);
		// Tapered wing shifts lift inboard, reducing root bending moment per unit CL
		expect(tapered.point.spanwiseCpEta!).toBeLessThan(rect.point.spanwiseCpEta!);
	});

	test("negative geometric washout shifts critical stall station inboard on a tapered wing", async () => {
		const untwisted = await analyzeWingLLT({
			geometry: { span: 10, aspectRatio: 8, taperRatio: 0.35, twistDeg: 0 },
			section: { clAlphaPerRad: 2 * Math.PI, alphaZeroLiftDeg: -2, cd0: 0.008, clMax: 1.4 },
			alphaDeg: 10,
		});
		const washedOut = await analyzeWingLLT({
			geometry: { span: 10, aspectRatio: 8, taperRatio: 0.35, twistDeg: -5 },
			section: { clAlphaPerRad: 2 * Math.PI, alphaZeroLiftDeg: -2, cd0: 0.008, clMax: 1.4 },
			alphaDeg: 10,
		});

		// Sharp taper without washout peaks outboard; -5° washout moves peak cl cleanly inboard
		expect(untwisted.point.criticalEta).toBeGreaterThan(0.5);
		expect(washedOut.point.criticalEta).toBeLessThan(untwisted.point.criticalEta);
		expect(washedOut.point.criticalEta).toBeLessThan(0.35);
		expect(washedOut.point.stallPattern).toBe("root-first (benign)");
	});

	test("couples real 2D NACA 2412 polar, computes 3D wing polar, ISA loads, and formatted report", async () => {
		const report = await analyzeWingLLT({
			geometry: { span: 10.5, aspectRatio: 7.5, taperRatio: 0.6, twistDeg: -2 },
			airfoil: "NACA 2412",
			alphaDeg: 4,
			airspeedMs: 55,
			altitudeM: 1_500,
			sweep: { start: -4, end: 14, step: 2 },
		});

		expect(report.section.label).toContain("2412");
		expect(report.conditions.flight).not.toBeNull();
		expect(report.conditions.Re).toBeGreaterThan(2_000_000);
		expect(report.point.CL).toBeGreaterThan(0.3);
		expect(report.point.CD).toBeGreaterThan(report.point.CDi);
		expect(report.point.LD).toBeGreaterThan(10);

		const dim = report.point.dimensional!;
		expect(dim).not.toBeNull();
		expect(dim.liftN).toBeGreaterThan(5_000);
		expect(dim.rootBendingMomentNm).toBeGreaterThan(5_000);
		expect(dim.totalPowerW).toBeCloseTo(dim.dragN * 55, 0);

		const pol = report.polar!;
		expect(pol).not.toBeNull();
		expect(pol.points.length).toBe(10);
		expect(pol.clAlpha3DPerRad).toBeGreaterThan(4.0);
		expect(pol.clAlpha3DPerRad).toBeLessThan(report.section.clAlphaPerRad);
		expect(pol.clMaxWing).toBeGreaterThan(0.9);
		expect(pol.ldMax).toBeGreaterThan(12);

		const text = formatWingReport(report);
		expect(text).toContain("Prandtl Lifting-Line 3D Wing Analysis");
		expect(text).toContain("Spanwise local c_l");
		expect(text).toContain("3D Wing Polar Summary");
	});

	test("validates geometry bounds and honors AbortSignal", async () => {
		expect(() => resolveWingGeometry({ span: -2, rootChord: 1 })).toThrow(/span/);
		expect(() => resolveWingGeometry({ span: 10 })).toThrow(/rootChord or geometry.aspectRatio/);
		expect(() => resolveWingGeometry({ span: 10, rootChord: 1, taperRatio: 0 })).toThrow(/taperRatio/);

		const controller = new AbortController();
		controller.abort(new Error("cancelled wing solve"));
		await expect(
			analyzeWingLLT({
				geometry: { span: 10, aspectRatio: 8 },
				signal: controller.signal,
			}),
		).rejects.toThrow(/cancelled wing solve/);
	});
});
