/**
 * Global application state store
 * Using SolidJS store for reactive state management
 */

import { createStore } from "solid-js/store";
import { getAnalysisService } from "../../analysis";
import { XfoilWrapper } from "../../analysis/xfoil/wrapper";
import { exportAirfoilDat } from "../../core/airfoil";
import type {
	AeroResult,
	Airfoil,
	AnalysisSettings,
	AppState,
	CpDistribution,
	EngineType,
	ExportFormat,
	PanelId,
	Polar,
	PolarDisplaySettings,
	TabId,
	VSPModel,
} from "../../core/types";
import { DEFAULT_ANALYSIS_SETTINGS } from "../../core/types";
import { getVaultManager, initVault } from "../../core/vault";
import type { StoredPolar } from "../../core/workspace";
import type { RenderMode } from "../../visualization/airfoil-renderer";

// =============================================================================
// Vault State (separate from UI state for persistence)
// =============================================================================

interface VaultState {
	initialized: boolean;
	workspacePath: string;
	storedPolars: StoredPolar[];
	autoSavePolars: boolean;
}

const [vaultState, setVaultState] = createStore<VaultState>({
	initialized: false,
	workspacePath: process.cwd(),
	storedPolars: [],
	autoSavePolars: true,
});

// =============================================================================
// Display Mode State (global for all tabs)
// =============================================================================

export type DisplayMode = RenderMode;

const DISPLAY_MODES: DisplayMode[] = ["braille", "halfblock", "points"];

interface DisplayState {
	mode: DisplayMode;
}

const [displayState, setDisplayState] = createStore<DisplayState>({
	mode: "braille",
});

// =============================================================================
// Initial State
// =============================================================================

const initialState: AppState = {
	activeTab: "airfoils",
	focusedPanel: "browser",
	selectedAirfoil: null,
	currentResult: null,
	currentPolar: null,
	currentCp: null,
	currentBLData: null,
	vspModel: null,
	searchQuery: "",
	commandPaletteOpen: false,
	helpOpen: false,
	globalSearchOpen: false,
	settingsOpen: false,
	exportOpen: false,
	loading: false,
	error: null,
	statusMessage: null,
	inputMode: false,
	analysisSettings: { ...DEFAULT_ANALYSIS_SETTINGS },
	polarDisplaySettings: {
		maxPoints: 0, // 0 = show all
		showConfidence: true,
		showTransition: false,
		showCDp: false,
	},
	exportSettings: {
		format: "dat",
		includeHeader: true,
		precision: 6,
	},
};

// =============================================================================
// Store Creation
// =============================================================================

const [state, setState] = createStore<AppState>(initialState);

// =============================================================================
// Tab Actions
// =============================================================================

export function setActiveTab(tab: TabId): void {
	setState("activeTab", tab);
}

export function nextTab(): void {
	const tabs: TabId[] = [
		"airfoils",
		"analysis",
		"design",
		"vault",
		"git",
		"chat",
	];
	const currentIndex = tabs.indexOf(state.activeTab);
	const nextIndex = (currentIndex + 1) % tabs.length;
	setState("activeTab", tabs[nextIndex]);
}

export function prevTab(): void {
	const tabs: TabId[] = [
		"airfoils",
		"analysis",
		"design",
		"vault",
		"git",
		"chat",
	];
	const currentIndex = tabs.indexOf(state.activeTab);
	const prevIndex = (currentIndex - 1 + tabs.length) % tabs.length;
	setState("activeTab", tabs[prevIndex]);
}

// =============================================================================
// Panel Actions
// =============================================================================

export function setFocusedPanel(panel: PanelId): void {
	setState("focusedPanel", panel);
}

export function cycleFocusRight(): void {
	if (state.inputMode) return; // Block during input
	const panels: PanelId[] = ["browser", "main", "results"];
	const currentIndex = panels.indexOf(state.focusedPanel);
	const nextIndex = (currentIndex + 1) % panels.length;
	setState("focusedPanel", panels[nextIndex]);
}

