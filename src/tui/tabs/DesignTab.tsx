/**
 * Design Tab - XFOIL GDES-like geometry modification
 *
 * Full GDES functionality with live preview:
 * - TFAC: Scale thickness and camber
 * - TSET: Set specific thickness and camber values
 * - HIGH: Move thickness/camber highpoints
 * - FLAP: Trailing edge flap deflection
 * - TGAP: Trailing edge gap
 * - LERA: Leading edge radius
 * - ADEG/DERO: Rotation
 * - NACA: Generate NACA airfoils
 * - Blend: Interpolate between airfoils
 */

import { TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { analyzeDesignPair, saveDesignVersion } from "../design-actions";
import {
	buildAnalysisConfig,
	consumeDesignRestore,
	openDesignCompare,
	openDesignSnapshots,
} from "../stores/appStore";
import { getAnalysisService } from "../../analysis";
import { logError } from "../logger";
import { useRenderer } from "@opentui/solid";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
} from "solid-js";
import {
	XfoilWrapper,
	cpToTargetCp,
	designWithMdes,
	designWithQdes,
	scaleCpDistribution,
} from "../../analysis/xfoil/wrapper";
import {
	coordinatesToKulfan,
	generateNACA4,
	generateNACA5,
} from "../../core/airfoil";
import {
	type GeometryProperties,
	applyModification,
	computeGeometryProperties,
	extractThicknessCamber,
} from "../../core/geometry";
import type { AeroResult,
	Airfoil,
	AirfoilCoordinates,
	InverseDesignResult,
} from "../../core/types";
import type { ModificationType } from "../../core/workspace";
import { getAirfoilByIdAsync } from "../../data/airfoil-database";
import type { OptimizationCandidate } from "../../optimization";
import { getTheme } from "../../config/theme";
import { isTutorialActive, tutorialState } from "../../tutorials/store";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	renderAirfoilToBuffer,
	renderComparisonToBuffer,
	renderPlotToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import { rgbaToPositionedGraphics } from "../../visualization/sixel-airfoil-renderer";
import { inverseCpSpec } from "../../visualization/plot-adapters";
import {
	detectFromEnvSync,
	isInlineGraphicsProtocol,
} from "../../visualization/terminal-graphics-detect";
import { getLoadedAirfoils } from "../components/AirfoilBrowser";
import { OptimizationPanel } from "../components/OptimizationPanel";
import { themedScrollbarOptions } from "../components/ui";
import {
	type KittyPlacement,
	cellGridPaintDelayMs,
	clearCellGridImage,
	computePreviewPlacement,
	samePlacement,
} from "../utils/preview-placement";
import {
	addPolarToComparison,
	isAnyOverlayOpen,
	layoutEpoch,
	selectAirfoil,
	setActiveTab,
	setInputMode,
	setStatusMessage,
	isPanelEngaged,
	state,
} from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

import {
	BRAILLE_BASE,
	BRAILLE_DOTS,
	DESIGN_PREVIEW_IMAGE_ID,
	HALF_BLOCKS,
	SLIDERS,
	blendAirfoils,
	brailleChar,
	drawLineBresenham,
	drawLineDots,
	drawLineDotsBool,
	drawLinePixels,
	generateNACA,
	interpolateCoords,
	isShiftedKey,
	parseNACAInput,
	projectX,
	renderAirfoilASCII,
	renderAirfoilBraille,
	renderAirfoilGraph,
	renderAirfoilHalfBlock,
	renderComparisonASCII,
	renderComparisonBrailleLayers,
	renderComparisonHalfBlock,
	writeTerminalRaw,
	type DesignMode,
	type DisplayMode,
	type InverseMode,
	type SliderConfig,
} from "./design-helpers";

