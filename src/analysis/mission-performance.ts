/**
 * Aircraft Mission Performance & Breguet Range/Endurance Estimator
 *
 * Couples 3D finite-wing aerodynamics (either directly from AeroTUI's Prandtl
 * Lifting-Line solver or from an explicit aircraft drag polar) with ISO 2533
 * Standard Atmosphere conditions and electric, propeller, or jet propulsion models.
 *
 * Computes closed-form optimal speeds (V_s, V_bg, V_br, V_be), Breguet range &
 * endurance, climb performance (V_x, V_y, RC_max), ISA service ceiling (100 fpm),
 * flight envelope curves in contiguous typed arrays, and an ASCII power curve.
 */

import { analyzeWingLLT, type WingGeometryInput } from "./lifting-line";
import {
	computeFlightConditions,
	standardAtmosphere,
	type AtmosphereState,
} from "../core/atmosphere";
import type { Airfoil } from "../core/types";

const GRAVITY_M_S2 = 9.80665;
const SERVICE_CEILING_RC_MS = 0.508; // 100 ft/min standard aviation definition
const KM_PER_NM = 1.852;

export type PropulsionType = "electric" | "propeller" | "jet";

export const PROPULSION_TYPES: readonly PropulsionType[] = Object.freeze([
	"electric",
	"propeller",
	"jet",
]);

export interface MissionAircraftInput {
	/** Total takeoff mass m_0 (kg) */
	readonly takeoffMassKg: number;
	/** Optional 3D wing geometry to derive S, AR, e, CL_max, and wing CDp via Lifting-Line */
	readonly wing?: WingGeometryInput & {
		readonly airfoil?: string | Airfoil;
		readonly engine?: "auto" | "neuralfoil" | "xfoil" | "analytical";
	};
	/** Explicit wing reference area S (m²); derived from wing if provided */
	readonly wingAreaM2?: number;
	/** Explicit wing aspect ratio AR; derived from wing if provided */
	readonly aspectRatio?: number;
	/** Zero-lift drag coefficient CD_0 (when wing omitted) or total override */
	readonly cd0?: number;
	/** Non-wing parasite drag increment ΔCD_0 (fuselage, tail, gear; default 0.012 when wing used) */
	readonly parasiteDragDeltaCd0?: number;
	/** Oswald efficiency factor e (default 0.82 or derived from wing LLT) */
	readonly oswaldEfficiency?: number;
	/** Wing / aircraft maximum lift coefficient CL_max (default 1.4 or derived from wing LLT) */
	readonly clMax?: number;
}

export interface MissionPropulsionInput {
	readonly type: PropulsionType;
	/** Electric: battery mass (kg) */
	readonly batteryMassKg?: number;
	/** Electric: explicit total battery pack energy (Wh) — overrides batteryMassKg × specificEnergyWhKg */
	readonly batteryEnergyWh?: number;
	/** Electric: pack-level specific energy (Wh/kg, default 220) */
	readonly specificEnergyWhKg?: number;
	/** Electric: usable energy fraction / depth of discharge (0..1, default 0.85) */
	readonly usableFraction?: number;
	/** Electric: motor × ESC efficiency η_m (0..1, default 0.88) */
	readonly motorEfficiency?: number;
	/** Electric & propeller: propeller efficiency η_p (0..1, default 0.78 electric / 0.80 prop) */
	readonly propellerEfficiency?: number;
	/** Propeller & jet: usable fuel mass (kg) */
	readonly fuelMassKg?: number;
	/** Propeller: brake specific fuel consumption (kg / (kW·h), default 0.26) */
	readonly bsfcKgPerKwh?: number;
	/** Jet: thrust specific fuel consumption (kg / (kgf·h) = 1/h, default 0.60) */
	readonly tsfcPerHr?: number;
	/** Sea-level shaft/electrical maximum available power (W) for electric/propeller climb & ceiling */
	readonly maxPowerW?: number;
	/** Sea-level maximum static/cruise thrust (N) for jet climb & ceiling */
	readonly maxThrustN?: number;
}

export interface MissionPerformanceRequest {
	readonly aircraft: MissionAircraftInput;
	readonly propulsion: MissionPropulsionInput;
	/** Cruise geometric altitude (m, default 0) */
	readonly altitudeM?: number;
	/** Optional ISA temperature offset (K, default 0) */
	readonly deltaTempK?: number;
	/** Optional explicit cruise true airspeed (m/s); defaults to optimal best-range speed */
	readonly cruiseAirspeedMs?: number;
	/** Number of envelope airspeed samples (default 21, max 61) */
	readonly envelopePoints?: number;
	readonly signal?: AbortSignal;
}

