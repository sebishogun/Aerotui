/**
 * Geometry Modification Engine
 *
 * XFOIL GDES-like functionality for real-time airfoil modification:
 * - Thickness/camber scaling and setting
 * - Flap deflection
 * - TE gap modification
 * - LE radius modification
 * - Transformations (rotate, translate, scale)
 * - Repaneling
 */

import { coordinatesToKulfan } from "./airfoil";
import type { Airfoil, AirfoilCoordinates, CpDistribution } from "./types";
import type { AirfoilModification, ModificationType } from "./workspace";
import { generateId } from "./workspace";

// =============================================================================
// Geometry Analysis
// =============================================================================

/**
 * Computed geometric properties of an airfoil
 */
export interface GeometryProperties {
	/** Maximum thickness as fraction of chord */
	maxThickness: number;
	/** x/c location of max thickness */
	maxThicknessLocation: number;
	/** Maximum camber as fraction of chord */
	maxCamber: number;
	/** x/c location of max camber */
	maxCamberLocation: number;
	/** Leading edge radius (approximate) */
	leRadius: number;
	/** Trailing edge thickness */
	teThickness: number;
	/** Trailing edge angle (degrees) */
	teAngle: number;
	/** Chord length (should be ~1 if normalized) */
	chord: number;
	/** Is the airfoil closed at TE? */
	teClosed: boolean;
}

/**
 * Thickness and camber distributions
 */
export interface ThicknessCamberDistribution {
	/** x/c positions */
	x: number[];
	/** Thickness distribution (half-thickness) */
	thickness: number[];
	/** Camber line y/c */
	camber: number[];
	/** Upper surface y/c */
	upper: number[];
	/** Lower surface y/c */
	lower: number[];
}

/**
 * Extract thickness and camber distributions from coordinates
 */
export function extractThicknessCamber(
	coords: AirfoilCoordinates,
): ThicknessCamberDistribution {
	// Find the leading edge (minimum x)
	let leIndex = 0;
	let minX = coords.x[0];
	for (let i = 1; i < coords.x.length; i++) {
		if (coords.x[i] < minX) {
			minX = coords.x[i];
			leIndex = i;
		}
	}

	// Split into upper and lower surfaces
	// Upper: indices 0 to leIndex (TE to LE)
	// Lower: indices leIndex to end (LE to TE)
	const upperX = coords.x.slice(0, leIndex + 1).reverse();
	const upperY = coords.y.slice(0, leIndex + 1).reverse();
	const lowerX = coords.x.slice(leIndex);
	const lowerY = coords.y.slice(leIndex);

	// Interpolate to common x stations
	const numPoints = 101;
	const x: number[] = [];
	const upper: number[] = [];
	const lower: number[] = [];
	const thickness: number[] = [];
	const camber: number[] = [];

	for (let i = 0; i < numPoints; i++) {
		const xi = i / (numPoints - 1);
		x.push(xi);

		const yu = interpolate(upperX, upperY, xi);
		const yl = interpolate(lowerX, lowerY, xi);

		upper.push(yu);
		lower.push(yl);
		thickness.push((yu - yl) / 2);
		camber.push((yu + yl) / 2);
	}

	return { x, thickness, camber, upper, lower };
}

/**
 * Compute geometric properties from coordinates
 */
