/**
 * Prandtl Lifting-Line 3D Finite-Wing Analyzer
 *
 * Fast, zero-dependency 3D finite-wing aerodynamics coupled directly to AeroTUI's
 * 2D airfoil polars (NeuralFoil, XFOIL, or analytical) or explicit section properties.
 *
 * Numerics:
 * - Odd Fourier series representation of spanwise circulation Γ(θ) for symmetric wings:
 *     Γ(θ) = 2·b·V∞ · Σ_{k=0}^{M-1} A_{2k+1} · sin((2k+1)·θ)
 * - Collocation matrix depends only on planform + section lift slope a₀, so LU
 *   factorization with partial pivoting in contiguous Float64Array is hoisted ONCE
 *   and reused across every α in a polar sweep (zero per-station allocation).
 * - Exact closed-form integrals for CL, induced drag CDi, Oswald/span efficiency e,
 *   and half-wing root bending moment coefficient CM_root.
 * - Spanwise viscous profile drag CDp and local section stall progression c_l(η)/c_l,max
 *   evaluated across cosine-spaced stations from root (η = 0) to tip (η → 1).
 */

import { generatePolar } from "./router";
import { computeFlightConditions, type FlightConditions } from "../core/atmosphere";
import { createAirfoil } from "../core/airfoil";
import type { AeroResult, Airfoil, EngineType } from "../core/types";
import {
	ensureDatabaseInitialized,
	getAirfoilByIdAsync,
	searchAirfoilsAsync,
	toAirfoil,
} from "../data/airfoil-database";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_MODES = 25;
const MIN_MODES = 5;
const MAX_MODES = 60;
const MAX_SWEEP_POINTS = 61;

export type WingPlanformType = "trapezoidal" | "elliptic";
export type StallRiskPattern = "root-first (benign)" | "mid-span" | "tip-first (wing-drop risk)";

export interface WingGeometryInput {
	/** Wingspan b (m) */
	readonly span: number;
	/** Root chord c_r (m). Supply either rootChord or aspectRatio. */
	readonly rootChord?: number;
	/** Aspect ratio AR = b²/S. Used when rootChord is omitted. */
	readonly aspectRatio?: number;
	/** Taper ratio λ = c_tip / c_root (trapezoidal planform; default 1.0). */
	readonly taperRatio?: number;
	/** Planform shape: "trapezoidal" (default) or "elliptic". */
	readonly planform?: WingPlanformType;
	/** Linear geometric twist at wingtip relative to root (deg; negative = washout, default 0). */
	readonly twistDeg?: number;
}

export interface WingGeometrySummary {
	readonly planform: WingPlanformType;
	readonly span: number;
	readonly rootChord: number;
	readonly tipChord: number;
	readonly taperRatio: number;
	readonly twistDeg: number;
	readonly wingArea: number;
	readonly aspectRatio: number;
	readonly meanAerodynamicChord: number;
	readonly meanGeometricChord: number;
}

export interface SectionAeroProperties {
	/** Source label (airfoil name or "analytical-section") */
	readonly label: string;
	/** 2D lift-curve slope a₀ = dcl/dα (1/rad), typically ~2π */
	readonly clAlphaPerRad: number;
	/** Zero-lift angle of attack α_{L=0} (deg) */
	readonly alphaZeroLiftDeg: number;
	/** Minimum 2D profile drag coefficient c_{d,0} */
	readonly cd0: number;
	/** Maximum 2D section lift coefficient c_{l,max} */
	readonly clMax: number;
	/** Angle of attack at c_{l,max} (deg) */
	readonly alphaClMaxDeg: number;
	/** 2D pitching moment coefficient at zero lift (quarter-chord) */
	readonly cm0: number;
	/** Analysis engine source (e.g. "neuralfoil", "xfoil", "analytical", "custom") */
	readonly engineSource: string;
	/** Optional sorted 2D polar tables (contiguous Float64Arrays for O(log N) interpolation) */
	readonly polarAlphaDeg?: Float64Array;
	readonly polarCl?: Float64Array;
	readonly polarCd?: Float64Array;
	readonly polarCm?: Float64Array;
}

export interface WingAnalysisRequest {
	readonly geometry: WingGeometryInput;
	/** Airfoil name (UIUC or NACA 4-digit) to couple 2D section aerodynamics */
	readonly airfoil?: string | Airfoil;
	/** Explicit section properties (used directly if airfoil is omitted) */
	readonly section?: {
		readonly clAlphaPerRad?: number;
		readonly alphaZeroLiftDeg?: number;
		readonly cd0?: number;
		readonly clMax?: number;
		readonly cm0?: number;
	};
	/** Root geometric angle of attack α (deg) for single-point evaluation (default 4°) */
	readonly alphaDeg?: number;
	/** Optional polar sweep range */
	readonly sweep?: {
		readonly start: number;
		readonly end: number;
		readonly step: number;
	};
	/** Reynolds number at MAC (optional if airspeedMs is supplied; default 5e5) */
	readonly Re?: number;
	/** Optional true airspeed (m/s) for dimensional lift, drag, power, root bending moment, and ISA Re/Mach */
	readonly airspeedMs?: number;
	/** Optional ISA geometric altitude (m, default 0) when airspeedMs is supplied */
	readonly altitudeM?: number;
	/** Optional ISA temperature offset (K, default 0) */
	readonly deltaTempK?: number;
	/** Optional Mach number override (ignored when airspeedMs is provided) */
	readonly Mach?: number;
	/** 2D airfoil polar engine ("auto" | "neuralfoil" | "xfoil" | "analytical") */
	readonly engine?: "auto" | "neuralfoil" | "xfoil" | "analytical";
	/** Number of odd Fourier harmonics / half-span stations (5..60, default 25) */
	readonly modes?: number;
	readonly signal?: AbortSignal;
}

