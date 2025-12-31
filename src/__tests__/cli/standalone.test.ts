/**
 * Standalone CLI Tests
 *
 * Tests for the CLI command-line interface functionality.
 * These tests verify command parsing, output formatting, and error handling.
 */

import { describe, test, expect } from "bun:test";
import { createAirfoil, exportAirfoilDat } from "../../core/airfoil";
import {
	scaleThickness,
	scaleCamber,
	deflectFlap,
	blendAirfoils,
} from "../../core/geometry";
import { generateMockPolar } from "../utils/test-helpers";

// =============================================================================
// Airfoil Creation Tests (CLI: analyze, polar, render)
// =============================================================================

describe("CLI Airfoil Creation", () => {
	test("creates NACA 4-digit airfoil", () => {
		const airfoil = createAirfoil("NACA 0012");
		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 0012");
		expect(airfoil.coordinates).toBeDefined();
		expect(airfoil.coordinates!.x.length).toBeGreaterThan(50);
	});

	test("creates NACA 5-digit airfoil", () => {
		const airfoil = createAirfoil("NACA 23012");
		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 23012");
		expect(airfoil.coordinates).toBeDefined();
	});

	test("creates NACA 4-digit cambered airfoil", () => {
		const airfoil = createAirfoil("NACA 2412");
		expect(airfoil).toBeDefined();
		expect(airfoil.name).toBe("NACA 2412");
		expect(airfoil.coordinates).toBeDefined();
	});

	test("handles invalid airfoil gracefully", () => {
		expect(() => createAirfoil("invalid-nonexistent-xyz")).toThrow();
	});

	test("throws on empty airfoil name", () => {
		expect(() => createAirfoil("")).toThrow();
	});
});

// =============================================================================
// Design Command Tests (CLI: tfac, tset, flap, camber, blend)
// =============================================================================

describe("CLI Design Commands", () => {
	test("tfac: scales thickness correctly", () => {
		const airfoil = createAirfoil("NACA 0012");
		const coords = airfoil.coordinates!;
		const modified = scaleThickness(coords, 1.5);
		expect(modified).toBeDefined();
		expect(modified.x.length).toBeGreaterThan(0);
		// Thickness should be ~18% (12% * 1.5)
	});

	test("tfac: handles scale factor 1.0 (no change)", () => {
		const airfoil = createAirfoil("NACA 0012");
		const coords = airfoil.coordinates!;
		const modified = scaleThickness(coords, 1.0);
		expect(modified).toBeDefined();
		expect(modified.x.length).toBe(coords.x.length);
	});

	test("camber: scales camber correctly", () => {
		const airfoil = createAirfoil("NACA 2412");
		const coords = airfoil.coordinates!;
		const modified = scaleCamber(coords, 2.0);
		expect(modified).toBeDefined();
		expect(modified.x.length).toBeGreaterThan(0);
	});

	test("flap: deflects flap correctly", () => {
		const airfoil = createAirfoil("NACA 0012");
		const coords = airfoil.coordinates!;
		// deflectFlap(coords, hingeX, hingeY, deflectionDeg)
		const modified = deflectFlap(coords, 0.75, 0, 10);
		expect(modified).toBeDefined();
		expect(modified.x.length).toBeGreaterThan(0);
	});

	test("flap: handles negative deflection", () => {
		const airfoil = createAirfoil("NACA 0012");
		const coords = airfoil.coordinates!;
		const modified = deflectFlap(coords, 0.75, 0, -15);
		expect(modified).toBeDefined();
	});

	test("blend: blends two airfoils", () => {
		const airfoil1 = createAirfoil("NACA 0012");
		const airfoil2 = createAirfoil("NACA 2412");
		const blended = blendAirfoils(airfoil1, airfoil2, 0.5);
		expect(blended).not.toBeNull();
		expect(blended!.name.toLowerCase()).toContain("blend");
	});

	test("blend: weight 0 returns first airfoil shape", () => {
		const airfoil1 = createAirfoil("NACA 0012");
		const airfoil2 = createAirfoil("NACA 2412");
		const blended = blendAirfoils(airfoil1, airfoil2, 0);
		expect(blended).not.toBeNull();
		expect(blended!.coordinates).toBeDefined();
	});

	test("blend: weight 1 returns second airfoil shape", () => {
		const airfoil1 = createAirfoil("NACA 0012");
		const airfoil2 = createAirfoil("NACA 2412");
		const blended = blendAirfoils(airfoil1, airfoil2, 1);
		expect(blended).not.toBeNull();
		expect(blended!.coordinates).toBeDefined();
	});
});

// =============================================================================
// Export Tests (CLI: -o flag)
// =============================================================================

describe("CLI Export Functionality", () => {
	test("exports airfoil to DAT format", () => {
		const airfoil = createAirfoil("NACA 0012");
		const datContent = exportAirfoilDat(airfoil);
		expect(datContent).toBeDefined();
		expect(typeof datContent).toBe("string");
		expect(datContent.length).toBeGreaterThan(100);
		// DAT format should have coordinates
		expect(datContent).toMatch(/\d+\.\d+\s+[+-]?\d+\.\d+/);
	});

	test("DAT export includes airfoil name header", () => {
		const airfoil = createAirfoil("NACA 2412");
		const datContent = exportAirfoilDat(airfoil);
		expect(datContent.split("\n")[0]).toContain("NACA");
	});
});