export function cycleFocusLeft(): void {
	if (state.inputMode) return; // Block during input
	const panels: PanelId[] = ["browser", "main", "results"];
	const currentIndex = panels.indexOf(state.focusedPanel);
	const prevIndex = (currentIndex - 1 + panels.length) % panels.length;
	setState("focusedPanel", panels[prevIndex]);
}

// =============================================================================
// Input Mode (blocks global navigation during search/input)
// =============================================================================

export function setInputMode(active: boolean): void {
	setState("inputMode", active);
}

export function isInputMode(): boolean {
	return state.inputMode;
}

// =============================================================================
// Airfoil Actions
// =============================================================================

export function selectAirfoil(airfoil: Airfoil | null): void {
	setState("selectedAirfoil", airfoil);
	// Clear previous results when selecting new airfoil
	setState("currentResult", null);
}

export function setCurrentPolar(polar: Polar | null): void {
	setState("currentPolar", polar);
}

export function setCurrentResult(result: AeroResult | null): void {
	setState("currentResult", result);
}

export function setCurrentCp(cp: CpDistribution | null): void {
	setState("currentCp", cp);
}

// =============================================================================
// VSP Actions
// =============================================================================

export function setVSPModel(model: VSPModel | null): void {
	setState("vspModel", model);
}

// =============================================================================
// UI Actions
// =============================================================================

export function setSearchQuery(query: string): void {
	setState("searchQuery", query);
}

export function toggleCommandPalette(): void {
	setState("commandPaletteOpen", !state.commandPaletteOpen);
}

export function openCommandPalette(): void {
	setState("commandPaletteOpen", true);
}

export function closeCommandPalette(): void {
	setState("commandPaletteOpen", false);
}

export function toggleHelp(): void {
	setState("helpOpen", !state.helpOpen);
}

export function openHelp(): void {
	setState("helpOpen", true);
}

export function closeHelp(): void {
	setState("helpOpen", false);
}

export function setLoading(loading: boolean): void {
	setState("loading", loading);
}

export function setError(error: string | null): void {
	setState("error", error);
}

export function clearError(): void {
	setState("error", null);
}

// Track the status message timeout
let statusMessageTimeout: ReturnType<typeof setTimeout> | null = null;

export function setStatusMessage(
	message: string | null,
	autoClear = true,
): void {
	// Clear any existing timeout
	if (statusMessageTimeout) {
		clearTimeout(statusMessageTimeout);
		statusMessageTimeout = null;
	}

	setState("statusMessage", message);

	// Auto-clear after 5 seconds if message is not null and autoClear is true
	if (message && autoClear) {
		statusMessageTimeout = setTimeout(() => {
			setState("statusMessage", null);
			statusMessageTimeout = null;
		}, 5000);
	}
}

export function toggleGlobalSearch(): void {
	setState("globalSearchOpen", !state.globalSearchOpen);
}

export function openGlobalSearch(): void {
	setState("globalSearchOpen", true);
}

export function closeGlobalSearch(): void {
	setState("globalSearchOpen", false);
}

export function toggleSettings(): void {
	setState("settingsOpen", !state.settingsOpen);
}

export function openSettings(): void {
	setState("settingsOpen", true);
}

export function closeSettings(): void {
	setState("settingsOpen", false);
}

export function toggleExport(): void {
	setState("exportOpen", !state.exportOpen);
}

export function openExport(): void {
	setState("exportOpen", true);
}

export function closeExport(): void {
	setState("exportOpen", false);
}

// =============================================================================
// Analysis Settings Actions
// =============================================================================

export function setAnalysisSetting<K extends keyof AnalysisSettings>(
	key: K,
	value: AnalysisSettings[K],
): void {
	setState("analysisSettings", key, value);
}

export function setReynolds(Re: number): void {
	setState("analysisSettings", "Re", Re);
}

export function setMach(Mach: number): void {
	setState("analysisSettings", "Mach", Mach);
}