export interface SpanwiseStation {
	/** Normalized half-span η = 2y / b ∈ [0, 1) (0 = root, → 1 = tip) */
	readonly eta: number;
	/** Physical spanwise coordinate y (m) */
	readonly y: number;
	/** Local chord c(y) (m) */
	readonly chord: number;
	/** Local geometric twist relative to root (deg) */
	readonly twistDeg: number;
	/** Local section lift coefficient c_l(y) */
	readonly cl: number;
	/** Elliptic reference lift coefficient c_{l,elliptic}(y) at same total CL */
	readonly clElliptic: number;
	/** Local wing loading c(y)·c_l(y) / (MAC·CL) */
	readonly normalizedLoad: number;
	/** Induced angle of attack α_i(y) (deg) */
	readonly alphaInducedDeg: number;
	/** Effective 2D section angle of attack α_eff(y) (deg) */
	readonly alphaEffectiveDeg: number;
	/** Local 2D viscous profile drag c_{d,p}(y) */
	readonly cdProfile: number;
	/** Local stall utilization ratio c_l(y) / c_{l,max} */
	readonly stallUtilization: number;
}

export interface DimensionalLoads {
	/** Total wing lift L (N) */
	readonly liftN: number;
	/** Total wing drag D (N) */
	readonly dragN: number;
	/** Induced drag force D_i (N) */
	readonly inducedDragN: number;
	/** Viscous profile drag force D_p (N) */
	readonly profileDragN: number;
	/** Half-wing root bending moment M_root (N·m) */
	readonly rootBendingMomentNm: number;
	/** Total aerodynamic drag power P = D · V (W) */
	readonly totalPowerW: number;
	/** Induced power P_i = D_i · V (W) */
	readonly inducedPowerW: number;
	/** Wing loading W/S = L / S (N/m²) */
	readonly wingLoadingNM2: number;
}

export interface WingOperatingPoint {
	readonly alphaDeg: number;
	readonly CL: number;
	readonly CDi: number;
	readonly CDp: number;
	readonly CD: number;
	readonly LD: number;
	/** Oswald / span efficiency factor e = 1 / (1 + δ) (null when |CL| < 1e-6) */
	readonly spanEfficiency: number | null;
	/** Induced drag factor δ = (1 / e) - 1 */
	readonly inducedDragFactor: number;
	/** Half-wing root bending moment coefficient CM_root = M_root / (q · S · b) */
	readonly rootBendingCoeff: number;
	/** Spanwise center of pressure on half-wing η_CP = y_CP / (b/2) (0.4244 = elliptic) */
	readonly spanwiseCpEta: number | null;
	/** Peak local section c_l along the span */
	readonly peakLocalCl: number;
	/** Normalized span station η where stall first occurs */
	readonly criticalEta: number;
	/** Peak stall utilization max(c_l / c_{l,max}) (>= 1.0 indicates local section stall) */
	readonly peakStallUtilization: number;
	/** Whether any span station exceeds 2D section c_{l,max} */
	readonly hasLocalStall: boolean;
	/** Qualitative stall safety classification */
	readonly stallPattern: StallRiskPattern;
	/** Spanwise distribution from root (η = 0) to tip (η → 1) */
	readonly stations: readonly SpanwiseStation[];
	/** Dimensional forces/moments when airspeedMs was provided */
	readonly dimensional: DimensionalLoads | null;
}

export interface WingPolarPoint {
	readonly alphaDeg: number;
	readonly CL: number;
	readonly CDi: number;
	readonly CDp: number;
	readonly CD: number;
	readonly LD: number;
	readonly spanEfficiency: number | null;
	readonly peakLocalCl: number;
	readonly criticalEta: number;
	readonly hasLocalStall: boolean;
}

export interface WingPolarSummary {
	readonly points: readonly WingPolarPoint[];
	/** 3D wing lift-curve slope dCL/dα (1/rad) */
	readonly clAlpha3DPerRad: number;
	/** Wing zero-lift AoA (deg) */
	readonly alphaZeroLiftDeg: number;
	/** Maximum pre-stall 3D wing CL (first-section stall criterion) */
	readonly clMaxWing: number;
	/** Angle of attack at first-section stall onset (deg) */
	readonly alphaStallDeg: number;
	/** Span station η of initial stall */
	readonly stallOnsetEta: number;
	/** Qualitative stall progression classification */
	readonly stallPattern: StallRiskPattern;
	/** Peak 3D wing L/D */
	readonly ldMax: number;
	/** Angle of attack at peak L/D (deg) */
	readonly alphaLdMaxDeg: number;
	/** Minimum total 3D wing CD */
	readonly cdMin: number;
}

export interface WingAnalysisReport {
	readonly geometry: WingGeometrySummary;
	readonly section: {
		readonly label: string;
		readonly clAlphaPerRad: number;
		readonly alphaZeroLiftDeg: number;
		readonly cd0: number;
		readonly clMax: number;
		readonly cm0: number;
		readonly engineSource: string;
	};
	readonly conditions: {
		readonly Re: number;
		readonly Mach: number;
		readonly modes: number;
		readonly flight: FlightConditions | null;
	};
	readonly point: WingOperatingPoint;
	readonly polar: WingPolarSummary | null;
	readonly elapsedMs: number;
}

function round(val: number, digits: number): number {
	return Number.isFinite(val) ? Number(val.toFixed(digits)) : 0;
}

