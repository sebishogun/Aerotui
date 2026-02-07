/**
 * Inverse Design Mode Component
 *
 * Provides enhanced inverse design UI with:
 * - Target Cp input (file loading or manual specification)
 * - Current vs target Cp visualization
 * - MDES/QDES mode toggle with detailed controls
 * - Iterative refinement with RMS display
 * - Convergence tracking and history
 */

import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { createSignal, createMemo, Show, For } from "solid-js";
import type {
	Airfoil,
	CpDistribution,
	TargetCpDistribution,
	InverseDesignResult,
	InverseSegment,
} from "../../core/types";
import {
	XfoilWrapper,
	cpToTargetCp,
	scaleCpDistribution,
	shiftCpDistribution,
	designWithMdes,
	designWithQdes,
} from "../../analysis";
import { state } from "../stores/appStore";

// =============================================================================
// Types
// =============================================================================

export type InverseMode = "mdes" | "qdes";

interface ConvergencePoint {
	iteration: number;
	rmsError: number;
	timestamp: number;
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Format RMS error with appropriate color
 */
function getRmsColor(rms: number): string {
	if (rms < 0.001) return "#00ff88";
	if (rms < 0.005) return "#88ff00";
	if (rms < 0.01) return "#ffff00";
	if (rms < 0.05) return "#ffaa00";
	return "#ff4444";
}

/**
 * Generate convergence history sparkline
 */
function renderConvergenceHistory(history: ConvergencePoint[]): string {
	if (history.length < 2) return "";

	const maxRms = Math.max(...history.map((h) => h.rmsError));
	const minRms = Math.min(...history.map((h) => h.rmsError));
	const range = maxRms - minRms || 1;

	const chars = history.slice(-20).map((h) => {
		const normalized = 1 - (h.rmsError - minRms) / range;
		if (normalized < 0.125) return "▁";
		if (normalized < 0.25) return "▂";
		if (normalized < 0.375) return "▃";
		if (normalized < 0.5) return "▄";
		if (normalized < 0.625) return "▅";
		if (normalized < 0.75) return "▆";
		if (normalized < 0.875) return "▇";
		return "█";
	});

	return chars.join("");
}

/**
 * Generate ASCII Cp comparison chart
 */
function renderCpComparison(
	current: CpDistribution | null,
	target: TargetCpDistribution | null,
	width: number,
	height: number
): string[] {
	if (!current || !target) return [];

	const lines: string[] = [];
	const cpMin = -2;
	const cpMax = 1;
	const cpRange = cpMax - cpMin;

	const grid: string[][] = [];
	for (let y = 0; y < height; y++) {
		grid[y] = Array(width).fill(" ");
	}

	const cpToY = (cp: number) => {
		const normalized = (cp - cpMin) / cpRange;
		return Math.round((1 - normalized) * (height - 1));
	};

	const xToCol = (x: number) => Math.round(x * (width - 1));

	// Plot target Cp
	for (let i = 0; i < target.xUpper.length; i++) {
		const col = xToCol(target.xUpper[i]);
		const row = cpToY(target.cpUpper[i]);
		if (row >= 0 && row < height && col >= 0 && col < width) {
			grid[row][col] = "─";
		}
	}

	// Plot current Cp
	for (let i = 0; i < current.x.length; i++) {
		if (current.cpUpper && i < current.cpUpper.length) {
			const col = xToCol(current.x[i]);
			const row = cpToY(current.cpUpper[i]);
			if (row >= 0 && row < height && col >= 0 && col < width) {
				grid[row][col] = grid[row][col] === "─" ? "◆" : "●";
			}
		}
	}

	lines.push("Cp  " + cpMax.toFixed(0));
	for (let y = 0; y < height; y++) {
		const cp = cpMax - (y / (height - 1)) * cpRange;
		if (y === 0 || y === height - 1 || y === Math.floor(height / 2)) {
			lines.push(cp.toFixed(1).padStart(4) + " │" + grid[y].join(""));
		} else {
			lines.push("     │" + grid[y].join(""));
		}
	}
	lines.push("     └" + "─".repeat(width) + " x/c");
	lines.push("     ─ target  ● current");

	return lines;
}

// =============================================================================
// Sub-Components
// =============================================================================

function ModeSelector(props: { mode: InverseMode; onChange: (m: InverseMode) => void }) {
	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Design Mode
			</text>
			<box flexDirection="row" gap={2}>
				<box
					border
					borderColor={props.mode === "mdes" ? "#00ff88" : "#444444"}
					paddingLeft={1}
					paddingRight={1}
				>
					<text fg={props.mode === "mdes" ? "#00ff88" : "#666666"}>MDES</text>
				</box>
				<box
					border
					borderColor={props.mode === "qdes" ? "#00ff88" : "#444444"}
					paddingLeft={1}
					paddingRight={1}
				>
					<text fg={props.mode === "qdes" ? "#00ff88" : "#666666"}>QDES</text>
				</box>
			</box>
			<text fg="#555555">
				{props.mode === "mdes" ? "Full-inverse (modify entire airfoil)" : "Mixed-inverse (modify segments only)"}
			</text>
		</box>
	);
}

