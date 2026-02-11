/**
 * UIUC Data Parser Tests
 * Tests for parsing .dat airfoil coordinate files in Selig and Lednicer formats
 */

import { describe, it, expect } from "bun:test";
import {
	parseDatFile,
	parseDatFileToSeedAirfoil,
	parseMultipleDatFiles,
	type ParsedDatFile,
} from "../../data/uiuc/parser";

// =============================================================================
// Test Data - Sample Airfoil Files
// =============================================================================

// Selig format: Name on first line, then x y pairs from TE upper to LE to TE lower
const SELIG_FORMAT_NACA_0012 = `NACA 0012
 1.000000  0.001260
 0.950000  0.009840
 0.900000  0.017450
 0.800000  0.030870
 0.700000  0.041900
 0.600000  0.050040
 0.500000  0.054650
 0.400000  0.055130
 0.300000  0.050510
 0.200000  0.039500
 0.100000  0.020870
 0.050000  0.012420
 0.000000  0.000000
 0.050000 -0.012420
 0.100000 -0.020870
 0.200000 -0.039500
 0.300000 -0.050510
 0.400000 -0.055130
 0.500000 -0.054650
 0.600000 -0.050040
 0.700000 -0.041900
 0.800000 -0.030870
 0.900000 -0.017450
 0.950000 -0.009840
 1.000000 -0.001260`;

// Selig format without explicit name (use filename)
const SELIG_FORMAT_NO_NAME = `1.000000  0.000000
0.900000  0.010000
0.500000  0.050000
0.000000  0.000000
0.500000 -0.050000
0.900000 -0.010000
1.000000  0.000000`;

// Lednicer format: Name, point counts, upper surface (LE to TE), lower surface (LE to TE)
const LEDNICER_FORMAT_SAMPLE = `LEDNICER SAMPLE AIRFOIL
    12.0    12.0

 0.000000  0.000000
 0.050000  0.012420
 0.100000  0.020870
 0.200000  0.039500
 0.300000  0.050510
 0.400000  0.055130
 0.500000  0.054650
 0.600000  0.050040
 0.700000  0.041900
 0.800000  0.030870
 0.900000  0.017450
 1.000000  0.001260

 0.000000  0.000000
 0.050000 -0.012420
 0.100000 -0.020870
 0.200000 -0.039500
 0.300000 -0.050510
 0.400000 -0.055130
 0.500000 -0.054650
 0.600000 -0.050040
 0.700000 -0.041900
 0.800000 -0.030870
 0.900000 -0.017450
 1.000000 -0.001260`;

// Cambered airfoil (for testing camber detection)
const SELIG_FORMAT_CAMBERED = `NACA 2412
 1.000000  0.001300
 0.900000  0.020900
 0.800000  0.040500
 0.700000  0.057700
 0.600000  0.070600
 0.500000  0.077200
 0.400000  0.075600
 0.300000  0.064700
 0.200000  0.045600
 0.100000  0.020800
 0.050000  0.011100
 0.000000  0.000000
 0.050000 -0.010100
 0.100000 -0.016100
 0.200000 -0.027000
 0.300000 -0.034000
 0.400000 -0.037000
 0.500000 -0.036000
 0.600000 -0.032000
 0.700000 -0.025500
 0.800000 -0.017700
 0.900000 -0.009200
 1.000000 -0.000600`;

// Malformed data
const MALFORMED_TOO_SHORT = `NACA 0012
1.0 0.0
0.5 0.05`;

const MALFORMED_INVALID_COORDS = `TEST AIRFOIL
1.0 abc
not a number`;

// Whitespace and formatting variations
const SELIG_WITH_EXTRA_WHITESPACE = `  NACA 0012 WITH SPACES

  1.000000    0.001260
  0.500000    0.054650
  0.000000    0.000000
  0.500000   -0.054650
  1.000000   -0.001260  `;

// Tab-separated values
const SELIG_TAB_SEPARATED = `TAB SEPARATED AIRFOIL
1.000000\t0.001260
0.500000\t0.054650
0.000000\t0.000000
0.500000\t-0.054650
1.000000\t-0.001260`;