export interface ResolvedPolarModel {
	readonly source: string;
	readonly wingAreaM2: number;
	readonly aspectRatio: number;
	readonly cd0: number;
	readonly oswaldEfficiency: number;
	readonly inducedFactorK: number;
	readonly clMax: number;
	readonly ldMax: number;
	readonly clAtLdMax: number;
	readonly clAtMinPower: number;
	readonly enduranceFactorMax: number;
}

export interface FlightSpeedPoint {
	readonly airspeedMs: number;
	readonly easMs: number;
	readonly mach: number;
	readonly CL: number;
	readonly CD: number;
	readonly LD: number;
	readonly dragN: number;
	readonly powerRequiredW: number;
	readonly powerAvailableW: number | null;
	readonly rateOfClimbMs: number | null;
	readonly sinkRateMs: number;
}

export interface MissionPerformanceReport {
	readonly propulsionType: PropulsionType;
	readonly atmosphere: AtmosphereState;
	readonly aircraft: {
		readonly takeoffMassKg: number;
		readonly takeoffWeightN: number;
		readonly landingMassKg: number;
		readonly wingLoadingNM2: number;
		readonly powerLoadingWPerKg: number | null;
		readonly thrustToWeight: number | null;
	};
	readonly polar: ResolvedPolarModel;
	readonly speeds: {
		readonly stallSpeedMs: number;
		readonly stallSpeedEasMs: number;
		readonly bestGlideSpeedMs: number;
		readonly bestGlideRatio: number;
		readonly minSinkRateMs: number;
		readonly bestEnduranceSpeedMs: number;
		readonly bestRangeSpeedMs: number;
		readonly cruiseSpeedMs: number;
		readonly cruiseMach: number;
	};
	readonly cruise: {
		readonly CL: number;
		readonly CD: number;
		readonly LD: number;
		readonly dragN: number;
		readonly powerRequiredW: number;
		readonly electricalOrShaftPowerW: number;
	};
	readonly mission: {
		readonly bestRangeKm: number;
		readonly bestRangeNm: number;
		readonly bestEnduranceHr: number;
		readonly cruiseRangeKm: number;
		readonly cruiseEnduranceHr: number;
		readonly usableEnergyKwh: number | null;
		readonly fuelFraction: number | null;
	};
	readonly climb: {
		readonly maxRateOfClimbMs: number;
		readonly maxRateOfClimbFpm: number;
		readonly vySpeedMs: number;
		readonly vxSpeedMs: number;
		readonly maxClimbAngleDeg: number;
		readonly serviceCeilingM: number | null;
		readonly maxLevelSpeedMs: number | null;
	} | null;
	readonly envelope: readonly FlightSpeedPoint[];
	readonly elapsedMs: number;
}

function round(val: number, digits: number): number {
	return Number.isFinite(val) ? Number(val.toFixed(digits)) : 0;
}

function availablePowerAtAltitude(
	prop: MissionPropulsionInput,
	atm: AtmosphereState,
	airspeedMs: number,
): { powerW: number; thrustN: number } | null {
	const sigma = atm.densityRatio;
	if (prop.type === "electric") {
		if (prop.maxPowerW === undefined) return null;
		const etaP = prop.propellerEfficiency ?? 0.78;
		const etaM = prop.motorEfficiency ?? 0.88;
		const pAvail = prop.maxPowerW * etaP * etaM;
		return { powerW: pAvail, thrustN: pAvail / Math.max(1, airspeedMs) };
	}
	if (prop.type === "propeller") {
		if (prop.maxPowerW === undefined) return null;
		const etaP = prop.propellerEfficiency ?? 0.8;
		// Standard naturally-aspirated shaft power lapse: P(h) = P_0 * (σ - 0.12) / 0.88 clamped >= 0
		const lapse = Math.max(0, (sigma - 0.12) / 0.88);
		const pAvail = prop.maxPowerW * lapse * etaP;
		return { powerW: pAvail, thrustN: pAvail / Math.max(1, airspeedMs) };
	}
	// Jet thrust lapse: T(h) = T_0 * σ^0.7
	if (prop.maxThrustN === undefined) return null;
	const thrustN = prop.maxThrustN * Math.pow(sigma, 0.7);
	return { powerW: thrustN * airspeedMs, thrustN };
}

