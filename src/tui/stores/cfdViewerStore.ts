/**
 * Shared CFD-viewer state — the bridge between the `:foam <path>` command (which
 * loads an external OpenFOAM case) and the CFD tab (which views it). Kept out of
 * the big AppState since it's CFD-specific; a module-level signal both sides import.
 */
import { createSignal } from "solid-js";
import type { FoamResult, TurbulenceModel } from "../../integrations/openfoam/service";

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
export const [cfdResult, setCfdResult] = createSignal<FoamResult | null>(null);
/** Angle of attack, degrees. */
export const [cfdAlpha, setCfdAlpha] = createSignal(5);
/** Solver iterations. */
export const [cfdIterations, setCfdIterations] = createSignal(2000);
/** Freestream speed, m/s (→ Mach). */
export const [cfdSpeed, setCfdSpeed] = createSignal(50);
/** Turbulence model. */
export const [cfdTurbModel, setCfdTurbModel] = createSignal<TurbulenceModel>("kOmegaSST");
/** Inlet turbulence intensity, %. */
export const [cfdTurbIntensity, setCfdTurbIntensity] = createSignal(5);
/**
 * Max points in an alpha-sweep polar. CFD is minutes PER POINT, so this is the
 * time↔coverage knob: 3 = a quick shape, up to 30 = a smooth curve that can
 * take the better part of an hour. Default 9 (a reasonable curve in ~5-15 min).
 */
export const [cfdPolarPoints, setCfdPolarPoints] = createSignal(9);