export function computeGeometryProperties(
	coords: AirfoilCoordinates,
): GeometryProperties {
	const dist = extractThicknessCamber(coords);

	// Find max thickness
	let maxThickness = 0;
	let maxThicknessLocation = 0;
	for (let i = 0; i < dist.x.length; i++) {
		const t = dist.thickness[i] * 2; // Full thickness
		if (t > maxThickness) {
			maxThickness = t;
			maxThicknessLocation = dist.x[i];
		}
	}

	// Find max camber
	let maxCamber = 0;
	let maxCamberLocation = 0;
	for (let i = 0; i < dist.x.length; i++) {
		const c = Math.abs(dist.camber[i]);
		if (c > maxCamber) {
			maxCamber = dist.camber[i]; // Keep sign
			maxCamberLocation = dist.x[i];
		}
	}

	// TE thickness
	const teThickness = Math.abs(
		dist.upper[dist.upper.length - 1] - dist.lower[dist.lower.length - 1],
	);

	// TE angle (approximate from last few points)
	const n = dist.x.length;
	const dx = dist.x[n - 1] - dist.x[n - 3];
	const dyUpper = dist.upper[n - 1] - dist.upper[n - 3];
	const dyLower = dist.lower[n - 1] - dist.lower[n - 3];
	const teAngle =
		(Math.atan2(dyUpper, dx) - Math.atan2(dyLower, dx)) * (180 / Math.PI);

	// LE radius (approximate using curvature at LE)
	// Using the formula: r ≈ (1 + (dy/dx)²)^(3/2) / |d²y/dx²|
	const leRadius = estimateLERadius(dist);

	// Chord
	const chord = Math.max(...coords.x) - Math.min(...coords.x);

	return {
		maxThickness,
		maxThicknessLocation,
		maxCamber,
		maxCamberLocation,
		leRadius,
		teThickness,
		teAngle,
		chord,
		teClosed: teThickness < 0.001,
	};
}

// =============================================================================
// Geometry Modifications
// =============================================================================

/**
 * Scale thickness while preserving camber
 */
export function scaleThickness(
	coords: AirfoilCoordinates,
	factor: number,
): AirfoilCoordinates {
	const dist = extractThicknessCamber(coords);

	const newUpper: number[] = [];
	const newLower: number[] = [];

	for (let i = 0; i < dist.x.length; i++) {
		const newThickness = dist.thickness[i] * factor;
		newUpper.push(dist.camber[i] + newThickness);
		newLower.push(dist.camber[i] - newThickness);
	}

	return rebuildCoordinates(dist.x, newUpper, newLower);
}

/**
 * Scale camber while preserving thickness
 */
export function scaleCamber(
	coords: AirfoilCoordinates,
	factor: number,
): AirfoilCoordinates {
	const dist = extractThicknessCamber(coords);

	const newUpper: number[] = [];
	const newLower: number[] = [];

	for (let i = 0; i < dist.x.length; i++) {
		const newCamber = dist.camber[i] * factor;
		newUpper.push(newCamber + dist.thickness[i]);
		newLower.push(newCamber - dist.thickness[i]);
	}

	return rebuildCoordinates(dist.x, newUpper, newLower);
}

/**
 * Set specific thickness ratio
 */
export function setThickness(
	coords: AirfoilCoordinates,
	targetThickness: number,
): AirfoilCoordinates {
	const props = computeGeometryProperties(coords);
	if (props.maxThickness < 0.001) return coords; // Avoid division by zero
	const factor = targetThickness / props.maxThickness;
	return scaleThickness(coords, factor);
}

/**
 * Set specific camber ratio
 */
export function setCamber(
	coords: AirfoilCoordinates,
	targetCamber: number,
): AirfoilCoordinates {
	const props = computeGeometryProperties(coords);
	if (Math.abs(props.maxCamber) < 0.0001) {
		// Symmetric airfoil - need to add camber
		return addCamber(coords, targetCamber, 0.4); // Default location at 40% chord
	}
	const factor = targetCamber / props.maxCamber;
	return scaleCamber(coords, factor);
}

/**
 * Add camber to a symmetric airfoil
 */
export function addCamber(
	coords: AirfoilCoordinates,
	maxCamber: number,
	camberLocation: number,
): AirfoilCoordinates {
	const dist = extractThicknessCamber(coords);

	const newUpper: number[] = [];
	const newLower: number[] = [];

	for (let i = 0; i < dist.x.length; i++) {
		const x = dist.x[i];
		// NACA 4-digit camber line equation
		let camberY: number;
		if (x <= camberLocation) {
			camberY =
				(maxCamber / (camberLocation * camberLocation)) *
				(2 * camberLocation * x - x * x);
		} else {
			const p = camberLocation;
			const m = maxCamber;
			camberY = (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x);
		}

		newUpper.push(camberY + dist.thickness[i]);
		newLower.push(camberY - dist.thickness[i]);
	}

	return rebuildCoordinates(dist.x, newUpper, newLower);
}