export function setNcrit(Ncrit: number): void {
	setState("analysisSettings", "Ncrit", Ncrit);
}

export function setEngine(engine: EngineType): void {
	setState("analysisSettings", "engine", engine);
}

export function setViscousMode(viscous: boolean): void {
	setState("analysisSettings", "viscous", viscous);
}

export function setAlphaRange(min: number, max: number, step: number): void {
	setState("analysisSettings", "alphaMin", min);
	setState("analysisSettings", "alphaMax", max);
	setState("analysisSettings", "alphaStep", step);
}

export function resetAnalysisSettings(): void {
	setState("analysisSettings", { ...DEFAULT_ANALYSIS_SETTINGS });
}

// =============================================================================
// Polar Display Settings Actions
// =============================================================================

export function setPolarDisplaySetting<K extends keyof PolarDisplaySettings>(
	key: K,
	value: PolarDisplaySettings[K],
): void {
	setState("polarDisplaySettings", key, value);
}

export function toggleShowAllPoints(): void {
	const current = state.polarDisplaySettings.maxPoints;
	setState("polarDisplaySettings", "maxPoints", current === 0 ? 15 : 0);
}

// =============================================================================
// Export Settings Actions
// =============================================================================

export function setExportFormat(format: ExportFormat): void {
	setState("exportSettings", "format", format);
}

export function setExportPrecision(precision: number): void {
	setState("exportSettings", "precision", precision);
}

// =============================================================================
// Complex Actions
// =============================================================================

export function reset(): void {
	setState(initialState);
}

/**
 * Run quick analysis on selected airfoil using current settings
 */
