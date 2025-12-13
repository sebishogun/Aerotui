/**
 * Embedded Airfoil Database
 *
 * Contains NACA airfoils and commonly used airfoils from various sources.
 * Coordinates are stored in Selig format (upper surface TE to LE, then lower surface LE to TE)
 */

import { generateNACA4 } from "../core/airfoil";
import type {
	Airfoil,
	AirfoilCoordinates,
	KulfanParameters,
} from "../core/types";

// =============================================================================
// Database Types
// =============================================================================

export interface AirfoilEntry {
	id: string;
	name: string;
	source:
		| "naca"
		| "uiuc"
		| "custom"
		| "eppler"
		| "selig"
		| "clarky"
		| "gottingen";
	category: AirfoilCategory;
	description?: string;
	designRe?: number;
	designCl?: number;
	coordinates?: AirfoilCoordinates;
	kulfan?: KulfanParameters;
	metadata?: {
		maxThickness?: number;
		maxThicknessLocation?: number;
		maxCamber?: number;
		maxCamberLocation?: number;
	};
}

export type AirfoilCategory =
	| "symmetric"
	| "general-aviation"
	| "high-lift"
	| "low-reynolds"
	| "laminar"
	| "glider"
	| "rc-aircraft"
	| "wind-turbine"
	| "propeller"
	| "transonic"
	| "supercritical"
	| "historic";

// =============================================================================
// NACA Airfoil Generation
// =============================================================================

function generateNACAFamily(): AirfoilEntry[] {
	const airfoils: AirfoilEntry[] = [];

	// Symmetric NACA 4-digit (00XX)
	for (const t of [6, 9, 12, 15, 18, 21, 24]) {
		const designation = `00${t.toString().padStart(2, "0")}`;
		const naca = generateNACA4(designation);
		airfoils.push({
			id: `naca-${designation}`,
			name: `NACA ${designation}`,
			source: "naca",
			category: "symmetric",
			description: `Symmetric NACA airfoil with ${t}% thickness`,
			coordinates: naca.coordinates,
			kulfan: naca.kulfan,
			metadata: naca.metadata,
		});
	}

	// Cambered NACA 4-digit
	const camberConfigs = [
		{ m: 1, p: 4, ts: [8, 10, 12] }, // 1% camber at 40%
		{ m: 2, p: 4, ts: [8, 10, 12, 15, 18, 21, 24] }, // 2% camber at 40%
		{ m: 4, p: 4, ts: [12, 15, 18, 21] }, // 4% camber at 40%
		{ m: 6, p: 4, ts: [9, 12, 15] }, // 6% camber at 40%
	];

	for (const config of camberConfigs) {
		for (const t of config.ts) {
			const designation = `${config.m}${config.p}${t.toString().padStart(2, "0")}`;
			const naca = generateNACA4(designation);
			airfoils.push({
				id: `naca-${designation}`,
				name: `NACA ${designation}`,
				source: "naca",
				category: config.m >= 4 ? "high-lift" : "general-aviation",
				description: `NACA 4-digit: ${config.m}% camber at ${config.p * 10}% chord, ${t}% thickness`,
				coordinates: naca.coordinates,
				kulfan: naca.kulfan,
				metadata: naca.metadata,
			});
		}
	}

	return airfoils;
}

// =============================================================================
// Famous/Classic Airfoils
// =============================================================================

// Clark Y - Famous GA airfoil
const CLARK_Y_COORDS: AirfoilCoordinates = {
	x: [
		1.0, 0.95, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075,
		0.05, 0.025, 0.0125, 0.0, 0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25,
		0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1.0,
	],
	y: [
		0.0013, 0.0114, 0.0208, 0.0375, 0.0518, 0.0636, 0.0724, 0.078, 0.0788,
		0.0767, 0.0726, 0.0661, 0.0563, 0.0496, 0.0413, 0.0299, 0.0215, 0.0,
		-0.0165, -0.0227, -0.0301, -0.0346, -0.0375, -0.041, -0.0423, -0.0422,
		-0.0412, -0.038, -0.0334, -0.0276, -0.0214, -0.015, -0.0082, -0.0048,
		-0.0013,
	],
};