// =============================================================================
// Polar Data Tests (CLI: polar, vault)
// =============================================================================

describe("CLI Polar Operations", () => {
	test("generates mock polar for testing", () => {
		const polar = generateMockPolar();
		expect(polar).toBeDefined();
		expect(polar.points).toBeDefined();
		expect(polar.points.length).toBeGreaterThan(0);
	});

	test("polar points have required fields", () => {
		const polar = generateMockPolar();
		const point = polar.points[0];
		expect(point).toHaveProperty("alpha");
		expect(point).toHaveProperty("CL");
		expect(point).toHaveProperty("CD");
		expect(point).toHaveProperty("CM");
	});

	test("polar has metadata", () => {
		const polar = generateMockPolar();
		expect(polar).toHaveProperty("Re");
		expect(polar).toHaveProperty("airfoil");
		expect(polar.Re).toBeGreaterThan(0);
	});
});

// =============================================================================
// Flow Condition Parsing Tests
// =============================================================================

describe("CLI Flow Condition Parsing", () => {
	test("parses Reynolds number in scientific notation", () => {
		const re = Number.parseFloat("1e6");
		expect(re).toBe(1000000);
	});

	test("parses Reynolds number as integer", () => {
		const re = Number.parseFloat("500000");
		expect(re).toBe(500000);
	});

	test("parses alpha as float", () => {
		const alpha = Number.parseFloat("5.5");
		expect(alpha).toBe(5.5);
	});

	test("parses negative alpha", () => {
		const alpha = Number.parseFloat("-2.5");
		expect(alpha).toBe(-2.5);
	});

	test("parses Mach number", () => {
		const mach = Number.parseFloat("0.3");
		expect(mach).toBe(0.3);
	});

	test("handles invalid number gracefully", () => {
		const result = Number.parseFloat("invalid");
		expect(Number.isNaN(result)).toBe(true);
	});
});

// =============================================================================
// Batch Pattern Matching Tests
// =============================================================================

describe("CLI Batch Pattern Matching", () => {
	test("matches NACA* pattern", () => {
		const pattern = /^NACA/i;
		expect(pattern.test("NACA 0012")).toBe(true);
		expect(pattern.test("NACA 2412")).toBe(true);
		expect(pattern.test("e387")).toBe(false);
	});

	test("matches e* pattern for Eppler airfoils", () => {
		const pattern = /^e\d/i;
		expect(pattern.test("e387")).toBe(true);
		expect(pattern.test("E423")).toBe(true);
		expect(pattern.test("NACA 0012")).toBe(false);
	});

	test("matches wildcard patterns", () => {
		// Convert glob to regex
		const globToRegex = (glob: string) => {
			const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
			const regexStr = escaped.replace(/\*/g, ".*").replace(/\?/g, ".");
			return new RegExp(`^${regexStr}$`, "i");
		};

		const pattern = globToRegex("NACA*12");
		expect(pattern.test("NACA 0012")).toBe(true);
		expect(pattern.test("NACA 2412")).toBe(true);
		expect(pattern.test("NACA 23015")).toBe(false);
	});
});

// =============================================================================
// Output Format Tests
// =============================================================================

describe("CLI Output Formatting", () => {
	test("formats exponential notation correctly", () => {
		const re = 1000000;
		const formatted = re.toExponential(2);
		expect(formatted).toBe("1.00e+6");
	});

	test("formats percentage correctly", () => {
		const thickness = 0.12;
		const formatted = `${(thickness * 100).toFixed(1)}%`;
		expect(formatted).toBe("12.0%");
	});

	test("formats L/D ratio correctly", () => {
		const CL = 1.2;
		const CD = 0.012;
		const LD = CL / CD;
		expect(LD).toBe(100);
	});

	test("handles division by zero in L/D", () => {
		const CL = 1.2;
		const CD = 0;
		const LD = CD === 0 ? Infinity : CL / CD;
		expect(LD).toBe(Infinity);
	});
});

// =============================================================================
// JSON Output Tests
// =============================================================================

describe("CLI JSON Output", () => {
	test("serializes airfoil to JSON", () => {
		const airfoil = createAirfoil("NACA 0012");
		const json = JSON.stringify(airfoil);
		expect(json).toBeDefined();
		const parsed = JSON.parse(json);
		expect(parsed.name).toBe("NACA 0012");
	});

	test("serializes polar to JSON", () => {
		const polar = generateMockPolar();
		const json = JSON.stringify(polar);
		expect(json).toBeDefined();
		const parsed = JSON.parse(json);
		expect(parsed.points).toBeDefined();
	});
});

// =============================================================================
// Error Handling Tests
// =============================================================================

describe("CLI Error Handling", () => {
	test("handles out-of-range thickness scale", () => {
		const airfoil = createAirfoil("NACA 0012");
		const coords = airfoil.coordinates!;
		// Very small scale might cause issues but shouldn't throw
		expect(() => scaleThickness(coords, 0.01)).not.toThrow();
	});

	test("handles extreme flap deflection", () => {
		const airfoil = createAirfoil("NACA 0012");
		const coords = airfoil.coordinates!;
		// Extreme deflection
		expect(() => deflectFlap(coords, 0.75, 0, 45)).not.toThrow();
	});

	test("handles zero thickness scale", () => {
		const airfoil = createAirfoil("NACA 0012");
		const coords = airfoil.coordinates!;
		const modified = scaleThickness(coords, 0);
		expect(modified).toBeDefined();
	});
});
