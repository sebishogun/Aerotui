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
 * Construction is closed-form, not marched: each grid line is a two-scale
 * curve from a wall/wake node to a point on a C-shaped outer boundary. It
 * leaves the wall along the (smoothed) normal — so the first cell is exactly
 * `firstCellHeight` and orthogonal — then decays exponentially over a fixed
 * chord-scale length (`WALL_BLEND_LENGTH`) onto the straight ray to its outer
 * boundary node. Keeping the normal-blend scale bounded in chord units rather
 * than proportional to the farfield radius prevents trailing-edge lines from
 * crossing at large domains (50c–500c). Wake lines share identical vertical
 * layer heights so the high-aspect-ratio near-wake cells remain exact
 * rectangles, while fanning smoothly in x toward matched farfield spacing so
 * outer trailing-edge cells stay low-aspect-ratio and well-conditioned.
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

/** Chord-scale decay length over which wall-normal curves bend into farfield rays. */
const WALL_BLEND_LENGTH = 0.15;
/** Outer-boundary TE spacing as a fraction of the mean wake/body outer cell spacing. */
const OUTER_TE_STRETCH = 0.35;
/** Arc length over which body normals blend into the wake-line direction at each TE. */
const TE_BLEND = 0.1;

/** Cancellation-free value of `x + expm1(-x)` for x >= 0 (= x²/2 - x³/6 + ...). */
function expResidual(x: number): number {
	return x < 1e-4 ? 0.5 * x * x * (1 - x / 3) : x + Math.expm1(-x);
}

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
	// R about mid-chord), top line. Outer TE spacing scales gently with the
	// domain size (never smaller than dTe, never wider than the mean outer
	// spacing) so cells near (x_TE, ±R) remain well-conditioned even at
	// 50c–500c farfields while matching seamlessly across the TE line.
	const xc = 0.5, R = spec.farfieldDistance + 0.5;
	const xLow = x[bodyStart], xUp = x[bodyEnd];
	const lowLine = xLow - xc, upLine = xUp - xc, arcLen = Math.PI * R;
	const bodyOuterPath = lowLine + arcLen + upLine;
	const minMeanOuter = Math.min(spec.wakeLength / W, bodyOuterPath / B);
	const dOuterTe = Math.min(minMeanOuter, Math.max(dTe, minMeanOuter * OUTER_TE_STRETCH));
	const ox = new Float64Array(ni), oz = new Float64Array(ni);
	{
		const wakeOuterRatio = geometricRatio(dOuterTe, W, spec.wakeLength);
		let pos = 0, step = dOuterTe;
		ox[bodyStart] = xLow; oz[bodyStart] = -R;
		ox[bodyEnd] = xUp; oz[bodyEnd] = R;
		for (let k = 1; k <= W; k++) {
			pos = k === W ? spec.wakeLength : pos + step;
			step *= wakeOuterRatio;
			ox[bodyStart - k] = xLow + pos; oz[bodyStart - k] = -R;
			ox[bodyEnd + k] = xUp + pos; oz[bodyEnd + k] = R;
		}
		const frac = new Float64Array(B + 1);
		vinokurDistribution(B, dOuterTe / bodyOuterPath, dOuterTe / bodyOuterPath, frac);
		for (let s = 1; s < B; s++) {
			const d = frac[s] * bodyOuterPath, i = bodyStart + s;
			if (d <= lowLine) {
				ox[i] = xLow - d; oz[i] = -R;
			} else if (d <= lowLine + arcLen) {
				const phi = -Math.PI / 2 - (d - lowLine) / R;
				ox[i] = xc + R * Math.cos(phi); oz[i] = R * Math.sin(phi);
			} else {
				ox[i] = xc + (d - lowLine - arcLen); oz[i] = R;
			}
		}
	}

	// --- wake columns: shared vertical layer heights (exact h1, geometric
	// growth to ±R) so every near-wake cell is strictly horizontal (zero
	// centroid shift across ~1e6:1 shear-layer cells), with the same two-scale
	// horizontal blend g(u) used on the body so width matches continuously
	// across the vertical TE line (i = bodyStart, bodyEnd). Outflow edges
	// (i = 0, ni - 1) have ox[i] === x[i] and stay strictly vertical.
	const lowDepth = R + lowerTeZ, upDepth = R - upperTeZ;
	const rhoLow = geometricRatio(h1, J, lowDepth);
	const rhoUp = geometricRatio(h1, J, upDepth);
	const wallGrowth = rhoLow;
	const zWakeLow = new Float64Array(J + 1), zWakeUp = new Float64Array(J + 1);
	{
		let sL = 0, dsL = h1, sU = 0, dsU = h1;
		zWakeLow[0] = lowerTeZ; zWakeUp[0] = upperTeZ;
		for (let j = 1; j <= J; j++) {
			sL = j === J ? lowDepth : sL + dsL; dsL *= rhoLow;
			sU = j === J ? upDepth : sU + dsU; dsU *= rhoUp;
			zWakeLow[j] = lowerTeZ - sL;
			zWakeUp[j] = upperTeZ + sU;
		}
	}
	{
		const effEllLow = Math.min(WALL_BLEND_LENGTH, 0.15 * lowDepth);
		const ellFracLow = effEllLow / lowDepth;
		for (let i = 0; i < bodyStart; i++) {
			const x0 = x[i], dxOuter = ox[i] - x0;
			for (let j = 1; j <= J; j++) {
				const r = lowerTeZ - zWakeLow[j];
				const u = r / lowDepth;
				const oneMinusU = 1 - u;
				const g = u * u * (2 - u) + ellFracLow * oneMinusU * oneMinusU * expResidual(r / effEllLow);
				x[j * ni + i] = x0 + g * dxOuter;
				z[j * ni + i] = zWakeLow[j];
			}
		}
		const effEllUp = Math.min(WALL_BLEND_LENGTH, 0.15 * upDepth);
		const ellFracUp = effEllUp / upDepth;
		for (let i = bodyEnd + 1; i < ni; i++) {
			const x0 = x[i], dxOuter = ox[i] - x0;
			for (let j = 1; j <= J; j++) {
				const r = zWakeUp[j] - upperTeZ;
				const u = r / upDepth;
				const oneMinusU = 1 - u;
				const g = u * u * (2 - u) + ellFracUp * oneMinusU * oneMinusU * expResidual(r / effEllUp);
				x[j * ni + i] = x0 + g * dxOuter;
				z[j * ni + i] = zWakeUp[j];
			}
		}
	}

	// --- body columns (bodyStart .. bodyEnd): two-scale exponential
	// normal-to-radial curves, P(u) = P0 + u·D + ell·(1 - exp(-u·L/ell))·(1 - u)²·(n - dHat).
	// Leaves the wall along unit normal n regardless of R, decays onto the
	// straight ray to (ox, oz) over chord-scale WALL_BLEND_LENGTH, and places J
	// nodes by true arc length starting at exact h1.
	const SUB = 8;
	const samples = SUB * J;
	const sTab = new Float64Array(samples + 1);
	const txTab = new Float64Array(samples + 1), tzTab = new Float64Array(samples + 1);
	for (let i = bodyStart; i <= bodyEnd; i++) {
		const p0x = x[i], p0z = z[i];
		const dxLine = ox[i] - p0x, dzLine = oz[i] - p0z;
		const L = Math.hypot(dxLine, dzLine);
		const dHatX = dxLine / L, dHatZ = dzLine / L;
		const diffX = nx[i] - dHatX, diffZ = nz[i] - dHatZ;
		const effEll = Math.min(WALL_BLEND_LENGTH, 0.15 * L);
		const firstU = h1 / (4 * L);
		const uRatio = geometricRatio(firstU, samples, 1);
		let u = 0, du = firstU;
		txTab[0] = p0x; tzTab[0] = p0z; sTab[0] = 0;
		for (let k = 1; k <= samples; k++) {
			u = k === samples ? 1 : u + du;
			du *= uRatio;
			const r = u * L;
			const oneMinusU = 1 - u;
			const decay = effEll * -Math.expm1(-r / effEll) * oneMinusU * oneMinusU;
			txTab[k] = p0x + u * dxLine + decay * diffX;
			tzTab[k] = p0z + u * dzLine + decay * diffZ;
			sTab[k] = sTab[k - 1] + Math.hypot(txTab[k] - txTab[k - 1], tzTab[k] - tzTab[k - 1]);
		}
		const length = sTab[samples];
		const rho = geometricRatio(h1, J, length);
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