/** Validate and derive complete planform geometry from user input. */
export function resolveWingGeometry(input: WingGeometryInput): WingGeometrySummary {
	if (!Number.isFinite(input.span) || input.span <= 0) {
		throw new Error("Wing span must be a finite positive number (m)");
	}
	const planform: WingPlanformType = input.planform ?? "trapezoidal";
	if (planform !== "trapezoidal" && planform !== "elliptic") {
		throw new Error(`Invalid planform "${String(planform)}" (expected "trapezoidal" or "elliptic")`);
	}
	const twistDeg = input.twistDeg ?? 0;
	if (!Number.isFinite(twistDeg) || Math.abs(twistDeg) > 30) {
		throw new Error("twistDeg must be a finite angle in [-30, 30] deg");
	}

	const taperRatio = planform === "elliptic" ? 0 : (input.taperRatio ?? 1.0);
	if (planform === "trapezoidal" && (!Number.isFinite(taperRatio) || taperRatio <= 0 || taperRatio > 2.5)) {
		throw new Error("taperRatio must be a finite number in (0, 2.5]");
	}

	let rootChord: number;
	if (input.rootChord !== undefined) {
		if (!Number.isFinite(input.rootChord) || input.rootChord <= 0) {
			throw new Error("rootChord must be a finite positive number (m)");
		}
		rootChord = input.rootChord;
	} else if (input.aspectRatio !== undefined) {
		if (!Number.isFinite(input.aspectRatio) || input.aspectRatio < 1 || input.aspectRatio > 60) {
			throw new Error("aspectRatio must be a finite number in [1, 60]");
		}
		const area = (input.span * input.span) / input.aspectRatio;
		rootChord =
			planform === "elliptic"
				? (4 * area) / (Math.PI * input.span)
				: (2 * area) / (input.span * (1 + taperRatio));
	} else {
		throw new Error("Specify either geometry.rootChord or geometry.aspectRatio");
	}

	const wingArea =
		planform === "elliptic"
			? (Math.PI / 4) * input.span * rootChord
			: 0.5 * input.span * rootChord * (1 + taperRatio);
	const aspectRatio = (input.span * input.span) / wingArea;
	if (aspectRatio < 1 || aspectRatio > 80) {
		throw new Error(`Resulting aspect ratio (${aspectRatio.toFixed(2)}) is outside Lifting-Line range [1, 80]`);
	}

	const tipChord = planform === "elliptic" ? 0 : rootChord * taperRatio;
	const meanGeometricChord = wingArea / input.span;
	const meanAerodynamicChord =
		planform === "elliptic"
			? (8 / (3 * Math.PI)) * rootChord
			: ((2 / 3) * rootChord * (1 + taperRatio + taperRatio * taperRatio)) / (1 + taperRatio);

	return {
		planform,
		span: input.span,
		rootChord,
		tipChord,
		taperRatio,
		twistDeg,
		wingArea,
		aspectRatio,
		meanAerodynamicChord,
		meanGeometricChord,
	};
}

function classifyStallPattern(eta: number): StallRiskPattern {
	if (eta < 0.4) return "root-first (benign)";
	if (eta < 0.7) return "mid-span";
	return "tip-first (wing-drop risk)";
}

/** Linear interpolation with edge clamping over contiguous Float64Arrays. */
function interpSorted(xs: Float64Array, ys: Float64Array, x: number): number {
	const n = xs.length;
	if (n === 0) return 0;
	if (x <= xs[0]) return ys[0];
	if (x >= xs[n - 1]) return ys[n - 1];
	let lo = 0;
	let hi = n - 1;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (xs[mid] <= x) lo = mid;
		else hi = mid;
	}
	const span = xs[hi] - xs[lo];
	if (span <= 1e-12) return ys[lo];
	const t = (x - xs[lo]) / span;
	return ys[lo] + t * (ys[hi] - ys[lo]);
}

/** Extract linear 2D section slope a₀, α_{L=0}, c_{d,0}, c_{l,max}, and packed polar arrays. */
export function extractSectionFromPolar(
	label: string,
	engineSource: string,
	points: readonly AeroResult[],
): SectionAeroProperties {
	// Filter valid points and sort ascending by alpha.
	const valid: AeroResult[] = [];
	for (let i = 0; i < points.length; i++) {
		const p = points[i];
		if (Number.isFinite(p.alpha) && Number.isFinite(p.CL) && Number.isFinite(p.CD) && p.CD > 0) {
			valid.push(p);
		}
	}
	if (valid.length < 3) {
		throw new Error(`Insufficient valid 2D polar points (${valid.length}) for section "${label}"`);
	}
	valid.sort((a, b) => a.alpha - b.alpha);

	const n = valid.length;
	const polarAlphaDeg = new Float64Array(n);
	const polarCl = new Float64Array(n);
	const polarCd = new Float64Array(n);
	const polarCm = new Float64Array(n);

	let clMax = Number.NEGATIVE_INFINITY;
	let alphaClMaxDeg = 0;
	let cd0 = Number.POSITIVE_INFINITY;
	let bestZeroClDist = Number.POSITIVE_INFINITY;
	let cm0 = 0;

	for (let i = 0; i < n; i++) {
		const p = valid[i];
		const cm = Number.isFinite(p.CM) ? p.CM : 0;
		polarAlphaDeg[i] = p.alpha;
		polarCl[i] = p.CL;
		polarCd[i] = p.CD;
		polarCm[i] = cm;

		if (p.CL > clMax) {
			clMax = p.CL;
			alphaClMaxDeg = p.alpha;
		}
		if (p.CD < cd0) cd0 = p.CD;
		const absCl = Math.abs(p.CL);
		if (absCl < bestZeroClDist) {
			bestZeroClDist = absCl;
			cm0 = cm;
		}
	}

	// Ordinary least squares fit over linear pre-stall window [-4°, min(8°, α_CLmax - 2°)].
	const linearHi = Math.min(8, alphaClMaxDeg - 2);
	let sx = 0;
	let sy = 0;
	let sxx = 0;
	let sxy = 0;
	let count = 0;

	for (let i = 0; i < n; i++) {
		const aDeg = polarAlphaDeg[i];
		if (aDeg < -4 || aDeg > linearHi) continue;
		const x = aDeg * DEG_TO_RAD;
		const y = polarCl[i];
		sx += x;
		sy += y;
		sxx += x * x;
		sxy += x * y;
		count++;
	}

	// Fallback to broader pre-stall window if the strict linear band had < 2 points.
	if (count < 2) {
		sx = 0;
		sy = 0;
		sxx = 0;
		sxy = 0;
		count = 0;
		for (let i = 0; i < n; i++) {
			const aDeg = polarAlphaDeg[i];
			if (aDeg > alphaClMaxDeg) break;
			const x = aDeg * DEG_TO_RAD;
			const y = polarCl[i];
			sx += x;
			sy += y;
			sxx += x * x;
			sxy += x * y;
			count++;
		}
	}

	const denom = count * sxx - sx * sx;
	let clAlphaPerRad = denom > 1e-12 ? (count * sxy - sx * sy) / denom : 2 * Math.PI;
	if (!Number.isFinite(clAlphaPerRad) || clAlphaPerRad < 2.0 || clAlphaPerRad > 9.0) {
		clAlphaPerRad = 2 * Math.PI;
	}
	const intercept = count > 0 ? (sy - clAlphaPerRad * sx) / count : 0;
	const alphaZeroLiftDeg = (-intercept / clAlphaPerRad) * RAD_TO_DEG;

	return {
		label,
		clAlphaPerRad,
		alphaZeroLiftDeg,
		cd0,
		clMax,
		alphaClMaxDeg,
		cm0,
		engineSource,
		polarAlphaDeg,
		polarCl,
		polarCd,
		polarCm,
	};
}

