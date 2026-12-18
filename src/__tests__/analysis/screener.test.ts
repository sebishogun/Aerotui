import { describe, expect, test } from "bun:test";
import { formatScreeningTable, screenAirfoils } from "../../analysis/screener";
import { createAirfoil } from "../../core/airfoil";

describe("Mission-Constrained Airfoil Screener", () => {
	const classicSet = [
		createAirfoil("NACA 0009"),
		createAirfoil("NACA 0012"),
		createAirfoil("NACA 2412"),
		createAirfoil("NACA 4412"),
		createAirfoil("NACA 2418"),
	];

	test("prunes geometry BEFORE evaluating aerodynamics and tracks exact rejection stats", async () => {
		const report = await screenAirfoils({
			Re: 1_000_000,
			minThicknessPct: 11.5,
			maxThicknessPct: 15,
			candidates: classicSet,
			objective: "max-ld",
		});

		// NACA 0009 (9%) and NACA 2418 (18%) are pruned before aero evaluation
		expect(report.stats.totalInPool).toBe(5);
		expect(report.stats.geometryPruned).toBe(2);
		expect(report.stats.evaluated).toBe(3);
		expect(report.results.length).toBe(3);
		for (const r of report.results) {
			expect(r.maxThicknessPct).toBeGreaterThanOrEqual(11.5);
			expect(r.maxThicknessPct).toBeLessThanOrEqual(15);
		}
		// Strictly ranked descending by score
		expect(report.results[0].score).toBeGreaterThanOrEqual(report.results[1].score);
		expect(report.results[1].score).toBeGreaterThanOrEqual(report.results[2].score);
	});

	test("interpolates exact cruise operating point at targetCl and ranks min-power endurance", async () => {
		const report = await screenAirfoils({
			Re: 300_000,
			targetCl: 0.6,
			objective: "min-power",
			candidates: classicSet,
		});

		expect(report.results.length).toBeGreaterThan(0);
		for (const r of report.results) {
			expect(r.designPoint).not.toBeNull();
			expect(r.designPoint!.targetCl).toBeCloseTo(0.6, 3);
			expect(r.designPoint!.CD).toBeGreaterThan(0);
			expect(r.designPoint!.LD).toBeCloseTo(0.6 / r.designPoint!.CD, 0);
			expect(r.designPoint!.enduranceFactor).toBeCloseTo(
				Math.pow(0.6, 1.5) / r.designPoint!.CD,
				0,
			);
		}

		const table = formatScreeningTable(report);
		expect(table).toContain("target CL=0.6");
		expect(table).toContain("α@CL");
		expect(table).toContain("CL³/²/CD");
	});

	test("enforces hard minClMax, maxAbsCm, and unreachable targetCl constraints", async () => {
		const strictCm = await screenAirfoils({
			Re: 1_000_000,
			maxAbsCm: 0.015,
			candidates: classicSet,
			objective: "max-ld",
		});
		// Symmetric NACA 0009 / 0012 pass |CM| <= 0.015; cambered 2412/4412/2418 are filtered out
		expect(strictCm.stats.exceedsMaxAbsCm).toBeGreaterThan(0);
		for (const r of strictCm.results) {
			expect(Math.abs(r.CM_eval)).toBeLessThanOrEqual(0.015);
		}

		const unreachableCl = await screenAirfoils({
			Re: 1_000_000,
			targetCl: 4.5,
			candidates: classicSet,
		});
		expect(unreachableCl.results.length).toBe(0);
		expect(unreachableCl.stats.targetClUnreachable).toBe(5);
		expect(formatScreeningTable(unreachableCl)).toContain("No airfoils satisfied");

		const highStall = await screenAirfoils({
			Re: 1_000_000,
			minClMax: 5.0,
			candidates: classicSet,
		});
		expect(highStall.results.length).toBe(0);
		expect(highStall.stats.belowMinClMax).toBe(5);
	});

	test("screens real UIUC database candidates cleanly with query, category, and balanced objective", async () => {
		const report = await screenAirfoils({
			Re: 500_000,
			query: "NACA",
			minThicknessPct: 10,
			maxThicknessPct: 15,
			objective: "balanced",
			maxCandidates: 12,
			top: 5,
		});

		expect(report.stats.totalInPool).toBeGreaterThan(0);
		expect(report.stats.evaluated).toBeGreaterThan(0);
		expect(report.stats.evaluated).toBeLessThanOrEqual(12);
		expect(report.results.length).toBeGreaterThan(0);
		expect(report.results.length).toBeLessThanOrEqual(5);
		expect(report.results[0].rank).toBe(1);
	});

	test("deterministically samples across the full UIUC catalogue when maxCandidates < eligible", async () => {
		const report = await screenAirfoils({
			Re: 300_000,
			minThicknessPct: 10,
			maxThicknessPct: 16,
			objective: "max-ld",
			maxCandidates: 12,
			top: 12,
		});

		expect(report.stats.evaluated).toBe(12);
		// Must span multiple initial letters across the catalogue, not stall inside A*
		const initials = new Set(report.results.map((r) => r.name.trim()[0]?.toUpperCase() ?? ""));
		expect(initials.size).toBeGreaterThanOrEqual(4);
	});

	test("validates parameter bounds and honors AbortSignal", async () => {
		await expect(screenAirfoils({ Re: -100, candidates: classicSet })).rejects.toThrow(/Re must be/);
		await expect(
			screenAirfoils({ Re: 1e6, alphaStart: 10, alphaEnd: 5, candidates: classicSet }),
		).rejects.toThrow(/Invalid alpha sweep/);

		const controller = new AbortController();
		controller.abort(new Error("user cancelled"));
		await expect(
			screenAirfoils({ Re: 1e6, candidates: classicSet, signal: controller.signal }),
		).rejects.toThrow(/user cancelled/);
	});
});
