/**
 * Boundary Layer Analysis Panel
 *
 * Displays detailed boundary layer parameters from XFOIL analysis:
 * - Separation locations (upper/lower surfaces)
 * - Stagnation point location
 * - H parameter (shape factor) - indicates laminar/turbulent state
 * - Transition locations
 * - Skin friction coefficient (Cf)
 * - Boundary layer thicknesses (δ*, θ)
 */

import { TextAttributes } from "@opentui/core";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { useKeyboard } from "@opentui/solid";
import { For, Show, createMemo } from "solid-js";
import type { BoundaryLayerData, BoundaryLayerPoint } from "../../core/types";
import { predictTransition } from "../../analysis/transition";
import { state, setCurrentBLData } from "../stores/appStore";
import { themedScrollbarOptions } from "./ui";

// =============================================================================
// Helper Functions
// =============================================================================

function formatValue(value: number | undefined | null, decimals = 4): string {
	if (value === undefined || value === null) return "N/A";
	if (Number.isNaN(value)) return "NaN";
	if (!Number.isFinite(value)) return "Inf";
	return value.toFixed(decimals);
}

function formatScientific(value: number | undefined): string {
	if (value === undefined) return "N/A";
	if (Number.isNaN(value)) return "NaN";
	if (!Number.isFinite(value)) return "Inf";
	return value.toExponential(2);
}

/**
 * Get color based on shape factor H
 * H < 2.6: laminar (green)
 * 2.6 < H < 3.5: transitional (yellow)
 * H > 3.5: turbulent/separated (red)
 */
function getHColor(H: number): string {
	if (H < 2.0) return "#00ff88"; // Very healthy laminar
	if (H < 2.6) return "#88ff00"; // Laminar
	if (H < 3.5) return "#ffff00"; // Transitional
	if (H < 4.0) return "#ffaa00"; // Near separation
	return "#ff4444"; // Separated
}

/**
 * Get color based on skin friction coefficient
 * Cf > 0.003: healthy attached flow
 * Cf ~ 0: approaching separation
 * Cf < 0: reversed flow (separated)
 */
function getCfColor(Cf: number): string {
	if (Cf < 0) return "#ff4444"; // Reversed flow
	if (Cf < 0.0005) return "#ffaa00"; // Near separation
	if (Cf < 0.001) return "#ffff00"; // Marginal
	if (Cf < 0.003) return "#88ff00"; // Normal
	return "#00ff88"; // Healthy high Cf
}

/**
 * Find transition location (where H jumps from laminar to turbulent)
 * Approximated by finding where H crosses 2.6
 */
function findTransition(points: BoundaryLayerPoint[]): number | null {
	if (points.length < 2) return null;

	for (let i = 1; i < points.length; i++) {
		const prev = points[i - 1];
		const curr = points[i];
		// Transition when H crosses threshold around 2.6
		if (prev.H < 2.6 && curr.H >= 2.6) {
			// Interpolate
			const t = (2.6 - prev.H) / (curr.H - prev.H);
			return prev.x + t * (curr.x - prev.x);
		}
	}
	return null;
}

/**
 * Get min/max Cf from BL data
 */
function getCfRange(points: BoundaryLayerPoint[]): { min: number; max: number } {
	if (points.length === 0) return { min: 0, max: 0 };
	let min = Infinity;
	let max = -Infinity;
	for (const p of points) {
		if (p.Cf < min) min = p.Cf;
		if (p.Cf > max) max = p.Cf;
	}
	return { min, max };
}

/**
 * Get average BL properties at specified x/c
 */
