/**
 * Airfoils Tab - Main airfoil browser and preview view
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createMemo } from "solid-js";
import { renderAirfoil } from "../../visualization/airfoil-renderer";
import { renderCpChart } from "../../visualization/ascii-charts";
import { AirfoilBrowser } from "../components/AirfoilBrowser";
import {
	cycleDisplayMode,
	displayState,
	fetchCpDistribution,
	setCurrentCp,
	state,
} from "../stores/appStore";

// =============================================================================
// Airfoil Preview Component
// =============================================================================

function AirfoilPreview() {
	// Make it reactive by accessing state directly
	const airfoil = () => state.selectedAirfoil;
	const currentCp = () => state.currentCp;
	const loading = () => state.loading;

	// Generate ASCII art representation of airfoil using unified renderer
	const airfoilLines = createMemo(() => {
		const a = airfoil();
		if (!a?.coordinates) return [];
		const mode = displayState.mode;
		return renderAirfoil(a.coordinates, {
			mode,
			width: 52,
			height: 10,
			showChord: true,
			interpolationPoints: 400,
		});
	});

	// Generate Cp chart when available
	const cpChart = createMemo(() => {
		const cp = currentCp();
		if (!cp || cp.x.length === 0) return [];
		return renderCpChart(cp, { width: 50, height: 10 });
	});

	// Handle keyboard for Cp fetch and display mode
	useKeyboard((key) => {
		// Block when overlays are open
		if (
			state.commandModeOpen ||
			state.settingsOpen ||
			state.helpOpen ||
			state.commandPaletteOpen ||
			state.exportOpen
		)
			return;

		if (state.focusedPanel !== "main" || state.activeTab !== "airfoils") return;

		switch (key.name) {
			case "c": {
				// Fetch Cp distribution at current result's alpha or default 5°
				const alpha = state.currentResult?.alpha ?? 5;
				if (airfoil()) {
					fetchCpDistribution(alpha);
				}
				break;
			}
			case "v":
				// Cycle display mode (braille -> halfblock -> points)
				cycleDisplayMode();
				break;
			case "escape":
				// Clear Cp display
				setCurrentCp(null);
				break;
		}
	});

	return (
		<Show
			when={airfoil()}
			fallback={
				<box
					flexDirection="column"
					justifyContent="center"
					alignItems="center"
					height="100%"
				>
					<text fg="#666666">Select an airfoil to preview</text>
					<box height={1} />
					<text fg="#444444">Use j/k to navigate, Enter to select</text>
				</box>
			}
		>
			<box flexDirection="column" padding={1}>
				{/* Airfoil name */}
				<box
					paddingBottom={1}
					flexDirection="row"
					justifyContent="space-between"
				>
					<text fg="#00ffff" attributes={TextAttributes.BOLD}>
						{airfoil()?.name ?? ""}
					</text>
					<Show when={currentCp()}>
						<text fg="#888888">α={currentCp()?.alpha}°</text>
					</Show>
				</box>

				{/* Airfoil shape (unified renderer) */}
				<box
					border
					borderColor="#333333"
					padding={1}
					height={13}
					flexDirection="column"
				>
					<For each={airfoilLines()}>
						{(line) => <text fg="#00ff88">{line}</text>}
					</For>
				</box>

				{/* Cp distribution (if available) */}
				<Show when={cpChart().length > 0 && !loading()}>
					<box paddingTop={1} flexDirection="column">
						<For each={cpChart()}>
							{(line) => <text fg="#00aaff">{line}</text>}
						</For>
					</box>
				</Show>

				<Show when={loading()}>
					<box paddingTop={1}>
						<text fg="#ffff00">Loading...</text>
					</box>
				</Show>

				{/* Airfoil info */}
				<Show when={!currentCp() || cpChart().length === 0}>
					<box paddingTop={1} flexDirection="column">
						<text fg="#888888">Source: {airfoil()?.source ?? ""}</text>

						<Show when={airfoil()?.metadata}>
							<text fg="#888888">
								Thickness:{" "}
								{((airfoil()?.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
							</text>
							<Show when={(airfoil()?.metadata?.maxCamber ?? 0) > 0}>
								<text fg="#888888">
									Camber:{" "}
									{((airfoil()?.metadata?.maxCamber ?? 0) * 100).toFixed(1)}% at{" "}
									{(
										(airfoil()?.metadata?.maxCamberLocation ?? 0) * 100
									).toFixed(0)}
									% chord
								</text>
							</Show>
							<Show when={(airfoil()?.metadata?.maxCamber ?? 0) === 0}>
								<text fg="#888888">Camber: symmetric</text>
							</Show>
						</Show>

						<Show when={airfoil()?.kulfan}>
							<text fg="#666666">Kulfan parameters: available</text>
						</Show>
					</box>
				</Show>

				{/* Actions hint */}
				<box flexGrow={1} />
				<box
					borderColor="#333333"
					border={["top"]}
					paddingTop={1}
					flexDirection="column"
				>
					<text fg="#555555">
						[a] analyze | [p] polar | [c] Cp plot | [e] export
					</text>
					<text fg="#444444">[v] display: {displayState.mode}</text>
				</box>
			</box>
		</Show>
	);
}

// =============================================================================
// Quick Info Panel
// =============================================================================

function QuickInfo() {
	const airfoil = () => state.selectedAirfoil;
	const result = () => state.currentResult;
	const loading = () => state.loading;
	const status = () => state.statusMessage;
	const settings = () => state.analysisSettings;

	// Format Reynolds number
	const formatRe = (re: number) => {
		if (re >= 1e6) return `${(re / 1e6).toFixed(1)}M`;
		if (re >= 1e3) return `${(re / 1e3).toFixed(0)}k`;
		return re.toString();
	};

	return (
		<box flexDirection="column" padding={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Quick Info
			</text>
			<box height={1} />

			<Show
				when={airfoil()}
				fallback={<text fg="#666666">No airfoil selected</text>}
			>
				<text fg="#ffffff">{airfoil()?.name ?? ""}</text>
				<box height={1} />

				{/* Current settings summary */}
				<text fg="#666666">
					Re={formatRe(settings().Re)} {settings().viscous ? "visc" : "inv"} (
					{settings().engine})
				</text>
				<box height={1} />

				{/* Loading indicator */}
				<Show when={loading()}>
					<text fg="#ffff00">Analyzing...</text>
					<box height={1} />
				</Show>

				{/* Analysis results */}
				<Show when={result() && !loading()}>
					<text fg="#00ff88" attributes={TextAttributes.BOLD}>
						Results (α={result()?.alpha}°)
					</text>
					<box height={1} />
					<text fg="#ffffff">CL: {result()?.CL.toFixed(4)}</text>
					<text fg="#ffffff">CD: {result()?.CD.toFixed(5)}</text>
					<text fg="#ffffff">CM: {result()?.CM.toFixed(4)}</text>
					<text fg="#00ff88">
						L/D: {((result()?.CL ?? 0) / (result()?.CD ?? 1)).toFixed(1)}
					</text>
					<box height={1} />
					<Show when={settings().viscous}>
						<text fg="#666666">
							Xtr_u: {((result()?.Top_Xtr ?? 0) * 100).toFixed(1)}%
						</text>
						<text fg="#666666">
							Xtr_l: {((result()?.Bot_Xtr ?? 0) * 100).toFixed(1)}%
						</text>
					</Show>
					<Show when={result()?.converged === false}>
						<text fg="#ff4444">⚠ Not converged</text>
					</Show>
					<Show when={result()?.source}>
						<text fg="#555555">via {result()?.source}</text>
					</Show>
					<box height={1} />
				</Show>

				{/* No results yet */}
				<Show when={!result() && !loading()}>
					<text fg="#888888">Ready for analysis</text>
					<box height={1} />
				</Show>

				{/* Actions */}
				<text fg="#555555">Actions:</text>
				<text fg="#666666">[a] Quick analyze</text>
				<text fg="#666666">[p] Generate polar</text>
				<text fg="#666666">[e] Export</text>

				<box flexGrow={1} />

				{/* Status message */}
				<Show when={status()}>
					<text fg="#888888">{status()}</text>
				</Show>
			</Show>
		</box>
	);
}

// =============================================================================
// Main Tab Component
// =============================================================================

export function AirfoilsTab() {
	return {
		browser: <AirfoilBrowser />,
		main: <AirfoilPreview />,
		results: <QuickInfo />,
	};
}