// E387 - Popular low Reynolds number airfoil
const E387_COORDS: AirfoilCoordinates = {
	x: [
		1.0, 0.99, 0.98, 0.97, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55,
		0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075, 0.05, 0.025, 0.0125,
		0.0, 0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45,
		0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.97, 0.98, 0.99,
		1.0,
	],
	y: [
		0.0, 0.002, 0.0039, 0.0057, 0.0091, 0.0171, 0.0243, 0.0307, 0.0364, 0.0414,
		0.0457, 0.0494, 0.0525, 0.0548, 0.0563, 0.057, 0.0567, 0.0555, 0.053,
		0.0492, 0.0439, 0.0366, 0.032, 0.0264, 0.019, 0.0136, 0.0, -0.0107, -0.0145,
		-0.0193, -0.0225, -0.0249, -0.0282, -0.0303, -0.0315, -0.032, -0.0319,
		-0.0313, -0.0303, -0.0289, -0.0272, -0.0252, -0.0229, -0.0204, -0.0177,
		-0.0148, -0.0117, -0.0084, -0.0048, -0.0032, -0.0023, -0.0012, 0.0,
	],
};

// SD7037 - Excellent low Re airfoil for RC
const SD7037_COORDS: AirfoilCoordinates = {
	x: [
		1.0, 0.99, 0.98, 0.97, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55,
		0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075, 0.05, 0.025, 0.0125,
		0.0, 0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45,
		0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.97, 0.98, 0.99,
		1.0,
	],
	y: [
		0.0, 0.0024, 0.0046, 0.0067, 0.0106, 0.0192, 0.0269, 0.0338, 0.0399, 0.0451,
		0.0495, 0.053, 0.0557, 0.0575, 0.0584, 0.0583, 0.0573, 0.0552, 0.052,
		0.0476, 0.0417, 0.034, 0.0293, 0.0237, 0.0167, 0.0118, 0.0, -0.0095,
		-0.0131, -0.0177, -0.0207, -0.023, -0.0262, -0.0283, -0.0296, -0.0302,
		-0.0303, -0.0299, -0.0291, -0.028, -0.0266, -0.0249, -0.0229, -0.0207,
		-0.0182, -0.0154, -0.0124, -0.0091, -0.0054, -0.0036, -0.0027, -0.0014, 0.0,
	],
};

// S1223 - High lift low Re airfoil
const S1223_COORDS: AirfoilCoordinates = {
	x: [
		1.0, 0.99, 0.98, 0.97, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55,
		0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075, 0.05, 0.025, 0.0125,
		0.0, 0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45,
		0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.97, 0.98, 0.99,
		1.0,
	],
	y: [
		-0.012, -0.0055, 0.0005, 0.006, 0.0158, 0.0358, 0.0527, 0.0671, 0.0792,
		0.0891, 0.097, 0.1028, 0.1066, 0.1084, 0.108, 0.1055, 0.1008, 0.0939,
		0.0847, 0.0734, 0.06, 0.0446, 0.0364, 0.0277, 0.0183, 0.0128, 0.0, -0.0092,
		-0.012, -0.0153, -0.0171, -0.0183, -0.0195, -0.0199, -0.0198, -0.0193,
		-0.0186, -0.0177, -0.0167, -0.0156, -0.0145, -0.0134, -0.0123, -0.0113,
		-0.0103, -0.0093, -0.0084, -0.0075, -0.0068, -0.0072, -0.008, -0.0095,
		-0.012,
	],
};

// Göttingen 535 - Historic glider airfoil
const GOE535_COORDS: AirfoilCoordinates = {
	x: [
		1.0, 0.95, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075,
		0.05, 0.025, 0.0125, 0.0, 0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25,
		0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1.0,
	],
	y: [
		0.0, 0.0116, 0.0214, 0.0372, 0.049, 0.0572, 0.0617, 0.0625, 0.0594, 0.0559,
		0.0511, 0.0447, 0.0367, 0.0319, 0.026, 0.0184, 0.0131, 0.0, -0.0089,
		-0.0119, -0.0155, -0.0176, -0.019, -0.0206, -0.0212, -0.0213, -0.0209,
		-0.0194, -0.0173, -0.0148, -0.0121, -0.0092, -0.0059, -0.0039, 0.0,
	],
};

