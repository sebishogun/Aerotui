/**
 * Shared CFD-viewer state — the bridge between the `:foam <path>` command (which
 * loads an external OpenFOAM case) and the CFD tab (which views it). Kept out of
 * the big AppState since it's CFD-specific; a module-level signal both sides import.
 */
import { createSignal } from "solid-js";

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
