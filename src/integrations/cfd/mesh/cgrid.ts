/**
 * Structured C-grid around a 2D airfoil — AeroTUI's owned CFD mesh generator.
 *
 * Replaces the Gmsh boundary-layer-quad + triangle mesh. Its quad/triangle
 * joins behind the trailing edge produced adjacent cell-volume jumps of
 * 300-1100x and affine-gradient error that kept lift from converging (#432).
 * Here every cell is a quadrilateral in one structured block (plus a small
 * structured gap block behind a blunt trailing edge), so neighbouring cell
 * sizes change only by the prescribed growth ratios.
 *
 * Construction is closed-form, not marched: each grid line is a cubic Hermite
 * curve from a wall/wake node to a point on a C-shaped outer boundary. It
 * leaves the wall along the (smoothed) normal — so the first cell is exactly
 * `firstCellHeight` and orthogonal — and bends toward its outer point, where
 * the lines diverge. Outward marching was tried first and fails at the
 * trailing edge: that corner is concave, layer steps soon dwarf the 0.004c
 * node spacing there, and lines cross.
 *
 * Layout is struct-of-arrays, one contiguous row per layer:
 *   x[j * ni + i], z[j * ni + i]
 *   i: along the C — lower outflow → lower wake → TE → lower surface → LE →
 *      upper surface → TE → upper wake → upper outflow
 *   j: wall / wake line (0) → farfield (nj - 1)
 * Coordinates are chord-normalized; x streamwise, z vertical.
 */
import type { CfdGeometrySnapshot } from "../types";
import { CfdError } from "../errors";

export interface CGridSpec {
	/** Cells along each surface (lower and upper), trailing edge to leading edge. */
	readonly surfaceCellsPerSide: number;
	/** Cells from the wall (and wake line) to the farfield. */
	readonly normalCells: number;
	/** Wall-normal height of the first cell, chord units. */
	readonly firstCellHeight: number;
	/** Distance from the leading edge to the upstream boundary (and roughly the vertical extent), chord units. */
	readonly farfieldDistance: number;
	/** Wake length downstream of the trailing edge, chord units. */
	readonly wakeLength: number;
	/** Surface cell length at the leading edge, chord units. */
	readonly leadingEdgeSpacing: number;
	/** Surface cell length at the trailing edge (and first wake cell), chord units. */
	readonly trailingEdgeSpacing: number;
	/** Streamwise cell growth ratio along the wake. */
	readonly wakeGrowth: number;
}

export interface CGrid {
	readonly spec: CGridSpec;
	/** Nodes along the C and across the layers. */
	readonly ni: number;
	readonly nj: number;
	readonly x: Float64Array;
	readonly z: Float64Array;
	/** Wake stations downstream of the trailing edge (each branch has wakeCells + 1 nodes incl. TE). */
	readonly wakeCells: number;
	/** First and last C index on the body (both trailing-edge nodes). */
	readonly bodyStart: number;
	readonly bodyEnd: number;
	/** Cells across a blunt trailing-edge gap; 0 for a sharp trailing edge (wake-cut nodes merged). */
	readonly gapCells: number;
	/** Gap block nodes, [k * (gapCells + 1) + m]: k wake station (0 = base), m lower → upper. Empty when sharp. */
	readonly gapX: Float64Array;
	readonly gapZ: Float64Array;
	/** Largest displacement applied to close a sub-resolution trailing-edge gap, chord units. */
	readonly trailingEdgeClosure: number;
}

/** Fraction of each line's chord length used as its wall tangent (Hermite T0 = a·L·n). */
const WALL_TANGENT_FRACTION = 0.15;
/** Arc length over which body normals blend into the wake-line direction at each TE. */
const TE_BLEND = 0.1;

function invalid(message: string): never {
	throw new CfdError("invalid-mesh", `C-grid: ${message}`, { retryable: false });
}

// ---------------------------------------------------------------------------
// Distributions
// ---------------------------------------------------------------------------

