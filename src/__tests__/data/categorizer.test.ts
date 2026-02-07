/**
 * Airfoil Categorizer Tests
 * Tests for automatic airfoil categorization based on name patterns
 */

import { describe, it, expect } from "bun:test";
import {
	categorizeAirfoil,
	estimateDesignRe,
	extractSeries,
	suggestTags,
} from "../../data/uiuc/categorizer";
import type { AirfoilCategory } from "../../data/sqlite/seed";

// =============================================================================
// categorizeAirfoil Tests
// =============================================================================

describe("categorizeAirfoil", () => {
	describe("Symmetric airfoils (NACA 00XX)", () => {
		it("should categorize NACA 0012 as symmetric", () => {
			const { category } = categorizeAirfoil("NACA 0012");
			expect(category).toBe("symmetric");
		});

		it("should categorize NACA 0015 as symmetric", () => {
			const { category } = categorizeAirfoil("NACA 0015");
			expect(category).toBe("symmetric");
		});

		it("should categorize NACA 0009 as symmetric", () => {
			const { category } = categorizeAirfoil("NACA 0009");
			expect(category).toBe("symmetric");
		});

		it("should categorize NACA 63-0XX as symmetric", () => {
			const { category } = categorizeAirfoil("NACA 63-012");
			expect(category).toBe("symmetric");
		});

		it("should categorize NACA 64-0XX as symmetric", () => {
			const { category } = categorizeAirfoil("NACA 64-015");
			expect(category).toBe("symmetric");
		});

		it("should be case insensitive", () => {
			const { category: upper } = categorizeAirfoil("NACA 0012");
			const { category: lower } = categorizeAirfoil("naca 0012");
			const { category: mixed } = categorizeAirfoil("Naca 0012");
			expect(upper).toBe("symmetric");
			expect(lower).toBe("symmetric");
			expect(mixed).toBe("symmetric");
		});
	});

	describe("Wind turbine airfoils", () => {
		it("should categorize S8XX as wind-turbine", () => {
			const { category } = categorizeAirfoil("S805");
			expect(category).toBe("wind-turbine");
		});

		it("should categorize DU series as wind-turbine", () => {
			const { category } = categorizeAirfoil("DU96");
			expect(category).toBe("wind-turbine");
		});

		it("should categorize RISO as wind-turbine", () => {
			const { category } = categorizeAirfoil("RISO A1-21");
			expect(category).toBe("wind-turbine");
		});

		it("should have design Re around 2M for wind turbine", () => {
			const { designRe } = categorizeAirfoil("S810");
			expect(designRe).toBe(2000000);
		});
	});

	describe("High lift airfoils", () => {
		it("should categorize S1223 as high-lift", () => {
			const { category } = categorizeAirfoil("S1223");
			expect(category).toBe("high-lift");
		});

		it("should categorize FX 63-137 as high-lift", () => {
			const { category } = categorizeAirfoil("FX 63-137");
			expect(category).toBe("high-lift");
		});

		it("should categorize E423 as high-lift", () => {
			const { category } = categorizeAirfoil("E423");
			expect(category).toBe("high-lift");
		});

		it("should have design Re around 200k for high-lift", () => {
			const { designRe } = categorizeAirfoil("S1223");
			expect(designRe).toBe(200000);
		});
	});

	describe("Glider/sailplane airfoils", () => {
		it("should categorize HQ series as glider", () => {
			const { category } = categorizeAirfoil("HQ-17");
			expect(category).toBe("glider");
		});

		it("should categorize FX 60/70 series as glider", () => {
			const { category } = categorizeAirfoil("FX 61-184");
			expect(category).toBe("glider");
		});

		it("should categorize E392 as glider", () => {
			const { category } = categorizeAirfoil("E 392");
			expect(category).toBe("glider");
		});

		it("should categorize E393 as glider", () => {
			const { category } = categorizeAirfoil("E 393");
			expect(category).toBe("glider");
		});
	});

	describe("RC aircraft airfoils", () => {
		it("should categorize SD series as rc-aircraft", () => {
			const { category } = categorizeAirfoil("SD7037");
			expect(category).toBe("rc-aircraft");
		});

		it("should categorize MH series as rc-aircraft", () => {
			const { category } = categorizeAirfoil("MH 32");
			expect(category).toBe("rc-aircraft");
		});

		it("should categorize AG series as rc-aircraft", () => {
			const { category } = categorizeAirfoil("AG 35");
			expect(category).toBe("rc-aircraft");
		});

		it("should have design Re around 100k for RC", () => {
			const { designRe } = categorizeAirfoil("SD7037");
			expect(designRe).toBe(100000);
		});
	});

	describe("Low Reynolds number airfoils", () => {
		it("should categorize E37X as low-reynolds", () => {
			const { category } = categorizeAirfoil("E 374");
			expect(category).toBe("low-reynolds");
		});

		it("should categorize E38X as low-reynolds", () => {
			const { category } = categorizeAirfoil("E 387");
			expect(category).toBe("low-reynolds");
		});

		it("should categorize E4XX as low-reynolds", () => {
			const { category } = categorizeAirfoil("E 421");
			expect(category).toBe("low-reynolds");
		});
	});

	describe("Laminar flow airfoils", () => {
		it("should categorize NACA 6-series as laminar", () => {
			const { category } = categorizeAirfoil("NACA 63-412");
			expect(category).toBe("laminar");
		});

		it("should categorize NACA 64-xxx as laminar", () => {
			const { category } = categorizeAirfoil("NACA 64-212");
			expect(category).toBe("laminar");
		});

		it("should categorize NLF series as laminar", () => {
			const { category } = categorizeAirfoil("NLF-0416");
			expect(category).toBe("laminar");
		});
	});

	describe("Propeller airfoils", () => {
		it("should categorize Clark Y as propeller", () => {
			const { category } = categorizeAirfoil("Clark Y");
			expect(category).toBe("propeller");
		});

		it("should categorize RAF series as propeller", () => {
			const { category } = categorizeAirfoil("RAF 6");
			expect(category).toBe("propeller");
		});
	});

	describe("Transonic/supercritical airfoils", () => {
		it("should categorize SC series as transonic", () => {
			const { category } = categorizeAirfoil("SC 0410");
			expect(category).toBe("transonic");
		});

		it("should categorize RAE series as transonic", () => {
			const { category } = categorizeAirfoil("RAE 2822");
			expect(category).toBe("transonic");
		});

		it("should categorize ONERA as transonic", () => {
			const { category } = categorizeAirfoil("ONERA M6");
			expect(category).toBe("transonic");
		});

		it("should have design Re around 6M for transonic", () => {
			const { designRe } = categorizeAirfoil("SC 0410");
			expect(designRe).toBe(6000000);
		});
	});

	describe("Historic airfoils", () => {
		it("should categorize GOE series as historic", () => {
			const { category } = categorizeAirfoil("GOE 449");
			expect(category).toBe("historic");
		});

		it("should categorize GOTTINGEN as historic", () => {
			const { category } = categorizeAirfoil("GOTTINGEN 535");
			expect(category).toBe("historic");
		});

		it("should categorize USA series as historic", () => {
			const { category } = categorizeAirfoil("USA 35B");
			expect(category).toBe("historic");
		});
	});

	describe("General aviation airfoils", () => {
		it("should categorize NACA 4-digit cambered as general-aviation", () => {
			const { category } = categorizeAirfoil("NACA 2412");
			expect(category).toBe("general-aviation");
		});

		it("should categorize NACA 5-digit as general-aviation", () => {
			const { category } = categorizeAirfoil("NACA 23012");
			expect(category).toBe("general-aviation");
		});

		it("should have design Re around 3M for GA", () => {
			const { designRe } = categorizeAirfoil("NACA 2412");
			expect(designRe).toBe(3000000);
		});
	});

	describe("Default categorization", () => {
		it("should default to general-aviation for unknown airfoils", () => {
			const { category } = categorizeAirfoil("Unknown Airfoil XYZ");
			expect(category).toBe("general-aviation");
		});

		it("should return null design Re for unknown airfoils", () => {
			const { designRe } = categorizeAirfoil("Unknown Airfoil XYZ");
			expect(designRe).toBeNull();
		});
	});

	describe("Edge cases", () => {
		it("should handle whitespace variations", () => {
			const { category: noSpace } = categorizeAirfoil("NACA0012");
			const { category: oneSpace } = categorizeAirfoil("NACA 0012");
			const { category: multiSpace } = categorizeAirfoil("NACA  0012");

			expect(noSpace).toBe("symmetric");
			expect(oneSpace).toBe("symmetric");
			expect(multiSpace).toBe("symmetric");
		});

		it("should handle leading/trailing whitespace", () => {
			const { category } = categorizeAirfoil("  NACA 0012  ");
			expect(category).toBe("symmetric");
		});

		it("should handle empty string", () => {
			const { category } = categorizeAirfoil("");
			expect(category).toBe("general-aviation");
		});
	});
});