export async function runQuickAnalysis(alpha = 5): Promise<void> {
	// Guard against concurrent analyses
	if (state.loading) {
		setStatusMessage("Analysis already in progress");
		return;
	}

	let airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return;
	}

	const settings = state.analysisSettings;

	// Check if we need Kulfan parameters (only for NeuralFoil)
	const needsKulfan = settings.engine === "neuralfoil" && settings.viscous;

	if (needsKulfan && !airfoil.kulfan) {
		// Try to fit Kulfan parameters from coordinates
		if (airfoil.coordinates) {
			setStatusMessage(`Fitting Kulfan params for ${airfoil.name}...`);
			const { coordinatesToKulfan } = await import("../../core/airfoil");
			const kulfan = coordinatesToKulfan(airfoil.coordinates);
			// Update the airfoil with fitted params (mutate in place for this session)
			airfoil = { ...airfoil, kulfan };
			// Also update the selected airfoil in state
			setState("selectedAirfoil", airfoil);
		} else {
			// No coordinates either - fall back to XFOIL
			setStatusMessage(`No Kulfan params for ${airfoil.name}, using XFOIL...`);
			// Temporarily use XFOIL for this analysis
			const xfoil = new XfoilWrapper();
			setLoading(true);
			clearError();
			try {
				const xResult = await xfoil.analyze(airfoil, {
					alpha,
					Re: settings.Re,
					Mach: settings.Mach,
					Ncrit: settings.Ncrit,
				});
				const result: AeroResult = {
					alpha: xResult.alpha,
					CL: xResult.CL,
					CD: xResult.CD,
					CM: xResult.CM,
					Top_Xtr: xResult.Top_Xtr,
					Bot_Xtr: xResult.Bot_Xtr,
					source: "xfoil",
					converged: xResult.converged,
					CDp: xResult.CDp,
				};
				setCurrentResult(result);
				const ld = result.CL / result.CD;
				setStatusMessage(
					`xfoil (fallback): CL=${result.CL.toFixed(3)} CD=${result.CD.toFixed(5)} L/D=${ld.toFixed(1)}`,
				);
			} catch (err) {
				const errMsg = err instanceof Error ? err.message : "Unknown error";
				setError(`Analysis failed: ${errMsg}`);
				setStatusMessage(null);
			} finally {
				setLoading(false);
			}
			return;
		}
	}

	setLoading(true);
	setStatusMessage(`Analyzing ${airfoil.name} (${settings.engine})...`);
	clearError();

	try {
		let result: AeroResult;

		if (settings.engine === "xfoil") {
			// Use XFOIL - doesn't need Kulfan params
			const xfoil = new XfoilWrapper();
			const xResult = await xfoil.analyze(airfoil, {
				alpha,
				Re: settings.Re,
				Mach: settings.Mach,
				Ncrit: settings.Ncrit,
				xtrTop: settings.xtrTop,
				xtrBot: settings.xtrBot,
			});
			result = {
				alpha: xResult.alpha,
				CL: xResult.CL,
				CD: xResult.CD,
				CM: xResult.CM,
				Top_Xtr: xResult.Top_Xtr,
				Bot_Xtr: xResult.Bot_Xtr,
				source: "xfoil",
				converged: xResult.converged,
				CDp: xResult.CDp,
			};
		} else if (!settings.viscous) {
			// Inviscid mode (thin airfoil theory)
			const service = getAnalysisService();
			result = await service.analyze(airfoil, alpha, settings.Re, {
				viscous: false,
			});
			result.source = "analytical";
		} else {
			// NeuralFoil (default) - requires Kulfan params (already ensured above)
			const service = getAnalysisService();
			result = await service.analyze(airfoil, alpha, settings.Re);
		}

		setCurrentResult(result);
		const ld = result.CL / result.CD;
		setStatusMessage(
			`${settings.engine}: CL=${result.CL.toFixed(3)} CD=${result.CD.toFixed(5)} L/D=${ld.toFixed(1)}`,
		);
	} catch (err) {
		const airfoilName = airfoil?.name ?? "unknown";
		const engineName = settings.engine;
		const errMsg = err instanceof Error ? err.message : "Unknown error";

		// Provide more specific error context
		let message = `Analysis failed for ${airfoilName} (${engineName}): ${errMsg}`;
		if (errMsg.includes("XFOIL") || errMsg.includes("xfoil")) {
			message = `XFOIL error for ${airfoilName}: ${errMsg}. Try NeuralFoil engine instead.`;
		} else if (
			errMsg.includes("convergence") ||
			errMsg.includes("Convergence")
		) {
			message = `Convergence failed for ${airfoilName} at α=${alpha}°. Try different conditions.`;
		} else if (errMsg.includes("socket") || errMsg.includes("connection")) {
			message = `NeuralFoil service unavailable. Check if Python bridge is running.`;
		}

		setError(message);
		setStatusMessage(null);
	} finally {
		setLoading(false);
	}
}

/**
 * Fetch Cp distribution at a given alpha using XFOIL
 */
export async function fetchCpDistribution(alpha = 5): Promise<void> {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return;
	}

	const settings = state.analysisSettings;
	setLoading(true);
	setStatusMessage(`Fetching Cp at α=${alpha}° (XFOIL)...`);
	clearError();

	try {
		const xfoil = new XfoilWrapper();
		const cp = await xfoil.getCpDistribution(airfoil, alpha, settings.Re, {
			Mach: settings.Mach,
			Ncrit: settings.Ncrit,
		});

		setCurrentCp(cp);
		setStatusMessage(`Cp distribution at α=${alpha}° (${cp.x.length} points)`);
	} catch (err) {
		const message = err instanceof Error ? err.message : "Cp fetch failed";
		setError(message);
		setStatusMessage(null);
	} finally {
		setLoading(false);
	}
}

/**
 * Generate polar sweep for selected airfoil using current settings
 */
