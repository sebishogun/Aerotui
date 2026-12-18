/**
 * ISO 2533 / U.S. Standard Atmosphere (1976) & Flight Conditions
 *
 * Pure, zero-allocation atmospheric model from -2,000 m to 86,000 m geometric
 * altitude with optional non-standard temperature offset (e.g., ISA+15 °C hot day).
 * Computes temperature, pressure, density, speed of sound, Sutherland dynamic
 * viscosity, kinematic viscosity, Mach number, dynamic pressure, and Reynolds number.
 */

const EARTH_RADIUS_M = 6_356_766;
const GRAVITY_M_S2 = 9.80665;
const GAS_CONSTANT_AIR = 287.05287; // J / (kg·K)
const GAMMA_AIR = 1.4;
const SEA_LEVEL_DENSITY = 1.225; // kg / m³
const SUTHERLAND_BETA = 1.458e-6; // kg / (m·s·K^0.5)
const SUTHERLAND_S = 110.4; // K

export const ISA_MIN_ALTITUDE_M = -2_000;
export const ISA_MAX_ALTITUDE_M = 86_000;

interface IsaLayer {
	readonly hBase: number; // geopotential altitude (m)
	readonly tBase: number; // base temperature (K)
	readonly lapse: number; // temperature lapse rate (K/m)
	readonly pBase: number; // base pressure (Pa)
}

const RAW_LAYERS: ReadonlyArray<{ hBase: number; tBase: number; lapse: number }> = [
	{ hBase: 0, tBase: 288.15, lapse: -0.0065 },
	{ hBase: 11_000, tBase: 216.65, lapse: 0.0 },
	{ hBase: 20_000, tBase: 216.65, lapse: 0.001 },
	{ hBase: 32_000, tBase: 228.65, lapse: 0.0028 },
	{ hBase: 47_000, tBase: 270.65, lapse: 0.0 },
	{ hBase: 51_000, tBase: 270.65, lapse: -0.0028 },
	{ hBase: 71_000, tBase: 214.65, lapse: -0.002 },
];

// Precompute exact base pressures once at module load.
const ISA_LAYERS: readonly IsaLayer[] = (() => {
	const out: IsaLayer[] = [];
	let p = 101_325.0;
	for (let i = 0; i < RAW_LAYERS.length; i++) {
		const cur = RAW_LAYERS[i];
		out.push({ hBase: cur.hBase, tBase: cur.tBase, lapse: cur.lapse, pBase: p });
		if (i + 1 < RAW_LAYERS.length) {
			const dh = RAW_LAYERS[i + 1].hBase - cur.hBase;
			if (cur.lapse === 0) {
				p = p * Math.exp((-GRAVITY_M_S2 * dh) / (GAS_CONSTANT_AIR * cur.tBase));
			} else {
				const tNext = cur.tBase + cur.lapse * dh;
				p = p * Math.pow(tNext / cur.tBase, -GRAVITY_M_S2 / (cur.lapse * GAS_CONSTANT_AIR));
			}
		}
	}
	return Object.freeze(out);
})();

export interface AtmosphereState {
	/** Geometric altitude (m) */
	readonly altitudeM: number;
	/** Geopotential altitude (m) */
	readonly geopotentialAltitudeM: number;
	/** Temperature offset from ISA (K) */
	readonly deltaTempK: number;
	/** Static air temperature (K) */
	readonly temperatureK: number;
	/** Static air temperature (°C) */
	readonly temperatureC: number;
	/** Static pressure (Pa) */
	readonly pressurePa: number;
	/** Air density (kg/m³) */
	readonly densityKgM3: number;
	/** Density ratio σ = ρ / ρ₀ */
	readonly densityRatio: number;
	/** Local speed of sound (m/s) */
	readonly speedOfSoundMs: number;
	/** Dynamic viscosity μ via Sutherland's law (Pa·s) */
	readonly dynamicViscosityPaS: number;
	/** Kinematic viscosity ν = μ / ρ (m²/s) */
	readonly kinematicViscosityM2S: number;
}

export interface FlightConditionInput {
	/** Geometric altitude (m), default 0 (sea level) */
	readonly altitudeM?: number;
	/** True airspeed (m/s), must be > 0 */
	readonly airspeedMs: number;
	/** Optional reference chord (m) for Reynolds number calculation */
	readonly chordM?: number;
	/** Optional ISA temperature offset (K), default 0 */
	readonly deltaTempK?: number;
}