function getBLAtLocation(
	points: BoundaryLayerPoint[],
	x: number
): BoundaryLayerPoint | null {
	if (points.length === 0) return null;

	for (let i = 1; i < points.length; i++) {
		const prev = points[i - 1];
		const curr = points[i];
		if ((prev.x <= x && curr.x >= x) || (prev.x >= x && curr.x <= x)) {
			const t = (x - prev.x) / (curr.x - prev.x);
			return {
				s: prev.s + t * (curr.s - prev.s),
				x: x,
				y: prev.y + t * (curr.y - prev.y),
				Ue: prev.Ue + t * (curr.Ue - prev.Ue),
				deltaStar: prev.deltaStar + t * (curr.deltaStar - prev.deltaStar),
				theta: prev.theta + t * (curr.theta - prev.theta),
				Cf: prev.Cf + t * (curr.Cf - prev.Cf),
				H: prev.H + t * (curr.H - prev.H),
			};
		}
	}
	return null;
}

// =============================================================================
// Visual Components
// =============================================================================

/**
 * Compact H meter visualization with color coding
 * [====|----]
 */
function HMeter(props: { H: number; label: string }) {
	const barWidth = 10;
	// Map H from 1.5-5.0 to 0-barWidth
	const fillRatio = () =>
		Number.isFinite(props.H)
			? Math.min(1, Math.max(0, (props.H - 1.5) / 3.5))
			: 0;
	const filled = () => Math.round(fillRatio() * barWidth);
	const empty = () => barWidth - filled();

	return (
		<box flexDirection="row">
			<text fg="#666666">{props.label} H=</text>
			<text fg={getHColor(props.H)}>{Number.isFinite(props.H) ? props.H.toFixed(2) : "N/A"}</text>
			<text fg="#444444"> [</text>
			<text fg={getHColor(props.H)}>{"=".repeat(filled())}</text>
			<text fg="#333333">{"-".repeat(empty())}</text>
			<text fg="#444444">]</text>
		</box>
	);
}

/**
 * Mini Cf sparkline for a surface
 */
function CfSparkline(props: { points: BoundaryLayerPoint[]; label: string }) {
	const sparkWidth = 20;

	const sparkline = createMemo(() => {
		const pts = props.points;
		if (pts.length === 0) return "";

		const chars = [];
		const { min, max } = getCfRange(pts);
		const range = max - min || 1;

		for (let i = 0; i < sparkWidth; i++) {
			const idx = Math.floor((i / sparkWidth) * pts.length);
			const p = pts[Math.min(idx, pts.length - 1)];
			const normalized = (p.Cf - min) / range;

			// Use block characters for sparkline
			if (normalized < 0.125) chars.push("▁");
			else if (normalized < 0.25) chars.push("▂");
			else if (normalized < 0.375) chars.push("▃");
			else if (normalized < 0.5) chars.push("▄");
			else if (normalized < 0.625) chars.push("▅");
			else if (normalized < 0.75) chars.push("▆");
			else if (normalized < 0.875) chars.push("▇");
			else chars.push("█");
		}
		return chars.join("");
	});

	return (
		<box flexDirection="row">
			<text fg="#666666">{props.label} Cf </text>
			<text fg="#00aaff">{sparkline()}</text>
		</box>
	);
}

/**
 * Transition info display
 */
function TransitionInfo(props: { blData: BoundaryLayerData }) {
	const upperTr = createMemo(() => findTransition(props.blData.upper));
	const lowerTr = createMemo(() => findTransition(props.blData.lower));

	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Transition
			</text>
			<box flexDirection="row">
				<text fg="#666666">Upper: </text>
				<text fg="#00ffff">
					{upperTr() !== null ? `x/c = ${(upperTr()! * 100).toFixed(1)}%` : "N/A"}
				</text>
			</box>
			<box flexDirection="row">
				<text fg="#666666">Lower: </text>
				<text fg="#00ffff">
					{lowerTr() !== null ? `x/c = ${(lowerTr()! * 100).toFixed(1)}%` : "N/A"}
				</text>
			</box>
		</box>
	);
}

/**
 * Amplification (e^N) envelope sparkline for one surface, with the transition
 * marker where ñ crosses Ncrit. Normalised so the top of the bar == Ncrit.
 */