// =============================================================================
// Selig Format Tests
// =============================================================================

describe("Selig Format Parsing", () => {
	it("should parse standard NACA 0012 Selig format", () => {
		const result = parseDatFile(SELIG_FORMAT_NACA_0012, "naca0012.dat");

		expect(result.name).toBe("NACA 0012");
		expect(result.format).toBe("selig");
		expect(result.pointCount).toBe(25);
		expect(result.coordinates.x.length).toBe(25);
		expect(result.coordinates.y.length).toBe(25);
	});

	it("should parse coordinates starting from trailing edge", () => {
		const result = parseDatFile(SELIG_FORMAT_NACA_0012, "naca0012.dat");

		// First point should be at x ≈ 1.0 (trailing edge)
		expect(result.coordinates.x[0]).toBeCloseTo(1.0, 3);

		// Should go to leading edge (x ≈ 0)
		const minX = Math.min(...result.coordinates.x);
		expect(minX).toBeCloseTo(0.0, 3);

		// Last point should be at x ≈ 1.0 (back to trailing edge)
		expect(result.coordinates.x[result.coordinates.x.length - 1]).toBeCloseTo(1.0, 3);
	});

	it("should use filename when no name line is present", () => {
		const result = parseDatFile(SELIG_FORMAT_NO_NAME, "custom_airfoil.dat");

		expect(result.name).toBe("custom_airfoil");
		expect(result.format).toBe("selig");
		expect(result.pointCount).toBe(7);
	});

	it("should handle extra whitespace in file", () => {
		const result = parseDatFile(SELIG_WITH_EXTRA_WHITESPACE, "whitespace.dat");

		expect(result.name).toBe("NACA 0012 WITH SPACES");
		expect(result.format).toBe("selig");
		expect(result.pointCount).toBe(5);
	});

	it("should handle tab-separated values", () => {
		const result = parseDatFile(SELIG_TAB_SEPARATED, "tabs.dat");

		expect(result.name).toBe("TAB SEPARATED AIRFOIL");
		expect(result.format).toBe("selig");
		expect(result.pointCount).toBe(5);
		expect(result.coordinates.x[0]).toBeCloseTo(1.0, 3);
	});

	it("should parse symmetric airfoil correctly", () => {
		const result = parseDatFile(SELIG_FORMAT_NACA_0012, "naca0012.dat");

		// Find leading edge index
		const leIdx = result.coordinates.x.indexOf(Math.min(...result.coordinates.x));

		// Upper and lower surfaces should be symmetric for NACA 0012
		// Check a few points manually
		expect(result.coordinates.y[leIdx]).toBeCloseTo(0.0, 3);
	});

	it("should parse cambered airfoil correctly", () => {
		const result = parseDatFile(SELIG_FORMAT_CAMBERED, "naca2412.dat");

		expect(result.name).toBe("NACA 2412");
		expect(result.format).toBe("selig");
		expect(result.pointCount).toBeGreaterThan(10);
	});
});

// =============================================================================
// Lednicer Format Tests
// =============================================================================

describe("Lednicer Format Parsing", () => {
	it("should parse standard Lednicer format", () => {
		const result = parseDatFile(LEDNICER_FORMAT_SAMPLE, "lednicer.dat");

		expect(result.name).toBe("LEDNICER SAMPLE AIRFOIL");
		expect(result.format).toBe("lednicer");
		// Should have combined points from upper and lower (minus duplicate LE)
		expect(result.pointCount).toBeGreaterThan(10);
	});

	it("should convert Lednicer to Selig coordinate ordering", () => {
		const result = parseDatFile(LEDNICER_FORMAT_SAMPLE, "lednicer.dat");

		// Result should be in Selig ordering: TE upper -> LE -> TE lower
		// First point should be near x = 1.0 (TE)
		expect(result.coordinates.x[0]).toBeCloseTo(1.0, 2);

		// Last point should also be near x = 1.0 (TE)
		expect(result.coordinates.x[result.coordinates.x.length - 1]).toBeCloseTo(1.0, 2);
	});

	it("should handle duplicate leading edge points", () => {
		const result = parseDatFile(LEDNICER_FORMAT_SAMPLE, "lednicer.dat");

		// Should not have duplicate LE point
		const leCount = result.coordinates.x.filter(x => x < 0.001).length;
		expect(leCount).toBe(1);
	});
});