function DesignToolsPanel(props: {
	mode: DesignMode;
	onAnalyzeInPlace: () => Promise<void> | void;
	onOpenInAnalysis: () => void;
	onSaveSnapshot: () => Promise<void> | void;
	selectedSlider: number;
	setSelectedSlider: (idx: number) => void;
	values: Map<string, number>;
	onValueChange: (id: string, value: number) => void;
	onApply: () => void;
	onReset: () => void;
	onDerotate: () => void;
	onModeChange: (mode: DesignMode) => void;
	editing: boolean;
	onEditingChange: (editing: boolean) => void;
	nacaInput: string;
	onNacaInputChange: (val: string) => void;
	onGenerateNaca: () => void;
	blendWeight: number;
	onBlendWeightChange: (w: number) => void;
	blendAirfoil2: Airfoil | null;
	blendCandidates: Airfoil[];
	blendPickerIndex: number;
	onBlendPickerChange: (idx: number) => void;
	displayMode: DisplayMode;
	onDisplayModeChange: (mode: DisplayMode) => void;
	// Inverse design props
	inverseMode: InverseMode;
	onInverseModeChange: (mode: InverseMode) => void;
	inverseAlpha: number;
	onInverseAlphaChange: (alpha: number) => void;
	inverseRe: number;
	onInverseReChange: (re: number) => void;
	inverseCpScale: number;
	onInverseCpScaleChange: (scale: number) => void;
	inverseRunning: boolean;
	onRunInverseDesign: () => void;
	inverseResult: InverseDesignResult | null;
	// Compare mode props
	compareAirfoil1: Airfoil | null;
	compareAirfoil2: Airfoil | null;
	compareCandidates: Airfoil[];
	comparePickerIndex: number;
	comparePickerIndexA: number;
	compareFocus: "a" | "b";
	compareLockedA: boolean;
	compareLockedB: boolean;
	onComparePickerChange: (idx: number) => void;
	onComparePickerChangeA: (idx: number) => void;
	onCompareSetFocus: (focus: "a" | "b") => void;
	onCompareLockToggle: (which: "a" | "b") => void;
	onCompareRunAnalysis: (type: "quick" | "polar") => void;
}) {
	const airfoil = () => state.selectedAirfoil;

	useGuardedKeyboard("base", (key) => {

		if (state.activeTab !== "design") return;

		// Esc exits editing / a sub-mode back to modify — works from any panel focus
		// (symmetric with the mode switches below, so you can never get stuck).
		if (key.name === "escape") {
			if (props.editing) {
				props.onEditingChange(false);
				return;
			}
			if (props.mode !== "modify") {
				props.onModeChange("modify");
				return;
			}
		}

		// Mode switches affect the whole Design tab, so they work from any panel
		// focus (not only the GDES/browser panel) — same shortcuts as the slider
		// list, only from the base "modify" mode and when not mid-edit.
		if (!props.editing && props.mode === "modify") {
			// Analysis + snapshots work from anywhere in the tab (the old `a`
			// only responded with the results panel Enter-locked — the "a does
			// nothing" bug). The engaged Results panel owns plain `a`; otherwise
			// both handlers run an analysis and switch tabs from one keypress.
			const keyA = key.name === "a" || key.name === "A";
			const keyS = key.name === "s" || key.name === "S";
			if (keyA && !isShiftedKey(key) && !isPanelEngaged("results")) {
				void props.onAnalyzeInPlace();
				return;
			}
			if (keyA && isShiftedKey(key)) {
				props.onOpenInAnalysis();
				return;
			}
			if (keyS && isShiftedKey(key)) {
				void props.onSaveSnapshot();
				return;
			}
			if ((key.name === "v" || key.name === "V") && isShiftedKey(key)) {
				openDesignSnapshots();
				return;
			}
			if ((key.name === "c" || key.name === "C") && isShiftedKey(key)) {
				// Side-by-side A/B compare of two history states.
				openDesignCompare();
				return;
			}
			switch (key.name) {
				case "n":
					props.onModeChange("naca");
					return;
				case "b":
					props.onModeChange("blend");
					return;
				case "c":
					props.onModeChange("compare");
					return;
				case "i":
					props.onModeChange("inverse");
					return;
				case "o":
					props.onModeChange("optimize");
					return;
			}
		}

		// naca/blend/inverse/compare are MODAL — entering them sets inputMode=true, which
		// blocks the global Enter that would engage the browser, so gating their keys on
		// browser-engagement deadlocked them (only Esc worked). They drive themselves.
		const modalMode =
			props.mode === "naca" ||
			props.mode === "blend" ||
			props.mode === "inverse" ||
			props.mode === "compare";
		if (!isPanelEngaged("browser") && !modalMode) return;

		// Display toggle
		if (key.name === "v") {
			const modes: DisplayMode[] = [
				"line",
				"both",
				"graph",
				"points",
				"graphics",
			];
			const idx = modes.indexOf(props.displayMode);
			props.onDisplayModeChange(modes[(idx + 1) % modes.length]);
			return;
		}

		// NACA mode
		if (props.mode === "naca") {
			if (key.name === "return") {
				props.onGenerateNaca();
			} else if (key.name === "backspace") {
				props.onNacaInputChange(props.nacaInput.slice(0, -1));
			} else if (/^[0-9]$/.test(key.name || "")) {
				if (props.nacaInput.length < 5) {
					props.onNacaInputChange(props.nacaInput + key.name);
				}
			}
			return;
		}

		// Blend mode
		if (props.mode === "blend") {
			if (key.name === "h" || key.name === "left") {
				// Use rounding to avoid floating point precision issues
				const newVal = Math.max(
					0,
					Math.round((props.blendWeight - 0.02) * 100) / 100,
				);
				props.onBlendWeightChange(newVal);
			} else if (key.name === "l" || key.name === "right") {
				// Use rounding to avoid floating point precision issues
				const newVal = Math.min(
					1,
					Math.round((props.blendWeight + 0.02) * 100) / 100,
				);
				props.onBlendWeightChange(newVal);
			} else if (key.name === "j" || key.name === "down") {
				// Navigate blend picker
				props.onBlendPickerChange(
					Math.min(
						props.blendPickerIndex + 1,
						props.blendCandidates.length - 1,
					),
				);
			} else if (key.name === "k" || key.name === "up") {
				props.onBlendPickerChange(Math.max(props.blendPickerIndex - 1, 0));
			} else if (key.name === "return") {
				props.onApply();
			}
			return;
		}

		// Inverse design mode
		if (props.mode === "inverse") {
			// `m` toggles MDES/QDES. NOT Tab — Tab is the global tab-cycle, and this
			// base-scope handler can't suppress it, so binding Tab here fired BOTH
			// (the app tab changed while the mode silently toggled underneath).
			if (key.name === "m") {
				props.onInverseModeChange(
					props.inverseMode === "mdes" ? "qdes" : "mdes",
				);
			} else if (key.name === "h" || key.name === "left") {
				// Decrease Cp scale
				props.onInverseCpScaleChange(
					Math.max(0.5, props.inverseCpScale - 0.02),
				);
			} else if (key.name === "l" || key.name === "right") {
				// Increase Cp scale
				props.onInverseCpScaleChange(
					Math.min(1.5, props.inverseCpScale + 0.02),
				);
			} else if (key.name === "j" || key.name === "down") {
				// Decrease alpha
				props.onInverseAlphaChange(Math.max(-5, props.inverseAlpha - 0.5));
			} else if (key.name === "k" || key.name === "up") {
				// Increase alpha
				props.onInverseAlphaChange(Math.min(15, props.inverseAlpha + 0.5));
			} else if (key.name === "return") {
				if (!props.inverseRunning) {
					props.onRunInverseDesign();
				}
			}
			return;
		}

		// Compare mode
		if (props.mode === "compare") {
			const bothLocked = props.compareLockedA && props.compareLockedB;

			// When both locked, enable analysis shortcuts
			if (bothLocked) {
				if (key.name === "a") {
					// Quick analysis (instead of selecting A picker)
					props.onCompareRunAnalysis("quick");
					return;
				}
				if (key.name === "p") {
					// Polar analysis
					props.onCompareRunAnalysis("polar");
					return;
				}
			}

			// 'a' key selects A picker (unlocks if locked)
			if (key.name === "a") {
				props.onCompareSetFocus("a");
				return;
			}
			// 'b' key selects B picker (unlocks if locked)
			if (key.name === "b") {
				props.onCompareSetFocus("b");
				return;
			}

			// Enter locks the currently focused airfoil
			if (key.name === "return") {
				props.onCompareLockToggle(props.compareFocus);
				return;
			}

			// j/k navigates the active picker (only if not locked)
			if (key.name === "j" || key.name === "down") {
				if (props.compareFocus === "a" && !props.compareLockedA) {
					props.onComparePickerChangeA(
						Math.min(
							props.comparePickerIndexA + 1,
							props.compareCandidates.length - 1,
						),
					);
				} else if (props.compareFocus === "b" && !props.compareLockedB) {
					props.onComparePickerChange(
						Math.min(
							props.comparePickerIndex + 1,
							props.compareCandidates.length - 1,
						),
					);
				}
			} else if (key.name === "k" || key.name === "up") {
				if (props.compareFocus === "a" && !props.compareLockedA) {
					props.onComparePickerChangeA(
						Math.max(props.comparePickerIndexA - 1, 0),
					);
				} else if (props.compareFocus === "b" && !props.compareLockedB) {
					props.onComparePickerChange(
						Math.max(props.comparePickerIndex - 1, 0),
					);
				}
			}
			return;
		}

		// Modify mode - not editing
		if (!props.editing) {
			switch (key.name) {
				case "j":
				case "down":
					props.setSelectedSlider(
						Math.min(props.selectedSlider + 1, SLIDERS.length - 1),
					);
					break;
				case "k":
				case "up":
					props.setSelectedSlider(Math.max(props.selectedSlider - 1, 0));
					break;
				case "return":
					props.onEditingChange(true);
					break;
				// n/b/c/i/o (mode switches) are handled near the top of this handler
				// so they work from any panel focus, not only the GDES panel.
				case "d":
					props.onDerotate();
					break;
				case "r":
					props.onReset();
					break;
				case "0": {
					const slider = SLIDERS[props.selectedSlider];
					props.onValueChange(slider.id, slider.defaultValue);
					break;
				}
			}
			return;
		}

		// Modify mode - editing (h/l adjust, blocks global nav)
		switch (key.name) {
			case "j":
			case "down":
				props.setSelectedSlider(
					Math.min(props.selectedSlider + 1, SLIDERS.length - 1),
				);
				break;
			case "k":
			case "up":
				props.setSelectedSlider(Math.max(props.selectedSlider - 1, 0));
				break;
			case "h":
			case "left": {
				const slider = SLIDERS[props.selectedSlider];
				const current = props.values.get(slider.id) ?? slider.defaultValue;
				props.onValueChange(
					slider.id,
					Math.max(slider.min, current - slider.step),
				);
				break;
			}
			case "l":
			case "right": {
				const slider = SLIDERS[props.selectedSlider];
				const current = props.values.get(slider.id) ?? slider.defaultValue;
				props.onValueChange(
					slider.id,
					Math.min(slider.max, current + slider.step),
				);
				break;
			}
			case "return":
				props.onApply();
				props.onEditingChange(false);
				break;
			case "r":
				props.onReset();
				break;
			case "0": {
				const slider = SLIDERS[props.selectedSlider];
				props.onValueChange(slider.id, slider.defaultValue);
				break;
			}
		}
	});

	return (
		<box height="100%" padding={1} flexDirection="column">
			<box flexDirection="column" flexShrink={0}>
				<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
					GDES Tools
				</text>
				<box height={1} />

				<Show when={props.editing}>
					<text fg="#ff8800" attributes={TextAttributes.BOLD}>
						[EDIT] ←→ adjust
					</text>
					<box height={1} />
				</Show>
			</box>

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
				<box flexDirection="column" flexShrink={0}>
					<Show when={props.mode === "modify"}>
				<Show
					when={airfoil()}
					fallback={<text fg="#666666">Select airfoil first</text>}
				>
					<For each={SLIDERS}>
						{(slider, idx) => {
							const value = () =>
								props.values.get(slider.id) ?? slider.defaultValue;
							const isSelected = () => idx() === props.selectedSlider;
							const isModified = () => value() !== slider.defaultValue;
							const displayStep = slider.step * slider.displayMultiplier;
							const displayValue = () =>
								(value() * slider.displayMultiplier).toFixed(
									displayStep < 0.01 ? 3 : displayStep < 0.1 ? 2 : 1,
								);
							const BAR_WIDTH = 6;
							const sliderPos = () => {
								const range = slider.max - slider.min;
								return Math.max(
									0,
									Math.min(BAR_WIDTH, Math.round(((value() - slider.min) / range) * BAR_WIDTH)),
								);
							};

							return (
								<box flexDirection="row" width="100%" flexShrink={0}>
									<box width={12} flexShrink={0}>
										<text
											fg={
												isSelected()
													? props.editing
														? "#ff8800"
														: "#ffffff"
													: isModified()
														? "#00ff88"
														: "#888888"
											}
											attributes={isSelected() ? TextAttributes.BOLD : 0}
										>
											{isSelected() ? ">" : " "}
											{slider.label.slice(0, 11).padEnd(11)}
										</text>
									</box>
									<text flexShrink={0} fg={isSelected() ? "#00ff88" : "#555555"}>
										[{"█".repeat(sliderPos())}
										{"░".repeat(BAR_WIDTH - sliderPos())}]
									</text>
									<text flexShrink={0} fg={isModified() ? "#00ff88" : "#888888"}>
										{" "}
										{displayValue()}
										{slider.unit}
									</text>
								</box>
							);
						}}
					</For>

					<box height={1} />
					<text fg="#555555">────────────────────</text>
					<Show
						when={!props.editing}
						fallback={
							<box flexDirection="column">
								<text fg="#888888">←→ adjust | ↑↓ select</text>
								<text fg="#888888">[0] reset | [Esc] exit</text>
								<text fg="#00ff88">[Enter] apply & exit</text>
							</box>
						}
					>
						<text fg="#888888">↑↓ select slider</text>
						<text fg="#00ff88">[Enter] edit mode</text>
						<text fg="#666666">[n] NACA | [b] blend</text>
						<text fg="#666666">[c] compare | [i] inverse</text>
						<text fg="#666666">[d] DERO | [r] reset</text>
					</Show>
				</Show>
			</Show>

			<Show when={props.mode === "naca"}>
				<text fg="#888888">NACA designation:</text>
				<box height={1} />
				<text fg="#ffffff" attributes={TextAttributes.BOLD}>
					NACA {props.nacaInput.padEnd(5, "_")}
				</text>
				<box height={1} />
				<text fg="#666666">Type 4-5 digits</text>
				<text fg="#555555"> 0012 - symmetric</text>
				<text fg="#555555"> 2412 - cambered</text>
				<text fg="#555555"> 4415 - high-lift</text>
				<box height={1} />
				<text fg="#888888">[Enter] generate | [Esc] cancel</text>
			</Show>

			<Show when={props.mode === "blend"}>
				<text fg="#888888">Blend airfoils:</text>
				<box height={1} />

				{/* First airfoil (current selection) */}
				<text fg="#ffffff">{airfoil()?.name || "Select first"}</text>

				{/* Blend weight slider */}
				<box height={1} />
				<text fg="#666666">
					{Math.round((1 - props.blendWeight) * 100)}% /{" "}
					{Math.round(props.blendWeight * 100)}%
				</text>
				<text fg="#00ff88">
					[{"█".repeat(Math.round(props.blendWeight * 10))}
					{"░".repeat(10 - Math.round(props.blendWeight * 10))}]
				</text>

				{/* Second airfoil picker */}
				<box height={1} />
				<text fg="#888888">Blend with:</text>
				<Show
					when={props.blendAirfoil2}
					fallback={<text fg="#ff8800">↑↓ select 2nd airfoil</text>}
				>
					<text fg="#00aaff">{props.blendAirfoil2?.name}</text>
				</Show>

				{/* Quick picker list */}
				<box height={1} />
				<For each={props.blendCandidates.slice(0, 5)}>
					{(candidate, idx) => (
						<text
							fg={idx() === props.blendPickerIndex ? "#ffffff" : "#666666"}
							attributes={
								idx() === props.blendPickerIndex ? TextAttributes.BOLD : 0
							}
						>
							{idx() === props.blendPickerIndex ? ">" : " "}{" "}
							{candidate.name.slice(0, 18)}
						</text>
					)}
				</For>

				<box height={1} />
				<text fg="#888888">←→ weight | ↑↓ pick</text>
				<text fg="#888888">[Enter] apply | [Esc] cancel</text>
			</Show>

			<Show when={props.mode === "inverse"}>
				<text fg="#888888">Inverse Design (XFOIL):</text>
				<box height={1} />

				{/* Mode toggle */}
				<box flexDirection="row">
					<text fg="#666666">Mode: </text>
					<text
						fg={props.inverseMode === "mdes" ? "#00ff88" : "#555555"}
						attributes={props.inverseMode === "mdes" ? TextAttributes.BOLD : 0}
					>
						MDES
					</text>
					<text fg="#666666"> / </text>
					<text
						fg={props.inverseMode === "qdes" ? "#00ff88" : "#555555"}
						attributes={props.inverseMode === "qdes" ? TextAttributes.BOLD : 0}
					>
						QDES
					</text>
				</box>
				<box height={1} />

				{/* Design alpha */}
				<box flexDirection="row">
					<text fg="#888888">Design α: </text>
					<text fg="#ffffff">{props.inverseAlpha.toFixed(1)}°</text>
				</box>

				{/* Cp scale */}
				<box flexDirection="row">
					<text fg="#888888">Cp scale: </text>
					<text fg="#ffffff">{props.inverseCpScale.toFixed(2)}x</text>
				</box>
				<text fg="#00ff88">
					[{"█".repeat(Math.round((props.inverseCpScale - 0.5) * 10))}
					{"░".repeat(10 - Math.round((props.inverseCpScale - 0.5) * 10))}]
				</text>

				{/* Re */}
				<box flexDirection="row">
					<text fg="#888888">Re: </text>
					<text fg="#ffffff">{props.inverseRe.toExponential(1)}</text>
				</box>

				<box height={1} />
				<Show when={props.inverseRunning}>
					<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
						Running XFOIL...
					</text>
				</Show>
				<Show when={!props.inverseRunning && props.inverseResult}>
					<text fg={props.inverseResult?.converged ? "#00ff88" : "#ff6666"}>
						{props.inverseResult?.converged ? "Converged" : "Failed"}
					</text>
					<text fg="#888888">
						RMS: {props.inverseResult?.rmsError.toFixed(5)}
					</text>
					<Show when={props.inverseResult?.note}>
						<text fg="#ffaa00">⚠ {props.inverseResult?.note}</text>
					</Show>
				</Show>

				<box height={1} />
				<text fg="#555555">────────────────────</text>
				<text fg="#666666">[m] toggle MDES/QDES</text>
				<text fg="#666666">↑↓ alpha | ←→ Cp scale</text>
				<text fg="#00ff88">[Enter] run design</text>
				<text fg="#888888">[Esc] cancel</text>

				<box height={1} />
				<text fg="#444444">MDES: Full inverse</text>
				<text fg="#444444">QDES: Mixed inverse</text>
			</Show>

			<Show when={props.mode === "compare"}>
				<text fg="#888888">Compare airfoils:</text>
				<box height={1} />

				{/* Airfoil A header */}
				<box flexDirection="row">
					<text
						fg={
							props.compareLockedA
								? "#00ff88"
								: props.compareFocus === "a"
									? "#00ffff"
									: "#006666"
						}
						attributes={
							props.compareFocus === "a" || props.compareLockedA
								? TextAttributes.BOLD
								: 0
						}
					>
						{props.compareLockedA
							? "🔒"
							: props.compareFocus === "a"
								? "▶ "
								: "  "}
						A:
					</text>
					<text
						fg={
							props.compareLockedA
								? "#00ff88"
								: props.compareFocus === "a"
									? "#00ffff"
									: "#006666"
						}
					>
						{props.compareAirfoil1?.name?.slice(0, 12) || "none"}
					</text>
					<Show when={props.compareLockedA}>
						<text fg="#00ff88"> [LOCKED]</text>
					</Show>
				</box>

				{/* Airfoil A picker (only show when focused and NOT locked) */}
				<Show when={props.compareFocus === "a" && !props.compareLockedA}>
					<For
						each={props.compareCandidates.slice(
							Math.max(0, props.comparePickerIndexA - 1),
							props.comparePickerIndexA + 4,
						)}
					>
						{(candidate, idx) => {
							const actualIdx = () =>
								Math.max(0, props.comparePickerIndexA - 1) + idx();
							const isSelected = () =>
								actualIdx() === props.comparePickerIndexA;
							return (
								<text
									fg={isSelected() ? "#00ffff" : "#444444"}
									attributes={isSelected() ? TextAttributes.BOLD : 0}
								>
									{isSelected() ? " >" : "  "} {candidate.name.slice(0, 16)}
								</text>
							);
						}}
					</For>
				</Show>

				<box height={1} />

				{/* Airfoil B header */}
				<box flexDirection="row">
					<text
						fg={
							props.compareLockedB
								? "#00ff88"
								: props.compareFocus === "b"
									? "#ffaa00"
									: "#665500"
						}
						attributes={
							props.compareFocus === "b" || props.compareLockedB
								? TextAttributes.BOLD
								: 0
						}
					>
						{props.compareLockedB
							? "🔒"
							: props.compareFocus === "b"
								? "▶ "
								: "  "}
						B:
					</text>
					<text
						fg={
							props.compareLockedB
								? "#00ff88"
								: props.compareFocus === "b"
									? "#ffaa00"
									: "#665500"
						}
					>
						{props.compareAirfoil2?.name?.slice(0, 12) || "none"}
					</text>
					<Show when={props.compareLockedB}>
						<text fg="#00ff88"> [LOCKED]</text>
					</Show>
				</box>

				{/* Airfoil B picker (only show when focused and NOT locked) */}
				<Show when={props.compareFocus === "b" && !props.compareLockedB}>
					<For
						each={props.compareCandidates.slice(
							Math.max(0, props.comparePickerIndex - 1),
							props.comparePickerIndex + 4,
						)}
					>
						{(candidate, idx) => {
							const actualIdx = () =>
								Math.max(0, props.comparePickerIndex - 1) + idx();
							const isSelected = () => actualIdx() === props.comparePickerIndex;
							return (
								<text
									fg={isSelected() ? "#ffaa00" : "#444444"}
									attributes={isSelected() ? TextAttributes.BOLD : 0}
								>
									{isSelected() ? " >" : "  "} {candidate.name.slice(0, 16)}
								</text>
							);
						}}
					</For>
				</Show>

				<box height={1} />
				<text fg="#555555">────────────────────</text>
				<Show when={props.compareLockedA && props.compareLockedB}>
					<text fg="#00ff88" attributes={TextAttributes.BOLD}>
						Both locked!
					</text>
					<text fg="#00ff88">[a] quick analysis</text>
					<text fg="#00ff88">[p] polar analysis</text>
					<text fg="#888888">[a]/[b] unlock & reselect</text>
				</Show>
				<Show when={!(props.compareLockedA && props.compareLockedB)}>
					<text fg="#888888">[a]/[b] select picker</text>
					<text fg="#888888">↑↓ navigate | [Enter] lock</text>
				</Show>
				<text fg="#888888">[Esc] exit compare</text>
			</Show>
				</box>
			</scrollbox>

			<box flexShrink={0}>
				<text fg="#555555">[v] view: {props.displayMode}</text>
			</box>
		</box>
	);
}

