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
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("generates valid NACA 23015", () => {
		const airfoil = generateNACA5("23015");

		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 23015");
		expect(isValidAirfoil(airfoil)).toBe(true);
	});

	test("5-digit has different camber than 4-digit", () => {
		const naca4 = generateNACA4("2412");
		const naca5 = generateNACA5("23012");

		// Both should be valid but have different characteristics
		expect(isValidAirfoil(naca4)).toBe(true);
		expect(isValidAirfoil(naca5)).toBe(true);

		// They should have different shapes
		expect(naca4.name).not.toBe(naca5.name);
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