/**
 * Reusable LU-factored Lifting-Line kernel (SoA typed arrays).
 * Factorizes the M×M collocation matrix ONCE, then solves any α in O(M²).
 */
class LiftingLineKernel {
	readonly M: number;
	readonly geom: WingGeometrySummary;
	readonly section: SectionAeroProperties;

	// Contiguous per-station arrays (length M, root i=0 to tip i=M-1)
	readonly theta: Float64Array;
	readonly sinTheta: Float64Array;
	readonly eta: Float64Array;
	readonly chord: Float64Array;
	readonly twistRad: Float64Array;
	readonly sinNTheta: Float64Array; // flat M × M: sin((2k+1)·θ_i)

	// LU decomposition of collocation matrix (in-place, partial pivoting)
	private readonly lu: Float64Array;
	private readonly piv: Int32Array;
	// Scratch buffers reused across solves (zero allocation per α)
	private readonly rhs: Float64Array;
	private readonly coeffs: Float64Array;

	constructor(geom: WingGeometrySummary, section: SectionAeroProperties, modes: number) {
		this.M = modes;
		this.geom = geom;
		this.section = section;

		this.theta = new Float64Array(modes);
		this.sinTheta = new Float64Array(modes);
		this.eta = new Float64Array(modes);
		this.chord = new Float64Array(modes);
		this.twistRad = new Float64Array(modes);
		this.sinNTheta = new Float64Array(modes * modes);
		this.lu = new Float64Array(modes * modes);
		this.piv = new Int32Array(modes);
		this.rhs = new Float64Array(modes);
		this.coeffs = new Float64Array(modes);

		const a0 = section.clAlphaPerRad;
		const fourB = 4 * geom.span;

		for (let i = 0; i < modes; i++) {
			// Root-to-tip cosine stations: i=0 -> θ=π/2 (η=0 root), i=M-1 -> θ=π/(2M) (near tip)
			const th = ((modes - i) * Math.PI) / (2 * modes);
			const s = Math.sin(th);
			const e = Math.cos(th);
			const c =
				geom.planform === "elliptic"
					? geom.rootChord * s
					: geom.rootChord * (1 - (1 - geom.taperRatio) * e);

			this.theta[i] = th;
			this.sinTheta[i] = s;
			this.eta[i] = e;
			this.chord[i] = c;
			this.twistRad[i] = geom.twistDeg * e * DEG_TO_RAD;

			const muInv = fourB / (a0 * c);
			const rowOffset = i * modes;
			for (let k = 0; k < modes; k++) {
				const n = 2 * k + 1;
				const sn = Math.sin(n * th);
				this.sinNTheta[rowOffset + k] = sn;
				this.lu[rowOffset + k] = sn * (muInv + n / s);
			}
		}

		this.factorizeLU();
	}

	private factorizeLU(): void {
		const M = this.M;
		const lu = this.lu;
		const piv = this.piv;
		for (let i = 0; i < M; i++) piv[i] = i;

		for (let k = 0; k < M; k++) {
			let maxRow = k;
			let maxVal = Math.abs(lu[k * M + k]);
			for (let i = k + 1; i < M; i++) {
				const v = Math.abs(lu[i * M + k]);
				if (v > maxVal) {
					maxVal = v;
					maxRow = i;
				}
			}
			if (maxVal < 1e-14) {
				throw new Error("Lifting-line collocation matrix is singular for the given planform");
			}
			if (maxRow !== k) {
				const tmpP = piv[k];
				piv[k] = piv[maxRow];
				piv[maxRow] = tmpP;
				const rowK = k * M;
				const rowMax = maxRow * M;
				for (let j = 0; j < M; j++) {
					const tmp = lu[rowK + j];
					lu[rowK + j] = lu[rowMax + j];
					lu[rowMax + j] = tmp;
				}
			}
			const pivot = lu[k * M + k];
			for (let i = k + 1; i < M; i++) {
				const factor = lu[i * M + k] / pivot;
				lu[i * M + k] = factor;
				const rowI = i * M;
				const rowK = k * M;
				for (let j = k + 1; j < M; j++) {
					lu[rowI + j] -= factor * lu[rowK + j];
				}
			}
		}
	}