// =============================================================================
// Design Preview Panel (Main)
// =============================================================================

function DesignPreviewPanel(props: {
	originalAirfoil: Airfoil | null;
	modifiedAirfoil: Airfoil | null;
	originalProps: GeometryProperties | null;
	modifiedProps: GeometryProperties | null;
	mode: DesignMode;
	nacaPreview: Airfoil | null;
	displayMode: DisplayMode;
	// Compare mode props
	compareAirfoil1: Airfoil | null;
	compareAirfoil2: Airfoil | null;
	// Inverse-design result (its Cp comparison shows in the preview)
	inverseResult: InverseDesignResult | null;
}) {
	const [previewTextSize, setPreviewTextSize] = createSignal({
		width: 58,
		height: 14,
	});
	const WIDTH = () => previewTextSize().width;
	const HEIGHT = () => previewTextSize().height;
	const renderer = useRenderer();
	const [previewLayoutTick, setPreviewLayoutTick] = createSignal(0);
	let activeKittyPreviewImageId: number | null = null;
	let activeCellRect: KittyPlacement | null = null;
	let lastThemeId: string | null = null;
	let kittyWriteTimer: ReturnType<typeof setTimeout> | undefined;

	const clearDesignGraphics = (): void => {
		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
			kittyWriteTimer = undefined;
		}
		if (activeKittyPreviewImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeKittyPreviewImageId));
			activeKittyPreviewImageId = null;
		}
		if (activeCellRect !== null) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
		}
	};

	createEffect(() => {
		previewLayoutTick();
		void layoutEpoch(); // re-paint at the new box position after a resize settles
		const theme = getTheme();
		const themeChanged = lastThemeId !== null && lastThemeId !== theme.name;
		lastThemeId = theme.name;

		const isGraphicsMode = props.displayMode === "graphics";
		const protocol = isGraphicsMode ? getProtocol() : "none";
		const shouldUseKittyOverlay =
			state.activeTab === "design" &&
			isGraphicsMode &&
			isInlineGraphicsProtocol(protocol) &&
			!isAnyOverlayOpen();

		if (!shouldUseKittyOverlay) {
			clearDesignGraphics();
			return;
		}

		const previewBox = renderer.root.findDescendantById("design-preview-box");
		if (!previewBox) {
			clearDesignGraphics();
			return;
		}

		setPreviewTextSize({
			width: Math.max(30, previewBox.width - 2),
			height: Math.max(8, previewBox.height - 2),
		});

		// Centered, border-clearing, box-filling placement (unit-tested in
		// preview-placement.test.ts) — same as the Airfoils tab.
		const placement = computePreviewPlacement(previewBox);
		const contentCol = placement.col;
		const contentRow = placement.row;
		const contentWidthCells = placement.cols;
		let contentHeightCells = placement.rows;

		// Keep the image above the tutorial banner (an absolute box pinned to the
		// bottom 16 rows) so the raw kitty write doesn't cover the tutorial text —
		// same as the Airfoils tab. Shrink rather than hide during the tour.
		if (tutorialState.activeTutorial && tutorialState.overlayVisible) {
			const maxBottom = renderer.height - 16 - 1; // 1-row gap above the banner
			if (contentRow + contentHeightCells > maxBottom) {
				contentHeightCells = maxBottom - contentRow;
			}
		}

		// Too little room left above the banner to draw a sensible airfoil — clear
		// rather than squash it into a sliver.
		if (contentHeightCells < 4) {
			clearDesignGraphics();
			return;
		}

		const effectivePlacement: KittyPlacement = {
			row: contentRow,
			col: contentCol,
			cols: contentWidthCells,
			rows: contentHeightCells,
		};

		const proto = protocol;
		const rectChanged =
			proto !== "kitty" &&
			activeCellRect !== null &&
			!samePlacement(activeCellRect, effectivePlacement);
		if (rectChanged && activeCellRect !== null) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
		}

		// Size in cells (kitty c=/r= or iTerm2 IIP width/height) so the preview
		// fills its box regardless of cell-pixel detection. Nominal 2:1 cell aspect.
		const imageWidthPx = Math.max(120, contentWidthCells * 10);
		const imageHeightPx = Math.max(72, contentHeightCells * 20);

		const imageId = DESIGN_PREVIEW_IMAGE_ID;
		const backgroundColor =
			theme.mode === "dark" ? (theme.palette.bg ?? "#0a0a1a") : "#0a0a1a";
		const geom = {
			width: imageWidthPx,
			height: imageHeightPx,
			backgroundColor,
		};

		// Render the active view to ONE opaque buffer, then emit kitty, sixel, OR
		// iTerm2 IIP via the shared dispatcher.
		let buf: ReturnType<typeof renderAirfoilToBuffer> | null = null;

		if (
			props.mode === "compare" &&
			props.compareAirfoil1?.coordinates &&
			props.compareAirfoil2?.coordinates
		) {
			buf = renderComparisonToBuffer(
				props.compareAirfoil1.coordinates,
				props.compareAirfoil2.coordinates,
				{ ...geom, lineWidth: 3, interpolationPoints: 1200 },
			);
		} else if (
			props.mode === "modify" &&
			props.originalAirfoil?.coordinates &&
			props.modifiedAirfoil?.coordinates
		) {
			buf = renderComparisonToBuffer(
				props.originalAirfoil.coordinates,
				props.modifiedAirfoil.coordinates,
				{ ...geom, lineWidth: 3, interpolationPoints: 1200 },
			);
		} else if (props.mode === "inverse" && props.inverseResult) {
			// Inverse design: show the target-vs-achieved Cp comparison.
			const spec = inverseCpSpec(props.inverseResult);
			buf = renderPlotToBuffer(spec.series, { ...geom, ...spec.opts });
		} else {
			const coords =
				(props.mode === "naca" ? props.nacaPreview?.coordinates : null) ??
				props.modifiedAirfoil?.coordinates ??
				props.originalAirfoil?.coordinates ??
				props.compareAirfoil1?.coordinates ??
				null;

			if (coords) {
				buf = renderAirfoilToBuffer(coords, {
					...geom,
					showChord: true,
					lineColor: "#00ff88",
					chordColor: "#444444",
					lineWidth: 3,
					interpolationPoints: 1200,
				});
			}
		}

		if (!buf) {
			clearDesignGraphics();
			return;
		}

		const overlay = rgbaToPositionedGraphics(buf, proto, contentRow, contentCol, {
			cols: contentWidthCells,
			rows: contentHeightCells,
			zIndex: 10,
			imageId,
		});

		const preDelete =
			proto === "kitty" && activeKittyPreviewImageId !== null
				? deleteKittyImage(activeKittyPreviewImageId)
				: "";

		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
		}
		const delayMs =
			proto === "kitty"
				? 16
				: Math.max(
						activeCellRect === null || themeChanged || rectChanged ? 45 : 16,
						cellGridPaintDelayMs(),
					);
		kittyWriteTimer = setTimeout(() => {
			if (isAnyOverlayOpen() || state.activeTab !== "design") {
				return;
			}
			writeTerminalRaw(renderer, preDelete + overlay);
			if (proto !== "kitty") {
				activeCellRect = effectivePlacement;
			}
		}, delayMs);

		activeKittyPreviewImageId = proto === "kitty" ? imageId : null;
	});

	onCleanup(clearDesignGraphics);

	// Single airfoil lines (for non-comparison)
	const singleLines = createMemo(() => {
		if (props.displayMode === "graphics") {
			return Array.from({ length: HEIGHT() }, () => " ");
		}

		// NACA preview mode
		if (props.mode === "naca" && props.nacaPreview?.coordinates) {
			return renderAirfoilASCII(
				props.nacaPreview.coordinates,
				WIDTH(),
				HEIGHT(),
				props.displayMode,
			);
		}

		const orig = props.originalAirfoil;
		if (!orig?.coordinates) {
			return ["", "    No airfoil selected", "", "    Select in Airfoils tab"];
		}

		// If no modifications, show original
		if (!props.modifiedAirfoil?.coordinates) {
			return renderAirfoilASCII(
				orig.coordinates,
				WIDTH(),
				HEIGHT(),
				props.displayMode,
			);
		}

		return null; // Will use comparison layers instead
	});

	// Comparison layers (original=dim, modified=bright)
	// Explicit dependency on modifiedAirfoil to ensure reactivity
	const comparisonLayers = createMemo(() => {
		const orig = props.originalAirfoil?.coordinates;
		const mod = props.modifiedAirfoil?.coordinates;

		// Need both airfoils and be in modify mode
		if (props.mode !== "modify" || !orig || !mod) {
			return null;
		}

		// Always use braille layers for comparison - gives solid lines for both airfoils
		// The renderComparisonBrailleLayers function returns { original: string[], modified: string[] }
		// which allows overlaying original (dim) and modified (bright) layers
		return renderComparisonBrailleLayers(orig, mod, WIDTH(), HEIGHT());
	});

	// Compare mode layers (A=cyan, B=orange)
	const compareModeLayers = createMemo(
		(): { original: string[]; modified: string[] } | null => {
			if (props.mode !== "compare") return null;

			// Use compareAirfoil1 (user selected) for A
			const airfoilA = props.compareAirfoil1?.coordinates;
			const airfoilB = props.compareAirfoil2?.coordinates;

			// If no A selected, show nothing
			if (!airfoilA) {
				return null;
			}

			// If no B selected yet, just render A (empty modified layer)
			if (!airfoilB) {
				const aLines = renderAirfoilBraille(airfoilA, WIDTH(), HEIGHT());
				const emptyLines = aLines.map(() => "⠀".repeat(WIDTH()));
				return {
					original: aLines,
					modified: emptyLines,
				};
			}

			// Render both airfoils (original=A, modified=B)
			return renderComparisonBrailleLayers(
				airfoilA,
				airfoilB,
				WIDTH(),
				HEIGHT(),
			);
		},
	);

	// Compute geometry properties for compare airfoils
	const compareAirfoil1Props = createMemo(() => {
		const a = props.compareAirfoil1;
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	const compareAirfoil2Props = createMemo(() => {
		const a = props.compareAirfoil2;
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	return (
		<box padding={1} flexDirection="column">
			<box flexDirection="row" justifyContent="space-between">
				<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
					Preview
				</text>
				<Show when={props.modifiedAirfoil && props.mode !== "compare"}>
					<text fg="#00ff88">[Modified]</text>
				</Show>
				<Show when={props.mode === "naca" && props.nacaPreview}>
					<text fg="#00aaff">[NACA]</text>
				</Show>
				<Show when={props.mode === "compare"}>
					<text fg="#00ffff">[Compare]</text>
				</Show>
			</box>
			<box height={1} />

			<box
				id="design-preview-box"
				border
				borderColor="#333333"
				padding={0}
				height={16}
				onSizeChange={() => setPreviewLayoutTick((value) => value + 1)}
			>
				{/* Compare mode - overlay two airfoils with different colors */}
				<Show
					when={
						props.displayMode !== "graphics" &&
						props.mode === "compare" &&
						compareModeLayers()
					}
				>
					<box flexDirection="column">
						<For each={compareModeLayers()?.original ?? []}>
							{(line, idx) => {
								const bLine = compareModeLayers()?.modified?.[idx()] ?? "";
								// Overlay: show A (cyan) where B is empty, B (orange) where B has content
								return (
									<box flexDirection="row">
										<For each={[...line]}>
											{(char, charIdx) => {
												const bChar = bLine[charIdx()] ?? " ";
												const aHasContent = char !== "⠀" && char !== " ";
												const bHasContent = bChar !== "⠀" && bChar !== " ";

												// Determine color based on overlap
												const color =
													bHasContent && aHasContent
														? "#ffffff"
														: bHasContent
															? "#ffaa00"
															: aHasContent
																? "#00ffff"
																: undefined;
												const displayChar = bHasContent ? bChar : char;

												return <text fg={color}>{displayChar}</text>;
											}}
										</For>
									</box>
								);
							}}
						</For>
					</box>
				</Show>

				{/* Comparison mode - show modified airfoil with solid lines */}
				<Show
					when={
						props.displayMode !== "graphics" &&
						props.mode !== "compare" &&
						comparisonLayers()
					}
				>
					<box flexDirection="column">
						<For each={comparisonLayers()?.modified ?? []}>
							{(line) => <text fg="#00ff88">{line}</text>}
						</For>
					</box>
				</Show>

				{/* Single airfoil mode */}
				<Show
					when={
						props.mode !== "compare" && !comparisonLayers() && singleLines()
					}
				>
					<box flexDirection="column">
						<For each={singleLines() ?? []}>
							{(line) => <text fg="#00ff88">{line}</text>}
						</For>
					</box>
				</Show>
			</box>

			{/* Compare mode legend and properties */}
			<Show when={props.mode === "compare"}>
				<box flexDirection="row" gap={2}>
					<text fg="#00ffff">
						■ A: {props.compareAirfoil1?.name?.slice(0, 15) || "none"}
					</text>
					<text fg="#ffaa00">
						■ B: {props.compareAirfoil2?.name?.slice(0, 15) || "none"}
					</text>
				</box>

				<Show when={compareAirfoil1Props() && compareAirfoil2Props()}>
					<box height={1} />
					<text fg="#555555">────────────────────────────────────────────</text>
					<box flexDirection="row" gap={2}>
						<box flexDirection="column" width={20}>
							<text fg="#666666">Property</text>
							<text fg="#888888">t/c:</text>
							<text fg="#888888">camber:</text>
							<text fg="#888888">TE gap:</text>
						</box>
						<box flexDirection="column" width={15}>
							<text fg="#00ffff">A</text>
							<text fg="#00ffff">
								{((compareAirfoil1Props()?.maxThickness ?? 0) * 100).toFixed(2)}
								%
							</text>
							<text fg="#00ffff">
								{((compareAirfoil1Props()?.maxCamber ?? 0) * 100).toFixed(2)}%
							</text>
							<text fg="#00ffff">
								{((compareAirfoil1Props()?.teThickness ?? 0) * 100).toFixed(3)}%
							</text>
						</box>
						<box flexDirection="column" width={15}>
							<text fg="#ffaa00">B</text>
							<text fg="#ffaa00">
								{((compareAirfoil2Props()?.maxThickness ?? 0) * 100).toFixed(2)}
								%
							</text>
							<text fg="#ffaa00">
								{((compareAirfoil2Props()?.maxCamber ?? 0) * 100).toFixed(2)}%
							</text>
							<text fg="#ffaa00">
								{((compareAirfoil2Props()?.teThickness ?? 0) * 100).toFixed(3)}%
							</text>
						</box>
					</box>
				</Show>
			</Show>

			<Show when={props.modifiedAirfoil && props.mode === "modify"}>
				<box flexDirection="row" gap={2}>
					<text fg="#00ff88">■ modified preview</text>
					<text fg="#555555">(r to reset)</text>
				</box>
			</Show>

			<Show
				when={
					props.mode === "modify" && props.originalProps && props.modifiedProps
				}
			>
				<box height={1} />
				<box flexDirection="row" gap={4}>
					<box flexDirection="column">
						<text fg="#666666">t/c:</text>
						<text fg="#666666">camber:</text>
						<text fg="#666666">TE gap:</text>
					</box>
					<box flexDirection="column">
						<text fg="#ffffff">
							{((props.originalProps?.maxThickness ?? 0) * 100).toFixed(2)}% →{" "}
							{((props.modifiedProps?.maxThickness ?? 0) * 100).toFixed(2)}%
						</text>
						<text fg="#ffffff">
							{((props.originalProps?.maxCamber ?? 0) * 100).toFixed(2)}% →{" "}
							{((props.modifiedProps?.maxCamber ?? 0) * 100).toFixed(2)}%
						</text>
						<text fg="#ffffff">
							{((props.originalProps?.teThickness ?? 0) * 100).toFixed(3)}% →{" "}
							{((props.modifiedProps?.teThickness ?? 0) * 100).toFixed(3)}%
						</text>
					</box>
				</box>
			</Show>

			<Show when={props.mode === "naca" && props.nacaPreview}>
				<box height={1} />
				<text fg="#888888">{props.nacaPreview?.name}</text>
				<text fg="#666666">
					t/c:{" "}
					{((props.nacaPreview?.metadata?.maxThickness ?? 0) * 100).toFixed(1)}%
					| camber:{" "}
					{((props.nacaPreview?.metadata?.maxCamber ?? 0) * 100).toFixed(1)}%
				</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Design Actions Panel (Right)
// =============================================================================

function DesignActionsPanel(props: {
	designAnalysis: {
		alpha: number;
		base?: AeroResult;
		mod?: AeroResult;
		running: boolean;
	} | null;
	originalAirfoil: Airfoil | null;
	modifiedAirfoil: Airfoil | null;
	pendingChanges: boolean;
	mode: DesignMode;
	editing: boolean;
	onSave: () => Promise<void> | void;
	onAnalyze: () => void;
	onDiscard: () => void;
	// Compare mode props
	compareAirfoilA: Airfoil | null;
	compareAirfoilB: Airfoil | null;
	compareLockedA: boolean;
	compareLockedB: boolean;
	compareResultA: { CL: number; CD: number; CM: number; LD: number } | null;
	compareResultB: { CL: number; CD: number; CM: number; LD: number } | null;
	compareAnalyzing: boolean;
}) {
	useGuardedKeyboard("base", (key) => {

		if (!isPanelEngaged("results") || state.activeTab !== "design")
			return;
		if (props.editing) return;
		// In compare mode the compare handler owns a (run analysis on the locked pair)
		// and p (polar). These modify-mode actions would otherwise fire too — `a` yanked
		// the user to the Analysis tab and `p` did nothing.
		if (props.mode === "compare") return;
		// Shift variants belong to the tab-wide shortcuts above. This panel owns
		// only plain s/a/d, preventing duplicate snapshots and navigation.
		if (isShiftedKey(key)) return;

		switch (key.name) {
			case "s":
				if (props.pendingChanges) void props.onSave();
				break;
			case "a":
				// Analyze modified airfoil, or original if no modifications
				if (props.modifiedAirfoil || props.originalAirfoil) props.onAnalyze();
				break;
			case "d":
				if (props.pendingChanges) props.onDiscard();
				break;
		}
	});

	return (
		<box height="100%" padding={1} flexDirection="column">
			<box flexDirection="column" flexShrink={0}>
				<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
					{props.mode === "compare" ? "Compare Info" : "Actions"}
				</text>
				<box height={1} />
			</box>

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
				<box flexDirection="column" flexShrink={0}>
			{/* In-place analysis: baseline vs modified — the visible answer to
			    "did my modification help?" (press a anywhere in the tab). */}
			<Show when={props.mode !== "compare" && props.designAnalysis}>
				<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
					Analysis @ α={props.designAnalysis?.alpha}°
				</text>
				<Show
					when={!props.designAnalysis?.running}
					fallback={<text fg="#ffaa00">⏳ running…</text>}
				>
					<Show when={props.designAnalysis?.base}>
						<text fg="#8a94a4">
							base CL {props.designAnalysis?.base?.CL.toFixed(3)} · CD{" "}
							{props.designAnalysis?.base?.CD.toFixed(4)}
						</text>
					</Show>
					<Show when={props.designAnalysis?.mod}>
						<text fg="#00ff88">
							mod  CL {props.designAnalysis?.mod?.CL.toFixed(3)} · CD{" "}
							{props.designAnalysis?.mod?.CD.toFixed(4)}
						</text>
					</Show>
					<Show when={props.designAnalysis?.base && props.designAnalysis?.mod}>
						<text
							fg={
								(props.designAnalysis?.mod?.CL ?? 0) / (props.designAnalysis?.mod?.CD ?? 1) >=
								(props.designAnalysis?.base?.CL ?? 0) / (props.designAnalysis?.base?.CD ?? 1)
									? "#00ff88"
									: "#ff8866"
							}
						>
							L/D {((props.designAnalysis?.base?.CL ?? 0) / (props.designAnalysis?.base?.CD ?? 1)).toFixed(1)}
							{" → "}
							{((props.designAnalysis?.mod?.CL ?? 0) / (props.designAnalysis?.mod?.CD ?? 1)).toFixed(1)}
						</text>
					</Show>
					<text fg="#556">{props.designAnalysis?.mod?.source ?? ""}</text>
				</Show>
				<box height={1} />
			</Show>

			{/* Compare mode - show detailed airfoil info */}
			<Show when={props.mode === "compare"}>
				{/* Airfoil A info */}
				<text fg="#00ffff" attributes={TextAttributes.BOLD}>
					A: {props.compareAirfoilA?.name?.slice(0, 18) || "Not selected"}
				</text>
				<Show when={props.compareLockedA && props.compareAirfoilA}>
					<text fg="#888888">src: {props.compareAirfoilA?.source || "?"}</text>
					<Show when={props.compareAirfoilA?.metadata?.maxThickness}>
						<text fg="#666666">
							t/c:{" "}
							{(
								(props.compareAirfoilA?.metadata?.maxThickness || 0) * 100
							).toFixed(1)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilA?.metadata?.maxCamber}>
						<text fg="#666666">
							cam:{" "}
							{(
								(props.compareAirfoilA?.metadata?.maxCamber || 0) * 100
							).toFixed(2)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilA?.kulfan}>
						<text fg="#00ff88">Has Kulfan params</text>
					</Show>
					<Show
						when={
							!props.compareAirfoilA?.kulfan &&
							props.compareAirfoilA?.coordinates
						}
					>
						<text fg="#ffaa00">Coords only (XFOIL)</text>
					</Show>
				</Show>
				<Show when={!props.compareLockedA}>
					<text fg="#666666">[not locked]</text>
				</Show>

				<box height={1} />

				{/* Airfoil B info */}
				<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
					B: {props.compareAirfoilB?.name?.slice(0, 18) || "Not selected"}
				</text>
				<Show when={props.compareLockedB && props.compareAirfoilB}>
					<text fg="#888888">src: {props.compareAirfoilB?.source || "?"}</text>
					<Show when={props.compareAirfoilB?.metadata?.maxThickness}>
						<text fg="#666666">
							t/c:{" "}
							{(
								(props.compareAirfoilB?.metadata?.maxThickness || 0) * 100
							).toFixed(1)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilB?.metadata?.maxCamber}>
						<text fg="#666666">
							cam:{" "}
							{(
								(props.compareAirfoilB?.metadata?.maxCamber || 0) * 100
							).toFixed(2)}
							%
						</text>
					</Show>
					<Show when={props.compareAirfoilB?.kulfan}>
						<text fg="#00ff88">Has Kulfan params</text>
					</Show>
					<Show
						when={
							!props.compareAirfoilB?.kulfan &&
							props.compareAirfoilB?.coordinates
						}
					>
						<text fg="#ffaa00">Coords only (XFOIL)</text>
					</Show>
				</Show>
				<Show when={!props.compareLockedB}>
					<text fg="#666666">[not locked]</text>
				</Show>

				{/* Analysis results */}
				<Show when={props.compareResultA || props.compareResultB}>
					<box height={1} />
					<text fg="#555555">────────────</text>
					<text fg="#ffffff" attributes={TextAttributes.BOLD}>
						Analysis (α=5°)
					</text>
				</Show>

				<Show when={props.compareResultA}>
					<text fg="#00ffff">
						A: L/D={props.compareResultA?.LD.toFixed(1)} CL=
						{props.compareResultA?.CL.toFixed(3)}
					</text>
				</Show>

				<Show when={props.compareResultB}>
					<text fg="#ffaa00">
						B: L/D={props.compareResultB?.LD.toFixed(1)} CL=
						{props.compareResultB?.CL.toFixed(3)}
					</text>
				</Show>

				<Show when={props.compareResultA && props.compareResultB}>
					{(() => {
						const resA = props.compareResultA;
						const resB = props.compareResultB;
						if (!resA || !resB) return null;
						const diffLD = resB.LD - resA.LD;
						const diffCL = resB.CL - resA.CL;
						const better = diffLD > 0 ? "B" : diffLD < 0 ? "A" : "=";
						return (
							<>
								<text
									fg={
										diffLD > 0 ? "#00ff88" : diffLD < 0 ? "#ff6666" : "#888888"
									}
								>
									ΔL/D: {diffLD > 0 ? "+" : ""}
									{diffLD.toFixed(1)} ({better} better)
								</text>
								<text
									fg={
										diffCL > 0 ? "#00ff88" : diffCL < 0 ? "#ff6666" : "#888888"
									}
								>
									ΔCL: {diffCL > 0 ? "+" : ""}
									{diffCL.toFixed(3)}
								</text>
							</>
						);
					})()}
				</Show>

				<Show when={props.compareAnalyzing}>
					<text fg="#ffff00">Analyzing...</text>
				</Show>

				<box height={1} />
				<text fg="#555555">────────────</text>
				<Show when={props.compareLockedA && props.compareLockedB}>
					<text fg="#00ff88">[a] quick | [p] polar</text>
				</Show>
				<Show when={!(props.compareLockedA && props.compareLockedB)}>
					<text fg="#888888">Lock both to analyze</text>
				</Show>
			</Show>

			{/* Normal mode actions */}
			<Show when={props.mode !== "compare"}>
				<Show
					when={props.originalAirfoil || props.mode === "naca"}
					fallback={<text fg="#666666">Select airfoil first</text>}
				>
					<Show when={props.originalAirfoil}>
						<text fg="#ffffff">{props.originalAirfoil?.name}</text>
						<box height={1} />
					</Show>

					<Show when={props.pendingChanges}>
						<text fg="#ffff00">Unsaved changes</text>
						<box height={1} />
					</Show>

					<text fg={props.pendingChanges ? "#00ff88" : "#666666"}>
						[s] Save version
					</text>
					<text
						fg={
							props.modifiedAirfoil || props.originalAirfoil
								? "#00ff88"
								: "#666666"
						}
					>
						[a] Analyze
					</text>
					<text fg={props.pendingChanges ? "#ff6666" : "#666666"}>
						[d] Discard
					</text>

					<box height={1} />

					<text fg="#555555">────────────</text>
					<text fg="#888888">Mode: {props.mode}</text>
					<Show when={props.editing}>
						<text fg="#ff8800">Editing...</text>
					</Show>
				</Show>
			</Show>
				</box>
			</scrollbox>
		</box>
	);
}

// =============================================================================
// Main Design Tab
// =============================================================================

export function DesignTab() {
	const [mode, setMode] = createSignal<DesignMode>("modify");
	const [selectedSlider, setSelectedSlider] = createSignal(0);
	const [sliderValues, setSliderValues] = createSignal(
		new Map<string, number>(),
	);
	const [modifiedAirfoil, setModifiedAirfoil] = createSignal<Airfoil | null>(
		null,
	);
	const [editing, setEditing] = createSignal(false);
	// Default to image graphics when the terminal supports them (kitty, sixel, or
	// iTerm2 IIP such as `aerotui --web`), otherwise line.
	const detectedDesignProtocol = detectFromEnvSync();
	const defaultDesignDisplay: DisplayMode = isInlineGraphicsProtocol(
		detectedDesignProtocol,
	)
		? "graphics"
		: "line";
	const [displayMode, setDisplayMode] = createSignal<DisplayMode>(defaultDesignDisplay);

	const [nacaInput, setNacaInput] = createSignal("");
	const [nacaPreview, setNacaPreview] = createSignal<Airfoil | null>(null);

	const [blendWeight, setBlendWeight] = createSignal(0.5);
	const [blendPickerIndex, setBlendPickerIndex] = createSignal(0);
	const [blendAirfoil2, setBlendAirfoil2] = createSignal<Airfoil | null>(null);

	// Confirmation state for discard
	const [confirmingDiscard, setConfirmingDiscard] = createSignal(false);

	// Inverse design state
	const [inverseMode, setInverseMode] = createSignal<InverseMode>("qdes");
	const [inverseAlpha, setInverseAlpha] = createSignal(5);
	const [inverseRe, setInverseRe] = createSignal(1e6);
	const [inverseCpScale, setInverseCpScale] = createSignal(1.0);
	const [inverseRunning, setInverseRunning] = createSignal(false);
	const [inverseResult, setInverseResult] =
		createSignal<InverseDesignResult | null>(null);

	// Compare mode state
	const [comparePickerIndex, setComparePickerIndex] = createSignal(0);
	const [compareAirfoil2, setCompareAirfoil2] = createSignal<Airfoil | null>(
		null,
	);
	const [comparePickerIndexA, setComparePickerIndexA] = createSignal(0);
	const [compareAirfoil1, setCompareAirfoil1] = createSignal<Airfoil | null>(
		null,
	);
	const [compareFocus, setCompareFocus] = createSignal<"a" | "b">("a"); // Which picker is active
	const [compareLockedA, setCompareLockedA] = createSignal(false);
	const [compareLockedB, setCompareLockedB] = createSignal(false);
	// Full airfoil data with Kulfan params (fetched from DB when locked)
	const [compareAirfoilFullA, setCompareAirfoilFullA] =
		createSignal<Airfoil | null>(null);
	const [compareAirfoilFullB, setCompareAirfoilFullB] =
		createSignal<Airfoil | null>(null);
	// Analysis results for compare mode
	const [compareResultA, setCompareResultA] = createSignal<{
		CL: number;
		CD: number;
		CM: number;
		LD: number;
	} | null>(null);
	const [compareResultB, setCompareResultB] = createSignal<{
		CL: number;
		CD: number;
		CM: number;
		LD: number;
	} | null>(null);
	const [compareAnalyzing, setCompareAnalyzing] = createSignal(false);

	// Filter candidates to exclude current airfoil (for blend mode)
	const blendCandidates = createMemo(() => {
		const current = state.selectedAirfoil;
		const allAirfoils = getLoadedAirfoils();
		return allAirfoils.filter((a) => a.id !== current?.id).slice(0, 20);
	});

	// All airfoils for compare mode (no filtering)
	const compareCandidates = createMemo(() => {
		return getLoadedAirfoils().slice(0, 50);
	});

	// Update blend airfoil when picker changes
	const handleBlendPickerChange = (idx: number) => {
		setBlendPickerIndex(idx);
		const candidates = blendCandidates();
		if (idx >= 0 && idx < candidates.length) {
			setBlendAirfoil2(candidates[idx]);
		}
	};

	// Update compare airfoil B when picker changes
	const handleComparePickerChange = (idx: number) => {
		setComparePickerIndex(idx);
		const candidates = compareCandidates();
		if (idx >= 0 && idx < candidates.length) {
			setCompareAirfoil2(candidates[idx]);
		}
	};

	// Update compare airfoil A when picker changes
	const handleComparePickerChangeA = (idx: number) => {
		setComparePickerIndexA(idx);
		const candidates = compareCandidates();
		if (idx >= 0 && idx < candidates.length) {
			setCompareAirfoil1(candidates[idx]);
		}
	};

	// Set focus to A or B picker (unlocks if locked)
	const handleCompareSetFocus = (focus: "a" | "b") => {
		// If switching to A and it's locked, unlock it
		if (focus === "a" && compareLockedA()) {
			setCompareLockedA(false);
		}
		// If switching to B and it's locked, unlock it
		if (focus === "b" && compareLockedB()) {
			setCompareLockedB(false);
		}
		setCompareFocus(focus);
	};

	// Toggle lock state for A or B, and fetch full data from DB when locking
	const handleCompareLockToggle = async (which: "a" | "b") => {
		if (which === "a") {
			const wasLocked = compareLockedA();
			if (!wasLocked) {
				// Locking A - fetch full airfoil data
				const airfoil = compareAirfoil1();
				if (airfoil) {
					setStatusMessage(`Loading ${airfoil.name} data...`);
					try {
						// Fetch full data from database
						let fullAirfoil = await getAirfoilByIdAsync(airfoil.id);
						if (!fullAirfoil) {
							fullAirfoil = airfoil; // Use what we have
						}
						// Ensure Kulfan parameters exist
						if (!fullAirfoil.kulfan && fullAirfoil.coordinates) {
							setStatusMessage(
								`Fitting Kulfan params for ${fullAirfoil.name}...`,
							);
							const kulfan = coordinatesToKulfan(fullAirfoil.coordinates);
							fullAirfoil = { ...fullAirfoil, kulfan };
						}
						setCompareAirfoilFullA(fullAirfoil);
						setCompareAirfoil1(fullAirfoil); // Update display too
						setStatusMessage(`Locked A: ${fullAirfoil.name}`);
					} catch (err) {
						setStatusMessage(`Error loading ${airfoil.name}: ${err}`);
						return;
					}
				}
				setCompareLockedA(true);
				// Clear previous result
				setCompareResultA(null);
				// If B is not locked, switch focus to B
				if (!compareLockedB()) {
					setCompareFocus("b");
				}
			} else {
				// Unlocking A
				setCompareLockedA(false);
				setCompareAirfoilFullA(null);
				setCompareResultA(null);
			}
		} else {
			const wasLocked = compareLockedB();
			if (!wasLocked) {
				// Locking B - fetch full airfoil data
				const airfoil = compareAirfoil2();
				if (airfoil) {
					setStatusMessage(`Loading ${airfoil.name} data...`);
					try {
						// Fetch full data from database
						let fullAirfoil = await getAirfoilByIdAsync(airfoil.id);
						if (!fullAirfoil) {
							fullAirfoil = airfoil; // Use what we have
						}
						// Ensure Kulfan parameters exist
						if (!fullAirfoil.kulfan && fullAirfoil.coordinates) {
							setStatusMessage(
								`Fitting Kulfan params for ${fullAirfoil.name}...`,
							);
							const kulfan = coordinatesToKulfan(fullAirfoil.coordinates);
							fullAirfoil = { ...fullAirfoil, kulfan };
						}
						setCompareAirfoilFullB(fullAirfoil);
						setCompareAirfoil2(fullAirfoil); // Update display too
						setStatusMessage(`Locked B: ${fullAirfoil.name}`);
					} catch (err) {
						setStatusMessage(`Error loading ${airfoil.name}: ${err}`);
						return;
					}
				}
				setCompareLockedB(true);
				// Clear previous result
				setCompareResultB(null);
				// If A is not locked, switch focus to A
				if (!compareLockedA()) {
					setCompareFocus("a");
				}
			} else {
				// Unlocking B
				setCompareLockedB(false);
				setCompareAirfoilFullB(null);
				setCompareResultB(null);
			}
		}
	};

	// Run analysis on both locked airfoils
	const handleCompareRunAnalysis = async (type: "quick" | "polar") => {
		const airfoilA = compareAirfoilFullA() || compareAirfoil1();
		const airfoilB = compareAirfoilFullB() || compareAirfoil2();

		if (!airfoilA || !airfoilB) {
			setStatusMessage("Both airfoils must be selected");
			return;
		}

		if (!compareLockedA() || !compareLockedB()) {
			setStatusMessage("Lock both airfoils first (Enter on each)");
			return;
		}

		// Check that both have required data
		const aHasData = airfoilA.kulfan || airfoilA.coordinates;
		const bHasData = airfoilB.kulfan || airfoilB.coordinates;
		if (!aHasData || !bHasData) {
			setStatusMessage("Missing airfoil data - try re-locking");
			return;
		}

		setCompareAnalyzing(true);
		setStatusMessage(
			type === "quick"
				? `Analyzing ${airfoilA.name} and ${airfoilB.name}...`
				: `Generating polars for ${airfoilA.name} and ${airfoilB.name}...`,
		);
		try {
			const pair = await analyzeDesignPair(
				getAnalysisService(),
				airfoilA,
				airfoilB,
				type,
				state.analysisSettings,
			);
			if (pair.type === "quick") {
				const { resultA, resultB } = pair;
				const ldA = resultA.CL / resultA.CD;
				const ldB = resultB.CL / resultB.CD;
				setCompareResultA({
					CL: resultA.CL,
					CD: resultA.CD,
					CM: resultA.CM,
					LD: ldA,
				});
				setCompareResultB({
					CL: resultB.CL,
					CD: resultB.CD,
					CM: resultB.CM,
					LD: ldB,
				});
				setStatusMessage(
					`Done! A: L/D=${ldA.toFixed(1)}, B: L/D=${ldB.toFixed(1)} (diff ${(ldB - ldA).toFixed(1)})`,
				);
			} else {
				addPolarToComparison(pair.polarA);
				addPolarToComparison(pair.polarB);
				setActiveTab("analysis");
				setStatusMessage("Polars ready! View comparison in Analysis tab.");
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			setStatusMessage(`${type === "quick" ? "Analysis" : "Polar generation"} failed: ${msg}`);
		} finally {
			setCompareAnalyzing(false);
		}
	};

	const originalAirfoil = () => state.selectedAirfoil;

	const originalProps = createMemo(() => {
		const a = originalAirfoil();
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	const modifiedProps = createMemo(() => {
		const a = modifiedAirfoil();
		if (!a?.coordinates) return null;
		return computeGeometryProperties(a.coordinates);
	});

	const pendingChanges = createMemo(() => {
		if (modifiedAirfoil()) return true;
		if (nacaPreview()) return true;
		const values = sliderValues();
		for (const slider of SLIDERS) {
			const val = values.get(slider.id);
			if (val !== undefined && val !== slider.defaultValue) return true;
		}
		return false;
	});

	const handleEditingChange = (isEditing: boolean) => {
		setEditing(isEditing);
		setInputMode(isEditing);
	};

	const handleModeChange = (newMode: DesignMode) => {
		setMode(newMode);
		setInputMode(
			newMode === "naca" ||
				newMode === "blend" ||
				newMode === "inverse" ||
				newMode === "compare",
		);
		if (newMode === "modify") handleEditingChange(false);
		// Re-entering NACA mode starts fresh — a stale input/preview from a previous
		// visit otherwise lingered under the cursor.
		if (newMode === "naca") {
			setNacaInput("");
			setNacaPreview(null);
		}
		// Reset inverse result when entering inverse mode
		if (newMode === "inverse") {
			setInverseResult(null);
		}
		// Trigger initial blend when entering blend mode
		if (newMode === "blend") {
			const a1 = originalAirfoil();
			const candidates = blendCandidates();
			if (a1 && candidates.length > 0) {
				const a2 = candidates[blendPickerIndex()];
				if (a2) {
					const blended = blendAirfoils(a1, a2, blendWeight());
					if (blended) setModifiedAirfoil(blended);
				}
			}
		}
		// Initialize compare mode - select first two candidates
		if (newMode === "compare") {
			const candidates = compareCandidates();
			if (candidates.length > 0) {
				// Initialize A to first candidate (or current airfoil if exists)
				setComparePickerIndexA(0);
				setCompareAirfoil1(candidates[0]);

				// Initialize B to second candidate (or first if only one)
				const bIdx = candidates.length > 1 ? 1 : 0;
				setComparePickerIndex(bIdx);
				setCompareAirfoil2(candidates[bIdx]);

				// Start with focus on A, both unlocked, clear previous state
				setCompareFocus("a");
				setCompareLockedA(false);
				setCompareLockedB(false);
				setCompareAirfoilFullA(null);
				setCompareAirfoilFullB(null);
				setCompareResultA(null);
				setCompareResultB(null);
			}
		}
	};

	const handleNacaInputChange = (val: string) => {
		setNacaInput(val);
		const parsed = parseNACAInput(val);
		setNacaPreview(parsed.valid ? generateNACA(parsed.digits) : null);
	};

	const handleGenerateNaca = () => {
		const preview = nacaPreview();
		if (preview) {
			selectAirfoil(preview);
			setStatusMessage(`Generated ${preview.name}`);
			// Drop any modifications from the PREVIOUS airfoil — otherwise the old
			// modified overlay, slider values and pendingChanges carried onto the freshly
			// generated foil (analyze/save then acted on the wrong geometry).
			setSliderValues(new Map());
			setModifiedAirfoil(null);
			setNacaInput("");
			setNacaPreview(null);
			handleModeChange("modify");
		}
	};

	const handleValueChange = (id: string, value: number) => {
		const newValues = new Map(sliderValues());
		newValues.set(id, value);
		setSliderValues(newValues);

		const orig = originalAirfoil();
		if (!orig?.coordinates) return;

		let current = orig;

		const flapDeflection = newValues.get("flap") ?? 0;
		const flapHingeX = newValues.get("flapHinge") ?? 0.75;

		for (const slider of SLIDERS) {
			const val = newValues.get(slider.id) ?? slider.defaultValue;
			if (val === slider.defaultValue) continue;
			if (slider.id === "flapHinge") continue;

			try {
				let params: Record<string, number> = { [slider.paramKey]: val };
				if (slider.id === "flap") {
					params = { flapDeflection, flapHingeX, flapHingeY: 0 };
				}
				const result = applyModification(current, slider.type, params);
				current = result.airfoil;
			} catch (e) {
				logError(`Modification ${slider.id}`, e);
			}
		}

		setModifiedAirfoil(current);
	};

	const handleReset = () => {
		setSliderValues(new Map());
		setModifiedAirfoil(null);
		setNacaInput("");
		setNacaPreview(null);
		setBlendWeight(0.5);
		setBlendPickerIndex(0);
		setBlendAirfoil2(null);
		handleEditingChange(false);
	};

	const handleApply = () => {
		if (mode() === "naca") {
			handleGenerateNaca();
			return;
		}
		const mod = modifiedAirfoil();
		if (mod) {
			selectAirfoil(mod);
			setStatusMessage("Applied geometry changes");
			handleReset();
		}
	};

	const handleSave = async () => {
		const mod = modifiedAirfoil() || nacaPreview();
		if (!mod) return;
		setStatusMessage(`Saving ${mod.name}…`);
		try {
			const outcome = await saveDesignVersion(mod, {
				result: designAnalysis()?.mod,
				note: "modified geometry",
			});
			if (!outcome.ok) {
				setStatusMessage(`Save failed: ${outcome.reason ?? "unknown error"}`);
				return;
			}
			selectAirfoil(mod);
			setStatusMessage(
				outcome.committed
					? `Saved ${outcome.snapshot.name} as ${outcome.snapshot.id}`
					: `Saved ${outcome.snapshot.name} (files written, git commit skipped)`,
			);
			handleReset();
		} catch (error) {
			setStatusMessage(`Save failed: ${error instanceof Error ? error.message : error}`);
		}
	};

	// In-place analysis of the CURRENT modified geometry vs the baseline —
	// the visible answer to "did my modification help?" without leaving the
	// Design tab. Uses the configured engine (buildAnalysisConfig) at α = 5°.
	const [designAnalysis, setDesignAnalysis] = createSignal<{
		alpha: number;
		base?: AeroResult;
		mod?: AeroResult;
		running: boolean;
	} | null>(null);

	const handleAnalyzeInPlace = async () => {
		const mod = modifiedAirfoil() || nacaPreview();
		const base = originalAirfoil();
		if (!mod && !base) {
			setStatusMessage("Nothing to analyze — select an airfoil first");
			return;
		}
		const alpha = 5;
		setDesignAnalysis({ alpha, running: true });
		try {
			const service = getAnalysisService();
			const cfg = buildAnalysisConfig(state.analysisSettings);
			const [baseR, modR] = await Promise.all([
				base ? service.analyze(base, alpha, state.analysisSettings.Re, cfg) : undefined,
				mod ? service.analyze(mod, alpha, state.analysisSettings.Re, cfg) : undefined,
			]);
			setDesignAnalysis({ alpha, base: baseR, mod: modR, running: false });
			// Auto-version: every analysis of a modified geometry becomes a git
			// snapshot (the carousel then flips through the design's history).
			if (mod && modR) {
				try {
					const outcome = await saveDesignVersion(mod, {
						result: modR,
						note: "auto @ analyze",
					});
					void outcome;
				} catch {
					/* snapshot store unavailable — analysis result still shown */
				}
			}
			const r = modR ?? baseR;
			if (r)
				setStatusMessage(
					`Design analysis (${r.source}): CL=${r.CL.toFixed(3)} CD=${r.CD.toFixed(4)} @ α=${alpha}°`,
				);
		} catch (e) {
			setDesignAnalysis(null);
			setStatusMessage(`Design analysis failed: ${e instanceof Error ? e.message : e}`);
		}
	};

	const handleSaveSnapshot = async () => {
		const mod = modifiedAirfoil() || nacaPreview() || originalAirfoil();
		if (!mod) {
			setStatusMessage("Nothing to snapshot — select an airfoil first");
			return;
		}
		setStatusMessage(`Saving snapshot of ${mod.name}…`);
		try {
			const outcome = await saveDesignVersion(mod, {
				result: designAnalysis()?.mod,
				note: pendingChanges() ? "modified geometry" : "unmodified",
			});
			if (!outcome.ok) {
				setStatusMessage(`Snapshot failed: ${outcome.reason ?? "unknown error"}`);
				return;
			}
			setStatusMessage(
				outcome.committed
					? `Snapshot saved: ${outcome.snapshot.name} (V to browse — git-versioned)`
					: `Snapshot saved on disk (git commit skipped): ${outcome.snapshot.name}`,
			);
		} catch (error) {
			setStatusMessage(`Snapshot failed: ${error instanceof Error ? error.message : error}`);
		}
	};

	// Gallery → Design: consume a restore request (one-shot channel).
	createEffect(() => {
		void state.designRestoreRequest;
		const restored = consumeDesignRestore();
		if (restored) {
			setModifiedAirfoil(restored);
			setDesignAnalysis(null);
		}
	});

	const handleAnalyze = () => {
		const mod = modifiedAirfoil() || nacaPreview() || originalAirfoil();
		if (mod) {
			selectAirfoil(mod);
			setActiveTab("analysis");
			setStatusMessage("Switched to Analysis tab");
		}
	};

	const handleDiscard = () => {
		if (confirmingDiscard()) {
			// Second press - actually discard
			handleReset();
			setConfirmingDiscard(false);
			setStatusMessage("Discarded changes");
		} else {
			// First press - ask for confirmation
			setConfirmingDiscard(true);
			setStatusMessage(
				"Press 'd' again to confirm discard, or any other key to cancel",
			);
			// Auto-cancel after 3 seconds
			setTimeout(() => {
				setConfirmingDiscard(false);
			}, 3000);
		}
	};

	const handleDerotate = () => {
		const orig = originalAirfoil();
		if (!orig?.coordinates) return;

		try {
			const result = applyModification(orig, "derotate", {});
			setModifiedAirfoil(result.airfoil);
			setStatusMessage("Derotated (chord line leveled)");
		} catch (e) {
			logError("Derotate", e);
		}
	};

	// Compute the blend synchronously — blendAirfoils is a cheap coordinate
	// interpolation, so the old 50ms debounce bought nothing and created two bugs:
	// pressing Enter within 50ms applied the PREVIOUS weight, and the pending timer
	// fired after the user left blend mode, clobbering unrelated geometry.
	const debouncedBlend = (a1: Airfoil, a2: Airfoil, w: number) => {
		const blended = blendAirfoils(a1, a2, w);
		if (blended) setModifiedAirfoil(blended);
	};

	const handleBlendWeightChange = (w: number) => {
		setBlendWeight(w);
		const a1 = originalAirfoil();
		const a2 = blendAirfoil2();
		if (a1 && a2) {
			debouncedBlend(a1, a2, w);
		}
	};

	// Also update blend when picker changes
	const handleBlendPickerChangeAndBlend = (idx: number) => {
		handleBlendPickerChange(idx);
		const a1 = originalAirfoil();
		const candidates = blendCandidates();
		const a2 = candidates[idx];
		if (a1 && a2) {
			debouncedBlend(a1, a2, blendWeight());
		}
	};

	// Inverse design handler
	const handleRunInverseDesign = async () => {
		const airfoil = originalAirfoil();
		if (!airfoil) {
			setStatusMessage("No airfoil selected");
			return;
		}

		setInverseRunning(true);
		setInverseResult(null);
		setStatusMessage(
			`Running ${inverseMode().toUpperCase()} inverse design...`,
		);

		try {
			// Get baseline Cp. analyze()'s result never carried a Cp distribution, so the
			// old `baseline.cpDistribution` was always undefined and inverse design bailed
			// out here every time — fetch the distribution explicitly instead.
			const xfoil = new XfoilWrapper();
			const baselineCp = await xfoil.getCpDistribution(
				airfoil,
				inverseAlpha(),
				inverseRe(),
			);

			if (!baselineCp.x.length) {
				setStatusMessage("Error: Could not get baseline Cp");
				setInverseRunning(false);
				return;
			}

			// Scale Cp if needed
			const baseCp = cpToTargetCp(baselineCp);
			const targetCp =
				inverseCpScale() !== 1.0
					? scaleCpDistribution(baseCp, inverseCpScale())
					: baseCp;

			// Run design
			const result =
				inverseMode() === "mdes"
					? await designWithMdes(airfoil, targetCp, inverseRe())
					: await designWithQdes(airfoil, targetCp, inverseRe());

			// A slow inverse run can finish AFTER the user left the mode or switched
			// airfoil — don't clobber whatever they're working on now.
			if (mode() !== "inverse" || originalAirfoil() !== airfoil) {
				setStatusMessage(
					"Inverse design finished, but the design context changed — result discarded",
				);
				return;
			}

			setInverseResult(result);
			setModifiedAirfoil(result.airfoil);

			if (result.converged) {
				setStatusMessage(
					`${inverseMode().toUpperCase()} converged (RMS: ${result.rmsError.toFixed(5)})`,
				);
			} else {
				setStatusMessage(`${inverseMode().toUpperCase()} did not converge`);
			}
		} catch (error) {
			setStatusMessage(`Inverse design error: ${error}`);
		} finally {
			setInverseRunning(false);
		}
	};

	// Handle optimization completion
	const handleOptimizationComplete = (candidate: OptimizationCandidate) => {
		if (candidate.airfoil) {
			setModifiedAirfoil(candidate.airfoil);
			handleModeChange("modify");
		}
	};

	return {
		browser:
			mode() === "optimize" ? (
				<OptimizationPanel
					baseAirfoil={state.selectedAirfoil}
					onOptimized={handleOptimizationComplete}
					isActive={
						isPanelEngaged("browser") && state.activeTab === "design"
					}
				/>
			) : (
				<DesignToolsPanel
					mode={mode()}
					onAnalyzeInPlace={handleAnalyzeInPlace}
					onOpenInAnalysis={handleAnalyze}
					onSaveSnapshot={handleSaveSnapshot}
					selectedSlider={selectedSlider()}
					setSelectedSlider={setSelectedSlider}
					values={sliderValues()}
					onValueChange={handleValueChange}
					onApply={handleApply}
					onReset={handleReset}
					onDerotate={handleDerotate}
					onModeChange={handleModeChange}
					editing={editing()}
					onEditingChange={handleEditingChange}
					nacaInput={nacaInput()}
					onNacaInputChange={handleNacaInputChange}
					onGenerateNaca={handleGenerateNaca}
					blendWeight={blendWeight()}
					onBlendWeightChange={handleBlendWeightChange}
					blendAirfoil2={blendAirfoil2()}
					blendCandidates={blendCandidates()}
					blendPickerIndex={blendPickerIndex()}
					onBlendPickerChange={handleBlendPickerChangeAndBlend}
					displayMode={displayMode()}
					onDisplayModeChange={setDisplayMode}
					// Inverse design props
					inverseMode={inverseMode()}
					onInverseModeChange={setInverseMode}
					inverseAlpha={inverseAlpha()}
					onInverseAlphaChange={setInverseAlpha}
					inverseRe={inverseRe()}
					onInverseReChange={setInverseRe}
					inverseCpScale={inverseCpScale()}
					onInverseCpScaleChange={setInverseCpScale}
					inverseRunning={inverseRunning()}
					onRunInverseDesign={handleRunInverseDesign}
					inverseResult={inverseResult()}
					// Compare mode props
					compareAirfoil1={compareAirfoil1()}
					compareAirfoil2={compareAirfoil2()}
					compareCandidates={compareCandidates()}
					comparePickerIndex={comparePickerIndex()}
					comparePickerIndexA={comparePickerIndexA()}
					compareFocus={compareFocus()}
					compareLockedA={compareLockedA()}
					compareLockedB={compareLockedB()}
					onComparePickerChange={handleComparePickerChange}
					onComparePickerChangeA={handleComparePickerChangeA}
					onCompareSetFocus={handleCompareSetFocus}
					onCompareLockToggle={handleCompareLockToggle}
					onCompareRunAnalysis={handleCompareRunAnalysis}
				/>
			),
		main: (
			<DesignPreviewPanel
				originalAirfoil={originalAirfoil()}
				modifiedAirfoil={modifiedAirfoil()}
				originalProps={originalProps()}
				modifiedProps={modifiedProps()}
				mode={mode()}
				nacaPreview={nacaPreview()}
				displayMode={displayMode()}
				compareAirfoil1={compareAirfoil1()}
				compareAirfoil2={compareAirfoil2()}
				inverseResult={inverseResult()}
			/>
		),
		results: (
			<DesignActionsPanel
				originalAirfoil={originalAirfoil()}
				modifiedAirfoil={modifiedAirfoil() || nacaPreview()}
				pendingChanges={pendingChanges()}
				mode={mode()}
				editing={editing()}
				onSave={handleSave}
				onAnalyze={handleAnalyze}
				designAnalysis={designAnalysis()}
				onDiscard={handleDiscard}
				// Compare mode props
				compareAirfoilA={compareAirfoilFullA() || compareAirfoil1()}
				compareAirfoilB={compareAirfoilFullB() || compareAirfoil2()}
				compareLockedA={compareLockedA()}
				compareLockedB={compareLockedB()}
				compareResultA={compareResultA()}
				compareResultB={compareResultB()}
				compareAnalyzing={compareAnalyzing()}
			/>
		),
	};
}