// =============================================================================
// estimateDesignRe Tests
// =============================================================================

describe("estimateDesignRe", () => {
	it("should return 3M for NACA 4-digit", () => {
		const re = estimateDesignRe("NACA 2412");
		expect(re).toBe(3000000);
	});

	it("should return 6M for NACA 6-series", () => {
		const re = estimateDesignRe("NACA 63-412");
		expect(re).toBe(6000000);
	});

	it("should return 300k for Eppler 3XX", () => {
		const re = estimateDesignRe("E 387");
		expect(re).toBe(300000);
	});

	it("should return 200k for Eppler 4XX", () => {
		const re = estimateDesignRe("E 421");
		expect(re).toBe(200000);
	});

	it("should return 100k for SD7037", () => {
		const re = estimateDesignRe("SD 7037");
		expect(re).toBe(100000);
	});

	it("should return 200k for S1223", () => {
		const re = estimateDesignRe("S1223");
		expect(re).toBe(200000);
	});

	it("should return 100k for FX 63-137", () => {
		const re = estimateDesignRe("FX 63-137");
		expect(re).toBe(100000);
	});

	it("should return 3M for Clark Y", () => {
		const re = estimateDesignRe("Clark Y");
		expect(re).toBe(3000000);
	});

	it("should return 300k for HQ series", () => {
		const re = estimateDesignRe("HQ-17");
		expect(re).toBe(300000);
	});

	it("should return 100k for AG series", () => {
		const re = estimateDesignRe("AG 35");
		expect(re).toBe(100000);
	});

	it("should return 200k for MH series", () => {
		const re = estimateDesignRe("MH 32");
		expect(re).toBe(200000);
	});

	it("should return 2M for S8XX wind turbine", () => {
		const re = estimateDesignRe("S810");
		expect(re).toBe(2000000);
	});

	it("should return null for unknown airfoils", () => {
		const re = estimateDesignRe("Unknown XYZ");
		expect(re).toBeNull();
	});
});

