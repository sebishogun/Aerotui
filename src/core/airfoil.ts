/**
 * Airfoil geometry operations
 * - CST/Kulfan parameterization
 * - NACA generation
 * - Coordinate manipulation
 */

import {
	getAirfoilById,
	searchAirfoils,
	toAirfoil,
} from "../data/airfoil-database";
import { getClassicAirfoils, type SeedAirfoil } from "../data/sqlite/seed";
import { parseDatFile } from "../data/uiuc/parser";
import { repanel as repanelCoordinates } from "./geometry";
import type { Airfoil, AirfoilCoordinates, KulfanParameters } from "./types";

// =============================================================================
// Bernstein Polynomials (for CST parameterization)
// =============================================================================

/**
 * Compute binomial coefficient (n choose k)
 */
function binomial(n: number, k: number): number {
	if (k < 0 || k > n) return 0;
	if (k === 0 || k === n) return 1;

	let result = 1;
	for (let i = 0; i < k; i++) {
		result = (result * (n - i)) / (i + 1);
	}
	return result;
}

/**
 * Compute Bernstein polynomial basis function
 * B_{i,n}(x) = C(n,i) * x^i * (1-x)^(n-i)
 */
function bernstein(i: number, n: number, x: number): number {
	return binomial(n, i) * Math.pow(x, i) * Math.pow(1 - x, n - i);
}

// =============================================================================
// CST/Kulfan Methods
// =============================================================================

/**
 * Class function for airfoils: C(x) = x^0.5 * (1-x)^1.0
 */
function classFunction(x: number): number {
	return Math.sqrt(x) * (1 - x);
}

/**
 * Compute shape function S(x) from Kulfan weights
 */
function shapeFunction(x: number, weights: number[]): number {
	const n = weights.length - 1;
	let sum = 0;
	for (let i = 0; i <= n; i++) {
		sum += weights[i] * bernstein(i, n, x);
	}
	return sum;
}

/**
 * Compute y-coordinate from CST parameters
 * y(x) = C(x) * S(x) + x * TE_thickness
 */
function cstY(x: number, weights: number[], teThickness: number): number {
	return classFunction(x) * shapeFunction(x, weights) + x * teThickness;
}

/**
 * Generate airfoil coordinates from Kulfan parameters
 */
export function kulfanToCoordinates(
	params: KulfanParameters,
	nPoints = 100,
): AirfoilCoordinates {
	const x: number[] = [];
	const y: number[] = [];

	// Cosine spacing for better resolution at LE/TE
	const cosineX = (i: number, n: number): number => {
		return 0.5 * (1 - Math.cos((Math.PI * i) / n));
	};

	// Upper surface (TE to LE)
	for (let i = nPoints; i >= 0; i--) {
		const xi = cosineX(i, nPoints);
		x.push(xi);
		y.push(cstY(xi, params.upper_weights, params.TE_thickness / 2));
	}

	// Lower surface (LE to TE, skip LE point to avoid duplicate)
	for (let i = 1; i <= nPoints; i++) {
		const xi = cosineX(i, nPoints);
		x.push(xi);
		y.push(-cstY(xi, params.lower_weights, params.TE_thickness / 2));
	}

	return { x, y };
}

/**
 * Fit Kulfan parameters to given coordinates using least-squares
 */