function NSparkline(props: {
	points: BoundaryLayerPoint[];
	label: string;
	ncrit: number;
}) {
	const sparkWidth = 20;
	const blocks = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

	const sparkline = createMemo(() => {
		const pts = [...props.points].sort((a, b) => a.x - b.x);
		if (pts.length === 0) return "";
		const chars: string[] = [];
		for (let i = 0; i < sparkWidth; i++) {
			const idx = Math.floor((i / sparkWidth) * pts.length);
			const n = pts[Math.min(idx, pts.length - 1)].N ?? 0;
			const norm = Math.min(1, n / Math.max(props.ncrit, 1e-6));
			chars.push(blocks[Math.min(blocks.length - 1, Math.floor(norm * 8))]);
		}
		return chars.join("");
	});

	return (
		<box flexDirection="row">
			<text fg="#666666">{props.label} ñ </text>
			<text fg="#cc88ff">{sparkline()}</text>
		</box>
	);
}

/**
 * Amplification envelope (e^N) display — the real transition predictor XFOIL
 * plots: ñ grows from the leading edge; transition is where ñ reaches Ncrit.
 */
function NFactorDisplay(props: { blData: BoundaryLayerData; ncrit: number }) {
	const upper = createMemo(() => predictTransition(props.blData.upper, props.ncrit));
	const lower = createMemo(() => predictTransition(props.blData.lower, props.ncrit));

	const line = (label: string, t: { xTransition: number | null; nMax: number }) => (
		<box flexDirection="row">
			<text fg="#666666">{label} </text>
			<text fg="#00ffff">
				{t.xTransition !== null
					? `xtr ${(t.xTransition * 100).toFixed(1)}%`
					: "laminar"}
			</text>
			<text fg="#555555">{`  ñmax ${t.nMax.toFixed(1)}`}</text>
		</box>
	);

	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Amplification (e^N, Ncrit={props.ncrit})
			</text>
			{line("▲", upper())}
			<NSparkline points={props.blData.upper} label="▲" ncrit={props.ncrit} />
			{line("▼", lower())}
			<NSparkline points={props.blData.lower} label="▼" ncrit={props.ncrit} />
		</box>
	);
}

/**
 * Shape factor visualization at mid-chord
 */
function ShapeFactorDisplay(props: { blData: BoundaryLayerData }) {
	const midChordH = createMemo(() => {
		const upperPt = getBLAtLocation(props.blData.upper, 0.5);
		const lowerPt = getBLAtLocation(props.blData.lower, 0.5);
		return {
			upper: upperPt?.H ?? Number.NaN,
			lower: lowerPt?.H ?? Number.NaN,
		};
	});

	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Shape Factor (x/c=50%)
			</text>
			<HMeter H={midChordH().upper} label="▲" />
			<HMeter H={midChordH().lower} label="▼" />
		</box>
	);
}

/**
 * Cf sparkline display
 */
function SkinFrictionDisplay(props: { blData: BoundaryLayerData }) {
	return (
		<box flexDirection="column">
			<text fg="#888888" attributes={TextAttributes.BOLD}>
				Skin Friction
			</text>
			<CfSparkline points={props.blData.upper} label="▲" />
			<CfSparkline points={props.blData.lower} label="▼" />
		</box>
	);
}

// =============================================================================
// BL Summary Panel
// =============================================================================