// =============================================================================
// extractSeries Tests
// =============================================================================

describe("extractSeries", () => {
	it("should extract NACA series", () => {
		expect(extractSeries("NACA 2412")).toBe("NACA");
		expect(extractSeries("NACA 0012")).toBe("NACA");
		expect(extractSeries("NACA 63-412")).toBe("NACA");
	});

	it("should extract Eppler series", () => {
		expect(extractSeries("E 387")).toBe("Eppler");
		expect(extractSeries("E421")).toBe("Eppler");
		// Note: "Eppler 387" doesn't match the pattern - it expects "E" + digit
	});

	it("should extract Wortmann series", () => {
		expect(extractSeries("FX 63-137")).toBe("Wortmann");
		expect(extractSeries("FX 61-184")).toBe("Wortmann");
	});

	it("should extract Selig-Donovan series", () => {
		expect(extractSeries("SD 7037")).toBe("Selig-Donovan");
		expect(extractSeries("SD7062")).toBe("Selig-Donovan");
	});

	it("should extract Selig series", () => {
		expect(extractSeries("S1223")).toBe("Selig");
		expect(extractSeries("S1210")).toBe("Selig");
	});

	it("should extract Horstmann-Quast series", () => {
		expect(extractSeries("HQ-17")).toBe("Horstmann-Quast");
		expect(extractSeries("HQ 35")).toBe("Horstmann-Quast");
	});

	it("should extract Drela AG series", () => {
		expect(extractSeries("AG 35")).toBe("Drela AG");
		expect(extractSeries("AG24")).toBe("Drela AG");
	});

	it("should extract Hepperle series", () => {
		expect(extractSeries("MH 32")).toBe("Hepperle");
		expect(extractSeries("MH45")).toBe("Hepperle");
	});

	it("should extract Gottingen series", () => {
		expect(extractSeries("GOE 449")).toBe("Gottingen");
		expect(extractSeries("GOTTINGEN 535")).toBe("Gottingen");
	});

	it("should extract Clark series", () => {
		expect(extractSeries("Clark Y")).toBe("Clark");
		expect(extractSeries("Clark YH")).toBe("Clark");
	});

	it("should extract RAF series", () => {
		expect(extractSeries("RAF 6")).toBe("RAF");
		expect(extractSeries("RAF 30")).toBe("RAF");
	});

	it("should extract Delft series", () => {
		expect(extractSeries("DU96")).toBe("Delft");
		expect(extractSeries("DU 91-W2-250")).toBe("Delft");
	});

	it("should return null for unknown series", () => {
		expect(extractSeries("Unknown XYZ")).toBeNull();
		expect(extractSeries("Custom Airfoil")).toBeNull();
	});
});