export function coordinatesToKulfan(
	coords: AirfoilCoordinates,
	nWeights = 8,
): KulfanParameters {
	const { x, y } = coords;

	// Find the leading edge (minimum x or where y changes sign near x=0)
	let leIndex = 0;
	let minX = Number.POSITIVE_INFINITY;
	for (let i = 0; i < x.length; i++) {
		if (x[i] < minX) {
			minX = x[i];
			leIndex = i;
		}
	}

	// Split into upper and lower surfaces
	// Upper: from TE to LE (indices 0 to leIndex)
	// Lower: from LE to TE (indices leIndex to end)
	const upperX: number[] = [];
	const upperY: number[] = [];
	const lowerX: number[] = [];
	const lowerY: number[] = [];

	for (let i = 0; i <= leIndex; i++) {
		if (x[i] > 0.001 && x[i] < 0.999) {
			// Skip LE and TE
			upperX.push(x[i]);
			upperY.push(y[i]);
		}
	}

	for (let i = leIndex; i < x.length; i++) {
		if (x[i] > 0.001 && x[i] < 0.999) {
			// Skip LE and TE
			lowerX.push(x[i]);
			lowerY.push(Math.abs(y[i])); // Lower surface y is typically negative
		}
	}

	// TE thickness (the TE upper/lower gap), computed BEFORE the fit. Reconstruction is
	// y = C(x)·S(x) + x·(TE/2), so each surface's raw magnitude already carries x·(TE/2).
	// The fit must remove that before recovering S — otherwise cstY() re-adds it and the
	// TE term is double-counted (~0.06% chord at mid-chord). Clamp here so the value used
	// in the fit matches the one stored/reconstructed.
	let teThickness = 0.0025;
	if (x.length > 2) {
		teThickness = Math.abs(y[0] - y[y.length - 1]);
	}
	teThickness = Math.max(0, Math.min(0.01, teThickness));
	const teHalf = teThickness / 2;

	// Fit weights using simple approach: sample at Bernstein polynomial locations
	// and solve for weights that best match y/classFunction
	const fitWeights = (
		xArr: number[],
		yArr: number[],
		isUpper: boolean,
	): number[] => {
		if (xArr.length < nWeights) {
			// Not enough points, return default
			return new Array(nWeights).fill(isUpper ? 0.15 : 0.15);
		}

		// Sample at uniform x positions
		const weights: number[] = [];
		for (let i = 0; i < nWeights; i++) {
			const targetX = (i + 0.5) / nWeights;

			// Find closest point
			let closestIdx = 0;
			let closestDist = Number.POSITIVE_INFINITY;
			for (let j = 0; j < xArr.length; j++) {
				const dist = Math.abs(xArr[j] - targetX);
				if (dist < closestDist) {
					closestDist = dist;
					closestIdx = j;
				}
			}

			const xi = xArr[closestIdx];
			const yi = yArr[closestIdx];

			// Reconstruction is y = C(x)·S(x) + x·(TE/2); recover S from the surface with
			// the linear TE term removed FIRST, else it's double-counted on rebuild.
			const classVal = classFunction(xi);
			if (classVal > 0.01) {
				const shapeVal = (yi - xi * teHalf) / classVal;
				// Bernstein weights are roughly S(x) values at sample points
				weights.push(Math.max(0, Math.min(0.5, shapeVal)));
			} else {
				weights.push(0.15); // Default for near LE/TE
			}
		}

		return weights;
	};

	const upperWeights = fitWeights(upperX, upperY, true);
	const lowerWeights = fitWeights(lowerX, lowerY, false);

	// Leading edge weight (related to LE radius)
	const leWeight = (upperWeights[0] + lowerWeights[0]) / 2;

	return {
		upper_weights: upperWeights,
		lower_weights: lowerWeights,
		leading_edge_weight: leWeight,
		TE_thickness: teThickness,
	};
}

/**
 * Ensure an airfoil has Kulfan/CST parameters, fitting them from the coordinates
 * when missing. UIUC airfoils loaded from .dat files are stored without Kulfan,
 * and every analysis path requires it — without this, any coordinate-only airfoil
 * throws "must have Kulfan parameters". Returns the airfoil unchanged when it
 * already has Kulfan, or when there are too few coordinates to fit.
 */
export function ensureKulfan(airfoil: Airfoil): Airfoil {
	if (airfoil.kulfan) return airfoil;
	if (!airfoil.coordinates || airfoil.coordinates.x.length < 4) return airfoil;
	return { ...airfoil, kulfan: coordinatesToKulfan(airfoil.coordinates) };
}

// =============================================================================
// NACA Airfoil Generation
// =============================================================================

/**
 * Generate NACA 4-digit airfoil
 * @param designation - 4-digit code (e.g., "0012", "2412")
 */