function evalDragAtSpeed(
	weightN: number,
	rho: number,
	area: number,
	cd0: number,
	K: number,
	airspeedMs: number,
): { CL: number; CD: number; LD: number; dragN: number; powerRequiredW: number } {
	const q = 0.5 * rho * airspeedMs * airspeedMs;
	const CL = weightN / (q * area);
	const CD = cd0 + K * CL * CL;
	const LD = CD > 1e-9 ? CL / CD : 0;
	const dragN = q * area * CD;
	const powerRequiredW = dragN * airspeedMs;
	return { CL, CD, LD, dragN, powerRequiredW };
}

function maxRateOfClimbAtAltitude(
	weightN: number,
	area: number,
	cd0: number,
	K: number,
	clMax: number,
	prop: MissionPropulsionInput,
	altitudeM: number,
	deltaTempK: number,
): {
	maxRcMs: number;
	vyMs: number;
	vxMs: number;
	maxAngleDeg: number;
	maxLevelSpeedMs: number | null;
} | null {
	const atm = standardAtmosphere(altitudeM, deltaTempK);
	const rho = atm.densityKgM3;
	const vStall = Math.sqrt((2 * weightN) / (rho * area * clMax));
	const probe = availablePowerAtAltitude(prop, atm, vStall * 1.3);
	if (!probe) return null;

	// Scan airspeed from 1.05 V_s up to 5.5 V_s (capped at M = 0.82) in a single pass.
	const vMin = vStall * 1.05;
	const vMax = Math.min(vStall * 5.5, atm.speedOfSoundMs * 0.82);
	const steps = 80;
	let maxRcMs = Number.NEGATIVE_INFINITY;
	let vyMs = vMin;
	let maxSinGamma = Number.NEGATIVE_INFINITY;
	let vxMs = vMin;
	let maxLevelSpeedMs: number | null = null;

	for (let i = 0; i <= steps; i++) {
		const v = vMin + ((vMax - vMin) * i) / steps;
		const aero = evalDragAtSpeed(weightN, rho, area, cd0, K, v);
		const avail = availablePowerAtAltitude(prop, atm, v)!;
		const rc = (avail.powerW - aero.powerRequiredW) / weightN;
		if (rc > maxRcMs) {
			maxRcMs = rc;
			vyMs = v;
		}
		const sinGamma = Math.max(-1, Math.min(1, (avail.thrustN - aero.dragN) / weightN));
		if (sinGamma > maxSinGamma) {
			maxSinGamma = sinGamma;
			vxMs = v;
		}
		if (rc >= 0) {
			maxLevelSpeedMs = v;
		}
	}

	return {
		maxRcMs,
		vyMs,
		vxMs,
		maxAngleDeg: Math.asin(Math.max(-1, Math.min(1, maxSinGamma))) * (180 / Math.PI),
		maxLevelSpeedMs,
	};
}

function findServiceCeilingM(
	weightN: number,
	area: number,
	cd0: number,
	K: number,
	clMax: number,
	prop: MissionPropulsionInput,
	deltaTempK: number,
): number | null {
	const sl = maxRateOfClimbAtAltitude(weightN, area, cd0, K, clMax, prop, 0, deltaTempK);
	if (!sl) return null;
	if (sl.maxRcMs < SERVICE_CEILING_RC_MS) return 0;

	let lo = 0;
	let hi = 20_000;
	const top = maxRateOfClimbAtAltitude(weightN, area, cd0, K, clMax, prop, hi, deltaTempK);
	if (top && top.maxRcMs >= SERVICE_CEILING_RC_MS) return hi;

	// 18 bisection steps -> < 0.1 m precision
	for (let iter = 0; iter < 18; iter++) {
		const mid = 0.5 * (lo + hi);
		const res = maxRateOfClimbAtAltitude(weightN, area, cd0, K, clMax, prop, mid, deltaTempK);
		if (res && res.maxRcMs >= SERVICE_CEILING_RC_MS) lo = mid;
		else hi = mid;
	}
	return 0.5 * (lo + hi);
}

/**
 * Analyze aircraft mission performance (Breguet range, endurance, climb, ceiling,
 * and airspeed flight envelope) under ISO 2533 atmospheric conditions.
 */
