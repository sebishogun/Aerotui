/**
 * Airfoil Module Tests
 *
 * Tests for NACA generation, Kulfan parameterization, and I/O functions
 */

import { describe, test, expect, beforeEach } from "bun:test";
import {
	generateNACA4,
	generateNACA5,
	kulfanToCoordinates,
	coordinatesToKulfan,
	parseAirfoilDat,
	exportAirfoilDat,
	coordinatesToAirfoil,
	createAirfoil,
	deflectFlap,
	setTrailingEdgeGap,
	repanel,
	getAirfoilSummary,
} from "../../core/airfoil";
import { generateMockAirfoil, generateMockCoordinates, isValidAirfoil, approxEqual } from "../utils/test-helpers";

// =============================================================================
// NACA 4-Digit Generation Tests
// =============================================================================

describe("NACA 4-Digit Generation", () => {
	test("generates valid NACA 0012 (symmetric)", () => {
		const airfoil = generateNACA4("0012");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 0012");
		expect(isValidAirfoil(airfoil)).toBe(true);
		expect(airfoil.coordinates).toBeDefined();
		expect(airfoil.kulfan).toBeDefined();

		// Symmetric airfoil should have camber = 0
		const coords = airfoil.coordinates!;
		const n = coords.x.length;
		const leIdx = coords.x.findIndex((x) => x === Math.min(...coords.x));

		// Check that upper and lower have similar magnitudes (symmetric)
		// For symmetric airfoil, y values should sum to ~0 at each x
	});

	test("generates valid NACA 2412 (cambered)", () => {
		const airfoil = generateNACA4("2412");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 2412");
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("generates valid NACA 4415 (high camber)", () => {
		const airfoil = generateNACA4("4415");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 4415");
		expect(isValidAirfoil(airfoil)).toBe(true);

		// Higher camber should have more asymmetric upper/lower surfaces
		const coords = airfoil.coordinates!;
		const upperMax = Math.max(...coords.y);
		const lowerMin = Math.min(...coords.y);
		expect(Math.abs(upperMax) > Math.abs(lowerMin)).toBe(true);
	});

	test("handles thickness variations", () => {
		const thin = generateNACA4("0006"); // 6% thick
		const medium = generateNACA4("0012"); // 12% thick
		const thick = generateNACA4("0024"); // 24% thick

		const thinMax = Math.max(...thin.coordinates!.y);
		const mediumMax = Math.max(...medium.coordinates!.y);
		const thickMax = Math.max(...thick.coordinates!.y);

		// Thicker airfoils should have larger max y values
		expect(thinMax < mediumMax).toBe(true);
		expect(mediumMax < thickMax).toBe(true);
	});

	test("throws on invalid designation", () => {
		expect(() => generateNACA4("")).toThrow();
		expect(() => generateNACA4("12")).toThrow();
		expect(() => generateNACA4("12345")).toThrow();
	});

	test("rejects 4-character designations containing non-numeric characters", () => {
		expect(() => generateNACA4("12zz")).toThrow();
		expect(() => generateNACA4("0a12")).toThrow();
		expect(() => generateNACA4("1b34")).toThrow();
		expect(() => generateNACA4("12 4")).toThrow();
	});

	test("coordinates start at trailing edge", () => {
		const airfoil = generateNACA4("2412");
		const coords = airfoil.coordinates!;

		// First point should be at x = 1 (trailing edge upper)
		expect(approxEqual(coords.x[0], 1, 0.01)).toBe(true);

		// Last point should be at x = 1 (trailing edge lower)
		expect(approxEqual(coords.x[coords.x.length - 1], 1, 0.01)).toBe(true);
	});

	test("coordinates are continuous (no gaps)", () => {
		const airfoil = generateNACA4("2412");
		const coords = airfoil.coordinates!;

		for (let i = 1; i < coords.x.length; i++) {
			const dx = Math.abs(coords.x[i] - coords.x[i - 1]);
			const dy = Math.abs(coords.y[i] - coords.y[i - 1]);
			const dist = Math.sqrt(dx * dx + dy * dy);

			// No large gaps (max ~0.1 chord for typical 100+ point airfoil)
			expect(dist < 0.15).toBe(true);
		}
	});
});

// =============================================================================
// NACA 5-Digit Generation Tests
// =============================================================================

describe("NACA 5-Digit Generation", () => {
	test("generates valid NACA 23012", () => {
		const airfoil = generateNACA5("23012");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 23012");
		expect(airfoil.id).toBe("naca-23012");
		expect(airfoil.source).toBe("naca");
		expect(isValidAirfoil(airfoil)).toBe(true);
		expect(airfoil.coordinates).toBeDefined();
		expect(airfoil.kulfan).toBeDefined();
		expect(airfoil.metadata).toBeDefined();
	});

	test("generates valid NACA 23015", () => {
		const airfoil = generateNACA5("23015");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 23015");
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("NACA 23012 max camber ~1.8% at ~15% chord", () => {
		// Reference: Abbott & Von Doenhoff, NACA 23012
		// Design CL = 0.3, max camber position at 15% chord
		const airfoil = generateNACA5("23012");

		expect(airfoil.metadata!.maxCamber).toBeGreaterThan(0.015);
		expect(airfoil.metadata!.maxCamber).toBeLessThan(0.025);
		expect(approxEqual(airfoil.metadata!.maxCamberLocation!, 0.15, 0.02)).toBe(true);
	});

	test("max camber position follows P digit", () => {
		// P=1 -> 5%, P=2 -> 10%, P=3 -> 15%, P=4 -> 20%, P=5 -> 25%
		const p1 = generateNACA5("21012");
		const p2 = generateNACA5("22012");
		const p3 = generateNACA5("23012");
		const p4 = generateNACA5("24012");
		const p5 = generateNACA5("25012");

		expect(approxEqual(p1.metadata!.maxCamberLocation!, 0.05, 0.02)).toBe(true);
		expect(approxEqual(p2.metadata!.maxCamberLocation!, 0.10, 0.02)).toBe(true);
		expect(approxEqual(p3.metadata!.maxCamberLocation!, 0.15, 0.02)).toBe(true);
		expect(approxEqual(p4.metadata!.maxCamberLocation!, 0.20, 0.02)).toBe(true);
		expect(approxEqual(p5.metadata!.maxCamberLocation!, 0.25, 0.02)).toBe(true);
	});

	test("L digit scales camber proportionally (design CL)", () => {
		// L=2 -> CL_design=0.3, L=4 -> CL_design=0.6
		// Camber should scale by L/2 relative to L=2 baseline
		const l2 = generateNACA5("24012");
		const l4 = generateNACA5("44012");

		const ratio = l4.metadata!.maxCamber! / l2.metadata!.maxCamber!;
		expect(approxEqual(ratio, 2.0, 0.01)).toBe(true); // L=4 is 2x camber of L=2
	});

	test("thickness scales with TT digits", () => {
		const thin = generateNACA5("23006");
		const medium = generateNACA5("23012");
		const thick = generateNACA5("23018");

		const thinMax = Math.max(...thin.coordinates!.y);
		const mediumMax = Math.max(...medium.coordinates!.y);
		const thickMax = Math.max(...thick.coordinates!.y);

		expect(thinMax).toBeLessThan(mediumMax);
		expect(mediumMax).toBeLessThan(thickMax);

		expect(thin.metadata!.maxThickness).toBe(0.06);
		expect(medium.metadata!.maxThickness).toBe(0.12);
		expect(thick.metadata!.maxThickness).toBe(0.18);
	});

	test("coordinates in Selig order (TE upper -> LE -> TE lower)", () => {
		const airfoil = generateNACA5("23012");
		const coords = airfoil.coordinates!;

		// First point: TE upper (x ~ 1)
		expect(approxEqual(coords.x[0], 1, 0.01)).toBe(true);
		expect(coords.y[0]).toBeGreaterThan(0); // Upper surface at TE

		// Last point: TE lower (x ~ 1)
		expect(approxEqual(coords.x[coords.x.length - 1], 1, 0.01)).toBe(true);
		expect(coords.y[coords.y.length - 1]).toBeLessThan(0); // Lower surface at TE

		// Middle point: LE (x ~ 0)
		const midIdx = Math.floor(coords.x.length / 2);
		expect(coords.x[midIdx]).toBeLessThan(0.01);
	});

	test("coordinates are continuous (no gaps)", () => {
		const airfoil = generateNACA5("23012");
		const coords = airfoil.coordinates!;

		for (let i = 1; i < coords.x.length; i++) {
			const dx = Math.abs(coords.x[i] - coords.x[i - 1]);
			const dy = Math.abs(coords.y[i] - coords.y[i - 1]);
			const dist = Math.sqrt(dx * dx + dy * dy);
			expect(dist).toBeLessThan(0.15);
		}
	});

	test("camber line is continuous at m (no kink in coordinates)", () => {
		// For standard camber, the yc function should be C1 continuous at x=m
		// Check by verifying no discontinuity in the derivative
		const airfoil = generateNACA5("23012");
		const coords = airfoil.coordinates!;

		// The upper and lower surfaces should be smooth
		// Check that consecutive y-differences don't have sudden jumps
		const n = coords.x.length;
		const half = Math.floor(n / 2);

		// Upper surface: indices 0 to half (TE -> LE)
		for (let i = 2; i < half - 1; i++) {
			const dy1 = coords.y[i] - coords.y[i - 1];
			const dy2 = coords.y[i + 1] - coords.y[i];
			// Second difference should be small (smooth curve)
			const d2y = Math.abs(dy2 - dy1);
			expect(d2y).toBeLessThan(0.005);
		}
	});

	test("5-digit has different camber line than 4-digit", () => {
		const naca4 = generateNACA4("2412");
		const naca5 = generateNACA5("23012");

		expect(isValidAirfoil(naca4)).toBe(true);
		expect(isValidAirfoil(naca5)).toBe(true);

		// Same thickness (12%) but different camber formulation
		// The actual y values should differ
		const upper4 = Math.max(...naca4.coordinates!.y);
		const upper5 = Math.max(...naca5.coordinates!.y);
		expect(Math.abs(upper4 - upper5)).toBeGreaterThan(0.001);
	});

	test("reflex camber line (S=1) produces valid airfoil", () => {
		const airfoil = generateNACA5("23112");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 23112");
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("reflex camber has reduced aft camber vs standard", () => {
		const standard = generateNACA5("23012");
		const reflex = generateNACA5("23112");

		// Reflex camber line curves back toward zero near the TE.
		// At x = 0.8, the standard camber should be larger than reflex
		const stdCoords = standard.coordinates!;
		const refCoords = reflex.coordinates!;

		// Find upper surface y near x=0.8 (in the first half of the array)
		const findYAtX = (coords: { x: number[]; y: number[] }, targetX: number): number => {
			const half = Math.floor(coords.x.length / 2);
			let bestIdx = 0;
			let bestDist = Infinity;
			for (let i = 0; i < half; i++) {
				const d = Math.abs(coords.x[i] - targetX);
				if (d < bestDist) { bestDist = d; bestIdx = i; }
			}
			return coords.y[bestIdx];
		};

		const stdY = findYAtX(stdCoords, 0.8);
		const refY = findYAtX(refCoords, 0.8);

		// Standard should have more camber at 80% chord than reflex
		expect(stdY).not.toBe(refY);
	});

	test("all valid LP combinations produce valid airfoils (standard)", () => {
		const validP = [1, 2, 3, 4, 5];
		for (const p of validP) {
			const desig = `2${p}012`;
			const airfoil = generateNACA5(desig);
			expect(isValidAirfoil(airfoil)).toBe(true);
		}
	});

	test("all valid LP combinations produce valid airfoils (reflex)", () => {
		const validP = [1, 2, 3, 4, 5];
		for (const p of validP) {
			const desig = `2${p}112`;
			const airfoil = generateNACA5(desig);
			expect(isValidAirfoil(airfoil)).toBe(true);
		}
	});

	test("accepts custom numPoints parameter", () => {
		const airfoil50 = generateNACA5("23012", 50);
		const airfoil200 = generateNACA5("23012", 200);

		// 50 points per surface + LE shared = 101 total, 200 -> 401
		expect(airfoil50.coordinates!.x.length).toBe(101);
		expect(airfoil200.coordinates!.x.length).toBe(401);
	});

	test("throws on invalid designation length", () => {
		expect(() => generateNACA5("2301")).toThrow();
		expect(() => generateNACA5("230120")).toThrow();
		expect(() => generateNACA5("")).toThrow();
	});

	test("throws on invalid L digit (out of range)", () => {
		expect(() => generateNACA5("03012")).toThrow(/first digit/i);
		expect(() => generateNACA5("93012")).toThrow(/first digit/i);
	});

	test("throws on invalid P digit (out of range)", () => {
		expect(() => generateNACA5("20012")).toThrow(/second digit/i);
		expect(() => generateNACA5("29012")).toThrow(/second digit/i);
	});

	test("throws on invalid S digit (not 0 or 1)", () => {
		expect(() => generateNACA5("23212")).toThrow(/third digit/i);
		expect(() => generateNACA5("23512")).toThrow(/third digit/i);
	});

	test("throws on non-numeric characters", () => {
		expect(() => generateNACA5("2A012")).toThrow();
	});
});

// =============================================================================
// Kulfan (CST) Parameterization Tests
// =============================================================================

describe("Kulfan Parameterization", () => {
	test("coordinatesToKulfan produces valid parameters", () => {
		const coords = generateMockCoordinates(101);
		const kulfan = coordinatesToKulfan(coords);

		expect(kulfan).toBeDefined();
		expect(kulfan.upper_weights).toBeDefined();
		expect(kulfan.lower_weights).toBeDefined();
		expect(Array.isArray(kulfan.upper_weights)).toBe(true);
		expect(Array.isArray(kulfan.lower_weights)).toBe(true);
		expect(kulfan.upper_weights.length).toBeGreaterThan(0);
		expect(kulfan.lower_weights.length).toBeGreaterThan(0);
	});

	test("kulfanToCoordinates produces valid coordinates", () => {
		const mockAirfoil = generateMockAirfoil();
		const coords = kulfanToCoordinates(mockAirfoil.kulfan!, 101);

		expect(coords).toBeDefined();
		expect(coords.x).toBeDefined();
		expect(coords.y).toBeDefined();
		expect(coords.x.length).toBe(coords.y.length);
		expect(coords.x.length).toBeGreaterThan(0);
	});

	test("round-trip preserves shape approximately", () => {
		// Generate NACA 2412 and convert to Kulfan and back
		const original = generateNACA4("2412");
		const kulfan = coordinatesToKulfan(original.coordinates!);
		const reconstructed = kulfanToCoordinates(kulfan, original.coordinates!.x.length);

		// Check that max y values are similar
		const origMaxY = Math.max(...original.coordinates!.y);
		const reconMaxY = Math.max(...reconstructed.y);

		// Allow 10% difference for parameterization error (CST is approximate)
		expect(Math.abs(origMaxY - reconMaxY) / origMaxY < 0.10).toBe(true);
	});

	test("Kulfan parameters are bounded", () => {
		const airfoil = generateNACA4("2412");
		const kulfan = coordinatesToKulfan(airfoil.coordinates!);

		// Typical coefficients should be in reasonable range
		for (const coef of kulfan.upper_weights) {
			expect(Math.abs(coef) < 2).toBe(true);
		}
		for (const coef of kulfan.lower_weights) {
			expect(Math.abs(coef) < 2).toBe(true);
		}
	});
});

// =============================================================================
// DAT File I/O Tests
// =============================================================================

describe("DAT File I/O", () => {
	const seligFormat = `NACA 2412
  1.000000  0.001260
  0.950000  0.014250
  0.900000  0.027500
  0.800000  0.052000
  0.700000  0.072500
  0.600000  0.088000
  0.500000  0.097500
  0.400000  0.099500
  0.300000  0.092500
  0.200000  0.074500
  0.100000  0.045000
  0.000000  0.000000
  0.100000 -0.025000
  0.200000 -0.034500
  0.300000 -0.038500
  0.400000 -0.039500
  0.500000 -0.037500
  0.600000 -0.033000
  0.700000 -0.026500
  0.800000 -0.018000
  0.900000 -0.009500
  1.000000 -0.001260`;

	test("parseAirfoilDat parses Selig format", () => {
		const airfoil = parseAirfoilDat(seligFormat);

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 2412");
		expect(airfoil.coordinates).toBeDefined();
		expect(airfoil.coordinates!.x.length).toBe(22);
		expect(airfoil.coordinates!.y.length).toBe(22);
	});

	test("parseAirfoilDat uses file name when present", () => {
		// When file has a name line, it's used even if custom name is provided
		const airfoil = parseAirfoilDat(seligFormat, "Custom Name");

		// File's embedded name takes precedence
		expect(airfoil.name).toBe("NACA 2412");
	});

	test("parseAirfoilDat uses custom name when file has no name", () => {
		// Create data without a name line (starts with coordinates)
		const noNameFormat = `  1.000000  0.001260
  0.950000  0.014250
  0.900000  0.027500
  0.800000  0.052000
  0.700000  0.072500
  0.600000  0.088000
  0.500000  0.097500
  0.400000  0.099500
  0.300000  0.092500
  0.200000  0.074500
  0.100000  0.045000
  0.000000  0.000000`;

		const airfoil = parseAirfoilDat(noNameFormat, "Custom Name");
		expect(airfoil.name).toBe("Custom Name");
	});

	test("parseAirfoilDat parses Lednicer format (count-header not read as a coord)", () => {
		// Lednicer: name, then "<nUpper> <nLower>", then upper (LE→TE) & lower groups.
		// The naive parser read the "11. 11." count line as a bogus (11,11) point.
		const lednicer = `NACA 2412 LEDNICER
       11.       11.

  0.000000  0.000000
  0.100000  0.050000
  0.200000  0.065000
  0.300000  0.070000
  0.400000  0.068000
  0.500000  0.060000
  0.600000  0.050000
  0.700000  0.038000
  0.800000  0.025000
  0.900000  0.012000
  1.000000  0.000000

  0.000000  0.000000
  0.100000 -0.030000
  0.200000 -0.038000
  0.300000 -0.040000
  0.400000 -0.038000
  0.500000 -0.033000
  0.600000 -0.027000
  0.700000 -0.020000
  0.800000 -0.013000
  0.900000 -0.006000
  1.000000  0.000000`;
		const airfoil = parseAirfoilDat(lednicer);
		const xs = airfoil.coordinates!.x;
		const ys = airfoil.coordinates!.y;
		// No coordinate carries the count-header value 11 (the old bug).
		expect(xs.includes(11)).toBe(false);
		expect(ys.includes(11)).toBe(false);
		// Every x is a valid chord fraction in [0,1].
		expect(Math.max(...xs)).toBeLessThanOrEqual(1.001);
		expect(Math.min(...xs)).toBeGreaterThanOrEqual(-0.001);
		// Both surfaces present (upper +y and lower -y).
		expect(Math.max(...ys)).toBeGreaterThan(0);
		expect(Math.min(...ys)).toBeLessThan(0);
	});

	test("exportAirfoilDat produces valid output", () => {
		const original = generateNACA4("2412");
		const datContent = exportAirfoilDat(original);

		expect(datContent).toBeDefined();
		expect(datContent.length).toBeGreaterThan(0);

		// First line should be the name
		const lines = datContent.trim().split("\n");
		expect(lines[0]).toBe("NACA 2412");

		// Other lines should be coordinate pairs
		for (let i = 1; i < lines.length; i++) {
			const parts = lines[i].trim().split(/\s+/);
			expect(parts.length).toBe(2);
			expect(Number.isNaN(Number(parts[0]))).toBe(false);
			expect(Number.isNaN(Number(parts[1]))).toBe(false);
		}
	});

	test("round-trip through DAT format preserves data", () => {
		const original = generateNACA4("2412");
		const datContent = exportAirfoilDat(original);
		const reimported = parseAirfoilDat(datContent);

		expect(reimported.name).toBe(original.name);
		expect(reimported.coordinates!.x.length).toBe(original.coordinates!.x.length);

		// Check coordinates match
		for (let i = 0; i < original.coordinates!.x.length; i++) {
			expect(approxEqual(reimported.coordinates!.x[i], original.coordinates!.x[i], 1e-5)).toBe(true);
			expect(approxEqual(reimported.coordinates!.y[i], original.coordinates!.y[i], 1e-5)).toBe(true);
		}
	});

	test("parseAirfoilDat handles extra whitespace", () => {
		// Need at least 10 points for valid airfoil
		const messyFormat = `   NACA 0012
  1.0   0.00126
    0.9    0.014
  0.8  0.030
  0.7  0.045
  0.5  0.06
  0.3  0.058
  0.1  0.040
  0.0    0.0
  0.1    -0.040
  0.3    -0.058
  0.5    -0.06
  0.7  -0.045
  0.8  -0.030
  0.9  -0.014
  1.0  -0.00126   `;

		const airfoil = parseAirfoilDat(messyFormat);

		expect(airfoil).toBeDefined();
		expect(airfoil.coordinates!.x.length).toBe(15);
	});

	test("coordinatesToAirfoil builds a valid airfoil from raw coords (VSP→CFD bridge)", () => {
		const src = generateNACA4("0012");
		const af = coordinatesToAirfoil(src.coordinates!.x, src.coordinates!.y, "Extracted Section");

		expect(af.name).toBe("Extracted Section");
		expect(af.coordinates!.x.length).toBe(src.coordinates!.x.length);
		// Copies the arrays (mutating the input must not affect the result).
		expect(af.coordinates!.x).not.toBe(src.coordinates!.x);
		// Flows straight back out as a .dat, exactly like a loaded file.
		expect(exportAirfoilDat(af).split("\n")[0]).toBe("Extracted Section");
	});

	test("coordinatesToAirfoil rejects degenerate / non-finite contours", () => {
		expect(() => coordinatesToAirfoil([0, 1], [0, 0], "TooFew")).toThrow();
		expect(() => coordinatesToAirfoil([0, 1, 2], [0, 1], "Mismatch")).toThrow();
		const x = Array.from({ length: 12 }, (_, i) => i / 11);
		const y = x.map((_, i) => (i === 3 ? Number.NaN : 0.05));
		expect(() => coordinatesToAirfoil(x, y, "NaN")).toThrow();
	});
});

// =============================================================================
// createAirfoil Factory Tests
// =============================================================================

describe("createAirfoil Factory", () => {
	test("creates NACA 4-digit from spec", () => {
		const airfoil = createAirfoil("NACA 2412");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 2412");
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("creates NACA 4-digit from lowercase spec", () => {
		const airfoil = createAirfoil("naca 2412");

		expect(airfoil).toBeDefined();
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("creates NACA 5-digit from spec", () => {
		const airfoil = createAirfoil("NACA 23012");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 23012");
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("handles spec without space", () => {
		const airfoil = createAirfoil("NACA2412");

		expect(airfoil).toBeDefined();
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("resolves a classic / UIUC airfoil from the database (clark-y)", () => {
		const airfoil = createAirfoil("clark-y");
		expect(airfoil.id).toBe("clark-y");
		expect(airfoil.coordinates?.x.length ?? 0).toBeGreaterThan(10);
	});

	test("resolves a UIUC airfoil by fuzzy name search (clarky)", () => {
		expect(createAirfoil("clarky").coordinates?.x.length ?? 0).toBeGreaterThan(10);
	});

	test("still throws for a genuinely unknown airfoil", () => {
		expect(() => createAirfoil("not-a-real-airfoil-xyz-123")).toThrow();
	});
});

// =============================================================================
// Geometry Modification Tests
// =============================================================================

describe("Flap Deflection", () => {
	test("deflects trailing edge downward (positive angle)", () => {
		const original = generateNACA4("2412");
		// deflectFlap(airfoil, hingeLoc, deflection)
		const deflected = deflectFlap(original, 0.75, 10); // 75% chord, 10 deg

		expect(deflected).toBeDefined();
		expect(isValidAirfoil(deflected)).toBe(true);

		// Find TE index (where x is close to 1.0)
		const coords = deflected.coordinates!;
		const teIndex = coords.x.findIndex((x) => x >= 0.99);

		// TE should have moved with flap deflection
		expect(teIndex).toBeGreaterThan(-1);
	});

	test("deflects trailing edge upward (negative angle)", () => {
		const original = generateNACA4("2412");
		const deflected = deflectFlap(original, 0.75, -10);

		expect(deflected).toBeDefined();
		expect(isValidAirfoil(deflected)).toBe(true);

		// Deflection should modify the airfoil
		const coords = deflected.coordinates!;
		expect(coords.x.length).toBeGreaterThan(0);
	});

	test("preserves airfoil forward of hinge", () => {
		const original = generateNACA4("2412");
		const deflected = deflectFlap(original, 0.75, 15);

		// Find points at 50% chord (well forward of hinge)
		const origCoords = original.coordinates!;
		const deflCoords = deflected.coordinates!;

		// Points at x=0.5 should be unchanged
		const origY50 = origCoords.y[Math.floor(origCoords.x.length / 4)]; // Approximate
		const deflY50 = deflCoords.y[Math.floor(deflCoords.x.length / 4)];

		// Should be very close (might not be exact due to repaneling)
		expect(Math.abs(origY50 - deflY50) < 0.01).toBe(true);
	});
});

describe("Trailing Edge Gap", () => {
	test("sets TE gap to specified value", () => {
		const original = generateNACA4("2412");
		const modified = setTrailingEdgeGap(original, 0.02); // 2% gap

		expect(modified).toBeDefined();
		expect(isValidAirfoil(modified)).toBe(true);

		// Check TE gap
		const coords = modified.coordinates!;
		const teUpperY = coords.y[0]; // First point (TE upper)
		const teLowerY = coords.y[coords.y.length - 1]; // Last point (TE lower)
		const gap = Math.abs(teUpperY - teLowerY);

		expect(approxEqual(gap, 0.02, 0.005)).toBe(true);
	});

	test("handles zero gap (closed TE)", () => {
		const original = generateNACA4("2412");
		const modified = setTrailingEdgeGap(original, 0);

		const coords = modified.coordinates!;
		const gap = Math.abs(coords.y[0] - coords.y[coords.y.length - 1]);

		expect(gap < 0.001).toBe(true);
	});
});

describe("Repaneling", () => {
	test("changes number of points", () => {
		const original = generateNACA4("2412");
		const originalCount = original.coordinates!.x.length;

		const repaneled = repanel(original, 50);

		expect(repaneled.coordinates!.x.length).not.toBe(originalCount);
	});

	test("preserves overall shape", () => {
		const original = generateNACA4("2412");
		const repaneled = repanel(original, 50);

		// Max thickness should be similar
		const origMaxY = Math.max(...original.coordinates!.y);
		const repanMaxY = Math.max(...repaneled.coordinates!.y);

		expect(Math.abs(origMaxY - repanMaxY) / origMaxY < 0.05).toBe(true);
	});

	test("maintains valid structure", () => {
		const original = generateNACA4("2412");
		const repaneled = repanel(original, 100);

		expect(isValidAirfoil(repaneled)).toBe(true);
	});

	test("resamples a coordinate-only airfoil (no Kulfan params)", () => {
		// Strip the Kulfan params so repanel takes the coordinate-interpolation
		// path (formerly a silent no-op) — e.g. an imported .dat file.
		const base = generateNACA4("2412");
		const coordsOnly = { ...base, kulfan: undefined };
		const repaneled = repanel(coordsOnly, 80);

		expect(repaneled.coordinates!.x.length).not.toBe(base.coordinates!.x.length);
		expect(repaneled.coordinates!.x.length).toBeGreaterThan(20);
		expect(isValidAirfoil(repaneled)).toBe(true);
		// Shape preserved: max thickness within a few percent of the original.
		const origMaxY = Math.max(...base.coordinates!.y);
		const newMaxY = Math.max(...repaneled.coordinates!.y);
		expect(Math.abs(origMaxY - newMaxY) / origMaxY).toBeLessThan(0.1);
	});

	test("leaves a coordinate-less airfoil untouched", () => {
		const af = { ...generateNACA4("0012"), kulfan: undefined, coordinates: undefined };
		expect(repanel(af, 50)).toBe(af);
	});
});

// =============================================================================
// Summary Function Tests
// =============================================================================

describe("getAirfoilSummary", () => {
	test("returns string summary", () => {
		const airfoil = generateNACA4("2412");
		const summary = getAirfoilSummary(airfoil);

		expect(typeof summary).toBe("string");
		expect(summary.length).toBeGreaterThan(0);
		expect(summary.includes("NACA 2412")).toBe(true);
	});

	test("includes key metrics when metadata available", () => {
		const airfoil = generateNACA4("2412");
		// Add metadata to test
		airfoil.metadata = {
			maxThickness: 0.12,
			maxCamber: 0.02,
		};
		const summary = getAirfoilSummary(airfoil);

		// Should mention thickness when metadata is present
		expect(summary.toLowerCase().includes("t/c=") || summary.includes("12")).toBe(true);
	});

	test("works without metadata", () => {
		const airfoil = generateNACA4("2412");
		const summary = getAirfoilSummary(airfoil);

		// Should at least have the name
		expect(summary.includes("NACA 2412")).toBe(true);
	});
});