/**
 * Apply flap deflection
 */
export function deflectFlap(
	coords: AirfoilCoordinates,
	hingeX: number,
	hingeY: number,
	deflectionDeg: number,
): AirfoilCoordinates {
	const deflectionRad = (deflectionDeg * Math.PI) / 180;
	const cosD = Math.cos(deflectionRad);
	const sinD = Math.sin(deflectionRad);

	const newX: number[] = [];
	const newY: number[] = [];

	for (let i = 0; i < coords.x.length; i++) {
		const x = coords.x[i];
		const y = coords.y[i];

		if (x >= hingeX) {
			// Rotate point about hinge
			const dx = x - hingeX;
			const dy = y - hingeY;
			newX.push(hingeX + dx * cosD + dy * sinD);
			newY.push(hingeY - dx * sinD + dy * cosD);
		} else {
			newX.push(x);
			newY.push(y);
		}
	}

	return { x: newX, y: newY };
}

/**
 * Set trailing edge gap
 */
export function setTEGap(
	coords: AirfoilCoordinates,
	gap: number,
	blendDistance = 0.8,
): AirfoilCoordinates {
	const dist = extractThicknessCamber(coords);
	const currentGap = Math.abs(
		dist.upper[dist.upper.length - 1] - dist.lower[dist.lower.length - 1],
	);
	const deltaGap = gap - currentGap;

	const newUpper: number[] = [];
	const newLower: number[] = [];

	for (let i = 0; i < dist.x.length; i++) {
		const x = dist.x[i];
		let blend = 0;
		if (x > blendDistance) {
			blend = (x - blendDistance) / (1 - blendDistance);
			blend = blend * blend * (3 - 2 * blend); // Smooth hermite
		}

		newUpper.push(dist.upper[i] + (deltaGap / 2) * blend);
		newLower.push(dist.lower[i] - (deltaGap / 2) * blend);
	}

	return rebuildCoordinates(dist.x, newUpper, newLower);
}

/**
 * Modify leading edge radius
 */
export function setLERadius(
	coords: AirfoilCoordinates,
	targetRadius: number,
	blendDistance = 0.1,
): AirfoilCoordinates {
	const dist = extractThicknessCamber(coords);
	const currentRadius = estimateLERadius(dist);
	if (currentRadius < 0.0001) return coords;

	const factor = Math.sqrt(targetRadius / currentRadius);

	const newUpper: number[] = [];
	const newLower: number[] = [];

	for (let i = 0; i < dist.x.length; i++) {
		const x = dist.x[i];
		let blend = 1;
		if (x > blendDistance) {
			blend = 1 - (x - blendDistance) / (1 - blendDistance);
			blend = Math.max(0, blend);
		}

		const scaledThickness =
			dist.thickness[i] * (1 + (factor - 1) * blend * (1 - x));
		newUpper.push(dist.camber[i] + scaledThickness);
		newLower.push(dist.camber[i] - scaledThickness);
	}

	return rebuildCoordinates(dist.x, newUpper, newLower);
}

/**
 * Rotate airfoil about origin
 */
export function rotate(
	coords: AirfoilCoordinates,
	angleDeg: number,
): AirfoilCoordinates {
	const angleRad = (angleDeg * Math.PI) / 180;
	const cosA = Math.cos(angleRad);
	const sinA = Math.sin(angleRad);

	const newX = coords.x.map((x, i) => x * cosA - coords.y[i] * sinA);
	const newY = coords.x.map((x, i) => x * sinA + coords.y[i] * cosA);

	return { x: newX, y: newY };
}

