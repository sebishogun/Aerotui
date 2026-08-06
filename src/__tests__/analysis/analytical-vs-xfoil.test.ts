/**
 * Analytical engine ↔ XFOIL accuracy guard.
 *
 * The pure-TS AnalyticalEngine is the always-available fallback (NeuralFoil bridge
 * down / no XFOIL). Its CLmax and drag correlations are least-squares fits to a live
 * XFOIL dataset (NACA 0009/12/15, 24/44/64-12, 24/44-15 × Re 1e6/3e6 — see
 * scripts/dev/fit-analytical.ts). This test pins the engine within a tolerance of
 * that reference so a future "recalibration" can't silently spend accuracy again
 * (the pass that traded 0012 CLmax down to 1.37, and left cambered CD@0 ~2× high).
 *
 * REFERENCE is the actual XFOIL output (Ncrit 9). CLmax = max CL over −6…18°;
 * CD0 = min drag at α=0 (≈ CDmin for symmetric, slightly above for cambered).
 */
import { describe, expect, test } from "bun:test";
import { AnalyticalEngine } from "../../analysis/neuralfoil/engine";
import { createAirfoil } from "../../core/airfoil";

interface Ref { name: string; Re: number; CLmax: number; CD0: number }
const REFERENCE: Ref[] = [
	{ name: "NACA 0009", Re: 1e6, CLmax: 1.481, CD0: 0.00429 },
	{ name: "NACA 0009", Re: 3e6, CLmax: 1.564, CD0: 0.00446 },
	{ name: "NACA 0012", Re: 1e6, CLmax: 1.387, CD0: 0.0054 },
	{ name: "NACA 0012", Re: 3e6, CLmax: 1.654, CD0: 0.00509 },
	{ name: "NACA 0015", Re: 1e6, CLmax: 1.425, CD0: 0.00632 },
	{ name: "NACA 0015", Re: 3e6, CLmax: 1.654, CD0: 0.00565 },
	{ name: "NACA 2412", Re: 1e6, CLmax: 1.525, CD0: 0.00562 },
	{ name: "NACA 4412", Re: 1e6, CLmax: 1.625, CD0: 0.00671 },
	{ name: "NACA 6412", Re: 1e6, CLmax: 1.704, CD0: 0.00774 },
	{ name: "NACA 6412", Re: 3e6, CLmax: 1.877, CD0: 0.00648 },
	{ name: "NACA 4415", Re: 1e6, CLmax: 1.629, CD0: 0.00744 },
];

const eng = new AnalyticalEngine();
function analyticalCLmax(name: string, Re: number): number {
	const kulfan = createAirfoil(name).kulfan!;
	let clmax = Number.NEGATIVE_INFINITY;
	for (let a = -6; a <= 18; a += 0.5) {
		const o = eng.analyze({ kulfan, alpha: a, Re, Mach: 0 });
		if (o.CL > clmax) clmax = o.CL;
	}
	return clmax;
}
const analyticalCD0 = (name: string, Re: number) =>
	eng.analyze({ kulfan: createAirfoil(name).kulfan!, alpha: 0, Re, Mach: 0 }).CD;

describe("AnalyticalEngine vs XFOIL", () => {
	test("CLmax within 0.12 of XFOIL for every reference case", () => {
		for (const r of REFERENCE) {
			const got = analyticalCLmax(r.name, r.Re);
			expect(Math.abs(got - r.CLmax), `${r.name} Re=${r.Re}: CLmax ${got.toFixed(3)} vs XFOIL ${r.CLmax}`)
				.toBeLessThan(0.12);
		}
	});

	test("mean |CLmax error| across the set is small (< 0.05)", () => {
		const mean =
			REFERENCE.reduce((s, r) => s + Math.abs(analyticalCLmax(r.name, r.Re) - r.CLmax), 0) /
			REFERENCE.length;
		expect(mean).toBeLessThan(0.05);
	});

	test("CD@0 within 0.0015 of XFOIL — the drag bucket is centred on the design CL", () => {
		for (const r of REFERENCE) {
			const got = analyticalCD0(r.name, r.Re);
			expect(Math.abs(got - r.CD0), `${r.name} Re=${r.Re}: CD@0 ${got.toFixed(5)} vs XFOIL ${r.CD0}`)
				.toBeLessThan(0.0015);
		}
	});

	test("cambered CD@0 is NOT ~2× XFOIL (the pre-fix drag-bucket bug)", () => {
		// 6412 @ 1e6: pre-fix ≈ 0.017 (k·CL² about CL=0). XFOIL ≈ 0.0077.
		expect(analyticalCD0("NACA 6412", 1e6)).toBeLessThan(0.010);
	});

	test("Re dependence: CLmax rises with Reynolds (the previously-missing term)", () => {
		expect(analyticalCLmax("NACA 0012", 3e6)).toBeGreaterThan(
			analyticalCLmax("NACA 0012", 1e6) + 0.1,
		);
	});
});
