/**
 * Longitudinal Static Stability & Trim Analyzer
 *
 * Computes aircraft longitudinal static stability and coupled 2×2 trim equilibrium
 * (wing + horizontal tail/canard + fuselage), coupled optionally to AeroTUI's 3D
 * Prandtl Lifting-Line wing solver for real 2D airfoil-derived C_m,ac, a_w, and α_0.
 *
 * Outputs:
 * - Horizontal tail volume coefficient V_H and downwash gradient dε/dα
 * - Stick-fixed neutral point x_np / MAC (exact, no small-tail approximation)
 * - Static margin SM = (x_np - x_cg) / MAC and pitch stiffness C_m,α
 * - Glauert elevator effectiveness τ_e, control power C_m,δe & C_L,δe
 * - Coupled 2×2 trim solve (α_trim, δ_e,trim, wing/tail lift split, trim drag CD_trim)
 * - Forward (elevator-authority) and aft (5% SM) CG envelope bounds
 * - ASCII CG envelope & trim-elevator curve renderer
 */

import { analyzeWingLLT, type WingGeometryInput } from "./lifting-line";
import type { Airfoil } from "../core/types";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MIN_SAFE_STATIC_MARGIN = 0.05;

export type StabilityClassification =
	| "unstable (CG aft of neutral point)"
	| "marginal (0–5% MAC)"
	| "stable (5–20% MAC)"
	| "overly stable (>20% MAC)";

export interface StabilityWingInput {
	/** Optional 3D Lifting-Line wing geometry + 2D airfoil coupling */
	readonly llt?: WingGeometryInput & {
		readonly airfoil?: string | Airfoil;
		readonly Re?: number;
		readonly engine?: "auto" | "neuralfoil" | "xfoil" | "analytical";
	};
	/** Wing reference area S (m²); derived from llt if supplied */
	readonly areaM2?: number;
	/** Wing mean aerodynamic chord MAC (m); derived from llt if supplied */
	readonly macM?: number;
	/** Wing aspect ratio AR; derived from llt if supplied */
	readonly aspectRatio?: number;
	/** 3D wing lift-curve slope a_w = dCL_w/dα (1/rad); derived from llt or Helmbold */
	readonly clAlphaPerRad?: number;
	/** Wing zero-lift AoA α_{L=0,w} (deg; default -2° or derived from llt) */
	readonly alphaZeroLiftDeg?: number;
	/** Wing aerodynamic-center pitching moment C_{m,ac,w} (default -0.05 or derived from airfoil cm0) */
	readonly cmAc?: number;
	/** Wing aerodynamic center position x_ac,w / MAC (default 0.25) */
	readonly acPositionMac?: number;
	/** Wing incidence relative to fuselage reference line i_w (deg, default 0) */
	readonly incidenceDeg?: number;
}

export interface StabilityTailInput {
	/** Horizontal tail planform area S_t (m²) */
	readonly areaM2: number;
	/** Tail moment arm l_t from wing AC to tail AC (m; > 0 aft tail, < 0 canard) */
	readonly armM: number;
	/** Tail aspect ratio AR_t (default 4.5) */
	readonly aspectRatio?: number;
	/** Tail dynamic pressure ratio η_t = q_t / q_∞ (default 0.90) */
	readonly efficiency?: number;
	/** Tail incidence relative to fuselage reference line i_t (deg; negative = nose-up trim, default -2) */
	readonly incidenceDeg?: number;
	/** Explicit tail 3D lift slope a_t (1/rad); auto-computed from AR_t via Helmbold if omitted */
	readonly clAlphaPerRad?: number;
	/** Optional explicit downwash gradient dε/dα; auto-computed from 2*a_w/(π*AR_w) for aft tails */
	readonly downwashSlope?: number;
	/** Zero-lift downwash ε_0 (deg, default 0) */
	readonly downwashZeroDeg?: number;
	/** Elevator chord ratio c_e / c_t (0.05..1.0, default 0.30; 1.0 = all-moving stabilator) */
	readonly elevatorChordRatio?: number;
	/** Fraction of tail span covered by elevator (0.1..1.0, default 0.90) */
	readonly elevatorSpanFraction?: number;
	/** Maximum elevator deflection ±δ_{e,max} (deg, default 25) */
	readonly maxElevatorDeflectionDeg?: number;
	/** Tail Oswald efficiency factor for trim drag calculation (default 0.85) */
	readonly oswaldEfficiency?: number;
}

