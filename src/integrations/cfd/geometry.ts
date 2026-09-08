import { createHash } from "node:crypto";
import { CfdError } from "./errors";
import type { CfdGeometryInput, CfdGeometrySnapshot } from "./types";

export const CFD_GEOMETRY_SCHEMA_VERSION = 1;
export const CFD_GEOMETRY_TOLERANCE = 1e-10;
export const CFD_TRAILING_EDGE_X_TOLERANCE = 1e-2;
const NORMALIZATION_QUANTUM = 1e-12;
const MINIMUM_UNIQUE_POINTS = 8;

export const CFD_GEOMETRY_ISSUES = [
	"empty-name",
	"length-mismatch",
	"too-few-points",
	"non-finite-coordinate",
	"zero-chord",
	"zero-thickness",
	"invalid-trailing-edge-closure",
	"self-intersection",
	"degenerate-area",
] as const;

export type CfdGeometryIssue = (typeof CFD_GEOMETRY_ISSUES)[number];

export interface CfdGeometryErrorDetails {
	readonly issue: CfdGeometryIssue;
	readonly pointIndex?: number;
	readonly segmentAStart?: number;
	readonly segmentBStart?: number;
}

function invalidGeometry(message: string, details: CfdGeometryErrorDetails): never {
	throw new CfdError("invalid-geometry", message, {
		retryable: false,
		details: Object.freeze(details),
	});
}

function canonicalScalar(value: number): number {
	const rounded = Math.round(value / NORMALIZATION_QUANTUM) * NORMALIZATION_QUANTUM;
	return Object.is(rounded, -0) || Math.abs(rounded) < NORMALIZATION_QUANTUM ? 0 : rounded;
}