const CLASSIC_AIRFOILS: AirfoilEntry[] = [
	{
		id: "clark-y",
		name: "Clark Y",
		source: "clarky",
		category: "general-aviation",
		description:
			"Classic general aviation airfoil, excellent stall characteristics",
		designRe: 3000000,
		coordinates: CLARK_Y_COORDS,
		metadata: {
			maxThickness: 0.117,
			maxThicknessLocation: 0.3,
			maxCamber: 0.034,
			maxCamberLocation: 0.42,
		},
	},
	{
		id: "e387",
		name: "Eppler 387",
		source: "eppler",
		category: "low-reynolds",
		description: "Popular low Reynolds number airfoil, good for model aircraft",
		designRe: 200000,
		coordinates: E387_COORDS,
		metadata: {
			maxThickness: 0.091,
			maxThicknessLocation: 0.3,
			maxCamber: 0.037,
			maxCamberLocation: 0.4,
		},
	},
	{
		id: "sd7037",
		name: "Selig-Donovan SD7037",
		source: "selig",
		category: "rc-aircraft",
		description: "Excellent low Re airfoil for RC sailplanes and slow flyers",
		designRe: 100000,
		coordinates: SD7037_COORDS,
		metadata: {
			maxThickness: 0.093,
			maxThicknessLocation: 0.3,
			maxCamber: 0.031,
			maxCamberLocation: 0.35,
		},
	},
	{
		id: "s1223",
		name: "Selig S1223",
		source: "selig",
		category: "high-lift",
		description: "Ultra high-lift low Reynolds number airfoil",
		designRe: 200000,
		designCl: 2.2,
		coordinates: S1223_COORDS,
		metadata: {
			maxThickness: 0.121,
			maxThicknessLocation: 0.2,
			maxCamber: 0.087,
			maxCamberLocation: 0.2,
		},
	},
	{
		id: "goe535",
		name: "Göttingen 535",
		source: "gottingen",
		category: "historic",
		description: "Historic glider airfoil from Göttingen series",
		designRe: 1000000,
		coordinates: GOE535_COORDS,
		metadata: {
			maxThickness: 0.125,
			maxThicknessLocation: 0.3,
			maxCamber: 0.042,
			maxCamberLocation: 0.35,
		},
	},
];

// =============================================================================
// Wind Turbine / Propeller Airfoils
// =============================================================================

// NREL S809 - Wind turbine airfoil
const S809_COORDS: AirfoilCoordinates = {
	x: [
		1.0, 0.9966, 0.99, 0.98, 0.97, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6,
		0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075, 0.05, 0.025,
		0.0125, 0.0, 0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35,
		0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.97,
		0.98, 0.99, 0.9966, 1.0,
	],
	y: [
		0.0, 0.0008, 0.0029, 0.0054, 0.0078, 0.0124, 0.0231, 0.0328, 0.0415, 0.0492,
		0.0559, 0.0616, 0.0662, 0.0699, 0.0725, 0.0742, 0.0749, 0.0745, 0.073,
		0.0702, 0.0661, 0.0601, 0.0517, 0.0461, 0.039, 0.0291, 0.0212, 0.0, -0.0174,
		-0.0233, -0.0308, -0.0356, -0.0392, -0.0441, -0.0472, -0.0491, -0.0501,
		-0.0503, -0.05, -0.0492, -0.0481, -0.0467, -0.045, -0.043, -0.0408, -0.0382,
		-0.0352, -0.0319, -0.0279, -0.0222, -0.0179, -0.0153, -0.0122, -0.0085, 0.0,
	],
};

const WIND_TURBINE_AIRFOILS: AirfoilEntry[] = [
	{
		id: "s809",
		name: "NREL S809",
		source: "selig",
		category: "wind-turbine",
		description:
			"NREL thick wind turbine airfoil designed for inboard blade sections",
		designRe: 2000000,
		coordinates: S809_COORDS,
		metadata: {
			maxThickness: 0.21,
			maxThicknessLocation: 0.39,
			maxCamber: 0.01,
			maxCamberLocation: 0.7,
		},
	},
];

// =============================================================================
// Glider Airfoils
// =============================================================================