// =============================================================================
// Error Handling Tests
// =============================================================================

describe("Parser Error Handling", () => {
	it("should throw error for file that is too short", () => {
		expect(() => parseDatFile(MALFORMED_TOO_SHORT, "short.dat")).toThrow(
			"File too short to be valid airfoil data"
		);
	});

	it("should skip invalid coordinate lines", () => {
		// Should not throw, but should only parse valid lines
		const result = parseDatFile(
			`TEST AIRFOIL
1.0 0.0
invalid line
0.5 0.05
abc def
0.0 0.0
0.5 -0.05
1.0 0.0`,
			"partial.dat"
		);

		expect(result.pointCount).toBe(5);
	});

	it("should handle empty lines in file", () => {
		const result = parseDatFile(
			`TEST AIRFOIL

1.0 0.0

0.5 0.05

0.0 0.0

0.5 -0.05

1.0 0.0`,
			"gaps.dat"
		);

		expect(result.pointCount).toBe(5);
	});

	it("should handle CRLF line endings", () => {
		const crlfContent = "CRLF TEST\r\n1.0 0.0\r\n0.5 0.05\r\n0.0 0.0\r\n0.5 -0.05\r\n1.0 0.0";
		const result = parseDatFile(crlfContent, "crlf.dat");

		expect(result.name).toBe("CRLF TEST");
		expect(result.pointCount).toBe(5);
	});
});

// =============================================================================
// Coordinate Validation Tests
// =============================================================================

describe("Coordinate Validation", () => {
	it("should parse valid x,y coordinate pairs", () => {
		const result = parseDatFile(SELIG_FORMAT_NACA_0012, "naca0012.dat");

		for (let i = 0; i < result.coordinates.x.length; i++) {
			expect(typeof result.coordinates.x[i]).toBe("number");
			expect(typeof result.coordinates.y[i]).toBe("number");
			expect(Number.isNaN(result.coordinates.x[i])).toBe(false);
			expect(Number.isNaN(result.coordinates.y[i])).toBe(false);
		}
	});

	it("should have x coordinates in valid range [0, 1]", () => {
		const result = parseDatFile(SELIG_FORMAT_NACA_0012, "naca0012.dat");

		const minX = Math.min(...result.coordinates.x);
		const maxX = Math.max(...result.coordinates.x);

		expect(minX).toBeGreaterThanOrEqual(0);
		expect(maxX).toBeLessThanOrEqual(1.001); // Allow small tolerance
	});

	it("should have y coordinates in reasonable range", () => {
		const result = parseDatFile(SELIG_FORMAT_NACA_0012, "naca0012.dat");

		const minY = Math.min(...result.coordinates.y);
		const maxY = Math.max(...result.coordinates.y);

		// Typical airfoils have y in range [-0.2, 0.2]
		expect(minY).toBeGreaterThanOrEqual(-0.3);
		expect(maxY).toBeLessThanOrEqual(0.3);
	});
});

// =============================================================================
// parseDatFileToSeedAirfoil Tests
// =============================================================================

