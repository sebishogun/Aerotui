/**
 * Interactive 3D Prandtl Lifting-Line & ISA Flight Loads Overlay (`:wing` / `:llt`)
 *
 * Couples the currently selected 2D airfoil (or NACA 2412 fallback) onto a 3D
 * finite trapezoidal or elliptic wing with live taper, washout/twist, airspeed,
 * and ISO 2533 altitude controls. Displays CL, CDp+CDi, L/D, Oswald efficiency e,
 * root bending moment M_root, root-vs-tip stall diagnosis, ASCII spanwise c_l(η)
 * distribution, and optional 3D wing polar summary.
 */

import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
	analyzeWingLLT,
	type SpanwiseStation,
	type WingAnalysisReport,
	type WingPlanformType,
} from "../../analysis/lifting-line";
import { createAirfoil } from "../../core/airfoil";
import { getPalette } from "../../config/theme";
import { pushConceptualWingToVsp } from "../sizing-to-vsp";
import { closeWingLlt, setStatusMessage, state } from "../stores/appStore";

type WingFieldKey =
	| "planform"
	| "span"
	| "aspectRatio"
	| "taperRatio"
	| "twistDeg"
	| "alphaDeg"
	| "airspeedMs"
	| "altitudeM";

interface WingLltParams {
	planform: WingPlanformType;
	span: number;
	aspectRatio: number;
	taperRatio: number;
	twistDeg: number;
	alphaDeg: number;
	airspeedMs: number;
	altitudeM: number;
}

interface WingPreset {
	readonly label: string;
	readonly params: WingLltParams;
}

const PRESETS: readonly WingPreset[] = [
	{
		label: "RC Glider",
		params: {
			planform: "trapezoidal",
			span: 2.4,
			aspectRatio: 12.0,
			taperRatio: 0.5,
			twistDeg: -2.0,
			alphaDeg: 4.0,
			airspeedMs: 14,
			altitudeM: 100,
		},
	},
	{
		label: "UAV",
		params: {
			planform: "trapezoidal",
			span: 3.5,
			aspectRatio: 10.0,
			taperRatio: 0.5,
			twistDeg: -2.0,
			alphaDeg: 4.0,
			airspeedMs: 22,
			altitudeM: 500,
		},
	},
	{
		label: "GA Trainer",
		params: {
			planform: "trapezoidal",
			span: 10.5,
			aspectRatio: 7.5,
			taperRatio: 0.6,
			twistDeg: -3.0,
			alphaDeg: 4.0,
			airspeedMs: 55,
			altitudeM: 1500,
		},
	},
	{
		label: "Elliptic Ref",
		params: {
			planform: "elliptic",
			span: 10.0,
			aspectRatio: 8.0,
			taperRatio: 0.5,
			twistDeg: 0.0,
			alphaDeg: 4.0,
			airspeedMs: 45,
			altitudeM: 0,
		},
	},
];

const FIELDS: ReadonlyArray<{
	key: WingFieldKey;
	label: string;
	min?: number;
	max?: number;
	step?: number;
	unit: string;
}> = [
	{ key: "planform", label: "Planform", unit: "" },
	{ key: "span", label: "Span (b)", min: 0.5, max: 40.0, step: 0.5, unit: "m" },
	{ key: "aspectRatio", label: "Aspect Ratio", min: 3.0, max: 25.0, step: 0.5, unit: "" },
	{ key: "taperRatio", label: "Taper (λ)", min: 0.2, max: 1.0, step: 0.05, unit: "" },
	{ key: "twistDeg", label: "Washout/Twist", min: -10.0, max: 6.0, step: 0.5, unit: "°" },
	{ key: "alphaDeg", label: "Root α", min: -4.0, max: 16.0, step: 0.5, unit: "°" },
	{ key: "airspeedMs", label: "Airspeed (V)", min: 5, max: 150, step: 5, unit: "m/s" },
	{ key: "altitudeM", label: "ISA Altitude", min: 0, max: 15000, step: 500, unit: "m" },
];

function formatWingField(key: WingFieldKey, p: WingLltParams): string {
	switch (key) {
		case "planform":
			return p.planform;
		case "span":
			return `${p.span.toFixed(1)} m`;
		case "aspectRatio":
			return p.aspectRatio.toFixed(1);
		case "taperRatio":
			return p.planform === "elliptic" ? "n/a" : p.taperRatio.toFixed(2);
		case "twistDeg":
			return `${p.twistDeg >= 0 ? "+" : ""}${p.twistDeg.toFixed(1)}°`;
		case "alphaDeg":
			return `${p.alphaDeg.toFixed(1)}°`;
		case "airspeedMs":
			return `${p.airspeedMs.toFixed(0)} m/s`;
		case "altitudeM":
			return `${p.altitudeM.toFixed(0)} m`;
	}
}