/** Solve sinh(d)/d = b (b > 1) or sin(d)/d = b (0 < b < 1) by bisection. */
function vinokurDelta(b: number, hyperbolic: boolean): number {
	let lo = 1e-9, hi = hyperbolic ? 60 : Math.PI - 1e-9;
	for (let it = 0; it < 200; it++) {
		const mid = 0.5 * (lo + hi);
		const f = (hyperbolic ? Math.sinh(mid) : Math.sin(mid)) / mid;
		if (hyperbolic ? f > b : f < b) hi = mid;
		else lo = mid;
	}
	return 0.5 * (lo + hi);
}

/**
 * Two-sided Vinokur stretching: n cells on [0, 1] with first cell ≈ d0 and
 * last cell ≈ d1 (both as fractions of the length). Writes n + 1 values.
 */
export function vinokurDistribution(n: number, d0: number, d1: number, out: Float64Array): void {
	const a = Math.sqrt(d1 / d0);
	const b = 1 / (n * Math.sqrt(d0 * d1));
	out[0] = 0;
	out[n] = 1;
	if (Math.abs(b - 1) < 1e-6) {
		for (let k = 1; k < n; k++) {
			const u = k / n;
			out[k] = u / (a + (1 - a) * u);
		}
		return;
	}
	const hyperbolic = b > 1;
	const delta = vinokurDelta(b, hyperbolic);
	const half = hyperbolic ? Math.tanh(delta / 2) : Math.tan(delta / 2);
	for (let k = 1; k < n; k++) {
		const arg = delta * (k / n - 0.5);
		const u = 0.5 * (1 + (hyperbolic ? Math.tanh(arg) : Math.tan(arg)) / half);
		out[k] = u / (a + (1 - a) * u);
	}
}

/** Ratio r with first * (r^n - 1) / (r - 1) = total (r > 1 when first * n < total). */
export function geometricRatio(first: number, n: number, total: number): number {
	if (Math.abs(first * n - total) <= 1e-12 * total) return 1;
	let lo: number, hi: number;
	if (first * n < total) { lo = 1 + 1e-12; hi = 2; while (sum(hi) < total) hi *= 2; }
	else { lo = 1e-6; hi = 1 - 1e-12; }
	for (let it = 0; it < 200; it++) {
		const mid = 0.5 * (lo + hi);
		if (sum(mid) < total) lo = mid;
		else hi = mid;
	}
	return 0.5 * (lo + hi);
	function sum(r: number): number {
		return first * (r ** n - 1) / (r - 1);
	}
}

// ---------------------------------------------------------------------------
// Body curve
// ---------------------------------------------------------------------------

/** Natural cubic spline second derivatives for v(t), t strictly increasing. */
function splineSecondDerivatives(t: Float64Array, v: Float64Array, m: Float64Array, scratch: Float64Array): void {
	const n = t.length;
	m[0] = 0;
	scratch[0] = 0;
	for (let i = 1; i < n - 1; i++) {
		const h0 = t[i] - t[i - 1], h1 = t[i + 1] - t[i];
		const sig = h0 / (h0 + h1);
		const piv = sig * m[i - 1] + 2;
		m[i] = (sig - 1) / piv;
		const rhs = (v[i + 1] - v[i]) / h1 - (v[i] - v[i - 1]) / h0;
		scratch[i] = (6 * rhs / (h0 + h1) - sig * scratch[i - 1]) / piv;
	}
	m[n - 1] = 0;
	for (let i = n - 2; i >= 1; i--) m[i] = m[i] * m[i + 1] + scratch[i];
	m[0] = 0;
}

function splineEval(t: Float64Array, v: Float64Array, m: Float64Array, k: number, tq: number): number {
	const h = t[k + 1] - t[k];
	const a = (t[k + 1] - tq) / h, b = (tq - t[k]) / h;
	return a * v[k] + b * v[k + 1] + ((a * a * a - a) * m[k] + (b * b * b - b) * m[k + 1]) * h * h / 6;
}