/**
 * Airfoil at an angle of attack — rotated about the quarter-chord (0.25, 0), the
 * conventional pitch axis, so the outline pivots the way a wing does. Positive
 * alpha is nose-up (leading edge rises above the trailing edge). Used by the
 * point-distribution editor's alpha view to show the attitude being swept.
 */
export function airfoilAtAlpha(
	coords: AirfoilCoordinates,
	alphaDeg: number,
): AirfoilCoordinates {
	const shifted = translate(coords, -0.25, 0);
	// Screen/airfoil space is y-up; nose-up (LE rises) at positive alpha is a
	// clockwise turn there → negate the angle for the standard CCW-positive rotate.
	const rotated = rotate(shifted, -alphaDeg);
	return translate(rotated, 0.25, 0);
}

/**
 * Translate airfoil
 */
export function translate(
	coords: AirfoilCoordinates,
	dx: number,
	dy: number,
): AirfoilCoordinates {
	return {
		x: coords.x.map((x) => x + dx),
		y: coords.y.map((y) => y + dy),
	};
}

/**
 * Scale airfoil uniformly
 */
export function scale(
	coords: AirfoilCoordinates,
	factor: number,
): AirfoilCoordinates {
	return {
		x: coords.x.map((x) => x * factor),
		y: coords.y.map((y) => y * factor),
	};
}

/**
 * Normalize airfoil to unit chord with LE at origin
 */
export function normalize(coords: AirfoilCoordinates): AirfoilCoordinates {
	const minX = Math.min(...coords.x);
	const maxX = Math.max(...coords.x);
	const chord = maxX - minX;

	if (chord < 0.0001) return coords;

	// Translate LE to origin and scale to unit chord
	const newX = coords.x.map((x) => (x - minX) / chord);
	const newY = coords.y.map((y) => y / chord);

	return { x: newX, y: newY };
}

/**
 * Derotate airfoil (make chord line horizontal)
 */
export function derotate(coords: AirfoilCoordinates): AirfoilCoordinates {
	// Find LE and TE
	let leIdx = 0;
	let minX = coords.x[0];
	for (let i = 1; i < coords.x.length; i++) {
		if (coords.x[i] < minX) {
			minX = coords.x[i];
			leIdx = i;
		}
	}

	// TE is typically at index 0 or last
	const teIdx =
		coords.x[0] > coords.x[coords.x.length - 1] ? 0 : coords.x.length - 1;

	const dx = coords.x[teIdx] - coords.x[leIdx];
	const dy = coords.y[teIdx] - coords.y[leIdx];
	const angle = Math.atan2(dy, dx) * (180 / Math.PI);

	return rotate(coords, -angle);
}

/**
 * Repanel airfoil with cosine spacing
 */
export function repanel(
	coords: AirfoilCoordinates,
	numPanels = 160,
): AirfoilCoordinates {
	const dist = extractThicknessCamber(coords);

	// Generate new x stations with cosine spacing
	const newX: number[] = [];
	const n = Math.floor(numPanels / 2) + 1;

	for (let i = 0; i < n; i++) {
		const theta = (Math.PI * i) / (n - 1);
		newX.push((1 - Math.cos(theta)) / 2);
	}

	// Interpolate upper and lower surfaces
	const newUpper = newX.map((x) => interpolate(dist.x, dist.upper, x));
	const newLower = newX.map((x) => interpolate(dist.x, dist.lower, x));

	return rebuildCoordinates(newX, newUpper, newLower);
}

/**
 * Smooth an airfoil surface — the GDES `SMOO` equivalent. Removes high-frequency
 * coordinate noise / kinks (common in scanned or coarse UIUC `.dat` files) using
 * Taubin λ|μ smoothing along the coordinate polyline: a Laplacian pass followed
 * by an inverse pass, which de-noises WITHOUT the area/thickness shrinkage that
 * plain Laplacian smoothing causes. The trailing-edge endpoints and the
 * leading-edge node are pinned so the chord and nose stay put.
 *
 * @param strength   0–1, smoothing aggressiveness (λ). Default 0.5.
 * @param iterations number of Taubin passes. Default 2.
 */