function stallColor(pattern: string, hasLocalStall: boolean): string {
	if (hasLocalStall) return "#ff4444";
	if (pattern.startsWith("root-first")) return "#22dd77";
	if (pattern.startsWith("mid-span")) return "#ffbb33";
	return "#ff6655";
}

function buildCompactSpanwiseRows(
	stations: readonly SpanwiseStation[],
	sectionClMax: number,
): string[] {
	const barWidth = 22;
	const maxRef = Math.max(sectionClMax, ...stations.map((s) => Math.abs(s.cl)), 0.2);
	const stallCol = Math.min(barWidth - 1, Math.max(0, Math.round((sectionClMax / maxRef) * (barWidth - 1))));
	const rows: string[] = [
		" η     c(m)   cl    %   Spanwise c_l (█ actual · │ clmax)",
		"──────────────────────────────────────────────────────────",
	];
	// Pick 9 evenly spaced stations from root (0) to tip (length - 1).
	const targetRows = 9;
	const n = stations.length;
	for (let r = 0; r < targetRows; r++) {
		const idx = n <= targetRows ? r : Math.min(n - 1, Math.round((r * (n - 1)) / (targetRows - 1)));
		if (idx >= n) break;
		const s = stations[idx];
		const filled = Math.max(0, Math.min(barWidth, Math.round((Math.max(0, s.cl) / maxRef) * barWidth)));
		let bar = "";
		for (let col = 0; col < barWidth; col++) {
			if (col === stallCol) bar += col < filled ? "▓" : "│";
			else bar += col < filled ? "█" : " ";
		}
		rows.push(
			`${s.eta.toFixed(2).padStart(4)}  ${s.chord.toFixed(2).padStart(5)}  ${s.cl.toFixed(2).padStart(5)} ${(s.stallUtilization * 100).toFixed(0).padStart(3)}%  ${bar}`,
		);
	}
	return rows;
}

export interface WingLltOverlayProps {
	/** Optional engine override (useful for instant deterministic tests). */
	readonly engine?: "auto" | "neuralfoil" | "xfoil" | "analytical";
}