export function generateNACA4(designation: string): Airfoil {
	if (!/^\d{4}$/.test(designation)) {
		throw new Error(
			`Invalid NACA 4-digit designation "${designation}": must be exactly 4 digits (0-9)`,
		);
	}

	const m = Number.parseInt(designation[0]) / 100; // Max camber
	const p = Number.parseInt(designation[1]) / 10; // Camber location
	const t = Number.parseInt(designation.slice(2)) / 100; // Thickness

	// Generate coordinates
	const nPoints = 100;
	const x: number[] = [];
	const y: number[] = [];

	// Cosine spacing
	const cosineX = (i: number): number =>
		0.5 * (1 - Math.cos((Math.PI * i) / nPoints));

	// Thickness distribution
	const yt = (xi: number): number =>
		5 *
		t *
		(0.2969 * Math.sqrt(xi) -
			0.126 * xi -
			0.3516 * xi ** 2 +
			0.2843 * xi ** 3 -
			0.1015 * xi ** 4);

	// Camber line
	const yc = (xi: number): number => {
		if (m === 0) return 0;
		if (xi < p) {
			return (m / (p * p)) * (2 * p * xi - xi * xi);
		}
		return (m / (1 - p) ** 2) * (1 - 2 * p + 2 * p * xi - xi * xi);
	};

	// Camber line slope
	const dyc = (xi: number): number => {
		if (m === 0) return 0;
		if (xi < p) {
			return ((2 * m) / (p * p)) * (p - xi);
		}
		return ((2 * m) / (1 - p) ** 2) * (p - xi);
	};

	// Upper surface (TE to LE)
	for (let i = nPoints; i >= 0; i--) {
		const xi = cosineX(i);
		const theta = Math.atan(dyc(xi));
		x.push(xi - yt(xi) * Math.sin(theta));
		y.push(yc(xi) + yt(xi) * Math.cos(theta));
	}

	// Lower surface (LE to TE)
	for (let i = 1; i <= nPoints; i++) {
		const xi = cosineX(i);
		const theta = Math.atan(dyc(xi));
		x.push(xi + yt(xi) * Math.sin(theta));
		y.push(yc(xi) - yt(xi) * Math.cos(theta));
	}

	// Fit Kulfan parameters from the exact coordinates (least squares). The old
	// hand-tuned approximation ("fitNACAKulfan") drifted far enough from the
	// true surface that the real NeuralFoil rated its shapes at ~0.0001
	// analysis confidence — the fit restores ~0.97.
	const kulfan = coordinatesToKulfan({ x, y });

	return {
		id: `naca-${designation}`,
		name: `NACA ${designation}`,
		source: "naca",
		kulfan,
		coordinates: { x, y },
		metadata: {
			maxThickness: t,
			maxThicknessLocation: 0.3,
			maxCamber: m,
			maxCamberLocation: p,
		},
	};
}

// =============================================================================
// NACA 5-Digit Camber Line Parameters
// =============================================================================

/**
 * Standard (non-reflex) camber line parameters indexed by P digit (position).
 * Table values correspond to design CL_i = 0.3 (L=2). For other L values,
 * the camber is scaled by L/2.
 * Key = P * 10 (P=1..5 -> key 10,20,30,40,50).
 */
const NACA5_STANDARD: Record<number, { m: number; k1: number }> = {
	10: { m: 0.0580, k1: 361.400 },
	20: { m: 0.1260, k1: 51.640 },
	30: { m: 0.2025, k1: 15.957 },
	40: { m: 0.2900, k1: 6.643 },
	50: { m: 0.3910, k1: 3.230 },
};

/**
 * Reflex camber line parameters indexed by P digit (position).
 * Table values correspond to design CL_i = 0.3 (L=2). For other L values,
 * the camber is scaled by L/2.
 * Key = P * 10 (P=1..5 -> key 10,20,30,40,50).
 */
const NACA5_REFLEX: Record<number, { m: number; k1: number; k2_k1: number }> = {
	10: { m: 0.1300, k1: 51.990, k2_k1: 0.000764 },
	20: { m: 0.2170, k1: 15.793, k2_k1: 0.00677 },
	30: { m: 0.3180, k1: 6.520, k2_k1: 0.0303 },
	40: { m: 0.4410, k1: 3.191, k2_k1: 0.1355 },
	50: { m: 0.5780, k1: 1.646, k2_k1: 0.2995 },
};