export function smoothSurface(
	coords: AirfoilCoordinates,
	strength = 0.5,
	iterations = 2,
): AirfoilCoordinates {
	const n = coords.x.length;
	if (n < 5 || strength <= 0 || iterations <= 0) {
		return { x: [...coords.x], y: [...coords.y] };
	}
	const lambda = Math.min(0.95, strength);
	// Taubin inverse-pass factor: |μ| > λ so the second pass undoes shrinkage.
	const mu = -lambda / (1 - 0.1 * lambda);

	// Pin the leading-edge node (global min-x) so the nose stays anchored.
	let leIdx = 0;
	for (let i = 1; i < n; i++) if (coords.x[i] < coords.x[leIdx]) leIdx = i;

	let x = [...coords.x];
	let y = [...coords.y];
	const pass = (f: number): void => {
		const nx = x.slice();
		const ny = y.slice();
		for (let i = 1; i < n - 1; i++) {
			if (i === leIdx) continue; // keep the LE fixed
			nx[i] = x[i] + f * 0.5 * (x[i - 1] + x[i + 1] - 2 * x[i]);
			ny[i] = y[i] + f * 0.5 * (y[i - 1] + y[i + 1] - 2 * y[i]);
		}
		x = nx;
		y = ny;
	};
	for (let it = 0; it < iterations; it++) {
		pass(lambda); // Laplacian (shrinking) pass
		pass(mu); // inverse (un-shrinking) pass
	}
	return { x, y };
}

// =============================================================================
// Modification Factory
// =============================================================================

export interface ModificationParams {
	thicknessFactor?: number;
	camberFactor?: number;
	targetThickness?: number;
	targetCamber?: number;
	camberLocation?: number;
	flapHingeX?: number;
	flapHingeY?: number;
	flapDeflection?: number;
	teGap?: number;
	teBlend?: number;
	leRadius?: number;
	leBlend?: number;
	rotateAngle?: number;
	translateX?: number;
	translateY?: number;
	scaleFactor?: number;
	numPanels?: number;
}

/**
 * Apply a modification to an airfoil and return the result with modification record
 */