interface BodyCurve {
	readonly t: Float64Array;
	readonly x: Float64Array;
	readonly z: Float64Array;
	readonly mx: Float64Array;
	readonly mz: Float64Array;
	readonly tLeadingEdge: number;
	readonly gap: number;
	readonly closure: number;
}

/**
 * Body polyline lower TE → LE → upper TE from the canonical snapshot (which
 * starts at the upper TE and runs clockwise; a blunt edge puts the lower TE at
 * index 1, both at x = 1). A gap below `minimumGap` is closed at its midpoint.
 */
function bodyCurve(geometry: CfdGeometrySnapshot, minimumGap: number): BodyCurve {
	const gx = geometry.x, gz = geometry.y;
	const n = gx.length - 1; // last point repeats the first
	if (n < 8) invalid("geometry has too few points");
	let lowerTe = 0;
	for (let i = 1; i < n >> 1; i++) if (gx[i] === 1) lowerTe = i;
	const count = n - lowerTe + 1;
	const x = new Float64Array(count), z = new Float64Array(count);
	for (let k = 0; k < count; k++) { x[k] = gx[lowerTe + k]; z[k] = gz[lowerTe + k]; }
	let gap = Math.hypot(x[count - 1] - x[0], z[count - 1] - z[0]);
	let closure = 0;
	if (gap > 0 && gap < minimumGap) {
		// Close a gap the wall spacing cannot resolve: blend both surfaces
		// toward the TE midpoint over the aft 10% of chord.
		const mx = 0.5 * (x[0] + x[count - 1]), mz = 0.5 * (z[0] + z[count - 1]);
		const dl = mz - z[0], du = mz - z[count - 1];
		for (let k = 0; k < count; k++) {
			const w = Math.max(0, (x[k] - 0.9) / 0.1);
			if (w === 0) continue;
			const lower = k <= count >> 1;
			const dz = w * (lower ? dl : du);
			z[k] += dz;
			if (Math.abs(dz) > closure) closure = Math.abs(dz);
		}
		x[0] = x[count - 1] = mx;
		z[0] = z[count - 1] = mz;
		gap = 0;
	}
	const t = new Float64Array(count);
	for (let k = 1; k < count; k++) t[k] = t[k - 1] + Math.hypot(x[k] - x[k - 1], z[k] - z[k - 1]);
	let le = 0;
	for (let k = 1; k < count; k++) if (x[k] < x[le]) le = k;
	if (le === 0 || le === count - 1) invalid("leading edge not found between the trailing-edge points");
	const mx = new Float64Array(count), mz = new Float64Array(count), scratch = new Float64Array(count);
	splineSecondDerivatives(t, x, mx, scratch);
	splineSecondDerivatives(t, z, mz, scratch);
	return { t, x, z, mx, mz, tLeadingEdge: t[le], gap, closure };
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

/** Signed area of quad (a, b, c, d) in the x-z plane. */
function quadArea(
	ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number,
): number {
	return 0.5 * ((ax * bz - bx * az) + (bx * cz - cx * bz) + (cx * dz - dx * cz) + (dx * az - ax * dz));
}

export function generateCGrid(geometry: CfdGeometrySnapshot, spec: CGridSpec): CGrid {
	const P = spec.surfaceCellsPerSide, J = spec.normalCells;
	if (!Number.isSafeInteger(P) || P < 8) invalid("surfaceCellsPerSide must be an integer >= 8");
	if (!Number.isSafeInteger(J) || J < 8) invalid("normalCells must be an integer >= 8");
	for (const key of ["firstCellHeight", "farfieldDistance", "wakeLength", "leadingEdgeSpacing", "trailingEdgeSpacing"] as const) {
		if (!(spec[key] > 0) || !Number.isFinite(spec[key])) invalid(`${key} must be finite and > 0`);
	}
	if (!(spec.wakeGrowth >= 1) || !Number.isFinite(spec.wakeGrowth)) invalid("wakeGrowth must be finite and >= 1");
	const h1 = spec.firstCellHeight;

	const body = bodyCurve(geometry, 4 * h1);
	const tEnd = body.t[body.t.length - 1];

	// --- surface distribution: lower TE → LE (P cells), LE → upper TE (P cells)
	const B = 2 * P;
	const bodyX = new Float64Array(B + 1), bodyZ = new Float64Array(B + 1);
	{
		const frac = new Float64Array(P + 1);
		const lowerLen = body.tLeadingEdge, upperLen = tEnd - body.tLeadingEdge;
		const te = spec.trailingEdgeSpacing, le = spec.leadingEdgeSpacing;
		let k = 0;
		const place = (index: number, tq: number) => {
			while (k < body.t.length - 2 && body.t[k + 1] < tq) k++;
			while (k > 0 && body.t[k] > tq) k--;
			bodyX[index] = splineEval(body.t, body.x, body.mx, k, tq);
			bodyZ[index] = splineEval(body.t, body.z, body.mz, k, tq);
		};
		vinokurDistribution(P, te / lowerLen, le / lowerLen, frac);
		for (let s = 0; s <= P; s++) place(s, frac[s] * lowerLen);
		vinokurDistribution(P, le / upperLen, te / upperLen, frac);
		for (let s = 1; s <= P; s++) place(P + s, body.tLeadingEdge + frac[s] * upperLen);
		// Keep the exact trailing-edge points.
		bodyX[0] = body.x[0]; bodyZ[0] = body.z[0];
		bodyX[B] = body.x[body.x.length - 1]; bodyZ[B] = body.z[body.z.length - 1];
	}

	// --- wake stations: x_k = TE + cumulative geometric spacing
	const dTe = spec.trailingEdgeSpacing;
	let W = spec.wakeGrowth === 1
		? Math.ceil(spec.wakeLength / dTe)
		: Math.ceil(Math.log(spec.wakeLength * (spec.wakeGrowth - 1) / dTe + 1) / Math.log(spec.wakeGrowth));
	if (W < 4) W = 4;
	const wakeRatio = geometricRatio(dTe, W, spec.wakeLength);
	const wakeOffset = new Float64Array(W + 1); // distance downstream of TE
	{
		let d = dTe;
		for (let k = 1; k <= W; k++) { wakeOffset[k] = wakeOffset[k - 1] + d; d *= wakeRatio; }
		wakeOffset[W] = spec.wakeLength;
	}

	const ni = 2 * W + B + 1, nj = J + 1;
	const bodyStart = W, bodyEnd = W + B;
	const x = new Float64Array(ni * nj), z = new Float64Array(ni * nj);
	const lowerTeX = bodyX[0], lowerTeZ = bodyZ[0], upperTeX = bodyX[B], upperTeZ = bodyZ[B];
	for (let i = 0; i < W; i++) { x[i] = lowerTeX + wakeOffset[W - i]; z[i] = lowerTeZ; }
	for (let s = 0; s <= B; s++) { x[W + s] = bodyX[s]; z[W + s] = bodyZ[s]; }
	for (let k = 1; k <= W; k++) { x[bodyEnd + k] = upperTeX + wakeOffset[k]; z[bodyEnd + k] = upperTeZ; }

	// --- wall/wake normals (left of the C direction = into the fluid),
	// smoothed in arc length near the trailing edges. Each TE is a concave
	// corner of half the wedge angle; unsmoothed, the body and wake lines
	// beside it converge and cross within a few hundredths of a chord.
	const arc = new Float64Array(ni);
	for (let i = 1; i < ni; i++) arc[i] = arc[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
	const rawX = new Float64Array(ni), rawZ = new Float64Array(ni);
	for (let i = 0; i < ni; i++) {
		const a = i === 0 ? 0 : i - 1, b = i === ni - 1 ? ni - 1 : i + 1;
		const ux = x[b] - x[a], uz = z[b] - z[a];
		const len = Math.hypot(ux, uz) || 1;
		rawX[i] = -uz / len;
		rawZ[i] = ux / len;
	}
	// Wake lines stay exactly vertical. Body normals near each trailing edge
	// blend toward the wake direction (vertical, outward) so lines reach the
	// TE parallel to the wake lines instead of converging on them; the
	// wall-normal tilt this costs is at most half the TE wedge angle.
	const nx = new Float64Array(ni), nz = new Float64Array(ni);
	const teLow = arc[bodyStart], teUp = arc[bodyEnd];
	for (let i = 0; i < ni; i++) {
		if (i < bodyStart) { nx[i] = 0; nz[i] = -1; continue; }
		if (i > bodyEnd) { nx[i] = 0; nz[i] = 1; continue; }
		const lower = arc[i] - teLow <= teUp - arc[i];
		const fromTe = lower ? arc[i] - teLow : teUp - arc[i];
		const w = Math.exp(-((fromTe / TE_BLEND) ** 2));
		const bx = (1 - w) * rawX[i], bz = (1 - w) * rawZ[i] + w * (lower ? -1 : 1);
		const len = Math.hypot(bx, bz) || 1;
		nx[i] = bx / len;
		nz[i] = bz / len;
	}

	// --- outer boundary: bottom line, semicircle around the section (radius
	// R about mid-chord), top line. Wake nodes go straight down/up to it, so
	// every wake cell is an exact rectangle: next to the cut those cells are
	// ~1e6:1, and any lean between neighbouring lines (even 0.02% in height)
	// moves their area centroids sideways enough to read as ~89° non-
	// orthogonal. Body nodes are spread from (x_TE, -R) round the arc to
	// (x_TE, R), with end spacing matching the first wake column.
	const xc = 0.5, R = spec.farfieldDistance + 0.5;
	const ox = new Float64Array(ni), oz = new Float64Array(ni), onx = new Float64Array(ni), onz = new Float64Array(ni);
	for (let i = 0; i < bodyStart; i++) { ox[i] = x[i]; oz[i] = -R; onx[i] = 0; onz[i] = -1; }
	for (let i = bodyEnd + 1; i < ni; i++) { ox[i] = x[i]; oz[i] = R; onx[i] = 0; onz[i] = 1; }
	{
		const xLow = x[bodyStart], xUp = x[bodyEnd];
		const lowLine = xLow - xc, upLine = xUp - xc, arcLen = Math.PI * R;
		const path = lowLine + arcLen + upLine;
		const frac = new Float64Array(B + 1);
		vinokurDistribution(B, (x[bodyStart - 1] - xLow) / path, (x[bodyEnd + 1] - xUp) / path, frac);
		for (let s = 0; s <= B; s++) {
			const d = frac[s] * path, i = bodyStart + s;
			if (d <= lowLine) {
				ox[i] = xLow - d; oz[i] = -R; onx[i] = 0; onz[i] = -1;
			} else if (d <= lowLine + arcLen) {
				const phi = -Math.PI / 2 - (d - lowLine) / R;
				ox[i] = xc + R * Math.cos(phi); oz[i] = R * Math.sin(phi);
				onx[i] = Math.cos(phi); onz[i] = Math.sin(phi);
			} else {
				ox[i] = xc + (d - lowLine - arcLen); oz[i] = R; onx[i] = 0; onz[i] = 1;
			}
		}
	}

	// --- Hermite lines, wall → outer boundary. Each line is sampled on a fine
	// geometric parameter table, then its J nodes are placed by true arc
	// length: first step exactly h1, geometric growth to the line's own
	// length. Equal wall distances on neighbouring lines keep the layer lines
	// smooth where curved body lines meet straight wake lines.
	const SUB = 8;
	const samples = SUB * J;
	const tTab = new Float64Array(samples + 1), sTab = new Float64Array(samples + 1);
	const txTab = new Float64Array(samples + 1), tzTab = new Float64Array(samples + 1);
	let wallGrowth = 0;
	for (let i = 0; i < ni; i++) {
		const p0x = x[i], p0z = z[i];
		const L = Math.hypot(ox[i] - p0x, oz[i] - p0z);
		const t0x = WALL_TANGENT_FRACTION * L * nx[i], t0z = WALL_TANGENT_FRACTION * L * nz[i];
		const t1x = L * onx[i], t1z = L * onz[i];
		// parameter table: geometric, first step well below h1's parameter
		const firstT = h1 / (4 * WALL_TANGENT_FRACTION * L);
		const tRatio = geometricRatio(firstT, samples, 1);
		let t = 0, dt = firstT;
		txTab[0] = p0x; tzTab[0] = p0z; tTab[0] = 0; sTab[0] = 0;
		for (let k = 1; k <= samples; k++) {
			t = k === samples ? 1 : t + dt;
			dt *= tRatio;
			const t2 = t * t, t3 = t2 * t;
			const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = 3 * t2 - 2 * t3, h11 = t3 - t2;
			txTab[k] = h00 * p0x + h10 * t0x + h01 * ox[i] + h11 * t1x;
			tzTab[k] = h00 * p0z + h10 * t0z + h01 * oz[i] + h11 * t1z;
			tTab[k] = t;
			sTab[k] = sTab[k - 1] + Math.hypot(txTab[k] - txTab[k - 1], tzTab[k] - tzTab[k - 1]);
		}
		const length = sTab[samples];
		const rho = geometricRatio(h1, J, length);
		if (i === bodyStart) wallGrowth = rho;
		let target = 0, ds = h1, k = 0;
		for (let j = 1; j <= J; j++) {
			target = j === J ? length : target + ds;
			ds *= rho;
			while (k < samples - 1 && sTab[k + 1] < target) k++;
			const f = (target - sTab[k]) / (sTab[k + 1] - sTab[k]);
			x[j * ni + i] = txTab[k] + f * (txTab[k + 1] - txTab[k]);
			z[j * ni + i] = tzTab[k] + f * (tzTab[k + 1] - tzTab[k]);
		}
	}

	// --- every cell must keep the orientation of the first one
	const sign = Math.sign(quadArea(x[0], z[0], x[1], z[1], x[ni + 1], z[ni + 1], x[ni], z[ni])) || 1;
	for (let j = 0; j < J; j++) {
		for (let i = 0; i < ni - 1; i++) {
			const a = j * ni + i, c = a + ni;
			const area = quadArea(x[a], z[a], x[a + 1], z[a + 1], x[c + 1], z[c + 1], x[c], z[c]);
			if (!(area * sign > 0)) {
				invalid(`grid lines crossed at layer ${j + 1}, C index ${i} of ${ni} `
					+ `(x=${x[a].toFixed(4)}, z=${z[a].toFixed(4)})`);
			}
		}
	}

	// --- blunt trailing edge: structured gap block between the wake lines,
	// graded so its cells next to each wake line match the C-grid's h1 cells.
	let G = 0;
	let gapX = new Float64Array(0), gapZ = new Float64Array(0);
	if (body.gap > 0) {
		const r = Math.max(1.05, Math.min(1.3, wallGrowth));
		const half = 0.5 * body.gap;
		G = 2 * Math.ceil(Math.log(1 + half * (r - 1) / h1) / Math.log(r));
		G = Math.max(4, Math.min(96, G));
		gapX = new Float64Array((W + 1) * (G + 1));
		gapZ = new Float64Array((W + 1) * (G + 1));
		const frac = new Float64Array(G + 1);
		for (let k = 0; k <= W; k++) {
			const lower = bodyStart - k, upper = bodyEnd + k; // C indices at j = 0
			const xl = x[lower], zl = z[lower], xu = x[upper], zu = z[upper];
			const span = Math.hypot(xu - xl, zu - zl);
			const end = Math.min(h1, span / G) / span;
			vinokurDistribution(G, end, end, frac);
			for (let m = 0; m <= G; m++) {
				gapX[k * (G + 1) + m] = xl + (xu - xl) * frac[m];
				gapZ[k * (G + 1) + m] = zl + (zu - zl) * frac[m];
			}
		}
	}

	return Object.freeze({
		spec, ni, nj, x, z, wakeCells: W, bodyStart, bodyEnd, gapCells: G, gapX, gapZ,
		trailingEdgeClosure: body.closure,
	});
}