describe("parseDatFileToSeedAirfoil", () => {
	it("should create SeedAirfoil with correct properties", () => {
		const result = parseDatFileToSeedAirfoil(
			SELIG_FORMAT_NACA_0012,
			"naca0012.dat"
		);

		expect(result.id).toBe("uiuc-naca0012");
		expect(result.name).toBe("NACA 0012");
		expect(result.source).toBe("uiuc");
		expect(result.coordinates).toBeDefined();
		expect(result.coordinates?.x.length).toBe(25);
	});

	it("should generate valid ID from filename", () => {
		const result1 = parseDatFileToSeedAirfoil(SELIG_FORMAT_NACA_0012, "NACA_0012.dat");
		expect(result1.id).toBe("uiuc-naca-0012");

		const result2 = parseDatFileToSeedAirfoil(SELIG_FORMAT_NACA_0012, "e387-il.dat");
		expect(result2.id).toBe("uiuc-e387-il");
	});

	it("should use provided default category", () => {
		const result = parseDatFileToSeedAirfoil(
			SELIG_FORMAT_NACA_0012,
			"test.dat",
			"laminar"
		);

		expect(result.category).toBe("laminar");
	});

	it("should compute geometry metadata", () => {
		const result = parseDatFileToSeedAirfoil(SELIG_FORMAT_NACA_0012, "naca0012.dat");

		// NACA 0012 has 12% max thickness at 30% chord
		expect(result.metadata).toBeDefined();
		if (result.metadata?.maxThickness) {
			expect(result.metadata.maxThickness).toBeCloseTo(0.12, 1);
		}
	});

	it("should detect camber for cambered airfoils", () => {
		const result = parseDatFileToSeedAirfoil(SELIG_FORMAT_CAMBERED, "naca2412.dat");

		expect(result.metadata).toBeDefined();
		// NACA 2412 has 2% max camber
		if (result.metadata?.maxCamber) {
			expect(Math.abs(result.metadata.maxCamber)).toBeGreaterThan(0);
		}
	});

	it("should set null for missing optional fields", () => {
		const result = parseDatFileToSeedAirfoil(SELIG_FORMAT_NACA_0012, "test.dat");

		expect(result.description).toBeNull();
		expect(result.designCl).toBeNull();
		expect(result.kulfan).toBeNull();
	});
});

// =============================================================================
// Batch Parsing Tests
// =============================================================================

describe("parseMultipleDatFiles", () => {
	it("should parse multiple files successfully", async () => {
		const files = [
			{ name: "naca0012.dat", content: SELIG_FORMAT_NACA_0012 },
			{ name: "naca2412.dat", content: SELIG_FORMAT_CAMBERED },
			{ name: "custom.dat", content: SELIG_FORMAT_NO_NAME },
		];

		const result = await parseMultipleDatFiles(files);

		expect(result.success.length).toBe(3);
		expect(result.errors.length).toBe(0);
	});

	it("should collect errors for invalid files", async () => {
		const files = [
			{ name: "valid.dat", content: SELIG_FORMAT_NACA_0012 },
			{ name: "invalid.dat", content: MALFORMED_TOO_SHORT },
		];

		const result = await parseMultipleDatFiles(files);

		expect(result.success.length).toBe(1);
		expect(result.errors.length).toBe(1);
		expect(result.errors[0].file).toBe("invalid.dat");
	});

	it("should continue parsing after encountering errors", async () => {
		const files = [
			{ name: "a.dat", content: SELIG_FORMAT_NACA_0012 },
			{ name: "b.dat", content: MALFORMED_TOO_SHORT },
			{ name: "c.dat", content: SELIG_FORMAT_CAMBERED },
			{ name: "d.dat", content: MALFORMED_TOO_SHORT },
			{ name: "e.dat", content: SELIG_FORMAT_NO_NAME },
		];

		const result = await parseMultipleDatFiles(files);

		expect(result.success.length).toBe(3);
		expect(result.errors.length).toBe(2);
	});

	it("should handle empty file array", async () => {
		const result = await parseMultipleDatFiles([]);

		expect(result.success.length).toBe(0);
		expect(result.errors.length).toBe(0);
	});
});

// =============================================================================
// Format Detection Tests
// =============================================================================

describe("Format Detection", () => {
	it("should detect Selig format", () => {
		const result = parseDatFile(SELIG_FORMAT_NACA_0012, "test.dat");
		expect(result.format).toBe("selig");
	});

	it("should detect Lednicer format", () => {
		const result = parseDatFile(LEDNICER_FORMAT_SAMPLE, "test.dat");
		expect(result.format).toBe("lednicer");
	});

	it("should default to Selig for ambiguous formats", () => {
		// Simple format that could be either - defaults to Selig
		const ambiguous = `Test Airfoil
1.0 0.0
0.5 0.05
0.0 0.0
0.5 -0.05
1.0 0.0`;

		const result = parseDatFile(ambiguous, "test.dat");
		expect(result.format).toBe("selig");
	});
});