export function applyModification(
	airfoil: Airfoil,
	type: ModificationType,
	params: ModificationParams,
): { airfoil: Airfoil; modification: AirfoilModification } {
	if (!airfoil.coordinates) {
		throw new Error("Airfoil has no coordinates");
	}

	// Every numeric parameter crossing this shipped boundary must be finite —
	// NaN/±Infinity would otherwise flow into cos/sin/sqrt/interpolation and
	// produce NaN or degenerate coordinates (repanel with Infinity even hangs).
	const requireFinite = (v: number, label: string): void => {
		if (!Number.isFinite(v)) {
			throw new Error(`${label} must be a finite number, got ${v}`);
		}
	};

	let newCoords: AirfoilCoordinates;
	let description = "";

	switch (type) {
		case "thickness_scale": {
			const factor = params.thicknessFactor ?? 1;
			if (!Number.isFinite(factor) || factor <= 0) {
				throw new Error(
					`thickness_scale: factor must be positive, got ${factor}`,
				);
			}
			newCoords = scaleThickness(airfoil.coordinates, factor);
			description = `Scale thickness by ${(factor * 100).toFixed(0)}%`;
			break;
		}

		case "camber_scale": {
			const factor = params.camberFactor ?? 1;
			requireFinite(factor, "camber_scale: camber factor");
			newCoords = scaleCamber(airfoil.coordinates, factor);
			description = `Scale camber by ${(factor * 100).toFixed(0)}%`;
			break;
		}

		case "thickness_set": {
			const target = params.targetThickness ?? 0.12;
			if (!Number.isFinite(target) || target <= 0) {
				throw new Error(
					`thickness_set: target thickness must be positive, got ${target}`,
				);
			}
			newCoords = setThickness(airfoil.coordinates, target);
			description = `Set thickness to ${(target * 100).toFixed(1)}%`;
			break;
		}

		case "camber_set": {
			const target = params.targetCamber ?? 0.02;
			requireFinite(target, "camber_set: target camber");
			newCoords = setCamber(airfoil.coordinates, target);
			description = `Set camber to ${(target * 100).toFixed(1)}%`;
			break;
		}

		case "flap_deflection": {
			const hingeX = params.flapHingeX ?? 0.75;
			if (!Number.isFinite(hingeX) || hingeX < 0 || hingeX > 1) {
				throw new Error(
					`flap_deflection: hinge x/c must be within [0,1], got ${hingeX}`,
				);
			}
			const hingeY = params.flapHingeY ?? 0;
			const deflection = params.flapDeflection ?? 0;
			requireFinite(hingeY, "flap_deflection: hinge y");
			requireFinite(deflection, "flap_deflection: deflection");
			newCoords = deflectFlap(
				airfoil.coordinates,
				hingeX,
				hingeY,
				deflection,
			);
			description = `Flap deflection ${deflection}° at x=${hingeX}`;
			break;
		}

		case "te_gap": {
			const teGap = params.teGap ?? 0;
			const teBlend = params.teBlend ?? 0.8;
			requireFinite(teGap, "te_gap: gap");
			requireFinite(teBlend, "te_gap: blend distance");
			newCoords = setTEGap(airfoil.coordinates, teGap, teBlend);
			description = `Set TE gap to ${(teGap * 100).toFixed(2)}%`;
			break;
		}

		case "le_radius": {
			const leRadius = params.leRadius ?? 0.01;
			if (!Number.isFinite(leRadius) || leRadius <= 0) {
				throw new Error(
					`le_radius: target radius must be positive, got ${leRadius}`,
				);
			}
			const leBlend = params.leBlend ?? 0.1;
			requireFinite(leBlend, "le_radius: blend distance");
			newCoords = setLERadius(
				airfoil.coordinates,
				leRadius,
				leBlend,
			);
			description = `Set LE radius to ${(leRadius * 100).toFixed(2)}%`;
			break;
		}

		case "rotate": {
			const angle = params.rotateAngle ?? 0;
			requireFinite(angle, "rotate: angle");
			newCoords = rotate(airfoil.coordinates, angle);
			description = `Rotate ${angle}°`;
			break;
		}

		case "derotate":
			newCoords = derotate(airfoil.coordinates);
			description = "Derotate (level chord line)";
			break;

		case "translate": {
			const translateX = params.translateX ?? 0;
			const translateY = params.translateY ?? 0;
			requireFinite(translateX, "translate: x offset");
			requireFinite(translateY, "translate: y offset");
			newCoords = translate(airfoil.coordinates, translateX, translateY);
			description = `Translate (${translateX}, ${translateY})`;
			break;
		}

		case "scale": {
			const scaleFactor = params.scaleFactor ?? 1;
			requireFinite(scaleFactor, "scale: factor");
			newCoords = scale(airfoil.coordinates, scaleFactor);
			description = `Scale by ${scaleFactor}`;
			break;
		}

		case "normalize":
			newCoords = normalize(airfoil.coordinates);
			description = "Normalize to unit chord";
			break;

		case "repanel": {
			const numPanels = params.numPanels ?? 160;
			requireFinite(numPanels, "repanel: panel count");
			newCoords = repanel(airfoil.coordinates, numPanels);
			description = `Repanel to ${numPanels} panels`;
			break;
		}

		default:
			throw new Error(`Unknown modification type: ${type}`);
	}

	// Compute new properties
	const newProps = computeGeometryProperties(newCoords);

	const modification: AirfoilModification = {
		id: generateId(),
		type,
		description,
		params: params as Record<string, number | string | boolean>,
		timestamp: new Date(),
		reversible: true,
	};

	// The kulfan params describe the OLD shape — carrying them over silently
	// makes the NeuralFoil engine analyze the baseline instead of the modified
	// geometry (identical numbers for different shapes). Refit from the new
	// coordinates so every consumer sees the geometry that's actually there.
	let newKulfan: Airfoil["kulfan"];
	try {
		newKulfan = coordinatesToKulfan(newCoords);
	} catch {
		newKulfan = undefined; // fit failed — honest absence beats a stale lie
	}

	const newAirfoil: Airfoil = {
		...airfoil,
		id: generateId(),
		coordinates: newCoords,
		kulfan: newKulfan,
		metadata: {
			...airfoil.metadata,
			maxThickness: newProps.maxThickness,
			maxThicknessLocation: newProps.maxThicknessLocation,
			maxCamber: newProps.maxCamber,
			maxCamberLocation: newProps.maxCamberLocation,
		},
	};

	return { airfoil: newAirfoil, modification };
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Linear interpolation
 */
function interpolate(xData: number[], yData: number[], x: number): number {
	if (x <= xData[0]) return yData[0];
	if (x >= xData[xData.length - 1]) return yData[yData.length - 1];

	for (let i = 1; i < xData.length; i++) {
		if (x <= xData[i]) {
			// Duplicate consecutive x-stations (a vertical LE/TE segment or a repeated
			// point) make the denominator 0 → t = NaN, which would poison the thickness
			// / camber distribution and every geometry property derived from it.
			const dx = xData[i] - xData[i - 1];
			const t = dx !== 0 ? (x - xData[i - 1]) / dx : 0;
			return yData[i - 1] + t * (yData[i] - yData[i - 1]);
		}
	}

	return yData[yData.length - 1];
}

/**
 * Rebuild coordinates from upper/lower surfaces
 */
function rebuildCoordinates(
	x: number[],
	upper: number[],
	lower: number[],
): AirfoilCoordinates {
	// Build coordinates: TE -> LE (upper) -> TE (lower)
	const newX: number[] = [];
	const newY: number[] = [];

	// Upper surface: from TE to LE (reverse order)
	for (let i = x.length - 1; i >= 0; i--) {
		newX.push(x[i]);
		newY.push(upper[i]);
	}

	// Lower surface: from LE to TE (skip first point - already included)
	for (let i = 1; i < x.length; i++) {
		newX.push(x[i]);
		newY.push(lower[i]);
	}

	return { x: newX, y: newY };
}

/**
 * Estimate leading edge radius from thickness distribution
 */
function estimateLERadius(dist: ThicknessCamberDistribution): number {
	// LE radius ≈ (t/c)² / 2 at leading edge for typical airfoils
	// Use first few points to estimate
	if (dist.x.length < 3) return 0;

	// A parabolic nose has full thickness t(x) = 2√(2rx) ⇒ r = t²/(8x), CONSTANT near the
	// LE. Averaging that ratio over the near-LE points makes the estimate paneling-robust —
	// the old single-second-point read swung ±40% between a 50-panel and a 201-point mesh
	// (dist.x[1] lands at a different x/c for each). thickness is half, so t = 2·thickness.
	let sum = 0;
	let count = 0;
	for (let i = 1; i < dist.x.length && dist.x[i] < 0.05; i++) {
		if (dist.x[i] > 1e-4) {
			const t = dist.thickness[i] * 2;
			sum += (t * t) / (8 * dist.x[i]);
			count++;
		}
	}
	return count > 0 ? sum / count : 0;
}

// =============================================================================
// Airfoil Blending
// =============================================================================

/**
 * Blend two airfoils together with a specified weight
 * @param airfoil1 First airfoil (weight 0 = 100% this airfoil)
 * @param airfoil2 Second airfoil (weight 1 = 100% this airfoil)
 * @param weight Blend weight (0-1), default 0.5 for 50/50 blend
 * @returns Blended airfoil or null if coordinates are missing
 */
export function blendAirfoils(
	airfoil1: Airfoil,
	airfoil2: Airfoil,
	weight = 0.5,
): Airfoil | null {
	const coords1 = airfoil1.coordinates;
	const coords2 = airfoil2.coordinates;
	if (!coords1 || !coords2) return null;

	const dist1 = extractThicknessCamber(coords1);
	const dist2 = extractThicknessCamber(coords2);

	// Ensure both distributions have same number of points
	if (dist1.x.length !== dist2.x.length) {
		// Resample to match - use dist1's x distribution
		// This is a simplified approach; production code might interpolate
		return null;
	}

	const x: number[] = [];
	const y: number[] = [];

	// Upper surface (TE to LE)
	for (let i = dist1.x.length - 1; i >= 0; i--) {
		const xi = dist1.x[i];
		const yu1 = dist1.upper[i];
		const yu2 = dist2.upper[i];
		x.push(xi);
		y.push(yu1 * (1 - weight) + yu2 * weight);
	}

	// Lower surface (LE to TE, skip LE)
	for (let i = 1; i < dist1.x.length; i++) {
		const xi = dist1.x[i];
		const yl1 = dist1.lower[i];
		const yl2 = dist2.lower[i];
		x.push(xi);
		y.push(yl1 * (1 - weight) + yl2 * weight);
	}

	const w = Math.round(weight * 100);
	return {
		id: `blend-${airfoil1.id}-${airfoil2.id}-${w}`,
		name: `Blend(${airfoil1.name}, ${airfoil2.name}) ${100 - w}/${w}`,
		source: "custom",
		coordinates: { x, y },
	};
}

// =============================================================================
// Hinge Moment (control-surface load from a Cp distribution, XFOIL HMOM-style)
// =============================================================================

/** Result of a hinge-moment calculation about a trailing-edge flap hinge. */
export interface HingeMomentResult {
	/** Hinge-moment coefficient about the hinge, referenced to flap chord². */
	Ch: number;
	/** Hinge x/c actually used (clamped). */
	hingeX: number;
	/** Flap-chord fraction c_f = 1 - hingeX. */
	flapChord: number;
	/** x/c stations on the flap (>= hinge), for plotting the load. */
	x: number[];
	/** Moment-arm-weighted load (Cp_lower - Cp_upper)·(x - hingeX) at each station. */
	load: number[];
}

/**
 * Hinge-moment coefficient about a trailing-edge flap hinge, integrated from a
 * Cp distribution. Uses the net upward load ΔCp = Cp_lower - Cp_upper over the
 * flap (x >= hingeX), weighted by the moment arm (x - hingeX), trapezoidally
 * integrated and normalised by the flap chord squared:
 *
 *   Ch = (1/c_f²) ∫_{x_h}^{1} (Cp_lower - Cp_upper)·(x - x_h) dx,   c_f = 1 - x_h
 *
 * Positive Ch is a trailing-edge-down (closing) tendency. Also returns the
 * moment-arm-weighted load distribution so the flap loading can be plotted.
 */
export function computeHingeMoment(
	cp: CpDistribution,
	hingeX: number,
): HingeMomentResult {
	const xh = Math.max(0, Math.min(0.999, hingeX));
	const flapChord = 1 - xh;
	const x: number[] = [];
	const load: number[] = [];
	for (let i = 0; i < cp.x.length; i++) {
		if (cp.x[i] < xh) continue;
		x.push(cp.x[i]);
		load.push((cp.cpLower[i] - cp.cpUpper[i]) * (cp.x[i] - xh));
	}
	// Trapezoidal integral of the moment-arm-weighted load over the flap.
	let integral = 0;
	for (let i = 1; i < x.length; i++) {
		integral += ((x[i] - x[i - 1]) * (load[i] + load[i - 1])) / 2;
	}
	const Ch = flapChord > 0 ? integral / (flapChord * flapChord) : 0;
	return { Ch, hingeX: xh, flapChord, x, load };
}