function ParameterControls(props: {
	alpha: number;
	Re: number;
	cpScale: number;
	cpShift: number;
}) {
	const formatRe = (re: number) => {
		if (re >= 1e6) return (re / 1e6).toFixed(1) + "M";
		if (re >= 1e3) return (re / 1e3).toFixed(0) + "k";
		return re.toString();
	};

	const scaleBar = () => {
		const filled = Math.round((props.cpScale - 0.5) * 10);
		return "█".repeat(filled) + "░".repeat(10 - filled);
	};

	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Parameters
			</text>
			<box flexDirection="row">
				<text fg="#666666" width={12}>Design α:</text>
				<text fg="#ffffff">{props.alpha.toFixed(1)}°</text>
			</box>
			<box flexDirection="row">
				<text fg="#666666" width={12}>Reynolds:</text>
				<text fg="#ffffff">{formatRe(props.Re)}</text>
			</box>
			<box flexDirection="row">
				<text fg="#666666" width={12}>Cp scale:</text>
				<text fg="#ffffff">{props.cpScale.toFixed(2)}x</text>
				<text fg="#00ff88"> [{scaleBar()}]</text>
			</box>
			<box flexDirection="row">
				<text fg="#666666" width={12}>Cp shift:</text>
				<text fg="#ffffff">{props.cpShift.toFixed(2)}</text>
			</box>
		</box>
	);
}

function ConvergenceStatus(props: {
	result: InverseDesignResult | null;
	isRunning: boolean;
	history: ConvergencePoint[];
}) {
	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Convergence
			</text>

			<Show when={props.isRunning}>
				<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
					◉ Running XFOIL...
				</text>
			</Show>

			<Show when={!props.isRunning && props.result}>
				<box flexDirection="row">
					<text fg="#666666">Status: </text>
					<text
						fg={props.result?.converged ? "#00ff88" : "#ff6666"}
						attributes={TextAttributes.BOLD}
					>
						{props.result?.converged ? "✓ Converged" : "✗ Failed"}
					</text>
				</box>
				<box flexDirection="row">
					<text fg="#666666">RMS Error: </text>
					<text fg={getRmsColor(props.result?.rmsError ?? 1)}>
						{props.result?.rmsError.toExponential(3)}
					</text>
				</box>
				<box flexDirection="row">
					<text fg="#666666">Iterations: </text>
					<text fg="#ffffff">{props.result?.iterations}</text>
				</box>
			</Show>

			<Show when={props.history.length > 1}>
				<box flexDirection="row" marginTop={1}>
					<text fg="#666666">History: </text>
					<text fg="#00aaff">{renderConvergenceHistory(props.history)}</text>
				</box>
			</Show>
		</box>
	);
}

function SegmentEditor(props: { segments: InverseSegment[] }) {
	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				QDES Segments
			</text>
			<text fg="#555555">Segments to modify</text>

			<For each={props.segments}>
				{(seg) => (
					<box flexDirection="row">
						<text fg={seg.isUpper ? "#00ff88" : "#00aaff"}>
							{seg.isUpper ? "▲" : "▼"}
						</text>
						<text fg="#ffffff">
							{" "}x/c: {seg.xStart.toFixed(2)} - {seg.xEnd.toFixed(2)}
						</text>
					</box>
				)}
			</For>

			<Show when={props.segments.length === 0}>
				<text fg="#666666">No segments defined</text>
			</Show>
		</box>
	);
}

// =============================================================================
// Main Component
// =============================================================================

export interface InverseDesignModeProps {
	airfoil: Airfoil | null;
	onDesignComplete?: (result: InverseDesignResult) => void;
}