export function WingLltOverlay(props: WingLltOverlayProps) {
	const [params, setParams] = createSignal<WingLltParams>({ ...PRESETS[2].params });
	const [fieldIdx, setFieldIdx] = createSignal(0);
	const [includePolar, setIncludePolar] = createSignal(false);
	const [running, setRunning] = createSignal(false);
	const [errorMsg, setErrorMsg] = createSignal<string | null>(null);
	const [report, setReport] = createSignal<WingAnalysisReport | null>(null);

	let activeController: AbortController | null = null;
	let runEpoch = 0;

	const cancelActive = () => {
		if (activeController) {
			activeController.abort();
			activeController = null;
		}
	};

	onCleanup(cancelActive);

	const solve = async (p: WingLltParams, withPolar: boolean): Promise<void> => {
		cancelActive();
		const myEpoch = ++runEpoch;
		const controller = new AbortController();
		activeController = controller;

		setRunning(true);
		setErrorMsg(null);
		try {
			const airfoil = state.selectedAirfoil ?? createAirfoil("NACA 2412");
			const engineSetting = props.engine ?? state.analysisSettings.engine;
			const engine =
				engineSetting === "neuralfoil" ||
				engineSetting === "xfoil" ||
				engineSetting === "analytical"
					? engineSetting
					: "auto";
			const res = await analyzeWingLLT({
				geometry: {
					span: p.span,
					aspectRatio: p.aspectRatio,
					taperRatio: p.taperRatio,
					twistDeg: p.twistDeg,
					planform: p.planform,
				},
				airfoil,
				alphaDeg: p.alphaDeg,
				airspeedMs: p.airspeedMs,
				altitudeM: p.altitudeM,
				engine,
				sweep: withPolar ? { start: -4, end: 14, step: 2 } : undefined,
				signal: controller.signal,
			});
			if (myEpoch !== runEpoch) return;
			setReport(res);
		} catch (err) {
			if (myEpoch !== runEpoch) return;
			if (!controller.signal.aborted) {
				setErrorMsg(err instanceof Error ? err.message : String(err));
			}
		} finally {
			if (myEpoch === runEpoch) {
				activeController = null;
				setRunning(false);
			}
		}
	};

	// Auto-solve whenever overlay opens or parameters/selectedAirfoil change.
	createEffect(() => {
		if (!state.wingLltOpen) return;
		const p = params();
		const withPolar = includePolar();
		// Track selectedAirfoil reactively so changing airfoil updates the 3D wing.
		void state.selectedAirfoil?.id;
		void solve(p, withPolar);
	});

	const adjust = (dir: -1 | 1): void => {
		const f = FIELDS[fieldIdx()];
		setParams((cur) => {
			if (f.key === "planform") {
				return {
					...cur,
					planform: cur.planform === "trapezoidal" ? "elliptic" : "trapezoidal",
				};
			}
			const step = f.step ?? 1;
			const raw = (cur[f.key] as number) + dir * step;
			const clamped = Math.max(f.min ?? raw, Math.min(f.max ?? raw, raw));
			const rounded = Math.round(clamped * 100) / 100;
			return { ...cur, [f.key]: rounded };
		});
	};

	useKeyboard((key) => {
		if (!state.wingLltOpen) return;
		switch (key.name) {
			case "escape":
				cancelActive();
				closeWingLlt();
				return;
			case "j":
			case "down":
				setFieldIdx((i) => (i + 1) % FIELDS.length);
				return;
			case "k":
			case "up":
				setFieldIdx((i) => (i - 1 + FIELDS.length) % FIELDS.length);
				return;
			case "h":
			case "left":
				adjust(-1);
				return;
			case "l":
			case "right":
				adjust(1);
				return;
			case "p":
				setIncludePolar((v) => !v);
				return;
			case "r":
				void solve(params(), includePolar());
				return;
			case "v": {
				const p = params();
				const af = state.selectedAirfoil ?? createAirfoil("NACA 2412");
				cancelActive();
				closeWingLlt();
				void pushConceptualWingToVsp({
					name: `${af.name} Wing`,
					span: p.span,
					aspectRatio: p.aspectRatio,
					taperRatio: p.planform === "elliptic" ? 0.45 : p.taperRatio,
					twistDeg: p.twistDeg,
					airfoil: af,
					sourceLabel: "3D Wing LLT",
				});
				return;
			}
		}
		if (key.sequence && /^[1-4]$/.test(key.sequence)) {
			const preset = PRESETS[Number(key.sequence) - 1];
			if (preset) {
				setParams({ ...preset.params });
				setStatusMessage(`3D Wing LLT preset: ${preset.label}`);
			}
		}
	});

	if (!state.wingLltOpen) return null;

	return (
		<box
			position="absolute"
			top={1}
			left={2}
			right={2}
			bottom={1}
			border
			borderColor={getPalette().borderFocused}
			backgroundColor={getPalette().bg ?? getPalette().surface}
			flexDirection="column"
			padding={1}
			zIndex={1000}
			title=" 3D Wing Prandtl Lifting-Line & ISA Loads — :wing "
		>
			<text fg={getPalette().muted}>
				j/k field · h/l adjust · p toggle 3D polar · 1-4 presets · v push → OpenVSP · r refresh · Esc close
			</text>
			<box height={1} />

			<box flexDirection="row" flexGrow={1}>
				{/* Left: Wing Planform & ISA Controls */}
				<box
					flexDirection="column"
					width={36}
					border
					borderColor="#00d0ff"
					padding={1}
					title=" Planform & Flight "
				>
					<text fg="#00ff88">
						{`Airfoil: ${(state.selectedAirfoil?.name ?? "NACA 2412 (default)").slice(0, 24)}`}
					</text>
					<box height={1} />
					<For each={FIELDS}>
						{(f, i) => {
							const sel = () => i() === fieldIdx();
							const dim = () => f.key === "taperRatio" && params().planform === "elliptic";
							return (
								<box flexDirection="row">
									<text
										fg={sel() ? "#0a0a1a" : dim() ? "#555555" : "#cccccc"}
										bg={sel() ? "#00d0ff" : undefined}
									>
										{` ${sel() ? "›" : " "} ${f.label.padEnd(14)} `}
									</text>
									<text fg={dim() ? "#555555" : "#ffffff"}>
										{formatWingField(f.key, params()).padStart(12)}
									</text>
								</box>
							);
						}}
					</For>
					<box height={1} />
					<text fg={includePolar() ? "#22dd77" : "#666666"}>
						{includePolar() ? "● 3D polar sweep ON (p)" : "○ 3D polar sweep OFF (p)"}
					</text>
					<box height={1} />
					<text fg="#888888">Presets:</text>
					<For each={PRESETS}>
						{(pr, idx) => <text fg="#666666">{`  ${idx() + 1}: ${pr.label}`}</text>}
					</For>
				</box>

				{/* Right: Live 3D Aero, ISA Loads & Spanwise Distribution */}
				<box
					flexDirection="column"
					flexGrow={1}
					marginLeft={1}
					border
					borderColor="#333333"
					padding={1}
					title=" 3D Aerodynamics & Spanwise Load "
				>
					<Show when={running() && !report()}>
						<text fg="#ffbb33">● Solving 3D lifting-line system...</text>
					</Show>
					<Show when={errorMsg()}>
						{(msg: () => string) => <text fg="#ff5555">{`✗ ${msg()}`}</text>}
					</Show>
					<Show when={report()}>
						{(rep: () => WingAnalysisReport) => {
							const g = () => rep().geometry;
							const s = () => rep().section;
							const p = () => rep().point;
							const isaLine = () => {
								const fl = rep().conditions.flight;
								return fl
									? `ISA h=${fl.atmosphere.altitudeM}m · T=${fl.atmosphere.temperatureC.toFixed(1)}°C · ρ=${fl.atmosphere.densityKgM3.toFixed(3)} · q=${fl.dynamicPressurePa.toFixed(0)}Pa · M=${rep().conditions.Mach.toFixed(2)}`
									: `Flow: Re=${rep().conditions.Re.toExponential(2)} · Mach=${rep().conditions.Mach.toFixed(3)}`;
							};
							const loadsLine = () => {
								const d = p().dimensional;
								return d
									? `Loads: L=${d.liftN.toFixed(0)}N · D=${d.dragN.toFixed(1)}N · M_r=${d.rootBendingMomentNm.toFixed(0)}N·m · P=${d.totalPowerW.toFixed(0)}W`
									: "Loads: set Airspeed > 0 for dimensional forces";
							};
							const polarLine = () => {
								const pol = rep().polar;
								return pol
									? `3D Polar: CL_α=${pol.clAlpha3DPerRad.toFixed(2)}/rad · α0=${pol.alphaZeroLiftDeg.toFixed(1)}° · CLmax=${pol.clMaxWing.toFixed(2)}@${pol.alphaStallDeg}° · (L/D)max=${pol.ldMax.toFixed(1)}`
									: "Press 'p' to compute 3D wing polar (CL_α, CLmax, (L/D)max)";
							};
							const asciiLines = () => buildCompactSpanwiseRows(p().stations, s().clMax);
							return (
								<box flexDirection="column">
									<text fg="#00d0ff">
										{`S=${g().wingArea}m² · c_r=${g().rootChord}m · MAC=${g().meanAerodynamicChord}m · Re=${rep().conditions.Re.toExponential(1)}`}
									</text>
									<text fg="#888888">{isaLine()}</text>
									<box height={1} />
									<text fg="#ffffff">
										{`CL=${p().CL.toFixed(4)} · CD=${p().CD.toFixed(5)} (p=${p().CDp.toFixed(4)} i=${p().CDi.toFixed(4)}) · L/D=${p().LD.toFixed(1)}`}
									</text>
									<text fg="#cccccc">
										{`Oswald e=${p().spanEfficiency?.toFixed(4) ?? "n/a"} (δ=${p().inducedDragFactor.toFixed(4)}) · CM_r=${p().rootBendingCoeff.toFixed(4)} · η_CP=${p().spanwiseCpEta?.toFixed(4) ?? "n/a"}`}
									</text>
									<text fg={stallColor(p().stallPattern, p().hasLocalStall)}>
										{`Stall: cl=${p().peakLocalCl.toFixed(2)} @ η=${p().criticalEta.toFixed(2)} (${(p().peakStallUtilization * 100).toFixed(0)}%) ${p().stallPattern}${p().hasLocalStall ? " [STALL]" : ""}`}
									</text>
									<text fg="#00ff88">{loadsLine()}</text>
									<box height={1} />
									<For each={asciiLines()}>
										{(line) => <text fg="#aaaaaa">{line}</text>}
									</For>
									<box height={1} />
									<text fg={rep().polar ? "#00d0ff" : "#555555"}>{polarLine()}</text>
								</box>
							);
						}}
					</Show>
				</box>
			</box>
		</box>
	);
}