export async function analyzeMissionPerformance(
	request: MissionPerformanceRequest,
): Promise<MissionPerformanceReport> {
	const startedAt = performance.now();
	request.signal?.throwIfAborted();

	const { aircraft, propulsion } = request;
	if (!Number.isFinite(aircraft.takeoffMassKg) || aircraft.takeoffMassKg <= 0) {
		throw new Error("aircraft.takeoffMassKg must be a finite positive number (kg)");
	}
	if (!(PROPULSION_TYPES as readonly string[]).includes(propulsion.type)) {
		throw new Error(
			`Invalid propulsion.type "${String(propulsion.type)}" (expected electric, propeller, or jet)`,
		);
	}

	const altitudeM = request.altitudeM ?? 0;
	const deltaTempK = request.deltaTempK ?? 0;
	const atm = standardAtmosphere(altitudeM, deltaTempK);
	const rho = atm.densityKgM3;
	const weightN = aircraft.takeoffMassKg * GRAVITY_M_S2;

	// Resolve drag polar: either coupled from AeroTUI's 3D Lifting-Line solver or explicit.
	let wingAreaM2: number;
	let aspectRatio: number;
	let cd0: number;
	let oswaldEfficiency: number;
	let clMax: number;
	let polarSource = "explicit-polar";

	if (aircraft.wing) {
		// Estimate nominal cruise speed for MAC Re coupling (~1.5× stall assuming CLmax≈1.3)
		const roughS =
			aircraft.wing.rootChord !== undefined
				? 0.5 * aircraft.wing.span * aircraft.wing.rootChord * (1 + (aircraft.wing.taperRatio ?? 1))
				: (aircraft.wing.span * aircraft.wing.span) / (aircraft.wing.aspectRatio ?? 8);
		const estCruiseV =
			request.cruiseAirspeedMs ?? Math.max(12, Math.sqrt((2 * weightN) / (rho * roughS * 0.55)));
		const llt = await analyzeWingLLT({
			geometry: aircraft.wing,
			airfoil: aircraft.wing.airfoil,
			alphaDeg: 4,
			airspeedMs: Math.min(estCruiseV, atm.speedOfSoundMs * 0.78),
			altitudeM,
			deltaTempK,
			engine: aircraft.wing.engine ?? "auto",
			sweep: { start: -4, end: 14, step: 2 },
			signal: request.signal,
		});
		wingAreaM2 = aircraft.wingAreaM2 ?? llt.geometry.wingArea;
		aspectRatio = aircraft.aspectRatio ?? llt.geometry.aspectRatio;
		oswaldEfficiency =
			aircraft.oswaldEfficiency ??
			Math.min(0.98, Math.max(0.65, (llt.point.spanEfficiency ?? 0.85) * 0.92));
		const extraCd0 = aircraft.parasiteDragDeltaCd0 ?? 0.012;
		cd0 = aircraft.cd0 ?? llt.section.cd0 + extraCd0;
		clMax = aircraft.clMax ?? Math.max(0.8, llt.polar?.clMaxWing ?? llt.section.clMax * 0.88);
		polarSource = `wing-llt (${llt.section.label}, ${llt.section.engineSource})`;
	} else {
		if (!aircraft.wingAreaM2 || !Number.isFinite(aircraft.wingAreaM2) || aircraft.wingAreaM2 <= 0) {
			throw new Error("Specify aircraft.wingAreaM2 (m²) or provide aircraft.wing geometry");
		}
		if (!aircraft.aspectRatio || !Number.isFinite(aircraft.aspectRatio) || aircraft.aspectRatio < 1) {
			throw new Error("Specify aircraft.aspectRatio (>= 1) or provide aircraft.wing geometry");
		}
		wingAreaM2 = aircraft.wingAreaM2;
		aspectRatio = aircraft.aspectRatio;
		cd0 = aircraft.cd0 ?? 0.025;
		oswaldEfficiency = aircraft.oswaldEfficiency ?? 0.82;
		clMax = aircraft.clMax ?? 1.4;
	}

	if (!Number.isFinite(cd0) || cd0 <= 0) throw new Error("cd0 must be positive");
	if (!Number.isFinite(oswaldEfficiency) || oswaldEfficiency <= 0 || oswaldEfficiency > 1.05) {
		throw new Error("oswaldEfficiency must be in (0, 1.05]");
	}
	if (!Number.isFinite(clMax) || clMax <= 0) throw new Error("clMax must be positive");

	const K = 1 / (Math.PI * aspectRatio * oswaldEfficiency);
	const clAtLdMax = Math.min(clMax * 0.95, Math.sqrt(cd0 / K));
	const ldMax = clAtLdMax / (cd0 + K * clAtLdMax * clAtLdMax);
	const clAtMinPower = Math.min(clMax * 0.95, Math.sqrt((3 * cd0) / K));
	const enduranceFactorMax =
		(clAtMinPower * Math.sqrt(clAtMinPower)) / (cd0 + K * clAtMinPower * clAtMinPower);
	const clJetBestRange = Math.min(clMax * 0.95, Math.sqrt(cd0 / (3 * K)));

	const stallSpeedMs = Math.sqrt((2 * weightN) / (rho * wingAreaM2 * clMax));
	const stallSpeedEasMs = stallSpeedMs * Math.sqrt(atm.densityRatio);
	const bestGlideSpeedMs = Math.sqrt((2 * weightN) / (rho * wingAreaM2 * clAtLdMax));
	const bestEnduranceSpeedMs =
		propulsion.type === "jet"
			? bestGlideSpeedMs
			: Math.sqrt((2 * weightN) / (rho * wingAreaM2 * clAtMinPower));
	const bestRangeSpeedMs =
		propulsion.type === "jet"
			? Math.sqrt((2 * weightN) / (rho * wingAreaM2 * clJetBestRange))
			: bestGlideSpeedMs;

	const cruiseSpeedMs = request.cruiseAirspeedMs ?? bestRangeSpeedMs;
	if (!Number.isFinite(cruiseSpeedMs) || cruiseSpeedMs <= stallSpeedMs * 1.01) {
		throw new Error(
			`cruiseAirspeedMs (${cruiseSpeedMs.toFixed(1)} m/s) must exceed stall speed (${stallSpeedMs.toFixed(1)} m/s)`,
		);
	}

	const minPowerAero = evalDragAtSpeed(weightN, rho, wingAreaM2, cd0, K, bestEnduranceSpeedMs);
	const minSinkRateMs = minPowerAero.powerRequiredW / weightN;
	const cruiseAero = evalDragAtSpeed(weightN, rho, wingAreaM2, cd0, K, cruiseSpeedMs);
	const cruiseFlight = computeFlightConditions({
		altitudeM,
		airspeedMs: cruiseSpeedMs,
		deltaTempK,
	});

	// Propulsion-specific Breguet range & endurance formulas.
	let landingMassKg = aircraft.takeoffMassKg;
	let bestRangeKm = 0;
	let bestEnduranceHr = 0;
	let cruiseRangeKm = 0;
	let cruiseEnduranceHr = 0;
	let usableEnergyKwh: number | null = null;
	let fuelFraction: number | null = null;
	let electricalOrShaftPowerW = cruiseAero.powerRequiredW;

	if (propulsion.type === "electric") {
		const etaP = propulsion.propellerEfficiency ?? 0.78;
		const etaM = propulsion.motorEfficiency ?? 0.88;
		if (etaP <= 0 || etaP > 1 || etaM <= 0 || etaM > 1) {
			throw new Error("propellerEfficiency and motorEfficiency must be in (0, 1]");
		}
		const usableFrac = propulsion.usableFraction ?? 0.85;
		if (usableFrac <= 0 || usableFrac > 1) {
			throw new Error("usableFraction must be in (0, 1]");
		}
		const specEnergy = propulsion.specificEnergyWhKg ?? 220;
		const rawWh =
			propulsion.batteryEnergyWh ?? (propulsion.batteryMassKg ?? aircraft.takeoffMassKg * 0.25) * specEnergy;
		if (!Number.isFinite(rawWh) || rawWh <= 0) {
			throw new Error("Electric propulsion requires positive batteryEnergyWh or batteryMassKg");
		}
		const usableWh = rawWh * usableFrac;
		const usableJ = usableWh * 3600;
		const etaTotal = etaP * etaM;
		usableEnergyKwh = usableWh / 1000;
		electricalOrShaftPowerW = cruiseAero.powerRequiredW / etaTotal;

		bestRangeKm = ((etaTotal * usableJ) / weightN) * ldMax / 1000;
		bestEnduranceHr = (etaTotal * usableWh) / minPowerAero.powerRequiredW;
		cruiseRangeKm = ((etaTotal * usableJ) / weightN) * cruiseAero.LD / 1000;
		cruiseEnduranceHr = (etaTotal * usableWh) / cruiseAero.powerRequiredW;
	} else if (propulsion.type === "propeller") {
		const etaP = propulsion.propellerEfficiency ?? 0.8;
		const bsfc = propulsion.bsfcKgPerKwh ?? 0.26;
		const fuelKg = propulsion.fuelMassKg ?? aircraft.takeoffMassKg * 0.18;
		if (etaP <= 0 || etaP > 1) throw new Error("propellerEfficiency must be in (0, 1]");
		if (bsfc <= 0) throw new Error("bsfcKgPerKwh must be positive");
		if (fuelKg <= 0 || fuelKg >= aircraft.takeoffMassKg * 0.85) {
			throw new Error("fuelMassKg must be > 0 and < 85% of takeoffMassKg");
		}
		landingMassKg = aircraft.takeoffMassKg - fuelKg;
		fuelFraction = fuelKg / aircraft.takeoffMassKg;
		const w0 = weightN;
		const w1 = landingMassKg * GRAVITY_M_S2;
		// c_p in 1/m: (kg / (1000 W · 3600 s)) * g = kg·m/s² / (N·m) = 1/m
		const cpPerM = (bsfc / 3.6e6) * GRAVITY_M_S2;
		electricalOrShaftPowerW = cruiseAero.powerRequiredW / etaP;

		bestRangeKm = ((etaP / cpPerM) * ldMax * Math.log(w0 / w1)) / 1000;
		bestEnduranceHr =
			((etaP / cpPerM) * Math.sqrt(2 * rho * wingAreaM2) * enduranceFactorMax * (1 / Math.sqrt(w1) - 1 / Math.sqrt(w0))) /
			3600;
		cruiseRangeKm = ((etaP / cpPerM) * cruiseAero.LD * Math.log(w0 / w1)) / 1000;
		const cruiseEndurFactor = (cruiseAero.CL * Math.sqrt(cruiseAero.CL)) / cruiseAero.CD;
		cruiseEnduranceHr =
			((etaP / cpPerM) * Math.sqrt(2 * rho * wingAreaM2) * cruiseEndurFactor * (1 / Math.sqrt(w1) - 1 / Math.sqrt(w0))) /
			3600;
	} else {
		// Jet propulsion (Breguet jet range & endurance)
		const tsfcPerHr = propulsion.tsfcPerHr ?? 0.6;
		const fuelKg = propulsion.fuelMassKg ?? aircraft.takeoffMassKg * 0.28;
		if (tsfcPerHr <= 0) throw new Error("tsfcPerHr must be positive");
		if (fuelKg <= 0 || fuelKg >= aircraft.takeoffMassKg * 0.85) {
			throw new Error("fuelMassKg must be > 0 and < 85% of takeoffMassKg");
		}
		landingMassKg = aircraft.takeoffMassKg - fuelKg;
		fuelFraction = fuelKg / aircraft.takeoffMassKg;
		const w0 = weightN;
		const w1 = landingMassKg * GRAVITY_M_S2;
		const ctPerS = tsfcPerHr / 3600;
		const bestRangeJetFactor = Math.sqrt(clJetBestRange) / (cd0 + K * clJetBestRange * clJetBestRange);
		const cruiseJetFactor = Math.sqrt(cruiseAero.CL) / cruiseAero.CD;

		bestRangeKm =
			((2 / ctPerS) * Math.sqrt(2 / (rho * wingAreaM2)) * bestRangeJetFactor * (Math.sqrt(w0) - Math.sqrt(w1))) /
			1000;
		bestEnduranceHr = ((1 / ctPerS) * ldMax * Math.log(w0 / w1)) / 3600;
		cruiseRangeKm =
			((2 / ctPerS) * Math.sqrt(2 / (rho * wingAreaM2)) * cruiseJetFactor * (Math.sqrt(w0) - Math.sqrt(w1))) /
			1000;
		cruiseEnduranceHr = ((1 / ctPerS) * cruiseAero.LD * Math.log(w0 / w1)) / 3600;
	}

	// Climb & service ceiling (when maxPowerW or maxThrustN is specified)
	const climbAtAlt = maxRateOfClimbAtAltitude(
		weightN,
		wingAreaM2,
		cd0,
		K,
		clMax,
		propulsion,
		altitudeM,
		deltaTempK,
	);
	const ceilingM = climbAtAlt
		? findServiceCeilingM(weightN, wingAreaM2, cd0, K, clMax, propulsion, deltaTempK)
		: null;

	// Build airspeed flight envelope curve
	const envCount = Math.max(7, Math.min(61, Math.floor(request.envelopePoints ?? 21)));
	const vEnvMin = stallSpeedMs * 1.05;
	const vEnvMax = Math.min(
		Math.max(cruiseSpeedMs * 1.45, bestRangeSpeedMs * 1.6, climbAtAlt?.maxLevelSpeedMs ?? 0),
		atm.speedOfSoundMs * 0.82,
	);
	const envelope: FlightSpeedPoint[] = new Array<FlightSpeedPoint>(envCount);
	const sqrtSigma = Math.sqrt(atm.densityRatio);

	for (let i = 0; i < envCount; i++) {
		const v = vEnvMin + ((vEnvMax - vEnvMin) * i) / (envCount - 1);
		const aero = evalDragAtSpeed(weightN, rho, wingAreaM2, cd0, K, v);
		const avail = availablePowerAtAltitude(propulsion, atm, v);
		envelope[i] = {
			airspeedMs: round(v, 2),
			easMs: round(v * sqrtSigma, 2),
			mach: round(v / atm.speedOfSoundMs, 4),
			CL: round(aero.CL, 4),
			CD: round(aero.CD, 5),
			LD: round(aero.LD, 2),
			dragN: round(aero.dragN, 2),
			powerRequiredW: round(aero.powerRequiredW, 1),
			powerAvailableW: avail ? round(avail.powerW, 1) : null,
			rateOfClimbMs: avail ? round((avail.powerW - aero.powerRequiredW) / weightN, 3) : null,
			sinkRateMs: round(aero.powerRequiredW / weightN, 3),
		};
	}

	return {
		propulsionType: propulsion.type,
		atmosphere: atm,
		aircraft: {
			takeoffMassKg: round(aircraft.takeoffMassKg, 2),
			takeoffWeightN: round(weightN, 1),
			landingMassKg: round(landingMassKg, 2),
			wingLoadingNM2: round(weightN / wingAreaM2, 2),
			powerLoadingWPerKg:
				propulsion.maxPowerW !== undefined
					? round(propulsion.maxPowerW / aircraft.takeoffMassKg, 2)
					: null,
			thrustToWeight:
				propulsion.maxThrustN !== undefined ? round(propulsion.maxThrustN / weightN, 4) : null,
		},
		polar: {
			source: polarSource,
			wingAreaM2: round(wingAreaM2, 4),
			aspectRatio: round(aspectRatio, 3),
			cd0: round(cd0, 5),
			oswaldEfficiency: round(oswaldEfficiency, 4),
			inducedFactorK: round(K, 5),
			clMax: round(clMax, 3),
			ldMax: round(ldMax, 2),
			clAtLdMax: round(clAtLdMax, 4),
			clAtMinPower: round(clAtMinPower, 4),
			enduranceFactorMax: round(enduranceFactorMax, 2),
		},
		speeds: {
			stallSpeedMs: round(stallSpeedMs, 2),
			stallSpeedEasMs: round(stallSpeedEasMs, 2),
			bestGlideSpeedMs: round(bestGlideSpeedMs, 2),
			bestGlideRatio: round(ldMax, 2),
			minSinkRateMs: round(minSinkRateMs, 3),
			bestEnduranceSpeedMs: round(bestEnduranceSpeedMs, 2),
			bestRangeSpeedMs: round(bestRangeSpeedMs, 2),
			cruiseSpeedMs: round(cruiseSpeedMs, 2),
			cruiseMach: round(cruiseFlight.mach, 4),
		},
		cruise: {
			CL: round(cruiseAero.CL, 4),
			CD: round(cruiseAero.CD, 5),
			LD: round(cruiseAero.LD, 2),
			dragN: round(cruiseAero.dragN, 2),
			powerRequiredW: round(cruiseAero.powerRequiredW, 1),
			electricalOrShaftPowerW: round(electricalOrShaftPowerW, 1),
		},
		mission: {
			bestRangeKm: round(bestRangeKm, 2),
			bestRangeNm: round(bestRangeKm / KM_PER_NM, 2),
			bestEnduranceHr: round(bestEnduranceHr, 3),
			cruiseRangeKm: round(cruiseRangeKm, 2),
			cruiseEnduranceHr: round(cruiseEnduranceHr, 3),
			usableEnergyKwh: usableEnergyKwh !== null ? round(usableEnergyKwh, 3) : null,
			fuelFraction: fuelFraction !== null ? round(fuelFraction, 4) : null,
		},
		climb: climbAtAlt
			? {
					maxRateOfClimbMs: round(climbAtAlt.maxRcMs, 3),
					maxRateOfClimbFpm: round(climbAtAlt.maxRcMs * 196.8504, 0),
					vySpeedMs: round(climbAtAlt.vyMs, 2),
					vxSpeedMs: round(climbAtAlt.vxMs, 2),
					maxClimbAngleDeg: round(climbAtAlt.maxAngleDeg, 2),
					serviceCeilingM: ceilingM !== null ? round(ceilingM, 0) : null,
					maxLevelSpeedMs:
						climbAtAlt.maxLevelSpeedMs !== null ? round(climbAtAlt.maxLevelSpeedMs, 2) : null,
				}
			: null,
		envelope,
		elapsedMs: Math.round(performance.now() - startedAt),
	};
}

