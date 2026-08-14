/**
 * Shared CFD-viewer state — the bridge between the `:foam <path>` command (which
 * loads an external OpenFOAM case) and the CFD tab (which views it). Kept out of
 * the big AppState since it's CFD-specific; a module-level signal both sides import.
 */
import { batch, createSignal, type Setter } from "solid-js";
import { unwrap } from "solid-js/store";
import type { Airfoil } from "../../core/types";
import type { FoamResult, TurbulenceModel } from "../../integrations/openfoam/service";

export interface CfdRunProvenance {
	airfoil: Airfoil;
	alpha: number;
	Re: number;
	speed: number;
	iterations: number;
	turbulenceModel: TurbulenceModel;
	turbulenceIntensity: number;
	turbSchemeOrder: "first" | "second";
	relaxU: number;
	relaxP: number;
	residualTarget: number;
}

export interface LoadedFoamCase {
	/** resolved case directory */
	dir: string;
	/** point fields available to colour by (p, U, Ma, …) */
	fields: string[];
	/** short label for the UI (the path the user gave) */
	label: string;
}

/** The externally-loaded case currently being viewed (null = AeroTUI's own run). */
export const [loadedFoamCase, setLoadedFoamCase] = createSignal<LoadedFoamCase | null>(null);

// The CFD tab component is recreated on every tab switch (getTabContent runs it
// untracked), so its local signals reset — which threw away a minutes-long solve
// and the case setup the moment you left the tab. Keep the run result + the setup
// at module level so they survive, exactly like loadedFoamCase above.

/** Last converged CFD result (Cl/Cd/Cm + convergence), or null before any run. */
export const [cfdResult, setCfdResultSignal] = createSignal<FoamResult | null>(null);
export const [cfdResultProvenance, setCfdResultProvenance] =
	createSignal<CfdRunProvenance | null>(null);

export function invalidateCfdResult(): void {
	batch(() => {
		setCfdResultSignal(null);
		setCfdResultProvenance(null);
	});
}

export function setCfdSolvedResult(result: FoamResult, provenance: CfdRunProvenance): void {
	const snapshot = structuredClone({
		...provenance,
		airfoil: unwrap(provenance.airfoil),
	});
	batch(() => {
		setCfdResultSignal(structuredClone(result));
		setCfdResultProvenance(snapshot);
	});
}

function createInvalidatingSignal<T>(initial: T): [() => T, Setter<T>] {
	const [value, setValue] = createSignal(initial);
	const setAndInvalidate: Setter<T> = ((next: T | ((previous: T) => T)) => {
		const previous = value();
		const resolved =
			typeof next === "function" ? (next as (previous: T) => T)(previous) : next;
		if (!Object.is(previous, resolved)) {
			invalidateCfdResult();
			cancelCfdRun();
		}
		return setValue(() => resolved);
	}) as Setter<T>;
	return [value, setAndInvalidate];
}

/** Angle of attack, degrees. */
export const [cfdAlpha, setCfdAlpha] = createInvalidatingSignal(5);
/** Solver iterations. */
export const [cfdIterations, setCfdIterations] = createInvalidatingSignal(2000);
/** Freestream speed, m/s (→ Mach). */
export const [cfdSpeed, setCfdSpeed] = createInvalidatingSignal(50);
/** Turbulence model. */
export const [cfdTurbModel, setCfdTurbModel] =
	createInvalidatingSignal<TurbulenceModel>("kOmegaSST");
/** Inlet turbulence intensity, %. */
export const [cfdTurbIntensity, setCfdTurbIntensity] = createInvalidatingSignal(5);
/** Convective scheme for turbulence equations. */
export const [cfdSchemeOrder, setCfdSchemeOrder] =
	createInvalidatingSignal<"first" | "second">("first");
/** Momentum/turbulence equation relaxation. */
export const [cfdRelaxU, setCfdRelaxU] = createInvalidatingSignal(0.7);
/** Pressure field relaxation. */
export const [cfdRelaxP, setCfdRelaxP] = createInvalidatingSignal(0.3);
/** Residual early-stop target; zero keeps the case defaults. */
export const [cfdResidualTarget, setCfdResidualTarget] = createInvalidatingSignal(0);
/**
 * Points in an alpha-sweep polar. CFD is minutes PER POINT, so this is the
 * time↔coverage knob: 3 = a quick shape, ~9 = a smooth curve in ~5-15 min, and
 * 120+ to resolve a weirdly-shaped region (stall bucket, laminar bubble) at the
 * cost of proportional wall-clock. Default 9; floor 2, ceiling 999.
 *
 * This is the count for the SIMPLE uniform sweep. For non-uniform density
 * (concentrate points near stall, coarse elsewhere) use cfdAlphaSegments via
 * the point-distribution editor — when that has >1 segment it takes over.
 */
export const [cfdPolarPoints, setCfdPolarPoints] = createSignal(9);

let activeCfdRun: AbortController | null = null;
export const [cfdRunning, setCfdRunning] = createSignal(false);

export function beginCfdRun(): AbortController {
	activeCfdRun?.abort();
	activeCfdRun = new AbortController();
	setCfdRunning(true);
	return activeCfdRun;
}

export function finishCfdRun(run: AbortController): boolean {
	if (activeCfdRun !== run) return false;
	activeCfdRun = null;
	setCfdRunning(false);
	return true;
}

export function cancelCfdRun(): boolean {
	if (!activeCfdRun || activeCfdRun.signal.aborted) return false;
	activeCfdRun.abort();
	return true;
}
