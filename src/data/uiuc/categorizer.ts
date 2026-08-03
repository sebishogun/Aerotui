/**
 * Airfoil Auto-Categorizer
 * Automatically categorize airfoils based on name patterns and known series
 */

import type { AirfoilCategory } from "../sqlite/seed";

// =============================================================================
// Category Rules
// =============================================================================

interface CategoryRule {
	patterns: RegExp[];
	category: AirfoilCategory;
	designRe?: number;
}

/**
 * Rules for categorizing airfoils based on name patterns
 * Order matters - first match wins
 */
const CATEGORY_RULES: CategoryRule[] = [
	// Symmetric airfoils (NACA 00XX)
	{
		patterns: [/^NACA\s*00\d{2}/i, /^NACA\s*63-0\d{2}/i, /^NACA\s*64-0\d{2}/i],
		category: "symmetric",
	},

	// Wind turbine airfoils
	{
		patterns: [
			/^S8\d{2}/i, // NREL S8XX series
			/^DU[\s_-]*\d{2}/i, // Delft University (e.g. "DU 86-084-18")
			/^RISO/i,
			/^FFA-W/i,
			/wind\s*turbine/i,
			/^AH\s*\d+-W/i,
		],
		category: "wind-turbine",
		designRe: 2000000,
	},

	// High lift airfoils
	{
		patterns: [
			/^S1223/i,
			/^FX\s*63-137/i,
			/^E423/i,
			/^Selig.*high.*lift/i,
			/high\s*lift/i,
		],
		category: "high-lift",
		designRe: 200000,
	},

	// Glider/sailplane airfoils
	{
		patterns: [
			/^HQ/i, // Horstmann-Quast
			/^FX\s*[67]\d/i, // Wortmann FX 60/70 series
			/^SM\s*701/i,
			/^DAE\s*\d+/i,
			/glider/i,
			/sailplane/i,
			/^E\s*392/i,
			/^E\s*393/i,
			/^DU\s*86/i,
		],
		category: "glider",
		designRe: 500000,
	},

	// RC aircraft / low Reynolds
	{
		patterns: [
			/^SD\s*\d{4}/i, // Selig-Donovan
			/^S\d{4}/i, // Selig
			/^MH\s*\d+/i, // Martin Hepperle
			/^AG\s*\d+/i, // Mark Drela AG series
			/^RG\s*\d+/i,
			/^PT\s*\d+/i,
			/^PSU/i,
			/rc\s*aircraft/i,
			/model\s*aircraft/i,
		],
		category: "rc-aircraft",
		designRe: 100000,
	},

	// Low Reynolds number airfoils
	{
		patterns: [
			/^E\s*3[789]\d/i, // Eppler 37X, 38X, 39X
			/^E\s*4\d{2}/i, // Eppler 4XX
			/^SA\s*\d+/i, // SA series
			/low\s*re/i,
			/low\s*reynolds/i,
		],
		category: "low-reynolds",
		designRe: 200000,
	},

	// Laminar flow airfoils
	{
		patterns: [
			/^NACA\s*6[3-7]/i, // NACA 6-series
			/^NLF/i, // Natural Laminar Flow
			/laminar/i,
		],
		category: "laminar",
		designRe: 3000000,
	},

	// Propeller airfoils
	{
		patterns: [
			/^Clark\s*Y/i,
			/^RAF/i,
			/propeller/i,
			/^ARA-D/i,
		],
		category: "propeller",
		designRe: 500000,
	},

	// Transonic/supercritical
	{
		patterns: [
			/^SC\s*\d+/i, // Supercritical
			/^RAE\s*\d+/i,
			/supercritical/i,
			/transonic/i,
			/^ONERA/i,
		],
		category: "transonic",
		designRe: 6000000,
	},

	// Historic airfoils
	{
		patterns: [
			/^GOE/i, // Gottingen
			/^GOTTINGEN/i,
			/^RAF\s*\d+[a-z]?$/i,
			/^USA\s*\d+/i,
			/^BE\s*\d+/i,
			/historic/i,
		],
		category: "historic",
		designRe: 1000000,
	},

	// General aviation (cambered NACA 4/5 digit)
	{
		patterns: [
			/^NACA\s*[1-9]\d{3}$/i, // NACA 4-digit cambered
			/^NACA\s*\d{5}$/i, // NACA 5-digit
			/^NACA\s*23/i, // NACA 23XXX
			/^NACA\s*24/i, // NACA 24XXX
		],
		category: "general-aviation",
		designRe: 3000000,
	},

	// Eppler series (default low-Re category if not caught above)
	{
		patterns: [/^E\s*\d{3}/i, /^EPPLER/i],
		category: "low-reynolds",
		designRe: 300000,
	},

	// Wortmann FX (default glider if not caught above)
	{
		patterns: [/^FX/i, /^WORTMANN/i],
		category: "glider",
		designRe: 500000,
	},
];

// =============================================================================
// Known Series with Design Reynolds Numbers
// =============================================================================

interface SeriesInfo {
	pattern: RegExp;
	designRe: number;
	description?: string;
}