export async function runPolarAnalysis(): Promise<void> {
	// Guard against concurrent analyses
	if (state.loading) {
		setStatusMessage("Analysis already in progress");
		return;
	}

	let airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return;
	}

	const settings = state.analysisSettings;

	// Check if we need Kulfan parameters (only for NeuralFoil)
	const needsKulfan = settings.engine === "neuralfoil";

	if (needsKulfan && !airfoil.kulfan) {
		// Try to fit Kulfan parameters from coordinates
		if (airfoil.coordinates) {
			setStatusMessage(`Fitting Kulfan params for ${airfoil.name}...`);
			const { coordinatesToKulfan } = await import("../../core/airfoil");
			const kulfan = coordinatesToKulfan(airfoil.coordinates);
			airfoil = { ...airfoil, kulfan };
			setState("selectedAirfoil", airfoil);
		} else {
			setError("Airfoil has no coordinates. Cannot analyze.");
			return;
		}
	}
	setLoading(true);
	setStatusMessage(
		`Generating polar for ${airfoil.name} (${settings.engine})...`,
	);
	clearError();

	try {
		let polar: Polar;

		if (settings.engine === "xfoil") {
			// Use XFOIL for polar
			const xfoil = new XfoilWrapper();
			const xResult = await xfoil.generatePolar(
				airfoil,
				{
					start: settings.alphaMin,
					end: settings.alphaMax,
					step: settings.alphaStep,
				},
				settings.Re,
				{ Mach: settings.Mach, Ncrit: settings.Ncrit },
			);

			polar = {
				airfoil,
				Re: settings.Re,
				Mach: settings.Mach,
				Ncrit: settings.Ncrit,
				points: xResult.points.map((p) => ({
					alpha: p.alpha,
					CL: p.CL,
					CD: p.CD,
					CM: p.CM,
					Top_Xtr: p.Top_Xtr,
					Bot_Xtr: p.Bot_Xtr,
					source: "xfoil" as const,
					converged: p.converged,
					CDp: p.CDp,
				})),
				source: "xfoil",
				timestamp: new Date(),
			};
		} else {
			// NeuralFoil (default)
			const service = getAnalysisService();
			polar = await service.generatePolar(
				airfoil,
				{
					start: settings.alphaMin,
					end: settings.alphaMax,
					step: settings.alphaStep,
				},
				settings.Re,
				settings.Mach,
			);
		}

		setCurrentPolar(polar);
		setStatusMessage(
			`Polar complete: ${polar.points.length} points (${settings.engine})`,
		);
		setActiveTab("analysis");

		// Auto-save to vault if enabled
		if (vaultState.autoSavePolars) {
			try {
				if (!vaultState.initialized) {
					await initializeVault();
				}
				const vault = getVaultManager();
				const stored = await vault.storePolar(polar, polar.airfoil.id, "");
				setVaultState("storedPolars", [...vaultState.storedPolars, stored]);
			} catch {
				// Silently fail auto-save - don't interrupt the flow
			}
		}
	} catch (err) {
		const airfoilName = airfoil?.name ?? "unknown";
		const engineName = settings.engine;
		const errMsg = err instanceof Error ? err.message : "Unknown error";

		// Provide more specific error context
		let message = `Polar generation failed for ${airfoilName} (${engineName}): ${errMsg}`;
		if (
			errMsg.includes("XFOIL") ||
			errMsg.includes("xfoil") ||
			errMsg.includes("binary")
		) {
			message = `XFOIL not available for ${airfoilName}. Install XFOIL or use NeuralFoil.`;
		} else if (
			errMsg.includes("convergence") ||
			errMsg.includes("Convergence")
		) {
			message = `${airfoilName}: Convergence issues in polar sweep. Try narrower alpha range.`;
		} else if (errMsg.includes("socket") || errMsg.includes("connection")) {
			message = `NeuralFoil service unavailable. Start Python bridge with: bun run neuralfoil:start`;
		}

		setError(message);
		setStatusMessage(null);
	} finally {
		setLoading(false);
	}
}

// =============================================================================
// Export Functions
// =============================================================================

/**
 * Export current airfoil in specified format
 */
