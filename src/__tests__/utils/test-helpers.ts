/**
 * Test Helper Utilities
 *
 * Common utilities for testing AeroTUI components
 */

import type { Airfoil, AirfoilCoordinates, KulfanParameters, Polar, AeroResult } from "../../core/types";

// =============================================================================
// Mock Data Generators
// =============================================================================

/**
 * Generate mock airfoil coordinates for a NACA 4-digit airfoil shape
 */
export function generateMockCoordinates(numPoints = 101): AirfoilCoordinates {
	const x: number[] = [];
	const y: number[] = [];

	// Generate upper surface (trailing edge to leading edge)
	for (let i = numPoints - 1; i >= 0; i--) {
		const xi = 0.5 * (1 - Math.cos((Math.PI * i) / (numPoints - 1)));
		const t = 0.12; // 12% thickness
		const yt = 5 * t * (0.2969 * Math.sqrt(xi) - 0.126 * xi - 0.3516 * xi ** 2 + 0.2843 * xi ** 3 - 0.1015 * xi ** 4);
		x.push(xi);
		y.push(yt);
	}

	// Generate lower surface (leading edge to trailing edge, skip first point to avoid duplicate)
	for (let i = 1; i < numPoints; i++) {
		const xi = 0.5 * (1 - Math.cos((Math.PI * i) / (numPoints - 1)));
		const t = 0.12;
		const yt = 5 * t * (0.2969 * Math.sqrt(xi) - 0.126 * xi - 0.3516 * xi ** 2 + 0.2843 * xi ** 3 - 0.1015 * xi ** 4);
		x.push(xi);
		y.push(-yt);
	}

	return { x, y };
}

/**
 * Generate mock Kulfan (CST) parameters for a typical airfoil
 */
export function generateMockKulfan(): KulfanParameters {
	return {
		upper_weights: [0.15, 0.12, 0.10, 0.08, 0.06, 0.04, 0.02, 0.01],
		lower_weights: [0.15, 0.10, 0.08, 0.06, 0.04, 0.02, 0.01, 0.005],
		leading_edge_weight: 0.15,
		TE_thickness: 0.001,
	};
}

/**
 * Generate a complete mock airfoil
 */
export function generateMockAirfoil(name = "Test Airfoil", id?: string): Airfoil {
	return {
		id: id ?? `test-${Math.random().toString(36).substring(2, 8)}`,
		name,
		source: "custom",
		coordinates: generateMockCoordinates(),
		kulfan: generateMockKulfan(),
	};
}

/**
 * Generate a mock NACA 2412 airfoil
 */
export function generateNaca2412(): Airfoil {
	const airfoil = generateMockAirfoil("NACA 2412");
	airfoil.source = "naca";
	return airfoil;
}

/**
 * Generate a mock polar point
 */
export function generateMockAeroResult(alpha = 0): AeroResult {
	// Approximate values for a typical airfoil at Re = 1e6
	const alphaRad = (alpha * Math.PI) / 180;
	const CL_alpha = 0.11; // per degree
	const CL = CL_alpha * alpha + 0.2; // With some camber offset
	const CD_base = 0.008;
	const CD_induced = (CL * CL) / (Math.PI * 6 * 0.9); // AR~6, e~0.9
	const CD = CD_base + CD_induced;
	const CM = -0.05 - 0.01 * alpha;

	return {
		alpha,
		CL,
		CD,
		CM,
		Top_Xtr: 0.3 - alpha * 0.01,
		Bot_Xtr: 0.6 + alpha * 0.02,
		source: "neuralfoil" as const,
		converged: true,
		analysis_confidence: 0.95,
	};
}

/**
 * Generate a complete mock polar
 */
export function generateMockPolar(
	airfoil?: Airfoil,
	Re = 1000000,
	alphaRange = { start: -5, end: 15, step: 1 }
): Polar {
	const af = airfoil ?? generateMockAirfoil();
	const points: AeroResult[] = [];

	for (let alpha = alphaRange.start; alpha <= alphaRange.end; alpha += alphaRange.step) {
		points.push(generateMockAeroResult(alpha));
	}

	return {
		airfoil: af,
		Re,
		Mach: 0,
		Ncrit: 9,
		points,
		source: "neuralfoil" as const,
		timestamp: new Date(),
	};
}