export interface FlightConditions {
	readonly atmosphere: AtmosphereState;
	/** True airspeed (m/s) */
	readonly airspeedMs: number;
	/** Equivalent airspeed V_EAS = V_TAS * sqrt(σ) (m/s) */
	readonly equivalentAirspeedMs: number;
	/** Freestream Mach number */
	readonly mach: number;
	/** Dynamic pressure q = 0.5 * ρ * V² (Pa) */
	readonly dynamicPressurePa: number;
	/** Reference chord (m) if supplied */
	readonly chordM: number | null;
	/** Reynolds number Re = ρ * V * c / μ (null if chordM omitted) */
	readonly reynoldsNumber: number | null;
}

/**
 * Compute ISO 2533 standard atmosphere properties at geometric altitude `altitudeM`.
 */
export function standardAtmosphere(altitudeM = 0, deltaTempK = 0): AtmosphereState {
	if (!Number.isFinite(altitudeM) || altitudeM < ISA_MIN_ALTITUDE_M || altitudeM > ISA_MAX_ALTITUDE_M) {
		throw new Error(
			`altitudeM must be a finite number in [${ISA_MIN_ALTITUDE_M}, ${ISA_MAX_ALTITUDE_M}] m`,
		);
	}
	if (!Number.isFinite(deltaTempK) || deltaTempK < -80 || deltaTempK > 80) {
		throw new Error("deltaTempK must be a finite number in [-80, 80] K");
	}

	const h = (EARTH_RADIUS_M * altitudeM) / (EARTH_RADIUS_M + altitudeM);

	// Select atmospheric layer (sub-sea-level extrapolates troposphere lapse rate).
	let layerIdx = 0;
	for (let i = ISA_LAYERS.length - 1; i >= 0; i--) {
		if (h >= ISA_LAYERS[i].hBase) {
			layerIdx = i;
			break;
		}
	}
	const layer = ISA_LAYERS[layerIdx];
	const dh = h - layer.hBase;

	const tIsa = layer.tBase + layer.lapse * dh;
	const pressurePa =
		layer.lapse === 0
			? layer.pBase * Math.exp((-GRAVITY_M_S2 * dh) / (GAS_CONSTANT_AIR * layer.tBase))
			: layer.pBase *
				Math.pow(tIsa / layer.tBase, -GRAVITY_M_S2 / (layer.lapse * GAS_CONSTANT_AIR));

	const temperatureK = Math.max(100, tIsa + deltaTempK);
	const densityKgM3 = pressurePa / (GAS_CONSTANT_AIR * temperatureK);
	const speedOfSoundMs = Math.sqrt(GAMMA_AIR * GAS_CONSTANT_AIR * temperatureK);
	const dynamicViscosityPaS =
		(SUTHERLAND_BETA * temperatureK * Math.sqrt(temperatureK)) / (temperatureK + SUTHERLAND_S);
	const kinematicViscosityM2S = dynamicViscosityPaS / densityKgM3;

	return {
		altitudeM,
		geopotentialAltitudeM: h,
		deltaTempK,
		temperatureK,
		temperatureC: temperatureK - 273.15,
		pressurePa,
		densityKgM3,
		densityRatio: densityKgM3 / SEA_LEVEL_DENSITY,
		speedOfSoundMs,
		dynamicViscosityPaS,
		kinematicViscosityM2S,
	};
}

/**
 * Compute Mach number, dynamic pressure, EAS, and Reynolds number for a flight state.
 */
export function computeFlightConditions(input: FlightConditionInput): FlightConditions {
	if (!Number.isFinite(input.airspeedMs) || input.airspeedMs <= 0) {
		throw new Error("airspeedMs must be a finite positive number");
	}
	if (input.chordM !== undefined && (!Number.isFinite(input.chordM) || input.chordM <= 0)) {
		throw new Error("chordM must be a finite positive number");
	}

	const atmosphere = standardAtmosphere(input.altitudeM ?? 0, input.deltaTempK ?? 0);
	const mach = input.airspeedMs / atmosphere.speedOfSoundMs;
	const dynamicPressurePa = 0.5 * atmosphere.densityKgM3 * input.airspeedMs * input.airspeedMs;
	const equivalentAirspeedMs = input.airspeedMs * Math.sqrt(atmosphere.densityRatio);
	const reynoldsNumber =
		input.chordM !== undefined
			? (input.airspeedMs * input.chordM) / atmosphere.kinematicViscosityM2S
			: null;

	return {
		atmosphere,
		airspeedMs: input.airspeedMs,
		equivalentAirspeedMs,
		mach,
		dynamicPressurePa,
		chordM: input.chordM ?? null,
		reynoldsNumber,
	};
}