export function exportAirfoil(format?: ExportFormat): string | null {
	const airfoil = state.selectedAirfoil;
	if (!airfoil) {
		setError("No airfoil selected");
		return null;
	}

	const fmt = format || state.exportSettings.format;
	const precision = state.exportSettings.precision;

	try {
		switch (fmt) {
			case "dat":
				return exportAirfoilDat(airfoil);

			case "json":
				return JSON.stringify(airfoil, null, 2);

			case "csv": {
				const coords = airfoil.coordinates;
				if (!coords) {
					setError("Airfoil has no coordinates");
					return null;
				}
				const lines = ["x,y"];
				for (let i = 0; i < coords.x.length; i++) {
					lines.push(
						`${coords.x[i].toFixed(precision)},${coords.y[i].toFixed(precision)}`,
					);
				}
				return lines.join("\n");
			}

			default:
				return exportAirfoilDat(airfoil);
		}
	} catch (err) {
		const message = err instanceof Error ? err.message : "Export failed";
		setError(message);
		return null;
	}
}

/**
 * Export current polar in specified format
 */
export function exportPolar(format?: ExportFormat): string | null {
	const polar = state.currentPolar;
	if (!polar) {
		setError("No polar data available");
		return null;
	}

	const fmt = format || state.exportSettings.format;
	const precision = state.exportSettings.precision;

	try {
		switch (fmt) {
			case "json":
				return JSON.stringify(polar, null, 2);

			case "csv":
			case "polar": {
				const lines = [
					`# Polar for ${polar.airfoil.name}`,
					`# Re = ${polar.Re.toExponential(2)}, Mach = ${polar.Mach}, Ncrit = ${polar.Ncrit}`,
					`# Source: ${polar.source}`,
					"alpha,CL,CD,CM,Top_Xtr,Bot_Xtr",
				];
				for (const p of polar.points) {
					lines.push(
						[
							p.alpha.toFixed(2),
							p.CL.toFixed(precision),
							p.CD.toFixed(precision),
							p.CM.toFixed(precision),
							p.Top_Xtr.toFixed(3),
							p.Bot_Xtr.toFixed(3),
						].join(","),
					);
				}
				return lines.join("\n");
			}

			default:
				return JSON.stringify(polar, null, 2);
		}
	} catch (err) {
		const message = err instanceof Error ? err.message : "Export failed";
		setError(message);
		return null;
	}
}

/**
 * Save content to file
 */
export async function saveToFile(
	content: string,
	filename: string,
): Promise<boolean> {
	try {
		await Bun.write(filename, content);
		setStatusMessage(`Saved to ${filename}`);
		return true;
	} catch (err) {
		const message = err instanceof Error ? err.message : "Save failed";
		setError(message);
		return false;
	}
}

// =============================================================================
// Selectors (Computed Values)
// =============================================================================

export function getTabIndex(): number {
	const tabs: TabId[] = [
		"airfoils",
		"analysis",
		"design",
		"vault",
		"git",
		"chat",
	];
	return tabs.indexOf(state.activeTab);
}

export function isAirfoilSelected(): boolean {
	return state.selectedAirfoil !== null;
}

export function hasPolar(): boolean {
	return state.currentPolar !== null;
}

export function hasVSPModel(): boolean {
	return state.vspModel !== null;
}

export function getDisplayPoints(): AeroResult[] {
	const polar = state.currentPolar;
	if (!polar) return [];

	const max = state.polarDisplaySettings.maxPoints;
	if (max === 0) return polar.points;
	return polar.points.slice(0, max);
}

// =============================================================================
// Vault Functions
// =============================================================================

/**
 * Initialize the vault with a workspace path
 */
export async function initializeVault(
	workspacePath?: string,
): Promise<boolean> {
	const path = workspacePath || vaultState.workspacePath;

	try {
		const vault = initVault(path);
		const workspace = await vault.loadWorkspace();

		if (!workspace) {
			// Initialize new workspace
			await vault.initializeWorkspace("AeroTUI Workspace");
		}

		// Load stored polars
		const polars = vault.listPolars();
		setVaultState("storedPolars", polars);
		setVaultState("initialized", true);
		setVaultState("workspacePath", path);

		return true;
	} catch (err) {
		console.error("Failed to initialize vault:", err);
		return false;
	}
}