/**
 * Generate NACA 5-digit airfoil
 *
 * Designation LPSTT:
 *   L: design CL = L * 0.15
 *   P: max camber position = P * 5 (% chord)
 *   S: 0 = standard camber, 1 = reflex camber
 *   TT: max thickness (% chord)
 *
 * @param designation - 5-digit code (e.g., "23012", "23112")
 * @param numPoints - number of points per surface (default 100)
 */
export function generateNACA5(
	designation: string,
	numPoints = 100,
): Airfoil {
	if (designation.length !== 5) {
		throw new Error(`Invalid NACA 5-digit designation: ${designation}`);
	}

	// Parse the designation
	const L = Number.parseInt(designation[0], 10);
	const P = Number.parseInt(designation[1], 10);
	const S = Number.parseInt(designation[2], 10);
	const TT = Number.parseInt(designation.slice(3), 10);

	if (isNaN(L) || isNaN(P) || isNaN(S) || isNaN(TT)) {
		throw new Error(
			`Invalid NACA 5-digit designation "${designation}": contains non-numeric characters`,
		);
	}

	if (L < 1 || L > 5) {
		throw new Error(
			`Invalid NACA 5-digit designation "${designation}": first digit L=${L} must be 1-5`,
		);
	}

	if (P < 1 || P > 5) {
		throw new Error(
			`Invalid NACA 5-digit designation "${designation}": second digit P=${P} must be 1-5`,
		);
	}

	if (S !== 0 && S !== 1) {
		throw new Error(
			`Invalid NACA 5-digit designation "${designation}": third digit S=${S} must be 0 (standard) or 1 (reflex)`,
		);
	}

	// The table is indexed by P (camber position digit). Key = P * 10.
	// L controls the design CL (= L * 0.15). The table values are for L=2 (CL=0.3).
	// For other L values, camber ordinates are scaled by L/2.
	const pKey = P * 10;
	const clScale = L / 2; // Camber scaling factor relative to L=2 baseline

	const t = TT / 100; // Max thickness as fraction of chord

	if (t <= 0 || t > 0.40) {
		throw new Error(
			`Invalid NACA 5-digit designation "${designation}": thickness ${TT}% out of valid range`,
		);
	}

	// Look up camber line parameters
	let m: number;
	let k1: number;
	let k2_k1 = 0;
	const isReflex = S === 1;

	if (isReflex) {
		const params = NACA5_REFLEX[pKey];
		if (!params) {
			throw new Error(
				`Invalid NACA 5-digit designation "${designation}": no reflex camber data for P=${P}`,
			);
		}
		m = params.m;
		k1 = params.k1;
		k2_k1 = params.k2_k1;
	} else {
		const params = NACA5_STANDARD[pKey];
		if (!params) {
			throw new Error(
				`Invalid NACA 5-digit designation "${designation}": no standard camber data for P=${P}`,
			);
		}
		m = params.m;
		k1 = params.k1;
	}

	// Generate coordinates
	const nPoints = numPoints;
	const x: number[] = [];
	const y: number[] = [];

	// Cosine spacing for better LE resolution
	const cosineX = (i: number): number =>
		0.5 * (1 - Math.cos((Math.PI * i) / nPoints));

	// NACA 4-digit thickness distribution (same for 5-digit)
	const yt = (xi: number): number =>
		5 *
		t *
		(0.2969 * Math.sqrt(xi) -
			0.1260 * xi -
			0.3516 * xi ** 2 +
			0.2843 * xi ** 3 -
			0.1015 * xi ** 4);

	// Mean camber line for standard (non-reflex) NACA 5-digit
	// Scaled by clScale = L/2 to adjust for design lift coefficient
	const ycStandard = (xi: number): number => {
		if (xi <= m) {
			return clScale * (k1 / 6) * (xi ** 3 - 3 * m * xi ** 2 + m * m * (3 - m) * xi);
		}
		return clScale * (k1 * m ** 3 / 6) * (1 - xi);
	};

	// Mean camber line for reflex NACA 5-digit
	const ycReflex = (xi: number): number => {
		if (xi <= m) {
			return clScale * (k1 / 6) * (
				(xi - m) ** 3 -
				k2_k1 * (1 - m) ** 3 * xi -
				m ** 3 * xi +
				m ** 3
			);
		}
		return clScale * (k1 / 6) * (
			k2_k1 * (xi - m) ** 3 -
			k2_k1 * (1 - m) ** 3 * xi -
			m ** 3 * xi +
			m ** 3
		);
	};

	const yc = isReflex ? ycReflex : ycStandard;

	// Camber line derivative (dy_c/dx) for standard
	const dycStandard = (xi: number): number => {
		if (xi <= m) {
			return clScale * (k1 / 6) * (3 * xi ** 2 - 6 * m * xi + m * m * (3 - m));
		}
		return clScale * (-(k1 * m ** 3 / 6));
	};

	// Camber line derivative for reflex
	const dycReflex = (xi: number): number => {
		if (xi <= m) {
			return clScale * (k1 / 6) * (
				3 * (xi - m) ** 2 -
				k2_k1 * (1 - m) ** 3 -
				m ** 3
			);
		}
		return clScale * (k1 / 6) * (
			3 * k2_k1 * (xi - m) ** 2 -
			k2_k1 * (1 - m) ** 3 -
			m ** 3
		);
	};

	const dyc = isReflex ? dycReflex : dycStandard;

	// Upper surface (TE to LE) — Selig order
	for (let i = nPoints; i >= 0; i--) {
		const xi = cosineX(i);
		const theta = Math.atan(dyc(xi));
		const ytVal = yt(xi);
		x.push(xi - ytVal * Math.sin(theta));
		y.push(yc(xi) + ytVal * Math.cos(theta));
	}

	// Lower surface (LE to TE, skip LE to avoid duplicate)
	for (let i = 1; i <= nPoints; i++) {
		const xi = cosineX(i);
		const theta = Math.atan(dyc(xi));
		const ytVal = yt(xi);
		x.push(xi + ytVal * Math.sin(theta));
		y.push(yc(xi) - ytVal * Math.cos(theta));
	}

	// Compute metadata: find actual max camber and its location by sampling
	let maxCamber = 0;
	let maxCamberLoc = 0;
	for (let i = 0; i <= 200; i++) {
		const xi = i / 200;
		const ycVal = Math.abs(yc(xi));
		if (ycVal > maxCamber) {
			maxCamber = ycVal;
			maxCamberLoc = xi;
		}
	}

	// Fit Kulfan parameters from the generated coordinates
	const coords: AirfoilCoordinates = { x, y };
	const kulfan = coordinatesToKulfan(coords);

	return {
		id: `naca-${designation}`,
		name: `NACA ${designation}`,
		source: "naca",
		kulfan,
		coordinates: coords,
		metadata: {
			maxThickness: t,
			maxThicknessLocation: 0.3,
			maxCamber,
			maxCamberLocation: maxCamberLoc,
		},
	};
}


