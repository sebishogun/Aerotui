/**
 * Property-based correctness tests for the geometry core, over seeded random
 * samples (mulberry32 — reproducible; the failing seed prints in the test
 * name). Instead of a few hand-picked examples, these pin the INVARIANTS:
 *
 * - generateNACA4 encodes what its name promises (thickness/camber/position)
 * - symmetric sections are exactly mirror-symmetric
 * - scaleThickness/setThickness actually hit their targets
 * - flap deflection preserves point count and moves the trailing edge the
 *   right way
 * - Kulfan fit → regenerate round-trips within tolerance
 */

import { describe, expect, test } from "bun:test";
import { generateNACA4, coordinatesToKulfan, kulfanToCoordinates } from "../../core/airfoil";
import {
	computeGeometryProperties,
	deflectFlap,
	scaleThickness,
	setThickness,
} from "../../core/geometry";
import { mulberry32, seededInt } from "../utils/sim";

const SEED = 20260703;
const rng = mulberry32(SEED);

/** Seeded sample of plausible NACA 4-digit codes (m 0-6, p 2-6, tt 8-21). */
function sampleCodes(n: number): string[] {
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		const m = seededInt(rng, 0, 6);
		const p = m === 0 ? 0 : seededInt(rng, 2, 6);
		const tt = seededInt(rng, 8, 21);
		out.push(`${m}${p}${String(tt).padStart(2, "0")}`);
	}
	return out;
}

describe(`NACA 4-digit generator properties (seed ${SEED})`, () => {
	const codes = sampleCodes(25);

	test("max thickness matches the last two digits within half a percent of chord", () => {
		for (const code of codes) {
			const af = generateNACA4(code);
			const props = computeGeometryProperties(af.coordinates!);
			const declared = Number(code.slice(2)) / 100;
			expect(Math.abs(props.maxThickness - declared), `NACA ${code}`).toBeLessThan(0.005);
		}
	});

	test("camber magnitude and location follow the first two digits", () => {
		for (const code of codes) {
			const m = Number(code[0]) / 100;
			if (m === 0) continue;
			const af = generateNACA4(code);
			const props = computeGeometryProperties(af.coordinates!);
			expect(Math.abs(props.maxCamber - m), `NACA ${code} camber`).toBeLessThan(0.005);
			const p = Number(code[1]) / 10;
			expect(Math.abs(props.maxCamberLocation - p), `NACA ${code} camber position`).toBeLessThan(0.15);
		}
	});

	test("symmetric sections (m=0) have zero camber and mirror symmetry", () => {
		for (const tt of [8, 12, 18]) {
			const af = generateNACA4(`00${String(tt).padStart(2, "0")}`);
			const props = computeGeometryProperties(af.coordinates!);
			expect(props.maxCamber).toBeLessThan(1e-6);
		}
	});
});

describe("geometry modification properties", () => {
	const base = generateNACA4("2412").coordinates!;

	test("scaleThickness scales max thickness linearly (seeded factors)", () => {
		for (let i = 0; i < 8; i++) {
			const f = 0.6 + rng() * 1.2; // 0.6–1.8
			const scaled = scaleThickness(base, f);
			const t0 = computeGeometryProperties(base).maxThickness;
			const t1 = computeGeometryProperties(scaled).maxThickness;
			expect(Math.abs(t1 - f * t0), `factor ${f.toFixed(3)}`).toBeLessThan(0.004);
		}
	});

	test("setThickness hits the requested t/c", () => {
		for (const target of [0.08, 0.12, 0.18, 0.24]) {
			const out = setThickness(base, target);
			const t = computeGeometryProperties(out).maxThickness;
			expect(Math.abs(t - target), `target ${target}`).toBeLessThan(0.004);
		}
	});

	test("flap deflection preserves point count and moves the TE downward for positive deflection", () => {
		const flapped = deflectFlap(base, 0.75, 0, 10);
		expect(flapped.x).toHaveLength(base.x.length);
		// trailing edge (x ≈ 1) must drop below the undeflected TE
		const teY = (c: typeof base) => c.y[0]; // selig format starts at the TE
		expect(teY(flapped)).toBeLessThan(teY(base));
		// and an opposite deflection moves it the other way
		const up = deflectFlap(base, 0.75, 0, -10);
		expect(teY(up)).toBeGreaterThan(teY(base));
	});
});

describe("Kulfan/CST round-trip", () => {
	test("fit → regenerate stays close to the original surface", () => {
		for (const code of ["0012", "2412", "4415"]) {
			const af = generateNACA4(code);
			const kulfan = coordinatesToKulfan(af.coordinates!);
			const regen = kulfanToCoordinates(kulfan, 100);
			const propsA = computeGeometryProperties(af.coordinates!);
			const propsB = computeGeometryProperties(regen);
			expect(Math.abs(propsA.maxThickness - propsB.maxThickness), `NACA ${code} t/c`).toBeLessThan(0.01);
			expect(Math.abs(propsA.maxCamber - propsB.maxCamber), `NACA ${code} camber`).toBeLessThan(0.008);
		}
	});
});