/**
 * Get stored polars from vault
 */
export function getStoredPolars(): StoredPolar[] {
	return vaultState.storedPolars;
}

/**
 * Refresh polars from vault
 */
export function refreshStoredPolars(): void {
	if (!vaultState.initialized) return;

	try {
		const vault = getVaultManager();
		const polars = vault.listPolars();
		setVaultState("storedPolars", polars);
	} catch {
		// Vault not initialized
	}
}

/**
 * Save current polar to vault
 */
export async function savePolarToVault(
	notes = "",
): Promise<StoredPolar | null> {
	const polar = state.currentPolar;
	if (!polar) {
		setError("No polar to save");
		return null;
	}

	if (!vaultState.initialized) {
		await initializeVault();
	}

	try {
		const vault = getVaultManager();
		const stored = await vault.storePolar(polar, polar.airfoil.id, notes);

		// Update local state
		setVaultState("storedPolars", [...vaultState.storedPolars, stored]);
		setStatusMessage(`Polar saved to vault: ${polar.airfoil.name}`);

		return stored;
	} catch (err) {
		const message = err instanceof Error ? err.message : "Failed to save polar";
		setError(message);
		return null;
	}
}

/**
 * Delete polar from vault
 */
export async function deletePolarFromVault(id: string): Promise<boolean> {
	if (!vaultState.initialized) return false;

	try {
		const vault = getVaultManager();
		const deleted = await vault.deletePolar(id);

		if (deleted) {
			setVaultState(
				"storedPolars",
				vaultState.storedPolars.filter((p) => p.id !== id),
			);
			setStatusMessage("Polar deleted");
		}

		return deleted;
	} catch (err) {
		const message =
			err instanceof Error ? err.message : "Failed to delete polar";
		setError(message);
		return false;
	}
}

/**
 * Toggle polar pin status
 */
export async function togglePolarPin(id: string): Promise<boolean> {
	if (!vaultState.initialized) return false;

	try {
		const vault = getVaultManager();
		const polar = vaultState.storedPolars.find((p) => p.id === id);
		if (!polar) return false;

		const updated = await vault.updatePolarMeta(id, { pinned: !polar.pinned });
		if (updated) {
			refreshStoredPolars();
			setStatusMessage(updated.pinned ? "Polar pinned" : "Polar unpinned");
		}

		return !!updated;
	} catch {
		return false;
	}
}

/**
 * Set auto-save polars setting
 */
export function setAutoSavePolars(enabled: boolean): void {
	setVaultState("autoSavePolars", enabled);
}

/**
 * Check if auto-save is enabled
 */
export function isAutoSaveEnabled(): boolean {
	return vaultState.autoSavePolars;
}

/**
 * Get vault state
 */
export function getVaultState() {
	return vaultState;
}

// =============================================================================
// Display Mode Functions
// =============================================================================

/**
 * Get current display mode
 */
export function getDisplayMode(): DisplayMode {
	return displayState.mode;
}

/**
 * Set display mode
 */
export function setDisplayMode(mode: DisplayMode): void {
	setDisplayState("mode", mode);
	setStatusMessage(`Display: ${mode}`);
}

/**
 * Cycle to next display mode
 */
export function cycleDisplayMode(): void {
	const currentIndex = DISPLAY_MODES.indexOf(displayState.mode);
	const nextIndex = (currentIndex + 1) % DISPLAY_MODES.length;
	const nextMode = DISPLAY_MODES[nextIndex];
	setDisplayState("mode", nextMode);
	setStatusMessage(`Display: ${nextMode}`);
}

/**
 * Get display state (reactive)
 */
export function getDisplayState() {
	return displayState;
}

// =============================================================================
// Export Store
// =============================================================================

export { state, vaultState, displayState, DISPLAY_MODES };
export default state;