// =============================================================================
// Airfoil Modifications
// =============================================================================

/**
 * Deflect a trailing edge flap
 * @param airfoil - Airfoil to modify
 * @param hingeLoc - Hinge location (x/c, typically 0.7-0.8)
 * @param deflection - Deflection angle [degrees, positive = down]
 */
export function deflectFlap(
	airfoil: Airfoil,
	hingeLoc: number,
	deflection: number,
): Airfoil {
	if (!airfoil.coordinates) {
		throw new Error("Airfoil must have coordinates for flap deflection");
	}

	const { x, y } = airfoil.coordinates;
	const angleRad = (deflection * Math.PI) / 180;

	const newX: number[] = [];
	const newY: number[] = [];

	for (let i = 0; i < x.length; i++) {
		if (x[i] >= hingeLoc) {
			// Rotate about hinge point
			const dx = x[i] - hingeLoc;
			const dy = y[i]; // Assuming hinge is on chord line

			newX.push(hingeLoc + dx * Math.cos(angleRad) + dy * Math.sin(angleRad));
			newY.push(-dx * Math.sin(angleRad) + dy * Math.cos(angleRad));
		} else {
			newX.push(x[i]);
			newY.push(y[i]);
		}
	}

	return {
		...airfoil,
		id: `${airfoil.id}-flap${deflection}`,
		name: `${airfoil.name} (flap ${deflection}°)`,
		coordinates: { x: newX, y: newY },
		kulfan: undefined, // Kulfan params no longer valid
	};
}

