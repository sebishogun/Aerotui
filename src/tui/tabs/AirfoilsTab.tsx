/**
 * Airfoils Tab - Main airfoil browser and preview view
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createMemo, createEffect } from "solid-js";
import { renderAirfoil } from "../../visualization/airfoil-renderer";
import { renderCpChart } from "../../visualization/ascii-charts";
import { getProtocol, renderGraphics } from "../../visualization/graphics-airfoil-renderer";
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

	// Get current graphics protocol for display
	const graphicsProtocol = () => {
		if (displayState.mode === "graphics") {
			return getProtocol();
		}
		return "none";
	};

	// Experimental: Output Sixel graphics directly when in graphics mode
	// This writes to stdout after TUI renders - may cause visual glitches
	createEffect(() => {
		const a = airfoil();
		const mode = displayState.mode;
		const protocol = getProtocol();

		if (mode === "graphics" && protocol !== "none" && a?.coordinates) {
			// Render Sixel/Kitty graphics
			const result = renderGraphics(a.coordinates, {
				width: 320,
				height: 100,
				showChord: true,
				lineColor: "#00ff88",
				backgroundColor: "#0a0a1a",
			});

			// Debug: Log what we're trying to output
			console.error(`[sixel-debug] Protocol: ${result.protocol}, Output length: ${result.output.length} bytes`);

			// Try multiple approaches:
			// 1. Direct write with cursor positioning
			// The issue is TUI redraws immediately after, erasing our output

			// Use setTimeout to write AFTER TUI render cycle completes
			setTimeout(() => {
				// Save cursor, move to position, write sixel, restore cursor
				const saveCursor = "\x1b[s";
				const restoreCursor = "\x1b[u";
				const moveCursor = "\x1b[5;32H"; // Row 5, Col 32

				process.stdout.write(saveCursor + moveCursor + result.output + restoreCursor);
			}, 50); // Small delay to let TUI render first
		}
	});

	// Generate ASCII art representation of airfoil using unified renderer
	// Arc-length interpolation is now used by default for XFOIL-like smoothness
	// NOTE: This memo is pure - no side effects (setStatusMessage etc.)
	const airfoilLines = createMemo(() => {
		const a = airfoil();
		if (!a?.coordinates) return [];
		const mode = displayState.mode;

		// Graphics mode: show braille as base, Sixel overlaid via effect
		if (mode === "graphics") {
			// Always render braille as fallback/base layer
			// The createEffect above will attempt to overlay Sixel graphics
			return renderAirfoil(a.coordinates, {
				mode: "braille",
				width: 52,
				height: 10,
				showChord: true,
				interpolationPoints: 800,
			});
		}

		// Higher interpolation for smoother curves (especially at leading edge)
		// WebGPU mode falls back to braille sync rendering, async handled separately
		const interpolationPoints = mode === "points" ? 0 : 800;

		return renderAirfoil(a.coordinates, {
			mode,
			width: 52,
			height: 10,
			showChord: true,
			interpolationPoints,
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
					<text fg="#444444">
						[v] display: {displayState.mode}
						{displayState.mode === "graphics" && graphicsProtocol() !== "none"
							? ` (${graphicsProtocol()})`
							: displayState.mode === "graphics" ? " (fallback)" : ""}
					</text>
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

	// L/D quality color
	const getLDColor = (ld: number) => {
		if (ld > 100) return "#00ff88"; // Excellent - bright green
		if (ld > 50) return "#88ff00"; // Very good - yellow-green
		if (ld > 25) return "#ffff00"; // Good - yellow
		if (ld > 10) return "#ffaa00"; // Fair - orange
		return "#ff6644"; // Poor - red-orange
	};

	return (
		<box flexDirection="column" padding={1}>
			{/* Header */}
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Quick Info
			</text>

			<Show
				when={airfoil()}
				fallback={
					<box marginTop={1}>
						<text fg="#555555">Select an airfoil</text>
					</box>
				}
			>
				{/* Airfoil name - prominent */}
				<text fg="#00ffff" attributes={TextAttributes.BOLD}>
					{airfoil()?.name ?? ""}
				</text>

				{/* Current settings - subtle */}
				<text fg="#666666">
					Re={formatRe(settings().Re)} {settings().viscous ? "visc" : "inv"} (
					{settings().engine})
				</text>
				<box height={1} />

				{/* Loading indicator - animated feel */}
				<Show when={loading()}>
					<text fg="#ffff00" attributes={TextAttributes.BOLD}>
						⟳ Analyzing...
					</text>
					<box height={1} />
				</Show>

				{/* Analysis results - colorful */}
				<Show when={result() && !loading()}>
					<text fg="#00ff88" attributes={TextAttributes.BOLD}>
						━━ Results (α={result()?.alpha}°) ━━
					</text>
					<box height={1} />

					{/* Main coefficients with labels */}
					<box flexDirection="row">
						<text fg="#888888">CL </text>
						<text fg="#ffffff" attributes={TextAttributes.BOLD}>
							{result()?.CL.toFixed(4)}
						</text>
					</box>
					<box flexDirection="row">
						<text fg="#888888">CD </text>
						<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
							{result()?.CD.toFixed(5)}
						</text>
					</box>
					<box flexDirection="row">
						<text fg="#888888">CM </text>
						<text fg="#aaaaff">{result()?.CM.toFixed(4)}</text>
					</box>
					<box height={1} />

					{/* L/D - highlighted */}
					<box flexDirection="row">
						<text fg="#888888">L/D </text>
						<text
							fg={getLDColor(
								(result()?.CL ?? 0) / (result()?.CD ?? 1),
							)}
							attributes={TextAttributes.BOLD}
						>
							{((result()?.CL ?? 0) / (result()?.CD ?? 1)).toFixed(1)}
						</text>
					</box>
					<box height={1} />

					{/* Transition locations */}
					<Show when={settings().viscous}>
						<text fg="#666666">
							Xtr ▲{((result()?.Top_Xtr ?? 0) * 100).toFixed(0)}% ▼
							{((result()?.Bot_Xtr ?? 0) * 100).toFixed(0)}%
						</text>
					</Show>

					{/* Convergence warning */}
					<Show when={result()?.converged === false}>
						<text fg="#ff4444" attributes={TextAttributes.BOLD}>
							⚠ Not converged
						</text>
					</Show>

					{/* Source */}
					<Show when={result()?.source}>
						<text fg="#444444">via {result()?.source}</text>
					</Show>
				</Show>

				{/* No results yet - prompt to analyze */}
				<Show when={!result() && !loading()}>
					<text fg="#888888">Ready for analysis</text>
				</Show>

				<box flexGrow={1} />

				{/* Actions - more visible */}
				<box
					borderColor="#333333"
					border={["top"]}
					paddingTop={1}
					marginTop={1}
				>
					<box flexDirection="row">
						<text fg="#00aaff">[a]</text>
						<text fg="#888888"> Quick </text>
					</box>
					<box flexDirection="row">
						<text fg="#00aaff">[p]</text>
						<text fg="#888888"> Polar </text>
					</box>
					<box flexDirection="row">
						<text fg="#00aaff">[e]</text>
						<text fg="#888888"> Export</text>
					</box>
				</box>

				{/* Status message */}
				<Show when={status()}>
					<box marginTop={1}>
						<text fg="#ffff88">{status()}</text>
					</box>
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