export interface LongitudinalStabilityRequest {
	readonly wing: StabilityWingInput;
	readonly tail: StabilityTailInput;
	/** Center of gravity position x_cg / MAC (e.g. 0.30 = 30% MAC) */
	readonly cgPositionMac: number;
	/** Destabilizing fuselage pitch-moment slope C_{m,α,fus} (1/rad, typically 0..0.3, default 0) */
	readonly fuselageCmAlphaPerRad?: number;
	/** Fuselage zero-alpha pitching moment C_{m,0,fus} (default 0) */
	readonly fuselageCm0?: number;
	/** Target cruise CL to trim at (default 0.5) */
	readonly targetCl?: number;
	/** High-CL approach/landing CL used to evaluate forward-CG elevator authority limit (default 1.2) */
	readonly approachCl?: number;
	readonly signal?: AbortSignal;
}

export interface TrimPoint {
	readonly targetCl: number;
	/** Trimmed fuselage angle of attack α_trim (deg) */
	readonly alphaTrimDeg: number;
	/** Required elevator deflection δ_e (deg; negative = trailing-edge up / nose-up) */
	readonly elevatorDeg: number;
	/** Fraction of max elevator authority |δ_e| / δ_{e,max} */
	readonly elevatorUtilization: number;
	/** True when |δ_e| exceeds maxElevatorDeflectionDeg */
	readonly elevatorSaturated: boolean;
	/** Wing lift coefficient at trim */
	readonly wingCl: number;
	/** Tail local lift coefficient C_{L,t} at trim (negative = download) */
	readonly tailCl: number;
	/** Tail contribution to total aircraft CL: η_t·(S_t/S)·C_{L,t} */
	readonly tailLiftShare: number;
	/** Induced trim drag coefficient C_{D,trim} = η_t·(S_t/S)·C_{L,t}²/(π·AR_t·e_t) */
	readonly trimDragCd: number;
}

export interface LongitudinalStabilityReport {
	readonly wingSource: string;
	readonly configuration: "conventional-tail" | "canard";
	readonly geometry: {
		readonly wingAreaM2: number;
		readonly macM: number;
		readonly wingAspectRatio: number;
		readonly tailAreaM2: number;
		readonly tailArmM: number;
		readonly tailAspectRatio: number;
		readonly tailAreaRatio: number;
		readonly tailVolumeVH: number;
	};
	readonly derivatives: {
		readonly wingClAlphaPerRad: number;
		readonly tailClAlphaPerRad: number;
		readonly downwashSlope: number;
		readonly totalClAlphaPerRad: number;
		readonly cmAlphaPerRad: number;
		readonly cmAlphaPerDeg: number;
		readonly cm0: number;
		readonly cl0: number;
		readonly elevatorTau: number;
		readonly clDeltaEPerRad: number;
		readonly cmDeltaEPerRad: number;
		readonly cmDeltaEPerDeg: number;
	};
	readonly stability: {
		readonly wingAcMac: number;
		readonly cgPositionMac: number;
		readonly neutralPointMac: number;
		readonly staticMargin: number;
		readonly staticMarginPct: number;
		readonly classification: StabilityClassification;
		readonly isStaticallyStable: boolean;
		readonly aftCgLimitMac: number;
		readonly forwardCgLimitMac: number;
		readonly cgWithinEnvelope: boolean;
		readonly cgRangeMac: number;
	};
	readonly trim: TrimPoint;
	readonly trimCurve: readonly TrimPoint[];
	readonly elapsedMs: number;
}

function round(val: number, digits: number): number {
	return Number.isFinite(val) ? Number(val.toFixed(digits)) : 0;
}

/** Helmbold finite-wing lift-curve slope approximation (1/rad) for moderate/low AR surfaces. */
function helmboldClAlpha(ar: number, sectionClAlpha = 2 * Math.PI): number {
	const k = sectionClAlpha / (2 * Math.PI);
	return (2 * Math.PI * ar) / (2 / k + Math.sqrt(4 / (k * k) + ar * ar));
}