	private solveCoeffs(alphaRootDeg: number): void {
		const M = this.M;
		const lu = this.lu;
		const piv = this.piv;
		const rhs = this.rhs;
		const x = this.coeffs;

		const alphaBaseRad = (alphaRootDeg - this.section.alphaZeroLiftDeg) * DEG_TO_RAD;
		for (let i = 0; i < M; i++) {
			rhs[i] = alphaBaseRad + this.twistRad[i];
		}

		// Forward substitution (L·y = P·b)
		for (let i = 0; i < M; i++) {
			let sum = rhs[piv[i]];
			const rowI = i * M;
			for (let j = 0; j < i; j++) {
				sum -= lu[rowI + j] * x[j];
			}
			x[i] = sum;
		}
		// Back substitution (U·A = y)
		for (let i = M - 1; i >= 0; i--) {
			let sum = x[i];
			const rowI = i * M;
			for (let j = i + 1; j < M; j++) {
				sum -= lu[rowI + j] * x[j];
			}
			x[i] = sum / lu[rowI + i];
		}
	}

	/** Evaluate a single angle of attack; optionally populate full station breakdown. */
	evaluate(
		alphaRootDeg: number,
		flight: FlightConditions | null,
		includeStations: true,
	): WingOperatingPoint;
	evaluate(
		alphaRootDeg: number,
		flight: FlightConditions | null,
		includeStations: false,
	): WingPolarPoint;
	evaluate(
		alphaRootDeg: number,
		flight: FlightConditions | null,
		includeStations: boolean,
	): WingOperatingPoint | WingPolarPoint {
		this.solveCoeffs(alphaRootDeg);

		const M = this.M;
		const A = this.coeffs;
		const AR = this.geom.aspectRatio;
		const span = this.geom.span;
		const area = this.geom.wingArea;
		const mac = this.geom.meanAerodynamicChord;
		const section = this.section;

		// Exact closed-form aerodynamic integrals from odd Fourier coefficients A_{2k+1}.
		const A1 = A[0];
		const CL = Math.PI * AR * A1;
		let sumNAsq = 0;
		let cmRootSum = 0;
		for (let k = 0; k < M; k++) {
			const n = 2 * k + 1;
			const ak = A[k];
			sumNAsq += n * ak * ak;
			// Exact integral: ∫_0^(π/2) sin(nθ)·sin(θ)·cos(θ) dθ = (-1)^(k+1) / ((n-2)(n+2))
			const sign = (k & 1) === 0 ? -1 : 1;
			cmRootSum += (sign / ((n - 2) * (n + 2))) * ak;
		}
		const CDi = Math.PI * AR * sumNAsq;
		const rootBendingCoeff = AR * cmRootSum;

		let delta = 0;
		let spanEfficiency: number | null = null;
		if (Math.abs(CL) > 1e-6 && sumNAsq > 1e-18) {
			const ratio = sumNAsq / (A1 * A1);
			delta = Math.max(0, ratio - 1);
			spanEfficiency = 1 / (1 + delta);
		}
		const spanwiseCpEta = Math.abs(CL) > 1e-6 ? (4 * rootBendingCoeff) / CL : null;

		// Integrate spanwise viscous profile drag CDp via midpoint/trapezoidal rule in θ ∈ [0, π/2].
		// Stations are placed at θ_i = (M - i)·π/(2M) with uniform Δθ = π/(2M);
		// θ = π/2 (i=0, root) gets half-weight 0.5·Δθ, interior stations get Δθ,
		// and tip θ = 0 has sin(0) = 0 so contributes 0 identically.
		const dTheta = Math.PI / (2 * M);
		let cdpIntegral = 0;
		let peakLocalCl = Number.NEGATIVE_INFINITY;
		let criticalEta = 0;
		let peakStallUtilization = Number.NEGATIVE_INFINITY;

		const stations: SpanwiseStation[] = includeStations ? new Array<SpanwiseStation>(M) : [];
		const hasPolarCd =
			section.polarAlphaDeg !== undefined &&
			section.polarCd !== undefined &&
			section.polarAlphaDeg.length > 0;

		for (let i = 0; i < M; i++) {
			const rowOffset = i * M;
			const s = this.sinTheta[i];
			const e = this.eta[i];
			const c = this.chord[i];

			let gammaNorm = 0;
			let alphaInducedRad = 0;
			for (let k = 0; k < M; k++) {
				const n = 2 * k + 1;
				const term = A[k] * this.sinNTheta[rowOffset + k];
				gammaNorm += term;
				alphaInducedRad += n * term;
			}
			alphaInducedRad /= s;

			const cl = (4 * span * gammaNorm) / c;
			const alphaGeomDeg = alphaRootDeg + this.geom.twistDeg * e;
			const alphaInducedDeg = alphaInducedRad * RAD_TO_DEG;
			const alphaEffectiveDeg = alphaGeomDeg - alphaInducedDeg;

			const cdProfile = hasPolarCd
				? Math.max(1e-4, interpSorted(section.polarAlphaDeg!, section.polarCd!, alphaEffectiveDeg))
				: section.cd0;

			const weight = i === 0 ? 0.5 * dTheta : dTheta;
			cdpIntegral += cdProfile * c * s * weight;

			const stallUtil = section.clMax > 1e-6 ? cl / section.clMax : 0;
			if (stallUtil > peakStallUtilization) {
				peakStallUtilization = stallUtil;
				peakLocalCl = cl;
				criticalEta = e;
			}

			if (includeStations) {
				const clElliptic = ((4 * area) / (Math.PI * span * c)) * CL * s;
				const normalizedLoad = Math.abs(CL) > 1e-6 ? (c * cl) / (mac * CL) : 0;
				stations[i] = {
					eta: round(e, 4),
					y: round(0.5 * span * e, 4),
					chord: round(c, 4),
					twistDeg: round(this.geom.twistDeg * e, 3),
					cl: round(cl, 4),
					clElliptic: round(clElliptic, 4),
					normalizedLoad: round(normalizedLoad, 4),
					alphaInducedDeg: round(alphaInducedDeg, 3),
					alphaEffectiveDeg: round(alphaEffectiveDeg, 3),
					cdProfile: round(cdProfile, 5),
					stallUtilization: round(stallUtil, 4),
				};
			}
		}

		// CDp = (2/S) ∫_0^(b/2) cd(y)·c(y) dy = (b/S) ∫_0^(π/2) cd(θ)·c(θ)·sin(θ) dθ
		const CDp = (span / area) * cdpIntegral;
		const CD = CDp + CDi;
		const LD = CD > 1e-9 ? CL / CD : 0;
		const hasLocalStall = peakStallUtilization >= 1.0;

		if (!includeStations) {
			return {
				alphaDeg: round(alphaRootDeg, 3),
				CL: round(CL, 5),
				CDi: round(CDi, 6),
				CDp: round(CDp, 6),
				CD: round(CD, 6),
				LD: round(LD, 2),
				spanEfficiency: spanEfficiency !== null ? round(spanEfficiency, 5) : null,
				peakLocalCl: round(peakLocalCl, 4),
				criticalEta: round(criticalEta, 4),
				hasLocalStall,
			};
		}

		let dimensional: DimensionalLoads | null = null;
		if (flight) {
			const qS = flight.dynamicPressurePa * area;
			const liftN = qS * CL;
			const dragN = qS * CD;
			const inducedDragN = qS * CDi;
			const profileDragN = qS * CDp;
			const rootBendingMomentNm = qS * span * rootBendingCoeff;
			dimensional = {
				liftN: round(liftN, 2),
				dragN: round(dragN, 3),
				inducedDragN: round(inducedDragN, 3),
				profileDragN: round(profileDragN, 3),
				rootBendingMomentNm: round(rootBendingMomentNm, 2),
				totalPowerW: round(dragN * flight.airspeedMs, 2),
				inducedPowerW: round(inducedDragN * flight.airspeedMs, 2),
				wingLoadingNM2: round(liftN / area, 2),
			};
		}

		return {
			alphaDeg: round(alphaRootDeg, 3),
			CL: round(CL, 5),
			CDi: round(CDi, 6),
			CDp: round(CDp, 6),
			CD: round(CD, 6),
			LD: round(LD, 2),
			spanEfficiency: spanEfficiency !== null ? round(spanEfficiency, 5) : null,
			inducedDragFactor: round(delta, 5),
			rootBendingCoeff: round(rootBendingCoeff, 5),
			spanwiseCpEta: spanwiseCpEta !== null ? round(spanwiseCpEta, 5) : null,
			peakLocalCl: round(peakLocalCl, 4),
			criticalEta: round(criticalEta, 4),
			peakStallUtilization: round(peakStallUtilization, 4),
			hasLocalStall,
			stallPattern: classifyStallPattern(criticalEta),
			stations,
			dimensional,
		};
	}
}

