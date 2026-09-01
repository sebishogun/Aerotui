/**
 * App-owned XFOIL graphics chords — the single source of truth for Shift+B
 * (boundary layer fetch), Shift+C (Cp plot window) and Shift+P (native polar
 * plot window) on the airfoils/analysis tabs.
 *
 * Ownership rule: the App global handler is the ONLY owner of these chords.
 * - BLAnalysisPanel has NO Shift+B handler of its own — a second owner ran
 *   fetchBoundaryLayerData twice per keypress, and the second call hit the
 *   in-flight guard and flashed a false "Analysis already in progress" status.
 * - AnalysisTab never consumes Shift+C — its plain `c` toggles the comparison
 *   view, and Shift+C must reach this handler so the documented Cp plot opens
 *   even with the Analysis main panel engaged (a stale deferral used to make
 *   the chord dead there).
 * - Shift+P opens the native XFOIL polar (VPLO window). The standard
 *   shifted-letter parse is { name: "p", shift: true }, which lands in App's
 *   case "p" — without this branch the key silently re-ran the in-TUI polar
 *   instead. The in-TUI polar stays App's own plain-p action; Airfoil browser
 *   batch mode keeps its Shift+P (the batch polar run) and is never consumed
 *   here.
 *
 * On other tabs the same keys belong to that tab (Design's Shift+C compare
 * overlay, VSP's `p` spars…), so this handler returns false and the caller's
 * switch falls through untouched.
 */

import type { Airfoil } from "../core/types";
import { batchState, state } from "./stores/appStore";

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
	/** Native polar plot window (visualization/xfoil-graphics.showPolarPlot). */
	showPolarPlot: (
		airfoil: Airfoil | string,
		alphaRange: { start: number; end: number; step: number },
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

// Shift+P — native XFOIL polar plot (VPLO window). Standard parse of
	// Shift+P is { name: "p", shift: true } (App's case "P" never saw it), so
	// this branch is what makes the documented native polar reachable. Plain p
	// stays App's own in-TUI polar; in Airfoil browser batch mode the browser
	// owns Shift+P (batch polar run) — and the browser gates on FOCUS
	// (focusedPanel === "browser"), not engagement, so this deferral uses the
	// same predicate or a focused-but-unengaged browser would run the batch
	// AND open a native polar on one keypress.
	if (key.name === "p" || key.name === "P") {
		if (!key.shift) return false; // plain 'p' belongs to App's in-TUI polar
		if (!GATED_TABS.has(state.activeTab)) return false;
		if (!state.selectedAirfoil) return false;
		if (
			state.activeTab === "airfoils" &&
			state.focusedPanel === "browser" &&
			batchState.batchMode
		) {
			return false;
		}
		const settings = state.analysisSettings;
		deps.setStatusMessage("Opening XFOIL polar plot (CL vs CD)...");
		deps
			.showPolarPlot(
				state.selectedAirfoil,
				{
					start: settings.alphaMin,
					end: settings.alphaMax,
					step: settings.alphaStep,
				},
				settings.Re,
				{ Mach: settings.Mach, Ncrit: settings.Ncrit },
			)
			.then((gfx) => {
				deps.setStatusMessage(
					gfx.isRunning()
						? "XFOIL polar open — :xfoil cp/bl/h/cf/n to switch view"
						: "XFOIL polar failed to open (no display? check $DISPLAY)",
				);
			})
			.catch((err) => {
				deps.setStatusMessage(`XFOIL error: ${err.message}`);
			});
		return true;
	}

	return false;
}