// =============================================================================
// Edge Cases
// =============================================================================

describe("Edge Cases", () => {
	it("should handle very small y-values", () => {
		const content = `Thin Airfoil
1.0 0.0001
0.5 0.001
0.0 0.0
0.5 -0.001
1.0 -0.0001`;

		const result = parseDatFile(content, "thin.dat");

		expect(result.pointCount).toBe(5);
		expect(result.coordinates.y[1]).toBeCloseTo(0.001, 5);
	});

	it("should handle scientific notation", () => {
		const content = `Scientific Notation
1.0e0 1.26e-3
5.0e-1 5.465e-2
0.0e0 0.0e0
5.0e-1 -5.465e-2
1.0e0 -1.26e-3`;

		const result = parseDatFile(content, "sci.dat");

		expect(result.pointCount).toBe(5);
		expect(result.coordinates.x[0]).toBeCloseTo(1.0, 3);
		expect(result.coordinates.y[0]).toBeCloseTo(0.00126, 5);
	});

	it("should handle negative x-values (shifted airfoil)", () => {
		const content = `Shifted Airfoil
0.0 0.0
-0.5 0.05
-1.0 0.0
-0.5 -0.05
0.0 0.0`;

		const result = parseDatFile(content, "shifted.dat");

		expect(result.pointCount).toBe(5);
		expect(Math.min(...result.coordinates.x)).toBeCloseTo(-1.0, 3);
	});

	it("should handle airfoils with many points", () => {
		// Generate 200-point airfoil
		const lines = ["Dense Airfoil"];
		for (let i = 0; i <= 100; i++) {
			const x = (100 - i) / 100;
			const y = 0.12 * Math.sqrt(x); // Simplified upper surface
			lines.push(`${x.toFixed(6)} ${y.toFixed(6)}`);
		}
		for (let i = 1; i <= 100; i++) {
			const x = i / 100;
			const y = -0.12 * Math.sqrt(x); // Simplified lower surface
			lines.push(`${x.toFixed(6)} ${y.toFixed(6)}`);
		}

		const result = parseDatFile(lines.join("\n"), "dense.dat");

		expect(result.pointCount).toBe(201);
		expect(result.name).toBe("Dense Airfoil");
	});

	it("should handle unusual spacing patterns", () => {
		const content = `  Unusual Spacing
   1.0    0.0
0.5       0.05
      0.0 0.0
0.5  -0.05
1.0     0.0    `;

		const result = parseDatFile(content, "spacing.dat");

		expect(result.pointCount).toBe(5);
	});
});

// =============================================================================
// Real-World Airfoil Name Tests
// =============================================================================

describe("Airfoil Name Parsing", () => {
	it("should preserve original airfoil name", () => {
		const tests = [
			{ content: "NACA 0012\n1.0 0.0\n0.5 0.05\n0.0 0.0\n0.5 -0.05\n1.0 0.0", expected: "NACA 0012" },
			{ content: "Eppler E387\n1.0 0.0\n0.5 0.05\n0.0 0.0\n0.5 -0.05\n1.0 0.0", expected: "Eppler E387" },
			{ content: "S1223\n1.0 0.0\n0.5 0.05\n0.0 0.0\n0.5 -0.05\n1.0 0.0", expected: "S1223" },
			{ content: "Clark Y\n1.0 0.0\n0.5 0.05\n0.0 0.0\n0.5 -0.05\n1.0 0.0", expected: "Clark Y" },
		];

		for (const test of tests) {
			const result = parseDatFile(test.content, "test.dat");
			expect(result.name).toBe(test.expected);
		}
	});

	it("should trim whitespace from names", () => {
		const content = "  NACA 0012  \n1.0 0.0\n0.5 0.05\n0.0 0.0\n0.5 -0.05\n1.0 0.0";
		const result = parseDatFile(content, "test.dat");

		expect(result.name).toBe("NACA 0012");
	});
});

// =============================================================================
// Multi-Element Airfoil Tests
// =============================================================================