// HQ 3.0/12 - Popular glider airfoil
const HQ_3_12_COORDS: AirfoilCoordinates = {
	x: [
		1.0, 0.99, 0.98, 0.97, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55,
		0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.075, 0.05, 0.025, 0.0125,
		0.0, 0.0125, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45,
		0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.97, 0.98, 0.99,
		1.0,
	],
	y: [
		0.0, 0.0022, 0.0043, 0.0063, 0.01, 0.0185, 0.0261, 0.033, 0.0391, 0.0444,
		0.0489, 0.0526, 0.0554, 0.0573, 0.0583, 0.0584, 0.0575, 0.0557, 0.0528,
		0.0487, 0.0433, 0.0361, 0.0316, 0.0261, 0.0188, 0.0135, 0.0, -0.0106,
		-0.0144, -0.0192, -0.0223, -0.0246, -0.0278, -0.0298, -0.031, -0.0316,
		-0.0316, -0.0312, -0.0305, -0.0294, -0.0281, -0.0265, -0.0247, -0.0227,
		-0.0204, -0.0179, -0.0151, -0.0119, -0.0077, -0.0053, -0.0039, -0.0021, 0.0,
	],
};

const GLIDER_AIRFOILS: AirfoilEntry[] = [
	{
		id: "hq-3-12",
		name: "HQ 3.0/12",
		source: "custom",
		category: "glider",
		description:
			"Modern F3J glider airfoil, excellent L/D at low Reynolds numbers",
		designRe: 300000,
		coordinates: HQ_3_12_COORDS,
		metadata: {
			maxThickness: 0.12,
			maxThicknessLocation: 0.32,
			maxCamber: 0.03,
			maxCamberLocation: 0.35,
		},
	},
];

// =============================================================================
// Database Assembly
// =============================================================================

let _cachedDatabase: AirfoilEntry[] | null = null;

/**
 * Get the complete airfoil database
 * Results are cached for performance
 */
export function getAirfoilDatabase(): AirfoilEntry[] {
	if (_cachedDatabase) {
		return _cachedDatabase;
	}

	_cachedDatabase = [
		...generateNACAFamily(),
		...CLASSIC_AIRFOILS,
		...WIND_TURBINE_AIRFOILS,
		...GLIDER_AIRFOILS,
	];

	return _cachedDatabase;
}

/**
 * Search airfoils by query
 */
export function searchAirfoils(query: string): AirfoilEntry[] {
	const db = getAirfoilDatabase();
	const lowerQuery = query.toLowerCase();

	return db.filter(
		(airfoil) =>
			airfoil.name.toLowerCase().includes(lowerQuery) ||
			airfoil.id.toLowerCase().includes(lowerQuery) ||
			airfoil.source.toLowerCase().includes(lowerQuery) ||
			airfoil.category.toLowerCase().includes(lowerQuery) ||
			(airfoil.description?.toLowerCase().includes(lowerQuery) ?? false),
	);
}

/**
 * Get airfoils by category
 */
export function getAirfoilsByCategory(
	category: AirfoilCategory,
): AirfoilEntry[] {
	return getAirfoilDatabase().filter((a) => a.category === category);
}

/**
 * Get airfoil by ID
 */
export function getAirfoilById(id: string): AirfoilEntry | undefined {
	return getAirfoilDatabase().find((a) => a.id === id);
}

/**
 * Convert database entry to Airfoil type
 */
export function toAirfoil(entry: AirfoilEntry): Airfoil {
	return {
		id: entry.id,
		name: entry.name,
		source: entry.source,
		coordinates: entry.coordinates,
		kulfan: entry.kulfan,
		metadata: entry.metadata,
	};
}

/**
 * Get all categories with counts
 */
export function getCategoryCounts(): Record<AirfoilCategory, number> {
	const db = getAirfoilDatabase();
	const counts: Record<string, number> = {};

	for (const airfoil of db) {
		counts[airfoil.category] = (counts[airfoil.category] || 0) + 1;
	}

	return counts as Record<AirfoilCategory, number>;
}

// Category display names
export const CATEGORY_NAMES: Record<AirfoilCategory, string> = {
	symmetric: "Symmetric",
	"general-aviation": "General Aviation",
	"high-lift": "High Lift",
	"low-reynolds": "Low Reynolds",
	laminar: "Laminar Flow",
	glider: "Glider / Sailplane",
	"rc-aircraft": "RC Aircraft",
	"wind-turbine": "Wind Turbine",
	propeller: "Propeller",
	transonic: "Transonic",
	supercritical: "Supercritical",
	historic: "Historic",
};
