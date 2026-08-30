/**
 * App-owned XFOIL graphics chords — the single source of truth for Shift+B
 * (boundary layer fetch) and Shift+C (Cp plot window) on the airfoils/analysis
 * tabs.
 *
 * Ownership rule: the App global handler is the ONLY owner of these chords.
 * - BLAnalysisPanel has NO Shift+B handler of its own — a second owner ran
 *   fetchBoundaryLayerData twice per keypress, and the second call hit the
 *   in-flight guard and flashed a false "Analysis already in progress" status.
 * - AnalysisTab never consumes Shift+C — its plain `c` toggles the comparison
 *   view, and Shift+C must reach this handler so the documented Cp plot opens
 *   even with the Analysis main panel engaged (a stale deferral used to make
 *   the chord dead there).
 *
 * On other tabs the same key belongs to that tab (Design's Shift+C compare
 * overlay, VSP's `b` rib placement…), so this handler returns false and the
 * caller's switch falls through untouched.
 */

import type { Airfoil } from "../core/types";
import { state } from "./stores/appStore";

export interface AnalysisGraphicsDeps {
	/** Boundary-layer fetch (appStore.fetchBoundaryLayerData in production). */
	fetchBoundaryLayerData: (alpha: number) => void | Promise<void>;
	/** Cp plot window (visualization/xfoil-graphics.showCpPlot in production). */
	showCpPlot: (
		airfoil: Airfoil | string,
		alpha: number,
		Re: number,
		options?: { Mach?: number; Ncrit?: number },
	) => Promise<{ isRunning(): boolean }>;
	/** Status-line reporter (appStore.setStatusMessage in production). */
	setStatusMessage: (message: string | null) => void;
}

export interface GraphicsChordKey {
	name: string;
	shift: boolean;
}

const GATED_TABS = new Set(["airfoils", "analysis"]);

/**
 * Handle Shift+C / Shift+B. Returns true when the key was consumed (App should
 * stop). Plain c/b and other tabs are left to their owners.
 */
export function handleAnalysisGraphicsChord(
	key: GraphicsChordKey,
	deps: AnalysisGraphicsDeps,
): boolean {
	// Shift+C — Cp plot in an XFOIL graphics window. Opened exactly once per
	// keypress, regardless of panel engagement on the Analysis tab.
	if (key.name === "c" || key.name === "C") {
		if (!key.shift) return false; // plain 'c' belongs to the tab components
		if (!GATED_TABS.has(state.activeTab)) return false;
		if (!state.selectedAirfoil) return false;
		const alpha = state.currentResult?.alpha ?? 5;
		const Re = state.analysisSettings.Re;
		deps.setStatusMessage(`Opening XFOIL Cp plot (alpha=${alpha}deg)...`);
		deps
			.showCpPlot(state.selectedAirfoil, alpha, Re, {
				Mach: state.analysisSettings.Mach,
				Ncrit: state.analysisSettings.Ncrit,
			})
			.then((gfx) => {
				deps.setStatusMessage(
					gfx.isRunning()
						? "XFOIL Cp plot open"
						: "XFOIL Cp plot failed to open (no display? check $DISPLAY)",
				);
			})
			.catch((err) => {
				deps.setStatusMessage(`XFOIL error: ${err.message}`);
			});
		return true;
	}

	// Shift+B — boundary-layer fetch. Single owner, single dispatch: one
	// keypress runs exactly one fetch, so the in-flight guard never fires a
	// false "already running" status from a duplicate call.
	if (key.name === "b" || key.name === "B") {
		if (!GATED_TABS.has(state.activeTab)) return false;
		if (!key.shift || !state.selectedAirfoil) return false;
		const alpha = state.currentResult?.alpha ?? 5;
		deps.fetchBoundaryLayerData(alpha);
		return true;
	}

	return false;
}