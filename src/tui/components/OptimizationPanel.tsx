/**
 * Optimization Panel Component
 * Provides UI for airfoil optimization with presets and progress tracking
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createMemo, createSignal } from "solid-js";
import type { Airfoil } from "../../core/types";
import {
	type OptimizationCandidate,
	type OptimizationState,
	OPTIMIZATION_PRESETS,
	createDefaultDesignSpace,
	runOptimization,
} from "../../optimization";
import { isAnyOverlayOpen, setStatusMessage, state } from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

interface OptimizationPanelProps {
	baseAirfoil: Airfoil | null;
	onOptimized: (candidate: OptimizationCandidate) => void;
	isActive: boolean;
}

// =============================================================================
// Optimization Panel
// =============================================================================

export function OptimizationPanel(props: OptimizationPanelProps) {
	const [selectedPreset, setSelectedPreset] = createSignal(0);
	const [optimizationState, setOptimizationState] =
		createSignal<OptimizationState | null>(null);
	const [showAdvanced, setShowAdvanced] = createSignal(false);
	const [populationSize, setPopulationSize] = createSignal(20);
	const [generations, setGenerations] = createSignal(15);
	// Advanced options: 0 = generations, 1 = population size
	const [advancedOption, setAdvancedOption] = createSignal(0);
	const ADVANCED_OPTIONS_COUNT = 2;

	const isRunning = createMemo(
		() => optimizationState()?.running ?? false,
	);

	const progress = createMemo(
		() => optimizationState()?.progress ?? 0,
	);

	const statusMessage = createMemo(
		() => optimizationState()?.statusMessage ?? "Ready to optimize",
	);

	const bestResult = createMemo(() => {
		const state = optimizationState();
		if (!state?.best?.result) return null;
		return {
			fitness: state.best.fitness,
			CL: state.best.result.CL,
			CD: state.best.result.CD,
			LD: state.best.result.CL / state.best.result.CD,
		};
	});

	// Progress bar visualization
	const progressBar = createMemo(() => {
		const p = progress();
		const width = 20;
		const filled = Math.floor((p / 100) * width);
		return "█".repeat(filled) + "░".repeat(width - filled);
	});

	// Start optimization
	const startOptimization = async () => {
		const airfoil = props.baseAirfoil;
		if (!airfoil) {
			setStatusMessage("No airfoil selected");
			return;
		}

		const preset = OPTIMIZATION_PRESETS[selectedPreset()];
		const designSpace = createDefaultDesignSpace();

		// Enable only the active variables for this preset
		for (const key of Object.keys(designSpace)) {
			const varKey = key as keyof typeof designSpace;
			designSpace[varKey].enabled = preset.activeVariables.includes(key);
		}

		setOptimizationState({
			running: true,
			generation: 0,
			maxGenerations: generations(),
			populationSize: populationSize(),
			population: [],
			best: null,
			history: [],
			progress: 0,
			statusMessage: "Starting optimization...",
		});

		try {
			await runOptimization(
				airfoil,
				preset.target,
				preset.constraints,
				designSpace,
				{
					onProgress: (state) => {
						setOptimizationState({ ...state });
					},
					onComplete: (best) => {
						setStatusMessage(`Optimization complete! Best fitness: ${best.fitness.toFixed(1)}`);
						// Clear `running` so isRunning() unblocks the keyboard — the completion
						// path never pushed a final running:false through onProgress, so a
						// SUCCESSFUL run left the panel frozen (couldn't start another run or
						// change presets). onError already resets; onComplete must too.
						setOptimizationState((prev) =>
							prev ? { ...prev, running: false, progress: 1 } : null,
						);
						props.onOptimized(best);
					},
					onError: (error) => {
						setStatusMessage(`Optimization error: ${error.message}`);
						setOptimizationState((prev) =>
							prev ? { ...prev, running: false } : null,
						);
					},
				},
				{
					populationSize: populationSize(),
					maxGenerations: generations(),
				},
			);
		} catch (error) {
			setStatusMessage(
				`Optimization failed: ${error instanceof Error ? error.message : "Unknown error"}`,
			);
		}
	};

	// Handle keyboard
	useKeyboard((key) => {
		if (!props.isActive) return;

		// Block when overlays are open — derived from the overlay registry
		// (hand-written boolean lists here missed every newly added overlay).
		if (isAnyOverlayOpen()) {
			return;
		}

		// Don't handle keys while running
		if (isRunning()) return;

		switch (key.name) {
			case "j":
			case "down":
				if (showAdvanced()) {
					// Navigate to next advanced option
					setAdvancedOption((i) => Math.min(i + 1, ADVANCED_OPTIONS_COUNT - 1));
				} else {
					setSelectedPreset((i) =>
						Math.min(i + 1, OPTIMIZATION_PRESETS.length - 1),
					);
				}
				break;

			case "k":
			case "up":
				if (showAdvanced()) {
					// Navigate to previous advanced option
					setAdvancedOption((i) => Math.max(i - 1, 0));
				} else {
					setSelectedPreset((i) => Math.max(i - 1, 0));
				}
				break;

			case "return":
				startOptimization();
				break;

			case "a":
				setShowAdvanced(!showAdvanced());
				break;

			case "h":
			case "left":
				if (showAdvanced()) {
					// Decrease selected advanced option value
					if (advancedOption() === 0) {
						setGenerations((g) => Math.max(5, g - 5));
					} else {
						setPopulationSize((p) => Math.max(10, p - 5));
					}
				}
				break;

			case "l":
			case "right":
				if (showAdvanced()) {
					// Increase selected advanced option value
					if (advancedOption() === 0) {
						setGenerations((g) => Math.min(50, g + 5));
					} else {
						setPopulationSize((p) => Math.min(100, p + 5));
					}
				}
				break;
		}
	});

	return (
		<box flexDirection="column" padding={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Airfoil Optimization
			</text>
			<box height={1} />

			{/* Base airfoil */}
			<Show
				when={props.baseAirfoil}
				fallback={<text fg="#ff8800">Select an airfoil first</text>}
			>
				<text fg="#888888">
					Base: {props.baseAirfoil?.name}
				</text>
				<box height={1} />

				{/* Preset selection */}
				<text fg="#aaaaaa" attributes={TextAttributes.BOLD}>
					Optimization Preset:
				</text>
				<box height={1} />

				<For each={OPTIMIZATION_PRESETS}>
					{(preset, index) => (
						<box
							flexDirection="column"
							backgroundColor={
								index() === selectedPreset() ? "#1a2a4a" : undefined
							}
							padding={1}
						>
							<text
								fg={
									index() === selectedPreset() ? "#00ff88" : "#ffffff"
								}
							>
								{index() === selectedPreset() ? "> " : "  "}
								{preset.name}
							</text>
							<Show when={index() === selectedPreset()}>
								<text fg="#888888">  {preset.description}</text>
								<text fg="#666666">
									  Re={preset.target.Re.toExponential(0)} M=
									{preset.target.Mach}
								</text>
							</Show>
						</box>
					)}
				</For>

				<box height={1} />

				{/* Advanced options */}
				<Show when={showAdvanced()}>
					<text fg="#888888">Advanced Options (h/l to adjust):</text>
					<text fg={advancedOption() === 0 ? "#00ff88" : "#aaaaaa"}>
						{advancedOption() === 0 ? "> " : "  "}Generations: {generations()}
					</text>
					<text fg={advancedOption() === 1 ? "#00ff88" : "#aaaaaa"}>
						{advancedOption() === 1 ? "> " : "  "}Population: {populationSize()}
					</text>
					<box height={1} />
				</Show>

				{/* Progress */}
				<Show when={isRunning()}>
					<box height={1} />
					<text fg="#00aaff">Progress:</text>
					<text fg="#00ff88">[{progressBar()}] {progress().toFixed(0)}%</text>
					<text fg="#888888">{statusMessage()}</text>
				</Show>

				{/* Results */}
				<Show when={bestResult()}>
					<box height={1} />
					<text fg="#00ff88" attributes={TextAttributes.BOLD}>
						Best Result:
					</text>
					<text fg="#ffffff">
						L/D: {bestResult()?.LD.toFixed(1)}
					</text>
					<text fg="#aaaaaa">
						CL: {bestResult()?.CL.toFixed(3)} CD:{" "}
						{bestResult()?.CD.toFixed(5)}
					</text>
				</Show>

				{/* Controls */}
				<box flexGrow={1} />
				<Show
					when={!isRunning()}
					fallback={<text fg="#ff8800">Optimizing...</text>}
				>
					<text fg="#555555">[Enter] Start | [a] Advanced</text>
					<text fg="#555555">[j/k] Select preset</text>
				</Show>
			</Show>
		</box>
	);
}