/** Glauert thin-airfoil flap/elevator effectiveness τ_e with empirical hinge-gap factor. */
export function glauertElevatorEffectiveness(
	chordRatio: number,
	spanFraction = 1.0,
): number {
	const e = Math.max(0.01, Math.min(1.0, chordRatio));
	if (e >= 0.999) return Math.max(0.05, Math.min(1.0, spanFraction));
	const thetaH = Math.acos(2 * e - 1);
	const idealTau = 1 - (thetaH - Math.sin(thetaH)) / Math.PI;
	// Empirical 0.85 hinge-gap / viscous effectiveness factor for hinged elevators
	return Math.max(0.05, Math.min(1.0, idealTau * 0.85 * Math.max(0.1, Math.min(1.0, spanFraction))));
}

function classifyStaticMargin(sm: number): StabilityClassification {
	if (sm < 0) return "unstable (CG aft of neutral point)";
	if (sm < 0.05) return "marginal (0–5% MAC)";
	if (sm <= 0.2) return "stable (5–20% MAC)";
	return "overly stable (>20% MAC)";
}

/**
 * Analyze aircraft longitudinal static stability, stick-fixed neutral point,
 * static margin, coupled 2×2 trim equilibrium, trim drag, and CG envelope.
 */
export async function analyzeLongitudinalStability(
	request: LongitudinalStabilityRequest,
): Promise<LongitudinalStabilityReport> {
	const startedAt = performance.now();
	request.signal?.throwIfAborted();

	const { wing, tail } = request;
	if (!Number.isFinite(request.cgPositionMac) || request.cgPositionMac < -1 || request.cgPositionMac > 2) {
		throw new Error("cgPositionMac must be a finite MAC fraction in [-1, 2]");
	}
	if (!Number.isFinite(tail.areaM2) || tail.areaM2 <= 0) {
		throw new Error("tail.areaM2 must be a finite positive number (m²)");
	}
	if (!Number.isFinite(tail.armM) || Math.abs(tail.armM) < 1e-4) {
		throw new Error("tail.armM must be a non-zero moment arm (m; positive aft, negative canard)");
	}

	// Resolve wing properties from 3D Lifting-Line solver or explicit inputs.
	let wingAreaM2: number;
	let macM: number;
	let wingAspectRatio: number;
	let wingClAlphaPerRad: number;
	let wingAlphaZeroLiftDeg: number;
	let wingCmAc: number;
	let wingSource = "explicit-wing";

	if (wing.llt) {
		const llt = await analyzeWingLLT({
			geometry: wing.llt,
			airfoil: wing.llt.airfoil,
			alphaDeg: 4,
			Re: wing.llt.Re ?? 1_000_000,
			engine: wing.llt.engine ?? "auto",
			sweep: { start: -2, end: 8, step: 2 },
			signal: request.signal,
		});
		wingAreaM2 = wing.areaM2 ?? llt.geometry.wingArea;
		macM = wing.macM ?? llt.geometry.meanAerodynamicChord;
		wingAspectRatio = wing.aspectRatio ?? llt.geometry.aspectRatio;
		wingClAlphaPerRad = wing.clAlphaPerRad ?? llt.polar?.clAlpha3DPerRad ?? helmboldClAlpha(wingAspectRatio);
		wingAlphaZeroLiftDeg = wing.alphaZeroLiftDeg ?? llt.polar?.alphaZeroLiftDeg ?? llt.section.alphaZeroLiftDeg;
		wingCmAc = wing.cmAc ?? llt.section.cm0;
		wingSource = `wing-llt (${llt.section.label}, ${llt.section.engineSource})`;
	} else {
		if (!wing.areaM2 || !Number.isFinite(wing.areaM2) || wing.areaM2 <= 0) {
			throw new Error("Specify wing.areaM2 (m²) or provide wing.llt geometry");
		}
		if (!wing.macM || !Number.isFinite(wing.macM) || wing.macM <= 0) {
			throw new Error("Specify wing.macM (m) or provide wing.llt geometry");
		}
		if (!wing.aspectRatio || !Number.isFinite(wing.aspectRatio) || wing.aspectRatio < 1) {
			throw new Error("Specify wing.aspectRatio (>= 1) or provide wing.llt geometry");
		}
		wingAreaM2 = wing.areaM2;
		macM = wing.macM;
		wingAspectRatio = wing.aspectRatio;
		wingClAlphaPerRad = wing.clAlphaPerRad ?? helmboldClAlpha(wingAspectRatio);
		wingAlphaZeroLiftDeg = wing.alphaZeroLiftDeg ?? -2.0;
		wingCmAc = wing.cmAc ?? -0.05;
	}

	const wingAcMac = wing.acPositionMac ?? 0.25;
	const wingIncidenceDeg = wing.incidenceDeg ?? 0;
	const tailAr = tail.aspectRatio ?? 4.5;
	const etaT = tail.efficiency ?? 0.9;
	const tailIncidenceDeg = tail.incidenceDeg ?? -2.0;
	const tailClAlpha = tail.clAlphaPerRad ?? helmboldClAlpha(tailAr);
	const elevatorChordRatio = tail.elevatorChordRatio ?? 0.3;
	const elevatorSpanFraction = tail.elevatorSpanFraction ?? 0.9;
	const maxElevatorDeg = tail.maxElevatorDeflectionDeg ?? 25;
	const tailOswald = tail.oswaldEfficiency ?? 0.85;
	const fusCmAlpha = request.fuselageCmAlphaPerRad ?? 0;
	const fusCm0 = request.fuselageCm0 ?? 0;

	if (!Number.isFinite(tailAr) || tailAr < 0.5) throw new Error("tail.aspectRatio must be >= 0.5");
	if (!Number.isFinite(etaT) || etaT <= 0 || etaT > 1.2) throw new Error("tail.efficiency must be in (0, 1.2]");
	if (!Number.isFinite(maxElevatorDeg) || maxElevatorDeg <= 0 || maxElevatorDeg > 60) {
		throw new Error("tail.maxElevatorDeflectionDeg must be in (0, 60]");
	}

	const isCanard = tail.armM < 0;
	const tailAreaRatio = tail.areaM2 / wingAreaM2;
	const tailVolumeVH = (tail.areaM2 * tail.armM) / (wingAreaM2 * macM);

	// Downwash gradient at tail (Prandtl elliptic-wake gradient for aft tail, 0 for canard)
	const defaultDownwash = isCanard ? 0 : Math.min(0.75, (2 * wingClAlphaPerRad) / (Math.PI * wingAspectRatio));
	const downwashSlope = tail.downwashSlope ?? defaultDownwash;
	const downwashZeroDeg = tail.downwashZeroDeg ?? 0;
	if (!Number.isFinite(downwashSlope) || downwashSlope < 0 || downwashSlope >= 0.95) {
		throw new Error("tail.downwashSlope must be in [0, 0.95)");
	}

	// Exact total aircraft lift-curve slope and stick-fixed neutral point.
	const tailLiftContribSlope = etaT * tailAreaRatio * tailClAlpha * (1 - downwashSlope);
	const totalClAlphaPerRad = wingClAlphaPerRad + tailLiftContribSlope;
	const neutralPointMac =
		wingAcMac + (etaT * tailVolumeVH * tailClAlpha * (1 - downwashSlope) - fusCmAlpha) / totalClAlphaPerRad;

	const cgMac = request.cgPositionMac;
	const staticMargin = neutralPointMac - cgMac;
	const cmAlphaPerRad = totalClAlphaPerRad * (cgMac - neutralPointMac);

	// Elevator effectiveness & control power (using exact moment arm from CG to tail AC)
	const elevatorTau = glauertElevatorEffectiveness(elevatorChordRatio, elevatorSpanFraction);
	const tailArmFromCgMac = tail.armM / macM - (cgMac - wingAcMac);
	const tailVolumeCg = tailAreaRatio * tailArmFromCgMac;
	const clDeltaEPerRad = etaT * tailAreaRatio * tailClAlpha * elevatorTau;
	const cmDeltaEPerRad = -etaT * tailVolumeCg * tailClAlpha * elevatorTau;

	// Zero-fuselage-alpha (α = 0, δ_e = 0) lift and pitching moment
	const wingClAtZeroAlpha = wingClAlphaPerRad * (wingIncidenceDeg - wingAlphaZeroLiftDeg) * DEG_TO_RAD;
	const tailAlphaAtZeroRad = (tailIncidenceDeg - downwashZeroDeg) * DEG_TO_RAD;
	const tailClAtZeroAlpha = tailClAlpha * tailAlphaAtZeroRad;
	const cl0 = wingClAtZeroAlpha + etaT * tailAreaRatio * tailClAtZeroAlpha;
	const cm0 =
		wingCmAc +
		fusCm0 +
		wingClAtZeroAlpha * (cgMac - wingAcMac) -
		etaT * tailVolumeCg * tailClAtZeroAlpha;

	// Coupled 2×2 trim solver helper at any target CL and CG
	const solveTrimAt = (clTarget: number, xCg: number): TrimPoint => {
		const armFromCgMac = tail.armM / macM - (xCg - wingAcMac);
		const vhCg = tailAreaRatio * armFromCgMac;
		const cmAlpha = totalClAlphaPerRad * (xCg - neutralPointMac);
		const cmDeltaE = -etaT * vhCg * tailClAlpha * elevatorTau;
		const cm0Cg =
			wingCmAc +
			fusCm0 +
			wingClAtZeroAlpha * (xCg - wingAcMac) -
			etaT * vhCg * tailClAtZeroAlpha;

		const det = totalClAlphaPerRad * cmDeltaE - cmAlpha * clDeltaEPerRad;
		if (Math.abs(det) < 1e-10) {
			throw new Error("Longitudinal trim matrix is singular (check tail arm and elevator effectiveness)");
		}
		const rhs1 = clTarget - cl0;
		const rhs2 = -cm0Cg;
		const alphaRad = (rhs1 * cmDeltaE - clDeltaEPerRad * rhs2) / det;
		const deltaERad = (totalClAlphaPerRad * rhs2 - cmAlpha * rhs1) / det;

		const alphaDeg = alphaRad * RAD_TO_DEG;
		const elevatorDeg = deltaERad * RAD_TO_DEG;
		const wingCl = wingClAlphaPerRad * (alphaRad + (wingIncidenceDeg - wingAlphaZeroLiftDeg) * DEG_TO_RAD);
		const tailAlphaEffRad =
			alphaRad * (1 - downwashSlope) +
			(tailIncidenceDeg - downwashZeroDeg) * DEG_TO_RAD +
			elevatorTau * deltaERad;
		const tailCl = tailClAlpha * tailAlphaEffRad;
		const tailLiftShare = etaT * tailAreaRatio * tailCl;
		const trimDragCd = (etaT * tailAreaRatio * tailCl * tailCl) / (Math.PI * tailAr * tailOswald);
		const util = Math.abs(elevatorDeg) / maxElevatorDeg;

		return {
			targetCl: round(clTarget, 3),
			alphaTrimDeg: round(alphaDeg, 3),
			elevatorDeg: round(elevatorDeg, 3),
			elevatorUtilization: round(util, 4),
			elevatorSaturated: util > 1.0,
			wingCl: round(wingCl, 4),
			tailCl: round(tailCl, 4),
			tailLiftShare: round(tailLiftShare, 4),
			trimDragCd: round(trimDragCd, 6),
		};
	};

	const targetCl = request.targetCl ?? 0.5;
	const approachCl = request.approachCl ?? 1.2;
	const trim = solveTrimAt(targetCl, cgMac);

	// Sweep trim curve across realistic lift range CL = 0.1 .. 1.3
	const trimCls = [0.1, 0.3, 0.5, 0.7, 0.9, 1.1, 1.3];
	const trimCurve: TrimPoint[] = trimCls.map((cl) => solveTrimAt(cl, cgMac));

	// Compute aft CG limit (5% static margin) and forward CG limit (max nose-up elevator at approachCl).
	const aftCgLimitMac = neutralPointMac - MIN_SAFE_STATIC_MARGIN;
	// Bisect forward CG in [neutralPointMac - 1.0, aftCgLimitMac] where |elevatorDeg| <= maxElevatorDeg.
	// For conventional aft tail, forward CG requires more negative (trailing-edge up) δ_e;
	// for canard, forward CG requires more positive (trailing-edge down) δ_e.
	let fwdLo = neutralPointMac - 1.0;
	let fwdHi = aftCgLimitMac;
	const noseUpSign = isCanard ? 1 : -1;
	const atAft = solveTrimAt(approachCl, aftCgLimitMac);
	let forwardCgLimitMac: number;
	if (atAft.elevatorDeg * noseUpSign > maxElevatorDeg) {
		// Even at aft limit, approachCl already saturates elevator
		forwardCgLimitMac = aftCgLimitMac;
	} else {
		const atLo = solveTrimAt(approachCl, fwdLo);
		if (atLo.elevatorDeg * noseUpSign <= maxElevatorDeg) {
			forwardCgLimitMac = fwdLo;
		} else {
			for (let iter = 0; iter < 24; iter++) {
				const mid = 0.5 * (fwdLo + fwdHi);
				const tm = solveTrimAt(approachCl, mid);
				if (tm.elevatorDeg * noseUpSign > maxElevatorDeg) fwdLo = mid;
				else fwdHi = mid;
			}
			forwardCgLimitMac = 0.5 * (fwdLo + fwdHi);
		}
	}

	const cgWithinEnvelope = cgMac >= forwardCgLimitMac - 1e-6 && cgMac <= aftCgLimitMac + 1e-6;
	const cgRangeMac = Math.max(0, aftCgLimitMac - forwardCgLimitMac);

	return {
		wingSource,
		configuration: isCanard ? "canard" : "conventional-tail",
		geometry: {
			wingAreaM2: round(wingAreaM2, 4),
			macM: round(macM, 4),
			wingAspectRatio: round(wingAspectRatio, 3),
			tailAreaM2: round(tail.areaM2, 4),
			tailArmM: round(tail.armM, 4),
			tailAspectRatio: round(tailAr, 3),
			tailAreaRatio: round(tailAreaRatio, 4),
			tailVolumeVH: round(tailVolumeVH, 4),
		},
		derivatives: {
			wingClAlphaPerRad: round(wingClAlphaPerRad, 4),
			tailClAlphaPerRad: round(tailClAlpha, 4),
			downwashSlope: round(downwashSlope, 4),
			totalClAlphaPerRad: round(totalClAlphaPerRad, 4),
			cmAlphaPerRad: round(cmAlphaPerRad, 4),
			cmAlphaPerDeg: round(cmAlphaPerRad * DEG_TO_RAD, 5),
			cm0: round(cm0, 4),
			cl0: round(cl0, 4),
			elevatorTau: round(elevatorTau, 4),
			clDeltaEPerRad: round(clDeltaEPerRad, 4),
			cmDeltaEPerRad: round(cmDeltaEPerRad, 4),
			cmDeltaEPerDeg: round(cmDeltaEPerRad * DEG_TO_RAD, 5),
		},
		stability: {
			wingAcMac: round(wingAcMac, 4),
			cgPositionMac: round(cgMac, 4),
			neutralPointMac: round(neutralPointMac, 4),
			staticMargin: round(staticMargin, 4),
			staticMarginPct: round(staticMargin * 100, 2),
			classification: classifyStaticMargin(staticMargin),
			isStaticallyStable: staticMargin > 0,
			aftCgLimitMac: round(aftCgLimitMac, 4),
			forwardCgLimitMac: round(forwardCgLimitMac, 4),
			cgWithinEnvelope,
			cgRangeMac: round(cgRangeMac, 4),
		},
		trim,
		trimCurve,
		elapsedMs: Math.round(performance.now() - startedAt),
	};
}