// =============================================================================
// Validation Helpers
// =============================================================================

/**
 * Check if two arrays are approximately equal
 */
export function arraysApproxEqual(a: number[], b: number[], tolerance = 1e-6): boolean {
	if (a.length !== b.length) return false;
	return a.every((val, i) => Math.abs(val - b[i]) < tolerance);
}

/**
 * Check if two numbers are approximately equal
 */
export function approxEqual(a: number, b: number, tolerance = 1e-6): boolean {
	return Math.abs(a - b) < tolerance;
}

/**
 * Check if an airfoil has valid structure
 */
export function isValidAirfoil(airfoil: Airfoil): boolean {
	if (!airfoil.id || !airfoil.name) return false;
	if (!airfoil.coordinates || !airfoil.coordinates.x || !airfoil.coordinates.y) return false;
	if (airfoil.coordinates.x.length !== airfoil.coordinates.y.length) return false;
	if (airfoil.coordinates.x.length < 10) return false;
	return true;
}

/**
 * Check if a polar has valid structure
 */
export function isValidPolar(polar: Polar): boolean {
	if (!polar.airfoil || !isValidAirfoil(polar.airfoil)) return false;
	if (polar.Re <= 0) return false;
	if (!polar.points || polar.points.length === 0) return false;
	return polar.points.every(
		(p) =>
			typeof p.alpha === "number" &&
			typeof p.CL === "number" &&
			typeof p.CD === "number" &&
			typeof p.CM === "number"
	);
}

// =============================================================================
// Geometry Helpers
// =============================================================================

/**
 * Calculate the thickness at a given x position
 */
export function getThicknessAt(coords: AirfoilCoordinates, x: number): number {
	// Find upper and lower y values at given x
	let upperY = 0;
	let lowerY = 0;

	// Simple linear interpolation
	const n = coords.x.length;
	const midIdx = Math.floor(n / 2);

	// Upper surface (first half)
	for (let i = 1; i < midIdx; i++) {
		if ((coords.x[i - 1] <= x && coords.x[i] >= x) || (coords.x[i - 1] >= x && coords.x[i] <= x)) {
			const t = (x - coords.x[i - 1]) / (coords.x[i] - coords.x[i - 1]);
			upperY = coords.y[i - 1] + t * (coords.y[i] - coords.y[i - 1]);
			break;
		}
	}

	// Lower surface (second half)
	for (let i = midIdx + 1; i < n; i++) {
		if ((coords.x[i - 1] <= x && coords.x[i] >= x) || (coords.x[i - 1] >= x && coords.x[i] <= x)) {
			const t = (x - coords.x[i - 1]) / (coords.x[i] - coords.x[i - 1]);
			lowerY = coords.y[i - 1] + t * (coords.y[i] - coords.y[i - 1]);
			break;
		}
	}

	return upperY - lowerY;
}

/**
 * Calculate max thickness and its location
 */
export function getMaxThickness(coords: AirfoilCoordinates): { thickness: number; location: number } {
	let maxThickness = 0;
	let location = 0;

	for (let x = 0.1; x <= 0.9; x += 0.01) {
		const t = getThicknessAt(coords, x);
		if (t > maxThickness) {
			maxThickness = t;
			location = x;
		}
	}

	return { thickness: maxThickness, location };
}

// =============================================================================
// Test Fixtures
// =============================================================================

/**
 * Generate mock boundary layer data
 */