function BLSummarySection(props: { blData: BoundaryLayerData }) {
	const sep = createMemo(() => props.blData.separation);

	return (
		<box flexDirection="column" paddingLeft={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Boundary Layer Summary
			</text>
			<box height={1} />

			<box flexDirection="row">
				<box width={20}>
					<text fg="#888888">Alpha:</text>
				</box>
				<text fg="#00ff88">{props.blData.alpha.toFixed(2)}°</text>
			</box>

			<box flexDirection="row">
				<box width={20}>
					<text fg="#888888">Reynolds:</text>
				</box>
				<text fg="#00ff88">{(props.blData.Re / 1e6).toFixed(2)}M</text>
			</box>

			<box flexDirection="row">
				<box width={20}>
					<text fg="#888888">Mach:</text>
				</box>
				<text fg="#00ff88">{props.blData.Mach.toFixed(3)}</text>
			</box>

			<box height={1} />
			<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
				Separation Status
			</text>

			<box flexDirection="row">
				<box width={20}>
					<text fg="#888888">Upper surface:</text>
				</box>
				<text fg={sep().upperSeparated ? "#ff4444" : "#00ff88"}>
					{sep().upperSeparated ? `SEPARATED at x/c=${formatValue(sep().upperSeparationX, 3)}` : "Attached"}
				</text>
			</box>

			<box flexDirection="row">
				<box width={20}>
					<text fg="#888888">Lower surface:</text>
				</box>
				<text fg={sep().lowerSeparated ? "#ff4444" : "#00ff88"}>
					{sep().lowerSeparated ? `SEPARATED at x/c=${formatValue(sep().lowerSeparationX, 3)}` : "Attached"}
				</text>
			</box>

			<Show when={sep().laminarBubble}>
				<box flexDirection="row">
					<box width={20}>
						<text fg="#888888">Laminar bubble:</text>
					</box>
					<text fg="#ffaa00">
						x/c={formatValue(sep().bubbleStart, 3)} to {formatValue(sep().bubbleEnd, 3)}
					</text>
				</box>
			</Show>

			<box flexDirection="row">
				<box width={20}>
					<text fg="#888888">TE separation:</text>
				</box>
				<text fg={sep().trailingEdgeSeparation ? "#ff4444" : "#00ff88"}>
					{sep().trailingEdgeSeparation ? "Yes" : "No"}
				</text>
			</box>
		</box>
	);
}

// =============================================================================
// BL Detail Table
// =============================================================================

interface BLTableProps {
	title: string;
	points: BoundaryLayerPoint[];
	color: string;
}

function BLDetailTable(props: BLTableProps) {
	// Show only a sample of points (start, middle, end)
	const samplePoints = createMemo(() => {
		const pts = props.points;
		if (pts.length <= 7) return pts;

		// Sample: first 2, middle 3, last 2
		const first = pts.slice(0, 2);
		const midIdx = Math.floor(pts.length / 2);
		const middle = pts.slice(midIdx - 1, midIdx + 2);
		const last = pts.slice(-2);

		return [...first, ...middle, ...last];
	});

	return (
		<box flexDirection="column" paddingLeft={1}>
			<text fg={props.color} attributes={TextAttributes.BOLD}>
				{props.title} ({props.points.length} points)
			</text>
			<box height={1} />

			{/* Header row */}
			<box flexDirection="row">
				<box width={8}>
					<text fg="#666666">x/c</text>
				</box>
				<box width={10}>
					<text fg="#666666">δ*</text>
				</box>
				<box width={10}>
					<text fg="#666666">θ</text>
				</box>
				<box width={8}>
					<text fg="#666666">H</text>
				</box>
				<box width={10}>
					<text fg="#666666">Cf</text>
				</box>
				<box width={8}>
					<text fg="#666666">Ue/V∞</text>
				</box>
			</box>

			<For each={samplePoints()}>
				{(point, idx) => {
					const isNegCf = point.Cf < 0;
					return (
						<box flexDirection="row">
							<box width={8}>
								<text fg="#aaaaaa">{formatValue(point.x, 3)}</text>
							</box>
							<box width={10}>
								<text fg="#aaaaaa">{formatScientific(point.deltaStar)}</text>
							</box>
							<box width={10}>
								<text fg="#aaaaaa">{formatScientific(point.theta)}</text>
							</box>
							<box width={8}>
								<text fg={point.H > 3.5 ? "#ff4444" : "#aaaaaa"}>
									{formatValue(point.H, 2)}
								</text>
							</box>
							<box width={10}>
								<text fg={isNegCf ? "#ff4444" : "#aaaaaa"}>
									{formatScientific(point.Cf)}
								</text>
							</box>
							<box width={8}>
								<text fg="#aaaaaa">{formatValue(point.Ue, 3)}</text>
							</box>
						</box>
					);
				}}
			</For>

			<box height={1} />
			<text fg="#555555">(H &gt; 3.5 = near separation, Cf &lt; 0 = separated)</text>
		</box>
	);
}

// =============================================================================
// Main BL Analysis Panel
// =============================================================================

export function BLAnalysisPanel() {
	const blData = createMemo(() => state.currentBLData);
	const airfoil = () => state.selectedAirfoil;
	const loading = () => state.loading;

	// Handle keyboard — the panel keeps only its LOCAL keys. Shift+B is owned
	// by the App global handler alone: a second owner here ran the fetch twice
	// per keypress, and the duplicate call hit the in-flight guard and flashed
	// a false "Analysis already in progress" status.
	useGuardedKeyboard("base", (key) => {

		// Only respond on airfoils tab
		if (state.activeTab !== "airfoils") return;

		// Escape to clear BL data (when focused on results)
		if (key.name === "escape" && state.focusedPanel === "results" && blData()) {
			setCurrentBLData(null);
		}
	});

	return (
		<box flexDirection="column" padding={1}>
			<text fg="#00aaff" attributes={TextAttributes.BOLD}>
				Boundary Layer Analysis
			</text>
			<box height={1} />

			<Show
				when={blData()}
				fallback={
					<box flexDirection="column">
						<Show
							when={airfoil()}
							fallback={<text fg="#555555">Select an airfoil first</text>}
						>
							<text fg="#666666">No BL data available.</text>
							<box height={1} />
							<text fg="#555555">[Shift+B] Analyze boundary layer</text>
							<text fg="#444444">Requires XFOIL engine</text>
						</Show>
					</box>
				}
			>
				<Show when={loading()}>
					<text fg="#ffff00">Analyzing...</text>
					<box height={1} />
				</Show>

				<scrollbox flexGrow={1} minHeight={0} scrollX={false} focusable={false} contentOptions={{ paddingRight: 1 }} verticalScrollbarOptions={themedScrollbarOptions()}>
					<box flexDirection="column">
						{/* Summary info */}
						<BLSummarySection blData={blData()!} />
						<box height={1} />

						{/* Transition locations (H-crossing heuristic) */}
						<TransitionInfo blData={blData()!} />
						<box height={1} />

						{/* Amplification envelope — e^N transition predictor */}
						<NFactorDisplay
							blData={blData()!}
							ncrit={state.analysisSettings.Ncrit}
						/>
						<box height={1} />

						{/* Shape factor visualization */}
						<ShapeFactorDisplay blData={blData()!} />
						<box height={1} />

						{/* Skin friction sparklines */}
						<SkinFrictionDisplay blData={blData()!} />
						<box height={1} />

						{/* Detail tables */}
						<BLDetailTable
							title="Upper Surface"
							points={blData()!.upper}
							color="#00ff88"
						/>
						<box height={2} />
						<BLDetailTable
							title="Lower Surface"
							points={blData()!.lower}
							color="#00aaff"
						/>
					</box>
				</scrollbox>

				{/* Actions hint */}
				<box borderColor="#333333" border={["top"]} paddingTop={1} marginTop={1}>
					<text fg="#555555">[Shift+B] refresh | [Esc] clear</text>
				</box>
			</Show>
		</box>
	);
}

// =============================================================================
// Compact BL Status (for status bar or small display)
// =============================================================================

export function BLStatusCompact() {
	const blData = createMemo(() => state.currentBLData);

	return (
		<Show when={blData()}>
			<box flexDirection="row" gap={2}>
				<text fg="#888888">BL α={blData()!.alpha.toFixed(1)}°</text>
				<text fg={blData()!.separation.upperSeparated ? "#ff4444" : "#00ff88"}>
					Upper: {blData()!.separation.upperSeparated ? "SEP" : "OK"}
				</text>
				<text fg={blData()!.separation.lowerSeparated ? "#ff4444" : "#00ff88"}>
					Lower: {blData()!.separation.lowerSeparated ? "SEP" : "OK"}
				</text>
			</box>
		</Show>
	);
}