/** Render an ASCII CG envelope bar and trim-elevator curve. */
export function renderStabilityDiagramASCII(report: LongitudinalStabilityReport): string {
	const st = report.stability;
	const barWidth = 36;
	const lo = Math.min(0, st.forwardCgLimitMac - 0.05, st.cgPositionMac - 0.05);
	const hi = Math.max(0.65, st.neutralPointMac + 0.08, st.cgPositionMac + 0.05);
	const pos = (x: number) =>
		Math.max(0, Math.min(barWidth - 1, Math.round(((x - lo) / (hi - lo)) * (barWidth - 1))));

	const iFwd = pos(st.forwardCgLimitMac);
	const iAft = pos(st.aftCgLimitMac);
	const iNp = pos(st.neutralPointMac);
	const iCg = pos(st.cgPositionMac);

	const chars = new Array<string>(barWidth).fill("─");
	for (let i = Math.min(iFwd, iAft); i <= Math.max(iFwd, iAft); i++) chars[i] = "═";
	chars[iFwd] = "[";
	chars[iAft] = "]";
	chars[iNp] = "N";
	chars[iCg] = "●";

	const lines: string[] = [
		`  CG Envelope (% MAC): [${chars.join("")}]  (● CG=${(st.cgPositionMac * 100).toFixed(1)}% · [ ] safe · N NP=${(st.neutralPointMac * 100).toFixed(1)}%)`,
		"",
		"  CL    α_trim   δ_e(°)   Auth%   CL_wing  CL_tail   CD_trim",
		"  ──────────────────────────────────────────────────────────",
	];
	for (const pt of report.trimCurve) {
		const flag = pt.elevatorSaturated ? " SAT" : "";
		lines.push(
			`  ${pt.targetCl.toFixed(2)}  ${pt.alphaTrimDeg.toFixed(2).padStart(6)}°  ${pt.elevatorDeg.toFixed(2).padStart(7)}°  ${(pt.elevatorUtilization * 100).toFixed(0).padStart(4)}%   ${pt.wingCl.toFixed(3).padStart(7)}  ${pt.tailCl.toFixed(3).padStart(7)}   ${pt.trimDragCd.toFixed(5)}${flag}`,
		);
	}
	return lines.join("\n");
}