export function generateMockBLData(): {
	upper: Array<{
		s: number;
		x: number;
		y: number;
		Ue: number;
		deltaStar: number;
		theta: number;
		Cf: number;
		H: number;
	}>;
	lower: Array<{
		s: number;
		x: number;
		y: number;
		Ue: number;
		deltaStar: number;
		theta: number;
		Cf: number;
		H: number;
	}>;
	separation: {
		upperSeparation: number | null;
		lowerSeparation: number | null;
		stagnationPoint: number | null;
	};
} {
	const upper: Array<{
		s: number;
		x: number;
		y: number;
		Ue: number;
		deltaStar: number;
		theta: number;
		Cf: number;
		H: number;
	}> = [];
	const lower: Array<{
		s: number;
		x: number;
		y: number;
		Ue: number;
		deltaStar: number;
		theta: number;
		Cf: number;
		H: number;
	}> = [];

	// Generate upper surface BL data (laminar near LE, transitional, turbulent)
	for (let i = 0; i <= 20; i++) {
		const x = i / 20;
		const s = x * 1.02; // Arc length slightly larger than x
		// Shape factor: starts laminar (H~2.2), transitions around x=0.3, becomes turbulent (H~1.4)
		let H: number;
		if (x < 0.25) {
			H = 2.2 + 0.3 * x; // Laminar, increasing slightly
		} else if (x < 0.4) {
			H = 2.5 + (x - 0.25) * 2; // Transitional rise
		} else {
			H = 1.4 + 0.1 * Math.random(); // Turbulent, near 1.4
		}

		upper.push({
			s,
			x,
			y: 0.06 * (1 - x), // Rough y approximation
			Ue: 1.0 + 0.3 * (1 - x), // Velocity decreases toward TE
			deltaStar: 0.001 + 0.005 * x, // Displacement thickness grows
			theta: 0.0005 + 0.002 * x, // Momentum thickness grows
			Cf: 0.005 - 0.003 * x, // Skin friction decreases
			H,
		});
	}

	// Generate lower surface BL data
	for (let i = 0; i <= 20; i++) {
		const x = i / 20;
		const s = x * 1.01;
		const H = 2.0 + 0.2 * x; // Generally laminar on lower surface

		lower.push({
			s,
			x,
			y: -0.03 * (1 - x),
			Ue: 0.9 + 0.2 * (1 - x),
			deltaStar: 0.0008 + 0.003 * x,
			theta: 0.0004 + 0.001 * x,
			Cf: 0.004 - 0.002 * x,
			H,
		});
	}

	return {
		upper,
		lower,
		separation: {
			upperSeparation: null,
			lowerSeparation: null,
			stagnationPoint: 0.01,
		},
	};
}

/**
 * Generate mock Cp distribution
 */
export function generateMockCpDistribution(): {
	x: number[];
	cpUpper: number[];
	cpLower: number[];
	alpha: number;
	Re: number;
} {
	const x: number[] = [];
	const cpUpper: number[] = [];
	const cpLower: number[] = [];

	for (let i = 0; i <= 50; i++) {
		const xi = i / 50;
		x.push(xi);
		// Upper surface: suction peak near LE
		cpUpper.push(-1.5 * Math.exp(-10 * xi) + 0.2);
		// Lower surface: positive pressure
		cpLower.push(0.5 * Math.exp(-5 * xi) + 0.1);
	}

	return { x, cpUpper, cpLower, alpha: 5, Re: 1e6 };
}

/**
 * Generate mock target Cp distribution
 */
export function generateMockTargetCp(): {
	xUpper: number[];
	cpUpper: number[];
	xLower: number[];
	cpLower: number[];
	alpha: number;
} {
	const x: number[] = [];
	const cpUpper: number[] = [];
	const cpLower: number[] = [];

	for (let i = 0; i <= 50; i++) {
		const xi = i / 50;
		x.push(xi);
		cpUpper.push(-1.6 * Math.exp(-10 * xi) + 0.15);
		cpLower.push(0.4 * Math.exp(-5 * xi) + 0.05);
	}

	return { xUpper: x, cpUpper, xLower: x, cpLower, alpha: 5 };
}

export const TEST_FIXTURES = {
	NACA_0012: {
		name: "NACA 0012",
		description: "Symmetric 12% thick airfoil",
		expectedMaxThickness: 0.12,
		expectedMaxThicknessLocation: 0.3,
	},
	NACA_2412: {
		name: "NACA 2412",
		description: "2% camber, 4% max camber loc, 12% thick",
		expectedMaxThickness: 0.12,
		expectedMaxCamber: 0.02,
	},
	REYNOLDS_NUMBERS: [50000, 100000, 500000, 1000000, 3000000, 6000000],
	ALPHA_RANGE: { start: -5, end: 15, step: 1 },
} as const;
