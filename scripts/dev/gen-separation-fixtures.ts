/**
 * Generate REAL XFOIL BL fixtures for the separation detector's tests.
 * Runs the production headless BL path (DISPLAY must be stripped by the caller so
 * no X11 windows spawn). NACA 0012 at α=4 (attached) and α=18 (deep stall) — the two
 * cases where the old Cf-magnitude detector failed (false positive / false negative).
 *
 *   DISPLAY= bun run scripts/dev/gen-separation-fixtures.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { XfoilWrapper } from "../../src/analysis/xfoil/wrapper";

const outDir = join(import.meta.dir, "../../src/__tests__/analysis/fixtures");
mkdirSync(outDir, { recursive: true });

const w = new XfoilWrapper();
const strip = (arr: { x: number; Cf: number; H: number; Ue: number; theta: number }[]) =>
	arr.map((p) => ({
		x: Number(p.x.toFixed(5)),
		Cf: Number(p.Cf.toExponential(4)),
		H: Number(p.H.toFixed(4)),
	}));

for (const [alpha, tag] of [
	[4, "a4"],
	[18, "a18"],
] as const) {
	const bl = await w.getBoundaryLayerData("NACA 0012", alpha, 1e6);
	const fixture = { airfoil: "NACA 0012", alpha, Re: 1e6, upper: strip(bl.upper), lower: strip(bl.lower) };
	const path = join(outDir, `naca0012-${tag}-bl.json`);
	writeFileSync(path, JSON.stringify(fixture, null, 0));

	const summarize = (arr: { x: number; Cf: number; H: number }[], name: string) => {
		const cfNeg = arr.filter((p) => p.Cf < 0);
		const hHi = arr.filter((p) => p.H > 4);
		const both = arr.filter((p) => p.Cf < 0 && p.H > 4);
		console.log(
			`  ${name}: ${arr.length} pts | Cf<0: ${cfNeg.length} | H>4: ${hHi.length} | Cf<0&H>4: ${both.length}`,
		);
		if (both.length)
			console.log(
				`    H>4&Cf<0 x-range ${Math.min(...both.map((p) => p.x)).toFixed(3)}–${Math.max(...both.map((p) => p.x)).toFixed(3)}, H up to ${Math.max(...both.map((p) => p.H)).toFixed(1)}`,
			);
		// The classic false-positive probe: mildly-negative Cf on attached (low-H) TE.
		const noisy = arr.filter((p) => p.Cf < 0 && p.Cf > -1e-4 && p.H < 4 && p.x > 0.9);
		if (noisy.length)
			console.log(`    attached-TE mild-negative-Cf (old false-positive): ${noisy.length} pts, H≈${noisy.map((p) => p.H.toFixed(1)).slice(0, 3).join("/")}`);
	};
	console.log(`α=${alpha}° → ${path}`);
	summarize(fixture.upper, "upper");
	summarize(fixture.lower, "lower");
}