async function resolveAirfoilInput(input: string | Airfoil): Promise<Airfoil> {
	if (typeof input !== "string") return input;
	const trimmed = input.trim();
	if (/^NACA\s*\d{4}$/i.test(trimmed)) {
		return createAirfoil(trimmed);
	}
	await ensureDatabaseInitialized();
	const byId = await getAirfoilByIdAsync(trimmed.toLowerCase().replace(/\s+/g, ""));
	if (byId) return byId;
	const matches = await searchAirfoilsAsync(trimmed, { limit: 10 });
	const lower = trimmed.toLowerCase();
	const exact = matches.find(
		(m) => m.name.toLowerCase() === lower || m.id.toLowerCase() === lower,
	);
	if (exact) return toAirfoil(exact);
	if (matches.length > 0) return toAirfoil(matches[0]);
	throw new Error(`Airfoil "${trimmed}" not found in database (or invalid NACA 4-digit code)`);
}

/**
 * Analyze a 3D finite wing via Prandtl Lifting-Line Theory, optionally coupled
 * directly to a 2D AeroTUI airfoil polar and ISO 2533 flight conditions.
 */
export async function analyzeWingLLT(request: WingAnalysisRequest): Promise<WingAnalysisReport> {
	const startedAt = performance.now();
	request.signal?.throwIfAborted();

	const geometry = resolveWingGeometry(request.geometry);
	const modes = Math.max(MIN_MODES, Math.min(MAX_MODES, Math.floor(request.modes ?? DEFAULT_MODES)));
	const alphaDeg = request.alphaDeg ?? 4;
	if (!Number.isFinite(alphaDeg) || Math.abs(alphaDeg) > 45) {
		throw new Error("alphaDeg must be a finite angle in [-45, 45] deg");
	}

	// Compute ISA flight conditions if airspeed is supplied.
	let flight: FlightConditions | null = null;
	if (request.airspeedMs !== undefined) {
		flight = computeFlightConditions({
			airspeedMs: request.airspeedMs,
			altitudeM: request.altitudeM ?? 0,
			chordM: geometry.meanAerodynamicChord,
			deltaTempK: request.deltaTempK ?? 0,
		});
	}

	const Re = request.Re ?? flight?.reynoldsNumber ?? 500_000;
	if (!Number.isFinite(Re) || Re < 1e3 || Re > 1e9) {
		throw new Error("Re must be a finite number in [1e3, 1e9]");
	}
	const Mach = flight ? flight.mach : (request.Mach ?? 0);
	if (!Number.isFinite(Mach) || Mach < 0 || Mach >= 0.85) {
		throw new Error("Prandtl Lifting-Line requires subsonic Mach in [0, 0.85)");
	}

	// Build 2D section model from airfoil polar or explicit analytical parameters.
	let section: SectionAeroProperties;
	if (request.airfoil !== undefined) {
		const af = await resolveAirfoilInput(request.airfoil);
		request.signal?.throwIfAborted();
		const engine: EngineType = request.engine ?? "auto";
		const polar = await generatePolar(
			af,
			{ start: -6, end: 18, step: 1 },
			Re,
			{ engine, Mach, signal: request.signal },
		);
		section = extractSectionFromPolar(af.name, polar.source, polar.points);
	} else {
		const s = request.section ?? {};
		const clAlphaPerRad = s.clAlphaPerRad ?? 2 * Math.PI;
		const alphaZeroLiftDeg = s.alphaZeroLiftDeg ?? 0;
		const cd0 = s.cd0 ?? 0.008;
		const clMax = s.clMax ?? 1.4;
		const cm0 = s.cm0 ?? 0;
		if (!Number.isFinite(clAlphaPerRad) || clAlphaPerRad <= 0) {
			throw new Error("section.clAlphaPerRad must be positive");
		}
		if (!Number.isFinite(cd0) || cd0 < 0) {
			throw new Error("section.cd0 must be non-negative");
		}
		if (!Number.isFinite(clMax) || clMax <= 0) {
			throw new Error("section.clMax must be positive");
		}
		section = {
			label: "analytical-section",
			clAlphaPerRad,
			alphaZeroLiftDeg,
			cd0,
			clMax,
			alphaClMaxDeg: alphaZeroLiftDeg + (clMax / clAlphaPerRad) * RAD_TO_DEG,
			cm0,
			engineSource: "analytical",
		};
	}

	// Factorize the collocation matrix ONCE and evaluate operating point + optional polar sweep.
	const kernel = new LiftingLineKernel(geometry, section, modes);
	const point = kernel.evaluate(alphaDeg, flight, true);

	let polar: WingPolarSummary | null = null;
	if (request.sweep) {
		const { start, end, step } = request.sweep;
		if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step) || step <= 0 || end < start) {
			throw new Error("Invalid wing sweep range (require finite start <= end and step > 0)");
		}
		const count = Math.floor((end - start) / step + 1e-9) + 1;
		if (count > MAX_SWEEP_POINTS) {
			throw new Error(`Wing sweep requests ${count} points; maximum is ${MAX_SWEEP_POINTS}`);
		}

		const pts: WingPolarPoint[] = new Array<WingPolarPoint>(count);
		let ldMax = Number.NEGATIVE_INFINITY;
		let alphaLdMaxDeg = start;
		let cdMin = Number.POSITIVE_INFINITY;
		let clMaxWing = Number.NEGATIVE_INFINITY;
		let alphaStallDeg = end;
		let stallOnsetEta = 0;
		let foundStall = false;

		for (let i = 0; i < count; i++) {
			const a = start + i * step;
			const wp = kernel.evaluate(a, flight, false);
			pts[i] = wp;

			if (wp.CD < cdMin) cdMin = wp.CD;
			if (!wp.hasLocalStall) {
				if (wp.LD > ldMax) {
					ldMax = wp.LD;
					alphaLdMaxDeg = wp.alphaDeg;
				}
				if (wp.CL > clMaxWing) {
					clMaxWing = wp.CL;
					alphaStallDeg = wp.alphaDeg;
					stallOnsetEta = wp.criticalEta;
				}
			} else if (!foundStall) {
				foundStall = true;
				stallOnsetEta = wp.criticalEta;
				// Interpolate exact first-section stall CL between previous unstalled point and this point
				if (i > 0 && !pts[i - 1].hasLocalStall) {
					const prev = pts[i - 1];
					const uPrev = prev.peakLocalCl / section.clMax;
					const uCur = wp.peakLocalCl / section.clMax;
					if (uCur > uPrev) {
						const t = Math.max(0, Math.min(1, (1 - uPrev) / (uCur - uPrev)));
						clMaxWing = prev.CL + t * (wp.CL - prev.CL);
						alphaStallDeg = prev.alphaDeg + t * (wp.alphaDeg - prev.alphaDeg);
					}
				} else if (clMaxWing === Number.NEGATIVE_INFINITY) {
					clMaxWing = wp.CL;
					alphaStallDeg = wp.alphaDeg;
				}
			}
		}

		// Exact 3D lift-curve slope & zero-lift angle from two points of linear LLT
		const p0 = kernel.evaluate(0, null, false);
		const p1 = kernel.evaluate(1, null, false);
		const clAlpha3DPerRad = (p1.CL - p0.CL) * RAD_TO_DEG;
		const alphaZeroLiftDeg = Math.abs(p1.CL - p0.CL) > 1e-9 ? -p0.CL / (p1.CL - p0.CL) : 0;

		polar = {
			points: pts,
			clAlpha3DPerRad: round(clAlpha3DPerRad, 4),
			alphaZeroLiftDeg: round(alphaZeroLiftDeg, 3),
			clMaxWing: round(Number.isFinite(clMaxWing) ? clMaxWing : 0, 4),
			alphaStallDeg: round(alphaStallDeg, 2),
			stallOnsetEta: round(stallOnsetEta, 3),
			stallPattern: classifyStallPattern(stallOnsetEta),
			ldMax: round(Number.isFinite(ldMax) ? ldMax : 0, 2),
			alphaLdMaxDeg: round(alphaLdMaxDeg, 2),
			cdMin: round(Number.isFinite(cdMin) ? cdMin : 0, 6),
		};
	}

	return {
		geometry: {
			...geometry,
			wingArea: round(geometry.wingArea, 4),
			aspectRatio: round(geometry.aspectRatio, 3),
			rootChord: round(geometry.rootChord, 4),
			tipChord: round(geometry.tipChord, 4),
			meanAerodynamicChord: round(geometry.meanAerodynamicChord, 4),
			meanGeometricChord: round(geometry.meanGeometricChord, 4),
		},
		section: {
			label: section.label,
			clAlphaPerRad: round(section.clAlphaPerRad, 4),
			alphaZeroLiftDeg: round(section.alphaZeroLiftDeg, 3),
			cd0: round(section.cd0, 5),
			clMax: round(section.clMax, 4),
			cm0: round(section.cm0, 4),
			engineSource: section.engineSource,
		},
		conditions: {
			Re: Math.round(Re),
			Mach: round(Mach, 4),
			modes,
			flight,
		},
		point,
		polar,
		elapsedMs: Math.round(performance.now() - startedAt),
	};
}