/** Render a concise ASCII Power-Required vs. Airspeed curve. */
export function renderPowerCurveASCII(
	envelope: readonly FlightSpeedPoint[],
	barWidth = 28,
): string {
	const maxPower = Math.max(
		...envelope.map((p) => Math.max(p.powerRequiredW, p.powerAvailableW ?? 0)),
		1,
	);
	const sampleStep = Math.max(1, Math.floor(envelope.length / 10));
	const lines: string[] = [
		"  V(m/s)   CL    L/D   P_req(W)  RC(m/s)  Power curve (█ P_req · │ P_avail)",
		"  ─────────────────────────────────────────────────────────────────────────",
	];
	for (let i = 0; i < envelope.length; i += sampleStep) {
		const p = envelope[i];
		const reqCols = Math.max(0, Math.min(barWidth, Math.round((p.powerRequiredW / maxPower) * barWidth)));
		const availCol =
			p.powerAvailableW !== null
				? Math.max(0, Math.min(barWidth - 1, Math.round((p.powerAvailableW / maxPower) * (barWidth - 1))))
				: -1;
		let bar = "";
		for (let c = 0; c < barWidth; c++) {
			if (c === availCol) bar += c < reqCols ? "▓" : "│";
			else bar += c < reqCols ? "█" : " ";
		}
		const rcStr = p.rateOfClimbMs !== null ? p.rateOfClimbMs.toFixed(2).padStart(7) : "    n/a";
		lines.push(
			`  ${p.airspeedMs.toFixed(1).padStart(6)}  ${p.CL.toFixed(2).padStart(5)}  ${p.LD.toFixed(1).padStart(5)}  ${p.powerRequiredW.toFixed(0).padStart(8)}  ${rcStr}  ${bar}`,
		);
	}
	return lines.join("\n");
}