const KNOWN_SERIES: SeriesInfo[] = [
	{ pattern: /^NACA\s*00/i, designRe: 3000000 },
	{ pattern: /^NACA\s*[1-4]\d{3}/i, designRe: 3000000 },
	{ pattern: /^NACA\s*5\d{4}/i, designRe: 3000000 },
	{ pattern: /^NACA\s*6/i, designRe: 6000000 },
	{ pattern: /^E\s*1\d{2}/i, designRe: 500000 }, // Eppler 1XX
	{ pattern: /^E\s*2\d{2}/i, designRe: 400000 }, // Eppler 2XX
	{ pattern: /^E\s*3\d{2}/i, designRe: 300000 }, // Eppler 3XX
	{ pattern: /^E\s*4\d{2}/i, designRe: 200000 }, // Eppler 4XX
	{ pattern: /^E\s*5\d{2}/i, designRe: 150000 }, // Eppler 5XX
	{ pattern: /^E\s*6\d{2}/i, designRe: 100000 }, // Eppler 6XX
	{ pattern: /^SD\s*7037/i, designRe: 100000 },
	{ pattern: /^SD\s*7062/i, designRe: 150000 },
	{ pattern: /^SD\s*8020/i, designRe: 60000 },
	{ pattern: /^S1223/i, designRe: 200000 },
	{ pattern: /^S1210/i, designRe: 400000 },
	{ pattern: /^FX\s*63-137/i, designRe: 100000 },
	{ pattern: /^FX\s*60-126/i, designRe: 500000 },
	{ pattern: /^Clark\s*Y/i, designRe: 3000000 },
	{ pattern: /^HQ/i, designRe: 300000 },
	{ pattern: /^AG/i, designRe: 100000 },
	{ pattern: /^MH/i, designRe: 200000 },
	{ pattern: /^S8\d{2}/i, designRe: 2000000 },
];

// =============================================================================
// Categorization Functions
// =============================================================================

/**
 * Categorize an airfoil based on its name
 */
export function categorizeAirfoil(name: string): {
	category: AirfoilCategory;
	designRe: number | null;
} {
	const normalizedName = name.trim();

	// Try category rules first
	for (const rule of CATEGORY_RULES) {
		for (const pattern of rule.patterns) {
			if (pattern.test(normalizedName)) {
				// Try to find specific design Re
				let designRe = rule.designRe ?? null;
				
				for (const series of KNOWN_SERIES) {
					if (series.pattern.test(normalizedName)) {
						designRe = series.designRe;
						break;
					}
				}

				return { category: rule.category, designRe };
			}
		}
	}

	// Default to general aviation
	return { category: "general-aviation", designRe: null };
}

/**
 * Get design Reynolds number based on airfoil name
 */
export function estimateDesignRe(name: string): number | null {
	const normalizedName = name.trim();

	for (const series of KNOWN_SERIES) {
		if (series.pattern.test(normalizedName)) {
			return series.designRe;
		}
	}

	return null;
}

/**
 * Extract airfoil series/family from name
 */
export function extractSeries(name: string): string | null {
	const patterns: Array<{ pattern: RegExp; series: string }> = [
		{ pattern: /^(NACA\s*\d)/i, series: "NACA" },
		{ pattern: /^(E\s*\d)/i, series: "Eppler" },
		{ pattern: /^(FX)/i, series: "Wortmann" },
		{ pattern: /^(SD\s*\d)/i, series: "Selig-Donovan" },
		{ pattern: /^(S\d{4})/i, series: "Selig" },
		{ pattern: /^(HQ)/i, series: "Horstmann-Quast" },
		{ pattern: /^(AG)/i, series: "Drela AG" },
		{ pattern: /^(MH)/i, series: "Hepperle" },
		{ pattern: /^(GOE|GOTTINGEN)/i, series: "Gottingen" },
		{ pattern: /^(Clark)/i, series: "Clark" },
		{ pattern: /^(RAF)/i, series: "RAF" },
		{ pattern: /^(DU)/i, series: "Delft" },
	];

	for (const { pattern, series } of patterns) {
		if (pattern.test(name.trim())) {
			return series;
		}
	}

	return null;
}

/**
 * Suggest tags based on airfoil name
 */
export function suggestTags(name: string): string[] {
	const tags: string[] = [];
	const normalizedName = name.trim().toLowerCase();

	// Add series as tag
	const series = extractSeries(name);
	if (series) {
		tags.push(series.toLowerCase().replace(/\s+/g, "-"));
	}

	// Add category-related tags
	if (/laminar/i.test(normalizedName)) tags.push("laminar");
	if (/reflex/i.test(normalizedName)) tags.push("reflexed");
	if (/symmetric/i.test(normalizedName) || /^naca\s*00/i.test(normalizedName)) {
		tags.push("symmetric");
	}
	if (/high\s*lift/i.test(normalizedName)) tags.push("high-lift");
	if (/low\s*re/i.test(normalizedName)) tags.push("low-re");
	if (/thick/i.test(normalizedName)) tags.push("thick");
	if (/thin/i.test(normalizedName)) tags.push("thin");

	// Add application-related tags
	if (/glider|sailplane/i.test(normalizedName)) tags.push("glider");
	if (/wind\s*turbine/i.test(normalizedName)) tags.push("wind-turbine");
	if (/propeller/i.test(normalizedName)) tags.push("propeller");
	if (/uav|drone/i.test(normalizedName)) tags.push("uav");
	if (/helicopter|rotor/i.test(normalizedName)) tags.push("rotorcraft");

	return [...new Set(tags)]; // Remove duplicates
}
