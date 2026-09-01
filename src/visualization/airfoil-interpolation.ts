import type { AirfoilCoordinates } from "../core/types";

export interface FiniteYBounds {
	min: number;
	max: number;
	center: number;
	extent: number;
}

/** Scan one or two surfaces without allocating a combined array. */
export function computeFiniteYBounds(
	values: readonly number[],
	extraValues?: readonly number[],
): FiniteYBounds {
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;

	for (let i = 0; i < values.length; i++) {
		const value = values[i];
		if (!Number.isFinite(value)) continue;
		if (value < min) min = value;
		if (value > max) max = value;
	}
	if (extraValues) {
		for (let i = 0; i < extraValues.length; i++) {
			const value = extraValues[i];
			if (!Number.isFinite(value)) continue;
			if (value < min) min = value;
			if (value > max) max = value;
		}
	}

	if (min === Number.POSITIVE_INFINITY) {
		return { min: 0, max: 0, center: 0, extent: 1 };
	}

	const rawExtent = Math.max(Math.abs(min), Math.abs(max));
	return {
		min,
		max,
		center: min / 2 + max / 2,
		extent: rawExtent > 0 ? rawExtent : 1,
	};
}

/**
 * Compute cumulative arc length between consecutive points.
 */
export function computeArcLengths(coords: AirfoilCoordinates): number[] {
	const n = coords.x.length;
	const arcLengths: number[] = [0];

	for (let i = 1; i < n; i++) {
		const dx = coords.x[i] - coords.x[i - 1];
		const dy = coords.y[i] - coords.y[i - 1];
		arcLengths.push(arcLengths[i - 1] + Math.sqrt(dx * dx + dy * dy));
	}

	return arcLengths;
}

/**
 * Compute local curvature via finite differences.
 */
export function computeCurvature(coords: AirfoilCoordinates): number[] {
	const n = coords.x.length;
	const curvature: number[] = [];

	for (let i = 0; i < n; i++) {
		if (i === 0 || i === n - 1) {
			curvature.push(0);
			continue;
		}

		const x0 = coords.x[i - 1];
		const y0 = coords.y[i - 1];
		const x1 = coords.x[i];
		const y1 = coords.y[i];
		const x2 = coords.x[i + 1];
		const y2 = coords.y[i + 1];

		const dx = (x2 - x0) / 2;
		const dy = (y2 - y0) / 2;
		const ddx = x2 - 2 * x1 + x0;
		const ddy = y2 - 2 * y1 + y0;

		const denom = Math.pow(dx * dx + dy * dy, 1.5);
		const kappa = denom > 1e-10 ? Math.abs(dx * ddy - dy * ddx) / denom : 0;

		curvature.push(kappa);
	}

	return curvature;
}

/**
 * Arc-length parameterized Catmull-Rom interpolation.
 */
export function interpolateArcLength(
	coords: AirfoilCoordinates,
	numPoints: number,
): AirfoilCoordinates {
	const n = coords.x.length;
	if (n < 4) return coords;

	const arcLengths = computeArcLengths(coords);
	const totalLength = arcLengths[n - 1];
	if (totalLength < 1e-10) return coords;

	const x: number[] = [];
	const y: number[] = [];

	for (let i = 0; i < numPoints; i++) {
		const t = i / (numPoints - 1);
		const targetS = t * totalLength;

		let segIdx = 0;
		for (let j = 1; j < n; j++) {
			if (arcLengths[j] >= targetS) {
				segIdx = j - 1;
				break;
			}
			if (j === n - 1) segIdx = n - 2;
		}

		const segLen = arcLengths[segIdx + 1] - arcLengths[segIdx];
		const localT = segLen > 1e-10 ? (targetS - arcLengths[segIdx]) / segLen : 0;

		const i0 = Math.max(0, segIdx - 1);
		const i1 = segIdx;
		const i2 = Math.min(n - 1, segIdx + 1);
		const i3 = Math.min(n - 1, segIdx + 2);

		const p0 = { x: coords.x[i0], y: coords.y[i0] };
		const p1 = { x: coords.x[i1], y: coords.y[i1] };
		const p2 = { x: coords.x[i2], y: coords.y[i2] };
		const p3 = { x: coords.x[i3], y: coords.y[i3] };

		const tt = localT;
		const t2 = tt * tt;
		const t3 = t2 * tt;

		const c0 = -0.5 * t3 + t2 - 0.5 * tt;
		const c1 = 1.5 * t3 - 2.5 * t2 + 1;
		const c2 = -1.5 * t3 + 2 * t2 + 0.5 * tt;
		const c3 = 0.5 * t3 - 0.5 * t2;

		x.push(c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x);
		y.push(c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y);
	}

	return { x, y };
}

/**
 * Curvature-adaptive interpolation.
 */
export function interpolateAdaptive(
	coords: AirfoilCoordinates,
	basePoints: number,
	curvatureMultiplier = 2.0,
): AirfoilCoordinates {
	const curvature = computeCurvature(coords);
	const maxCurvature = Math.max(...curvature, 0.001);
	const normalizedCurvature = curvature.map((k) => k / maxCurvature);

	const arcLengths = computeArcLengths(coords);
	const n = coords.x.length;

	let totalWeight = 0;
	const segmentWeights: number[] = [];

	for (let i = 0; i < n - 1; i++) {
		const segLen = arcLengths[i + 1] - arcLengths[i];
		const avgCurvature = (normalizedCurvature[i] + normalizedCurvature[i + 1]) / 2;
		const weight = segLen * (1 + avgCurvature * curvatureMultiplier);
		segmentWeights.push(weight);
		totalWeight += weight;
	}

	const x: number[] = [];
	const y: number[] = [];

	for (let i = 0; i < n - 1; i++) {
		const segPoints = Math.max(
			2,
			Math.round((segmentWeights[i] / totalWeight) * basePoints),
		);

		const i0 = Math.max(0, i - 1);
		const i1 = i;
		const i2 = Math.min(n - 1, i + 1);
		const i3 = Math.min(n - 1, i + 2);

		const p0 = { x: coords.x[i0], y: coords.y[i0] };
		const p1 = { x: coords.x[i1], y: coords.y[i1] };
		const p2 = { x: coords.x[i2], y: coords.y[i2] };
		const p3 = { x: coords.x[i3], y: coords.y[i3] };

		for (let j = 0; j < segPoints; j++) {
			const t = j / segPoints;
			const t2 = t * t;
			const t3 = t2 * t;

			const c0 = -0.5 * t3 + t2 - 0.5 * t;
			const c1 = 1.5 * t3 - 2.5 * t2 + 1;
			const c2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
			const c3 = 0.5 * t3 - 0.5 * t2;

			x.push(c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x);
			y.push(c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y);
		}
	}

	x.push(coords.x[n - 1]);
	y.push(coords.y[n - 1]);

	return { x, y };
}