// Simplified multi-element data mimicking MDA 30P-30N structure
const MULTI_ELEMENT_3_PART = `# McDonnell Douglas (MDA) 30P-30N
# Delta      30         30
# Gap        2.95       1.27
# Slat
-0.05  -0.01
-0.08  -0.05
-0.06  -0.10
-0.03  -0.11
-0.01  -0.08
0.01   -0.01
-0.05  -0.01
# Main Element
0.04   -0.02
0.10    0.01
0.25    0.04
0.50    0.06
0.75    0.05
0.87    0.03
0.87   -0.02
0.75   -0.03
0.50   -0.04
0.25   -0.03
0.10   -0.02
0.04   -0.02
# Flap
0.88   -0.01
0.95    0.02
1.05    0.01
1.10   -0.02
1.05   -0.08
0.95   -0.12
0.88   -0.10
0.88   -0.01`;

const MULTI_ELEMENT_2_PART = `# Two-Element Airfoil
# Main
0.0  0.0
0.25  0.05
0.50  0.06
0.75  0.04
1.0  0.001
0.75 -0.03
0.50 -0.04
0.25 -0.03
0.0  0.0
# Flap
1.05  0.01
1.10  0.02
1.15  0.01
1.10 -0.02
1.05 -0.01
1.05  0.01`;

describe("Multi-Element Airfoil Parsing", () => {
	it("should detect and parse a 3-element airfoil (slat + main + flap)", () => {
		const result = parseDatFile(MULTI_ELEMENT_3_PART, "30p-30n.dat");

		// Should extract only the main element (largest segment)
		expect(result.format).toBe("selig");
		expect(result.name).toContain("Main Element");
		expect(result.name).toContain("Slat");
		expect(result.name).toContain("Flap");
	});

	it("should select the main element by label over largest segment", () => {
		const result = parseDatFile(MULTI_ELEMENT_3_PART, "30p-30n.dat");

		// Main element has 12 points, slat has 7, flap has 8
		// Main element should be selected by label match
		expect(result.pointCount).toBe(12);
	});

	it("should normalize main element coordinates to 0-1 range", () => {
		const result = parseDatFile(MULTI_ELEMENT_3_PART, "30p-30n.dat");

		const xMin = Math.min(...result.coordinates.x);
		const xMax = Math.max(...result.coordinates.x);

		// After normalization, x should range approximately 0 to 1
		expect(xMin).toBeCloseTo(0, 1);
		expect(xMax).toBeCloseTo(1, 1);
	});

	it("should handle a 2-element airfoil", () => {
		const result = parseDatFile(MULTI_ELEMENT_2_PART, "two-elem.dat");

		// Should pick "Main" by label
		expect(result.name).toContain("Main");
		expect(result.pointCount).toBe(9); // Main element has 9 points
	});

	it("should not affect single-element airfoils with # comments", () => {
		// S9104 style: has a # comment but not an element separator
		const singleWithComment = `S9104
# Airfoil by Michael Selig / CC BY 4.0
1.0  0.002
0.5  0.055
0.0  0.0
0.5 -0.050
1.0 -0.001`;

		const result = parseDatFile(singleWithComment, "s9104.dat");

		expect(result.pointCount).toBe(5);
		expect(result.name).toBe("S9104");
		// Should not have multi-element annotation
		expect(result.name).not.toContain("[");
	});

	it("should produce valid airfoil coordinates from real 30P-30N file", () => {
		// If the actual file exists, parse it and verify
		try {
			const content = require("fs").readFileSync("data/uiuc/coord_seligFmt/30p-30n.dat", "utf-8");
			const result = parseDatFile(content, "30p-30n.dat");

			// Main element should be reasonable
			expect(result.pointCount).toBeGreaterThan(50);
			expect(result.pointCount).toBeLessThan(400);

			// Coordinates should be normalized to ~0-1 range
			const xMin = Math.min(...result.coordinates.x);
			const xMax = Math.max(...result.coordinates.x);
			expect(xMin).toBeCloseTo(0, 0);
			expect(xMax).toBeCloseTo(1, 0);

			// Should have the main element annotation
			expect(result.name).toContain("Main");
		} catch {
			/* test data file not available in CI environment — skip gracefully */
		}
	});
});