/**
 * Set trailing edge gap
 */
export function setTrailingEdgeGap(airfoil: Airfoil, gap: number): Airfoil {
	if (!airfoil.kulfan) {
		throw new Error(
			"Airfoil must have Kulfan parameters for TE gap modification",
		);
	}

	return {
		...airfoil,
		id: `${airfoil.id}-te${gap}`,
		name: `${airfoil.name} (TE ${gap * 100}%)`,
		kulfan: {
			...airfoil.kulfan,
			TE_thickness: gap,
		},
		coordinates: kulfanToCoordinates({
			...airfoil.kulfan,
			TE_thickness: gap,
		}),
	};
}

/**
 * Repanel airfoil with specified number of points
 */
export function repanel(airfoil: Airfoil, nPoints: number): Airfoil {
	if (airfoil.kulfan) {
		return {
			...airfoil,
			coordinates: kulfanToCoordinates(airfoil.kulfan, nPoints),
		};
	}

	// No Kulfan params (e.g. an imported .dat) — resample the existing contour via
	// the geometry module's cosine-spaced interpolator instead of silently
	// returning the airfoil unchanged.
	if (airfoil.coordinates) {
		return {
			...airfoil,
			coordinates: repanelCoordinates(airfoil.coordinates, nPoints),
		};
	}

	return airfoil;
}

// =============================================================================
// Airfoil I/O
// =============================================================================

/**
 * Parse airfoil from .dat file format (Selig or Lednicer)
 */
export function parseAirfoilDat(content: string, name?: string): Airfoil {
	// Delegate to the UIUC parser: it DETECTS and correctly handles both Selig
	// AND Lednicer formats. The previous single-loop parser here claimed Lednicer
	// support but had none — it read a Lednicer count-header line ("61. 61.") as a
	// bogus (61,61) coordinate and left the two surface groups in the wrong order.
	// Naming semantics are preserved: an embedded header wins, else the passed
	// name (the fileName arg, minus .dat), else "Unknown".
	let parsed: { name: string; coordinates: AirfoilCoordinates };
	try {
		parsed = parseDatFile(content, `${name ?? "Unknown"}.dat`);
	} catch (e) {
		throw new Error(`Invalid airfoil file: ${e instanceof Error ? e.message : String(e)}`);
	}
	if (parsed.coordinates.x.length < 10) {
		throw new Error("Invalid airfoil file: not enough points");
	}

	return {
		id: `file-${Date.now()}`,
		name: parsed.name || name || "Unknown",
		source: "file",
		coordinates: parsed.coordinates,
	};
}

/**
 * Build an Airfoil from raw coordinate arrays (e.g. a section extracted from an
 * OpenVSP wing). Same shape parseAirfoilDat produces, so it flows into analysis
 * (including the OpenFOAM/CFD engine) and the CFD tab exactly like a loaded .dat.
 * Throws on a degenerate contour so we never hand the solver garbage.
 */
export function coordinatesToAirfoil(
	x: number[],
	y: number[],
	name = "Section",
): Airfoil {
	if (x.length !== y.length) {
		throw new Error("coordinatesToAirfoil: x and y length mismatch");
	}
	if (x.length < 10) {
		throw new Error("coordinatesToAirfoil: not enough points for a valid airfoil");
	}
	if (x.some((v) => !Number.isFinite(v)) || y.some((v) => !Number.isFinite(v))) {
		throw new Error("coordinatesToAirfoil: non-finite coordinate");
	}
	return {
		id: `section-${Date.now()}`,
		name,
		source: "file",
		coordinates: { x: [...x], y: [...y] },
	};
}