/** Render a concise ASCII spanwise lift & stall-utilization plot. */
export function renderSpanwiseDistributionASCII(
	stations: readonly SpanwiseStation[],
	sectionClMax: number,
	barWidth = 32,
): string {
	const sampleStep = Math.max(1, Math.floor(stations.length / 10));
	const maxRef = Math.max(
		sectionClMax,
		...stations.map((s) => Math.max(Math.abs(s.cl), Math.abs(s.clElliptic))),
		0.2,
	);
	const lines: string[] = [
		"  η=2y/b   c(m)     cl     cl/clmax  Spanwise local c_l (█ actual · │ c_l,max)",
		"  ─────────────────────────────────────────────────────────────────────────────",
	];
	const stallCol = Math.min(barWidth - 1, Math.max(0, Math.round((sectionClMax / maxRef) * (barWidth - 1))));

	for (let i = 0; i < stations.length; i += sampleStep) {
		const s = stations[i];
		const filled = Math.max(0, Math.min(barWidth, Math.round((Math.max(0, s.cl) / maxRef) * barWidth)));
		let bar = "";
		for (let col = 0; col < barWidth; col++) {
			if (col === stallCol) bar += col < filled ? "▓" : "│";
			else bar += col < filled ? "█" : " ";
		}
		const flag = s.stallUtilization >= 1.0 ? " STALL" : "";
		lines.push(
			`  ${s.eta.toFixed(2).padStart(5)}   ${s.chord.toFixed(3).padStart(6)}  ${s.cl.toFixed(3).padStart(6)}   ${(s.stallUtilization * 100).toFixed(0).padStart(4)}%   ${bar}${flag}`,
		);
	}
	return lines.join("\n");
}