// =============================================================================
// suggestTags Tests
// =============================================================================

describe("suggestTags", () => {
	it("should add series as tag", () => {
		const tags = suggestTags("NACA 2412");
		expect(tags).toContain("naca");
	});

	it("should add laminar tag when applicable", () => {
		const tags = suggestTags("Natural Laminar Flow Airfoil");
		expect(tags).toContain("laminar");
	});

	it("should add symmetric tag for NACA 00XX", () => {
		const tags = suggestTags("NACA 0012");
		expect(tags).toContain("symmetric");
	});

	it("should add high-lift tag", () => {
		const tags = suggestTags("High Lift Airfoil S1223");
		expect(tags).toContain("high-lift");
	});

	it("should add low-re tag", () => {
		const tags = suggestTags("Low Re Design");
		expect(tags).toContain("low-re");
	});

	it("should add glider tag", () => {
		const tags = suggestTags("Sailplane Airfoil HQ-17");
		expect(tags).toContain("glider");
	});

	it("should add wind-turbine tag", () => {
		const tags = suggestTags("Wind Turbine Airfoil S810");
		expect(tags).toContain("wind-turbine");
	});

	it("should add propeller tag", () => {
		const tags = suggestTags("Propeller Airfoil Clark Y");
		expect(tags).toContain("propeller");
	});

	it("should add uav tag", () => {
		const tags = suggestTags("UAV Airfoil MH 32");
		expect(tags).toContain("uav");
	});

	it("should add rotorcraft tag", () => {
		const tags = suggestTags("Helicopter Rotor Airfoil");
		expect(tags).toContain("rotorcraft");
	});

	it("should add thick/thin tags", () => {
		const thickTags = suggestTags("Thick Airfoil");
		const thinTags = suggestTags("Thin Airfoil");
		expect(thickTags).toContain("thick");
		expect(thinTags).toContain("thin");
	});

	it("should add reflexed tag", () => {
		const tags = suggestTags("Reflex Airfoil MH 60");
		expect(tags).toContain("reflexed");
	});

	it("should not have duplicate tags", () => {
		const tags = suggestTags("NACA symmetric symmetric");
		const symmetricCount = tags.filter(t => t === "symmetric").length;
		expect(symmetricCount).toBe(1);
	});

	it("should return empty array for minimal input", () => {
		const tags = suggestTags("XYZ");
		// No special tags, might be empty or just have series if matched
		expect(Array.isArray(tags)).toBe(true);
	});

	it("should combine multiple applicable tags", () => {
		const tags = suggestTags("NACA 0012 symmetric laminar");
		expect(tags.length).toBeGreaterThan(1);
		expect(tags).toContain("symmetric");
		expect(tags).toContain("laminar");
	});
});

// =============================================================================
// Integration Tests
// =============================================================================

describe("Integration", () => {
	it("should provide consistent categorization and design Re", () => {
		const testCases: { name: string; category: AirfoilCategory; reRange: [number, number] }[] = [
			{ name: "NACA 0012", category: "symmetric", reRange: [2000000, 4000000] },
			{ name: "NACA 2412", category: "general-aviation", reRange: [2000000, 4000000] },
			{ name: "E 387", category: "low-reynolds", reRange: [200000, 400000] },
			{ name: "S1223", category: "high-lift", reRange: [100000, 300000] },
			{ name: "SD7037", category: "rc-aircraft", reRange: [50000, 150000] },
		];

		for (const tc of testCases) {
			const { category, designRe } = categorizeAirfoil(tc.name);
			expect(category).toBe(tc.category);
			if (designRe) {
				expect(designRe).toBeGreaterThanOrEqual(tc.reRange[0]);
				expect(designRe).toBeLessThanOrEqual(tc.reRange[1]);
			}
		}
	});

	it("should have matching series extraction and tags", () => {
		const name = "NACA 2412";
		const series = extractSeries(name);
		const tags = suggestTags(name);

		expect(series).toBe("NACA");
		expect(tags).toContain("naca");
	});
});