/** Format a complete CLI/MCP mission performance summary. */
export function formatMissionReport(report: MissionPerformanceReport): string {
	const a = report.aircraft;
	const p = report.polar;
	const s = report.speeds;
	const m = report.mission;
	const c = report.cruise;
	const lines: string[] = [
		`Mission Performance & Breguet Analysis (${report.propulsionType} · ${report.elapsedMs} ms)`,
		`Polar:    ${p.source} · S=${p.wingAreaM2} m² · AR=${p.aspectRatio} · CD0=${p.cd0} · e=${p.oswaldEfficiency} · CLmax=${p.clMax} · (L/D)max=${p.ldMax}`,
		`Aircraft: m0=${a.takeoffMassKg} kg (${a.takeoffWeightN} N) · m1=${a.landingMassKg} kg · W/S=${a.wingLoadingNM2} N/m² · ISA h=${report.atmosphere.altitudeM} m (ρ=${report.atmosphere.densityKgM3.toFixed(4)} kg/m³)`,
		"",
		"Characteristic Speeds:",
		`  Stall V_s=${s.stallSpeedMs} m/s (EAS ${s.stallSpeedEasMs}) · Best-glide V_bg=${s.bestGlideSpeedMs} m/s (L/D=${s.bestGlideRatio}, min sink=${s.minSinkRateMs} m/s)`,
		`  Best-endurance V_be=${s.bestEnduranceSpeedMs} m/s · Best-range V_br=${s.bestRangeSpeedMs} m/s · Cruise V=${s.cruiseSpeedMs} m/s (M=${s.cruiseMach})`,
		"",
		"Breguet Range & Endurance:",
		`  Best Range:     ${m.bestRangeKm.toFixed(1)} km (${m.bestRangeNm.toFixed(1)} nm)  |  At cruise: ${m.cruiseRangeKm.toFixed(1)} km`,
		`  Best Endurance: ${m.bestEnduranceHr.toFixed(2)} hr (${(m.bestEnduranceHr * 60).toFixed(0)} min)  |  At cruise: ${m.cruiseEnduranceHr.toFixed(2)} hr`,
		`  Cruise Aero:    CL=${c.CL} · CD=${c.CD} · L/D=${c.LD} · Drag=${c.dragN} N · P_req=${c.powerRequiredW} W (source=${c.electricalOrShaftPowerW} W)`,
	];

	if (report.climb) {
		const cl = report.climb;
		lines.push(
			"",
			"Climb & Ceiling:",
			`  RC_max=${cl.maxRateOfClimbMs} m/s (${cl.maxRateOfClimbFpm} fpm) @ V_y=${cl.vySpeedMs} m/s · V_x=${cl.vxSpeedMs} m/s (γ=${cl.maxClimbAngleDeg}°)` +
				(cl.serviceCeilingM !== null ? ` · Ceiling=${cl.serviceCeilingM} m` : "") +
				(cl.maxLevelSpeedMs !== null ? ` · V_max=${cl.maxLevelSpeedMs} m/s` : ""),
		);
	}

	lines.push("", renderPowerCurveASCII(report.envelope));
	return lines.join("\n");
}
