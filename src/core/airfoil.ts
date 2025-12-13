/**
 * Airfoil geometry operations
 * - CST/Kulfan parameterization
 * - NACA generation
 * - Coordinate manipulation
 */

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

			// y = C(x) * S(x), so S(x) ≈ y / C(x)
			const classVal = classFunction(xi);
			if (classVal > 0.01) {
				const shapeVal = (isUpper ? yi : yi) / classVal;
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

	// Estimate TE thickness
	let teThickness = 0.0025;
	if (x.length > 2) {
		const teUpperY = y[0];
		const teLowerY = y[y.length - 1];
		teThickness = Math.abs(teUpperY - teLowerY);
	}

	// Leading edge weight (related to LE radius)
	const leWeight = (upperWeights[0] + lowerWeights[0]) / 2;

	return {
		upper_weights: upperWeights,
		lower_weights: lowerWeights,
		leading_edge_weight: leWeight,
		TE_thickness: Math.max(0, Math.min(0.01, teThickness)),
	};
}

// =============================================================================
// NACA Airfoil Generation
// =============================================================================

/**
 * Generate NACA 4-digit airfoil
 * @param designation - 4-digit code (e.g., "0012", "2412")
 */
export function generateNACA4(designation: string): Airfoil {
	if (designation.length !== 4) {
		throw new Error(`Invalid NACA 4-digit designation: ${designation}`);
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

	// Fit Kulfan parameters
	const kulfan = fitNACAKulfan(m, p, t);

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

/**
 * Generate NACA 5-digit airfoil
 */
export function generateNACA5(designation: string): Airfoil {
	if (designation.length !== 5) {
		throw new Error(`Invalid NACA 5-digit designation: ${designation}`);
	}

	// 5-digit series is more complex - simplified implementation
	// First digit * 0.15 = design CL
	// Second two digits / 200 = position of max camber
	// Last two digits = thickness

	const cl = Number.parseInt(designation[0]) * 0.15;
	const p = Number.parseInt(designation.slice(1, 3)) / 200;
	const t = Number.parseInt(designation.slice(3)) / 100;

	// Use NACA 4-digit generation with approximate camber
	const m = cl * 0.1; // Approximate

	return {
		...generateNACA4(
			`${Math.round(m * 100)}${Math.round(p * 10)}${designation.slice(3)}`,
		),
		id: `naca-${designation}`,
		name: `NACA ${designation}`,
	};
}

/**
 * Fit Kulfan parameters for NACA airfoil
 */
function fitNACAKulfan(m: number, p: number, t: number): KulfanParameters {
	// Approximate Kulfan weights for NACA airfoils
	// These are tuned to match common NACA profiles
	const baseThickness = t / 0.12; // Scale factor relative to 12% thickness

	// Symmetric part (based on thickness)
	const symmetricWeights = [
		0.172 * baseThickness,
		0.156 * baseThickness,
		0.188 * baseThickness,
		0.195 * baseThickness,
		0.185 * baseThickness,
		0.162 * baseThickness,
		0.134 * baseThickness,
		0.102 * baseThickness,
	];

	// Camber contribution
	const camberUpper =
		m > 0
			? symmetricWeights.map((w, i) => {
					const xi = i / 7;
					return (
						w +
						(xi < p
							? (m * (2 * p * xi - xi * xi)) / (p * p)
							: (m * (1 - 2 * p + 2 * p * xi - xi * xi)) / (1 - p) ** 2)
					);
				})
			: symmetricWeights;

	const camberLower =
		m > 0
			? symmetricWeights.map((w, i) => {
					const xi = i / 7;
					return (
						w -
						(xi < p
							? ((m * (2 * p * xi - xi * xi)) / (p * p)) * 0.3
							: ((m * (1 - 2 * p + 2 * p * xi - xi * xi)) / (1 - p) ** 2) * 0.3)
					);
				})
			: symmetricWeights;

	return {
		upper_weights: camberUpper,
		lower_weights: camberLower,
		leading_edge_weight: 0.15 * baseThickness,
		TE_thickness: 0.0025,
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

	// If no Kulfan params, interpolate coordinates
	// TODO: Implement cubic spline interpolation
	return airfoil;
}

// =============================================================================
// Airfoil I/O
// =============================================================================

/**
 * Parse airfoil from .dat file format (Selig or Lednicer)
 */
export function parseAirfoilDat(content: string, name?: string): Airfoil {
	const lines = content.trim().split("\n");
	const x: number[] = [];
	const y: number[] = [];

	let airfoilName = name || "Unknown";
	let startLine = 0;

	// Check if first line is name
	const firstLine = lines[0].trim();
	if (isNaN(Number.parseFloat(firstLine.split(/\s+/)[0]))) {
		airfoilName = firstLine;
		startLine = 1;
	}

	// Parse coordinates
	for (let i = startLine; i < lines.length; i++) {
		const parts = lines[i].trim().split(/\s+/);
		if (parts.length >= 2) {
			const xi = Number.parseFloat(parts[0]);
			const yi = Number.parseFloat(parts[1]);
			if (!isNaN(xi) && !isNaN(yi)) {
				x.push(xi);
				y.push(yi);
			}
		}
	}

	if (x.length < 10) {
		throw new Error("Invalid airfoil file: not enough points");
	}

	return {
		id: `file-${Date.now()}`,
		name: airfoilName,
		source: "file",
		coordinates: { x, y },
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