/** Format a complete CLI/MCP longitudinal static stability & trim report. */
export function formatStabilityReport(report: LongitudinalStabilityReport): string {
	const g = report.geometry;
	const d = report.derivatives;
	const s = report.stability;
	const t = report.trim;
	const lines: string[] = [
		`Longitudinal Static Stability & Trim (${report.configuration} · ${report.elapsedMs} ms)`,
		`Wing: ${report.wingSource} · S=${g.wingAreaM2} m² · MAC=${g.macM} m · AR=${g.wingAspectRatio}`,
		`Tail: S_t=${g.tailAreaM2} m² (${(g.tailAreaRatio * 100).toFixed(1)}% S) · l_t=${g.tailArmM} m · AR_t=${g.tailAspectRatio} · V_H=${g.tailVolumeVH}`,
		"",
		"Static Stability & CG Envelope:",
		`  Neutral Point x_np = ${(s.neutralPointMac * 100).toFixed(2)}% MAC · CG = ${(s.cgPositionMac * 100).toFixed(2)}% MAC · Static Margin = ${s.staticMarginPct.toFixed(2)}% MAC (${s.classification})`,
		`  CG Envelope: FWD ${(s.forwardCgLimitMac * 100).toFixed(1)}% – AFT ${(s.aftCgLimitMac * 100).toFixed(1)}% MAC (range ${(s.cgRangeMac * 100).toFixed(1)}% MAC) — ${s.cgWithinEnvelope ? "IN ENVELOPE" : "OUT OF ENVELOPE"}`,
		`  Derivatives: CL_α=${d.totalClAlphaPerRad}/rad · dε/dα=${d.downwashSlope} · Cm_α=${d.cmAlphaPerRad}/rad (${d.cmAlphaPerDeg}/°) · Cm_δe=${d.cmDeltaEPerRad}/rad (τ_e=${d.elevatorTau})`,
		"",
		`Cruise Trim Point (CL = ${t.targetCl}):`,
		`  α_trim = ${t.alphaTrimDeg}° · δ_e = ${t.elevatorDeg}° (${(t.elevatorUtilization * 100).toFixed(1)}% authority${t.elevatorSaturated ? " [SATURATED]" : ""}) · CL_w=${t.wingCl} · CL_t=${t.tailCl} · CD_trim=${t.trimDragCd}`,
		"",
		renderStabilityDiagramASCII(report),
	];
	return lines.join("\n");
}