function pointsNear(ax: number, ay: number, bx: number, by: number): boolean {
	const dx = ax - bx;
	const dy = ay - by;
	return dx * dx + dy * dy <= CFD_GEOMETRY_TOLERANCE * CFD_GEOMETRY_TOLERANCE;
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
	return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function pointOnSegment(
	px: number,
	py: number,
	ax: number,
	ay: number,
	bx: number,
	by: number,
): boolean {
	return (
		px >= Math.min(ax, bx) - CFD_GEOMETRY_TOLERANCE
		&& px <= Math.max(ax, bx) + CFD_GEOMETRY_TOLERANCE
		&& py >= Math.min(ay, by) - CFD_GEOMETRY_TOLERANCE
		&& py <= Math.max(ay, by) + CFD_GEOMETRY_TOLERANCE
	);
}

function segmentsIntersect(
	a0x: number,
	a0y: number,
	a1x: number,
	a1y: number,
	b0x: number,
	b0y: number,
	b1x: number,
	b1y: number,
): boolean {
	const c1 = cross(a0x, a0y, a1x, a1y, b0x, b0y);
	const c2 = cross(a0x, a0y, a1x, a1y, b1x, b1y);
	const c3 = cross(b0x, b0y, b1x, b1y, a0x, a0y);
	const c4 = cross(b0x, b0y, b1x, b1y, a1x, a1y);
	const epsilon = CFD_GEOMETRY_TOLERANCE;
	if (
		((c1 > epsilon && c2 < -epsilon) || (c1 < -epsilon && c2 > epsilon))
		&& ((c3 > epsilon && c4 < -epsilon) || (c3 < -epsilon && c4 > epsilon))
	) {
		return true;
	}
	if (Math.abs(c1) <= epsilon && pointOnSegment(b0x, b0y, a0x, a0y, a1x, a1y)) return true;
	if (Math.abs(c2) <= epsilon && pointOnSegment(b1x, b1y, a0x, a0y, a1x, a1y)) return true;
	if (Math.abs(c3) <= epsilon && pointOnSegment(a0x, a0y, b0x, b0y, b1x, b1y)) return true;
	return Math.abs(c4) <= epsilon && pointOnSegment(a1x, a1y, b0x, b0y, b1x, b1y);
}

function validateSimplePolygon(x: Float64Array, y: Float64Array, count: number): void {
	for (let a = 0; a < count; a++) {
		const aNext = (a + 1) % count;
		for (let b = a + 1; b < count; b++) {
			const bNext = (b + 1) % count;
			if (a === b || aNext === b || bNext === a) continue;
			if (
				segmentsIntersect(
					x[a],
					y[a],
					x[aNext],
					y[aNext],
					x[b],
					y[b],
					x[bNext],
					y[bNext],
				)
			) {
				invalidGeometry(`airfoil surface self-intersects at segments ${a} and ${b}`, {
					issue: "self-intersection",
					segmentAStart: a,
					segmentBStart: b,
				});
			}
		}
	}
}

function signedTwiceArea(x: Float64Array, y: Float64Array, count: number): number {
	let area = 0;
	for (let i = 0; i < count; i++) {
		const next = (i + 1) % count;
		area += x[i] * y[next] - x[next] * y[i];
	}
	return area;
}

function reverseCoordinates(x: Float64Array, y: Float64Array, count: number): void {
	for (let left = 0, right = count - 1; left < right; left++, right--) {
		const swapX = x[left];
		const swapY = y[left];
		x[left] = x[right];
		y[left] = y[right];
		x[right] = swapX;
		y[right] = swapY;
	}
}

function digestCanonicalCoordinates(x: Float64Array, y: Float64Array): string {
	const bytes = new ArrayBuffer(8 + x.length * 16);
	const view = new DataView(bytes);
	view.setUint32(0, CFD_GEOMETRY_SCHEMA_VERSION, true);
	view.setUint32(4, x.length, true);
	let offset = 8;
	for (let i = 0; i < x.length; i++) {
		view.setFloat64(offset, x[i], true);
		view.setFloat64(offset + 8, y[i], true);
		offset += 16;
	}
	return createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
}

export function canonicalizeCfdGeometry(input: CfdGeometryInput): CfdGeometrySnapshot {
	const name = input.name.trim();
	const inputX = input.x, inputY = input.y;
	if (name.length === 0) invalidGeometry("geometry name must not be empty", { issue: "empty-name" });
	if (inputX.length !== inputY.length) {
		invalidGeometry(
			`coordinate arrays differ in length (${inputX.length} x vs ${inputY.length} y)`,
			{ issue: "length-mismatch" },
		);
	}
	const inputCount = inputX.length;
	if (inputCount < MINIMUM_UNIQUE_POINTS) {
		invalidGeometry(`too few points (${inputCount}) to form a surface - need at least 8`, {
			issue: "too-few-points",
		});
	}

	const workX = new Float64Array(inputCount);
	const workY = new Float64Array(inputCount);
	let minimumX = Number.POSITIVE_INFINITY;
	let maximumX = Number.NEGATIVE_INFINITY;
	let minimumY = Number.POSITIVE_INFINITY;
	let maximumY = Number.NEGATIVE_INFINITY;
	let leadingY = 0;
	let leadingCount = 0;
	for (let i = 0; i < inputCount; i++) {
		const x = inputX[i];
		const y = inputY[i];
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			invalidGeometry(`coordinates contain a non-finite value at point ${i}`, {
				issue: "non-finite-coordinate",
				pointIndex: i,
			});
		}
		workX[i] = x;
		workY[i] = y;
		if (x < minimumX) {
			minimumX = x;
			leadingY = y;
			leadingCount = 1;
		} else if (x === minimumX) {
			leadingY += y;
			leadingCount++;
		}
		if (x > maximumX) maximumX = x;
		if (y < minimumY) minimumY = y;
		if (y > maximumY) maximumY = y;
	}
	const chord = maximumX - minimumX;
	if (!Number.isFinite(chord) || chord <= CFD_GEOMETRY_TOLERANCE) {
		invalidGeometry("zero chord (all x equal) - not a usable profile", { issue: "zero-chord" });
	}
	if (maximumY - minimumY <= chord * CFD_GEOMETRY_TOLERANCE) {
		invalidGeometry("zero thickness (all y equal) - not a usable profile", {
			issue: "zero-thickness",
		});
	}
	leadingY /= leadingCount;
	const firstX = canonicalScalar((workX[0] - minimumX) / chord);
	const firstY = canonicalScalar((workY[0] - leadingY) / chord);
	const lastX = canonicalScalar((workX[inputCount - 1] - minimumX) / chord);
	const lastY = canonicalScalar((workY[inputCount - 1] - leadingY) / chord);
	const explicitClosure = pointsNear(firstX, firstY, lastX, lastY);

	let count = 0;
	for (let i = 0; i < inputCount; i++) {
		const x = canonicalScalar((workX[i] - minimumX) / chord);
		const y = canonicalScalar((workY[i] - leadingY) / chord);
		if (count > 0 && pointsNear(x, y, workX[count - 1], workY[count - 1])) continue;
		workX[count] = x;
		workY[count] = y;
		count++;
	}
	while (count > 1 && pointsNear(workX[0], workY[0], workX[count - 1], workY[count - 1])) {
		count--;
	}
	if (count < MINIMUM_UNIQUE_POINTS) {
		invalidGeometry(`too few unique points (${count}) to form a surface - need at least 8`, {
			issue: "too-few-points",
		});
	}

	if (
		Math.abs(workX[0] - 1) > CFD_TRAILING_EDGE_X_TOLERANCE
		|| (!explicitClosure && Math.abs(workX[count - 1] - 1) > CFD_TRAILING_EDGE_X_TOLERANCE)
	) {
		invalidGeometry("surface closure must join trailing-edge endpoints", {
			issue: "invalid-trailing-edge-closure",
		});
	}
	workX[0] = 1;
	if (!explicitClosure) workX[count - 1] = 1;

	const upperTrailingX =
		!explicitClosure && workY[count - 1] > workY[0] ? workX[count - 1] : workX[0];
	const upperTrailingY =
		!explicitClosure && workY[count - 1] > workY[0] ? workY[count - 1] : workY[0];
	validateSimplePolygon(workX, workY, count);
	const area = signedTwiceArea(workX, workY, count);
	if (Math.abs(area) <= CFD_GEOMETRY_TOLERANCE) {
		invalidGeometry("airfoil surface has zero enclosed area", { issue: "degenerate-area" });
	}
	if (area > 0) reverseCoordinates(workX, workY, count);

	let upperTrailingIndex = -1;
	for (let i = 0; i < count; i++) {
		if (pointsNear(workX[i], workY[i], upperTrailingX, upperTrailingY)) {
			upperTrailingIndex = i;
			break;
		}
	}
	if (upperTrailingIndex < 0) {
		invalidGeometry("upper trailing-edge endpoint was lost during normalization", {
			issue: "invalid-trailing-edge-closure",
		});
	}

	const outputCount = count + 1;
	const x = new Float64Array(outputCount);
	const y = new Float64Array(outputCount);
	for (let i = 0; i < count; i++) {
		const source = (upperTrailingIndex + i) % count;
		x[i] = workX[source];
		y[i] = workY[source];
	}
	x[count] = x[0];
	y[count] = y[0];
	const digest = digestCanonicalCoordinates(x, y);
	// Freezing an object does not freeze its typed-array buffers. Keep the hashed
	// bytes private so later consumers cannot change solver inputs under this ID.
	return Object.freeze({ name, id: `sha256:${digest}`, digest,
		get x() { return x.slice(); },
		get y() { return y.slice(); },
	});
}