export function InverseDesignMode(props: InverseDesignModeProps) {
	const [mode, setMode] = createSignal<InverseMode>("qdes");
	const [alpha, setAlpha] = createSignal(5);
	const [Re, setRe] = createSignal(1e6);
	const [cpScale, setCpScale] = createSignal(1.0);
	const [cpShift, setCpShift] = createSignal(0);
	const [targetCp, setTargetCp] = createSignal<TargetCpDistribution | null>(null);
	const [baseCp, setBaseCp] = createSignal<CpDistribution | null>(null);
	const [result, setResult] = createSignal<InverseDesignResult | null>(null);
	const [isRunning, setIsRunning] = createSignal(false);
	const [history, setHistory] = createSignal<ConvergencePoint[]>([]);
	const [segments, setSegments] = createSignal<InverseSegment[]>([
		{ xStart: 0.05, xEnd: 0.95, isUpper: true },
	]);
	const [statusMessage, setStatusMessage] = createSignal("");

	const fetchBaseCp = async () => {
		const airfoil = props.airfoil;
		if (!airfoil) return;

		try {
			const xfoil = new XfoilWrapper();
			const analysis = await xfoil.analyze(airfoil, { alpha: alpha(), Re: Re() });
			if (analysis.cpDistribution) {
				setBaseCp(analysis.cpDistribution);
				setTargetCp(cpToTargetCp(analysis.cpDistribution));
				setStatusMessage("Baseline Cp fetched");
			}
		} catch (e) {
			setStatusMessage("Error fetching Cp: " + e);
		}
	};

	const runDesign = async () => {
		const airfoil = props.airfoil;
		if (!airfoil || !targetCp()) {
			setStatusMessage("No airfoil or target Cp");
			return;
		}

		setIsRunning(true);
		setResult(null);
		setStatusMessage("Running " + mode().toUpperCase() + "...");

		try {
			let modifiedTarget = targetCp()!;
			if (cpScale() !== 1.0) {
				modifiedTarget = scaleCpDistribution(modifiedTarget, cpScale());
			}
			if (cpShift() !== 0) {
				modifiedTarget = shiftCpDistribution(modifiedTarget, cpShift());
			}

			const designResult =
				mode() === "mdes"
					? await designWithMdes(airfoil, modifiedTarget, Re())
					: await designWithQdes(airfoil, modifiedTarget, Re(), {
							segments: segments(),
					  });

			setResult(designResult);

			setHistory((prev) => [
				...prev,
				{
					iteration: prev.length + 1,
					rmsError: designResult.rmsError,
					timestamp: Date.now(),
				},
			]);

			if (designResult.converged) {
				setStatusMessage(mode().toUpperCase() + " converged! RMS: " + designResult.rmsError.toExponential(2));
				props.onDesignComplete?.(designResult);
			} else {
				setStatusMessage(mode().toUpperCase() + " did not converge");
			}
		} catch (e) {
			setStatusMessage("Error: " + e);
		} finally {
			setIsRunning(false);
		}
	};

	useKeyboard((key) => {
		if (state.commandModeOpen || state.settingsOpen || state.helpOpen || state.exportOpen) return;
		if (state.activeTab !== "design") return;

		switch (key.name) {
			case "m":
			case "tab":
				setMode((m) => (m === "mdes" ? "qdes" : "mdes"));
				break;
			case "j":
			case "down":
				setAlpha((a) => Math.max(-5, a - 0.5));
				break;
			case "k":
			case "up":
				setAlpha((a) => Math.min(15, a + 0.5));
				break;
			case "h":
			case "left":
				if (key.shift) {
					setCpShift((s) => s - 0.02);
				} else {
					setCpScale((s) => Math.max(0.5, s - 0.02));
				}
				break;
			case "l":
			case "right":
				if (key.shift) {
					setCpShift((s) => s + 0.02);
				} else {
					setCpScale((s) => Math.min(1.5, s + 0.02));
				}
				break;
			case "f":
				fetchBaseCp();
				break;
			case "return":
				if (!isRunning()) {
					runDesign();
				}
				break;
		}
	});

	const cpComparison = createMemo(() => {
		const achieved = result()?.achievedCp;
		const target = targetCp();
		return renderCpComparison(achieved || baseCp(), target, 30, 12);
	});

	return (
		<box flexDirection="column" padding={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				XFOIL Inverse Design
			</text>
			<box height={1} />

			<Show
				when={props.airfoil}
				fallback={
					<text fg="#666666">Select an airfoil to start inverse design</text>
				}
			>
				<ModeSelector mode={mode()} onChange={setMode} />
				<box height={1} />

				<ParameterControls
					alpha={alpha()}
					Re={Re()}
					cpScale={cpScale()}
					cpShift={cpShift()}
				/>
				<box height={1} />

				<Show when={mode() === "qdes"}>
					<SegmentEditor segments={segments()} />
					<box height={1} />
				</Show>

				<Show when={cpComparison().length > 0}>
					<box flexDirection="column" border borderColor="#333333" padding={1}>
						<For each={cpComparison()}>
							{(line) => <text fg="#888888">{line}</text>}
						</For>
					</box>
					<box height={1} />
				</Show>

				<ConvergenceStatus result={result()} isRunning={isRunning()} history={history()} />

				<Show when={statusMessage()}>
					<text fg="#ffff88">{statusMessage()}</text>
				</Show>

				<box flexGrow={1} />
				<box borderColor="#333333" border={["top"]} paddingTop={1}>
					<text fg="#555555">[m] toggle MDES/QDES | [f] fetch Cp</text>
					<text fg="#555555">[jk] alpha | [hl] Cp scale | [Shift+hl] shift</text>
					<text fg="#00ff88">[Enter] run design</text>
				</box>
			</Show>
		</box>
	);
}

export default InverseDesignMode;