/**
 * Export airfoil to .dat format
 */
export function exportAirfoilDat(airfoil: Airfoil): string {
	const coords =
		airfoil.coordinates ||
		(airfoil.kulfan ? kulfanToCoordinates(airfoil.kulfan) : null);

	if (!coords) {
		throw new Error("Airfoil has no coordinate data");
	}

	const lines = [airfoil.name];
	for (let i = 0; i < coords.x.length; i++) {
		lines.push(`  ${coords.x[i].toFixed(6)}  ${coords.y[i].toFixed(6)}`);
	}

	return lines.join("\n");
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Create an airfoil from NACA designation
 */
/** Collapse an airfoil id/name to a comparison key: lowercase, alphanumerics only. */
function normalizeAirfoilKey(s: string): string {
	return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Convert an embedded seed record into a runtime Airfoil (null → undefined). */
function seedToAirfoil(s: SeedAirfoil): Airfoil {
	return {
		id: s.id,
		name: s.name,
		source: s.source as Airfoil["source"],
		coordinates: s.coordinates ?? undefined,
		kulfan: s.kulfan ?? undefined,
		metadata: {
			description: s.description ?? undefined,
			category: s.category,
			maxThickness: s.metadata.maxThickness ?? undefined,
			maxThicknessLocation: s.metadata.maxThicknessLocation ?? undefined,
			maxCamber: s.metadata.maxCamber ?? undefined,
			maxCamberLocation: s.metadata.maxCamberLocation ?? undefined,
		},
	};
}

export function createAirfoil(spec: string): Airfoil {
	const upper = spec.toUpperCase().replace(/\s+/g, "");

	if (upper.startsWith("NACA")) {
		const digits = upper.slice(4);
		if (digits.length === 4) {
			return generateNACA4(digits);
		}
		if (digits.length === 5) {
			return generateNACA5(digits);
		}
		throw new Error(`Invalid NACA designation: ${spec}`);
	}

	// Non-NACA: resolve by id/name. Try the embedded classics first — they're
	// in-memory (no DB), so common airfoils like clark-y/e423 resolve even on a
	// fresh install or in CI where the sqlite catalogue isn't seeded. Match on a
	// normalized key so "clark-y", "clarky" and "Clark Y" all hit the same entry.
	const key = normalizeAirfoilKey(spec);
	// A blank or punctuation-only spec is not a wildcard — an empty DB query would
	// otherwise match the whole catalogue and "resolve" to an arbitrary airfoil.
	if (!key) throw new Error(`Unknown airfoil specification: ${spec}`);
	const embedded = getClassicAirfoils().find(
		(a) => normalizeAirfoilKey(a.id) === key || normalizeAirfoilKey(a.name) === key,
	);
	if (embedded?.coordinates) return seedToAirfoil(embedded);

	// Long tail: the seeded UIUC catalogue. A missing/unseeded DB throws a
	// SQLiteError ("no such table") — that must not crash createAirfoil, so guard
	// it and fall through to the explicit "unknown" error below.
	try {
		const id = spec.trim().toLowerCase().replace(/\s+/g, "-");
		const entry = getAirfoilById(id) ?? searchAirfoils(spec)[0];
		if (entry) return toAirfoil(entry);
	} catch {
		// DB unavailable (fresh install / CI) — treat as "not found".
	}

	throw new Error(`Unknown airfoil specification: ${spec}`);
}

/**
 * Get display string for airfoil
 */
export function getAirfoilSummary(airfoil: Airfoil): string {
	const parts = [airfoil.name];

	if (airfoil.metadata?.maxThickness) {
		parts.push(`t/c=${(airfoil.metadata.maxThickness * 100).toFixed(1)}%`);
	}
	if (airfoil.metadata?.maxCamber && airfoil.metadata.maxCamber > 0) {
		parts.push(`camber=${(airfoil.metadata.maxCamber * 100).toFixed(1)}%`);
	}

	return parts.join(", ");
}