/** Render a full human-readable CLI/MCP report for a 3D finite-wing LLT run. */
export function formatWingReport(report: WingAnalysisReport): string {
	const g = report.geometry;
	const s = report.section;
	const p = report.point;
	const lines: string[] = [
		`Prandtl Lifting-Line 3D Wing Analysis (${report.elapsedMs} ms)`,
		`Planform: ${g.planform} · b=${g.span} m · S=${g.wingArea} m² · AR=${g.aspectRatio} · c_r=${g.rootChord} m · λ=${g.taperRatio} · MAC=${g.meanAerodynamicChord} m · twist=${g.twistDeg}°`,
		`Section:  ${s.label} (${s.engineSource}) · a₀=${s.clAlphaPerRad}/rad · α₀=${s.alphaZeroLiftDeg}° · cd0=${s.cd0} · cl_max=${s.clMax}`,
		`Flow:     Re_MAC=${report.conditions.Re.toExponential(2)} · Mach=${report.conditions.Mach}` +
			(report.conditions.flight
				? ` · V=${report.conditions.flight.airspeedMs} m/s · h=${report.conditions.flight.atmosphere.altitudeM} m (ρ=${report.conditions.flight.atmosphere.densityKgM3.toFixed(4)} kg/m³)`
				: ""),
		"",
		`Operating Point (α = ${p.alphaDeg}°):`,
		`  CL = ${p.CL.toFixed(4)} · CD = ${p.CD.toFixed(5)} (CDp=${p.CDp.toFixed(5)} + CDi=${p.CDi.toFixed(5)}) · L/D = ${p.LD.toFixed(1)}`,
		`  Span efficiency e = ${p.spanEfficiency !== null ? p.spanEfficiency.toFixed(4) : "n/a"} (δ=${p.inducedDragFactor.toFixed(4)}) · CM_root = ${p.rootBendingCoeff.toFixed(4)} · η_CP = ${p.spanwiseCpEta !== null ? p.spanwiseCpEta.toFixed(4) : "n/a"}`,
		`  Stall margin: peak c_l = ${p.peakLocalCl.toFixed(3)} at η=${p.criticalEta.toFixed(2)} (${(p.peakStallUtilization * 100).toFixed(1)}% of c_l,max) — ${p.stallPattern}${p.hasLocalStall ? " [LOCAL STALL]" : ""}`,
	];

	if (p.dimensional) {
		const d = p.dimensional;
		lines.push(
			`  Loads: L = ${d.liftN.toFixed(1)} N · D = ${d.dragN.toFixed(2)} N (Di=${d.inducedDragN.toFixed(2)} N, Dp=${d.profileDragN.toFixed(2)} N) · M_root = ${d.rootBendingMomentNm.toFixed(1)} N·m · Power = ${d.totalPowerW.toFixed(1)} W`,
		);
	}

	lines.push("", renderSpanwiseDistributionASCII(p.stations, s.clMax));

	if (report.polar) {
		const pol = report.polar;
		lines.push(
			"",
			`3D Wing Polar Summary (${pol.points.length} α points):`,
			`  CL_α = ${pol.clAlpha3DPerRad}/rad · α_L0 = ${pol.alphaZeroLiftDeg}° · CL_max(wing) = ${pol.clMaxWing} @ α=${pol.alphaStallDeg}° (η=${pol.stallOnsetEta}, ${pol.stallPattern})`,
			`  (L/D)_max = ${pol.ldMax} @ α=${pol.alphaLdMaxDeg}° · CD_min = ${pol.cdMin}`,
		);
	}

	return lines.join("\n");
}
