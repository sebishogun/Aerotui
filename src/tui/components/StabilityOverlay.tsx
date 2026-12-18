/**
 * Interactive Longitudinal Static Stability & Trim Overlay (`:stability` / `:trim`)
 *
 * Couples the active selected 2D airfoil (via 3D Prandtl Lifting-Line) onto a
 * complete wing + horizontal tail/canard + fuselage longitudinal model. Live
 * computes tail volume V_H, neutral point x_np, static margin, pitch stiffness
 * C_m,α, coupled 2×2 trim equilibrium (α_trim, δ_e, trim drag), and CG envelope.
 */

import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
	analyzeLongitudinalStability,
	type LongitudinalStabilityReport,
} from "../../analysis/stability";
import { createAirfoil } from "../../core/airfoil";
import { closeStability, setStatusMessage, state } from "../stores/appStore";

type StabilityFieldKey =
	| "cgMacPct"
	| "tailAreaRatioPct"
	| "tailArmMac"
	| "tailIncidenceDeg"
	| "elevatorRatioPct"
	| "fuselageCmAlpha"
	| "targetCl"
	| "wingAspectRatio";

interface StabilityOverlayParams {
	cgMacPct: number; // % MAC (e.g. 32)
	tailAreaRatioPct: number; // S_t / S in % (e.g. 18)
	tailArmMac: number; // l_t / MAC (positive aft, negative canard)
	tailIncidenceDeg: number; // i_t (deg)
	elevatorRatioPct: number; // c_e / c_t in %
	fuselageCmAlpha: number; // destabilizing fuselage Cm_α (/rad)
	targetCl: number; // cruise CL
	wingAspectRatio: number;
}

interface StabilityPreset {
	readonly label: string;
	readonly params: StabilityOverlayParams;
}

const PRESETS: readonly StabilityPreset[] = [
	{
		label: "GA Trainer",
		params: {
			cgMacPct: 30,
			tailAreaRatioPct: 20,
			tailArmMac: 3.0,
			tailIncidenceDeg: -2.0,
			elevatorRatioPct: 35,
			fuselageCmAlpha: 0.1,
			targetCl: 0.5,
			wingAspectRatio: 7.5,
		},
	},
	{
		label: "UAV Pusher",
		params: {
			cgMacPct: 34,
			tailAreaRatioPct: 16,
			tailArmMac: 3.4,
			tailIncidenceDeg: -1.5,
			elevatorRatioPct: 30,
			fuselageCmAlpha: 0.05,
			targetCl: 0.6,
			wingAspectRatio: 11.0,
		},
	},
	{
		label: "Sailplane",
		params: {
			cgMacPct: 35,
			tailAreaRatioPct: 12,
			tailArmMac: 4.5,
			tailIncidenceDeg: -1.0,
			elevatorRatioPct: 40,
			fuselageCmAlpha: 0.04,
			targetCl: 0.7,
			wingAspectRatio: 18.0,
		},
	},
	{
		label: "Canard",
		params: {
			cgMacPct: -15,
			tailAreaRatioPct: 18,
			tailArmMac: -2.6,
			tailIncidenceDeg: 2.5,
			elevatorRatioPct: 35,
			fuselageCmAlpha: 0.06,
			targetCl: 0.5,
			wingAspectRatio: 9.0,
		},
	},
];

const FIELDS: ReadonlyArray<{
	key: StabilityFieldKey;
	label: string;
	min: number;
	max: number;
	step: number;
}> = [
	{ key: "cgMacPct", label: "CG (% MAC)", min: -60, max: 80, step: 2 },
	{ key: "tailAreaRatioPct", label: "Tail S_t/S (%)", min: 5, max: 40, step: 1 },
	{ key: "tailArmMac", label: "Tail Arm l/c̄", min: -5.0, max: 6.0, step: 0.2 },
	{ key: "tailIncidenceDeg", label: "Tail Incid i_t", min: -8.0, max: 8.0, step: 0.5 },
	{ key: "elevatorRatioPct", label: "Elev c_e/c_t", min: 15, max: 100, step: 5 },
	{ key: "fuselageCmAlpha", label: "Fuselage Cm_α", min: 0.0, max: 0.4, step: 0.02 },
	{ key: "targetCl", label: "Cruise CL", min: 0.1, max: 1.4, step: 0.1 },
	{ key: "wingAspectRatio", label: "Wing AR", min: 4.0, max: 24.0, step: 0.5 },
];

function formatStabilityField(key: StabilityFieldKey, p: StabilityOverlayParams): string {
	switch (key) {
		case "cgMacPct":
			return `${p.cgMacPct.toFixed(0)}%`;
		case "tailAreaRatioPct":
			return `${p.tailAreaRatioPct.toFixed(0)}%`;
		case "tailArmMac":
			return `${p.tailArmMac >= 0 ? "+" : ""}${p.tailArmMac.toFixed(1)} c̄`;
		case "tailIncidenceDeg":
			return `${p.tailIncidenceDeg >= 0 ? "+" : ""}${p.tailIncidenceDeg.toFixed(1)}°`;
		case "elevatorRatioPct":
			return p.elevatorRatioPct >= 100 ? "100% (all)" : `${p.elevatorRatioPct.toFixed(0)}%`;
		case "fuselageCmAlpha":
			return `+${p.fuselageCmAlpha.toFixed(2)}`;
		case "targetCl":
			return p.targetCl.toFixed(2);
		case "wingAspectRatio":
			return p.wingAspectRatio.toFixed(1);
	}
}

function stabilityColor(sm: number): string {
	if (sm < 0) return "#ff4444";
	if (sm < 0.05) return "#ffbb33";
	if (sm <= 0.2) return "#22dd77";
	return "#00d0ff";
}

function buildCompactCgBar(report: LongitudinalStabilityReport): string {
	const st = report.stability;
	const barWidth = 28;
	const lo = Math.min(-0.4, st.forwardCgLimitMac - 0.05, st.cgPositionMac - 0.05);
	const hi = Math.max(0.65, st.neutralPointMac + 0.08, st.cgPositionMac + 0.05);
	const pos = (x: number) =>
		Math.max(0, Math.min(barWidth - 1, Math.round(((x - lo) / (hi - lo)) * (barWidth - 1))));
	const iFwd = pos(st.forwardCgLimitMac);
	const iAft = pos(st.aftCgLimitMac);
	const iNp = pos(st.neutralPointMac);
	const iCg = pos(st.cgPositionMac);
	const chars = new Array<string>(barWidth).fill("─");
	for (let i = Math.min(iFwd, iAft); i <= Math.max(iFwd, iAft); i++) chars[i] = "═";
	chars[iFwd] = "[";
	chars[iAft] = "]";
	chars[iNp] = "N";
	chars[iCg] = "●";
	return `CG [${chars.join("")}] ●CG [ ]safe N=NP`;
}

export interface StabilityOverlayProps {
	readonly engine?: "auto" | "neuralfoil" | "xfoil" | "analytical";
}

export function StabilityOverlay(props: StabilityOverlayProps) {
	const [params, setParams] = createSignal<StabilityOverlayParams>({ ...PRESETS[0].params });
	const [fieldIdx, setFieldIdx] = createSignal(0);
	const [running, setRunning] = createSignal(false);
	const [errorMsg, setErrorMsg] = createSignal<string | null>(null);
	const [report, setReport] = createSignal<LongitudinalStabilityReport | null>(null);

	let activeController: AbortController | null = null;
	let runEpoch = 0;

	const cancelActive = () => {
		if (activeController) {
			activeController.abort();
			activeController = null;
		}
	};

	onCleanup(cancelActive);

	const solve = async (p: StabilityOverlayParams): Promise<void> => {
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
			// Reference 10 m span wing scaled by aspect ratio -> compute S & MAC cleanly.
			const span = 10.0;
			const wingArea = (span * span) / p.wingAspectRatio;
			const mac = span / p.wingAspectRatio;
			const tailArea = wingArea * (p.tailAreaRatioPct / 100);
			const armM = (Math.abs(p.tailArmMac) < 0.2 ? 0.2 : p.tailArmMac) * mac;

			const res = await analyzeLongitudinalStability({
				wing: {
					llt: {
						span,
						aspectRatio: p.wingAspectRatio,
						taperRatio: 0.6,
						airfoil,
						engine,
					},
				},
				tail: {
					areaM2: tailArea,
					armM,
					incidenceDeg: p.tailIncidenceDeg,
					elevatorChordRatio: p.elevatorRatioPct / 100,
				},
				cgPositionMac: p.cgMacPct / 100,
				fuselageCmAlphaPerRad: p.fuselageCmAlpha,
				targetCl: p.targetCl,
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

	createEffect(() => {
		if (!state.stabilityOpen) return;
		const p = params();
		void state.selectedAirfoil?.id;
		void solve(p);
	});

	const adjust = (dir: -1 | 1): void => {
		const f = FIELDS[fieldIdx()];
		setParams((cur) => {
			let nextVal = cur[f.key] + dir * f.step;
			// Skip zero tail arm when crossing between conventional (+l_t) and canard (-l_t)
			if (f.key === "tailArmMac" && Math.abs(nextVal) < 0.15) {
				nextVal = dir > 0 ? 0.4 : -0.4;
			}
			const clamped = Math.max(f.min, Math.min(f.max, nextVal));
			return { ...cur, [f.key]: Math.round(clamped * 100) / 100 };
		});
	};

	useKeyboard((key) => {
		if (!state.stabilityOpen) return;
		switch (key.name) {
			case "escape":
				cancelActive();
				closeStability();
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
			case "r":
				void solve(params());
				return;
		}
		if (key.sequence && /^[1-4]$/.test(key.sequence)) {
			const preset = PRESETS[Number(key.sequence) - 1];
			if (preset) {
				setParams({ ...preset.params });
				setStatusMessage(`Stability preset: ${preset.label}`);
			}
		}
	});

	if (!state.stabilityOpen) return null;

	return (
		<box
			position="absolute"
			top={1}
			left={2}
			right={2}
			bottom={1}
			border
			borderColor="#00d0ff"
			backgroundColor="#0a0a1a"
			flexDirection="column"
			padding={1}
			zIndex={1000}
			title=" Longitudinal Static Stability & Trim — :stability "
		>
			<text fg="#888888">
				j/k field · h/l adjust · 1-4 config presets · r refresh · Esc close
			</text>
			<box height={1} />

			<box flexDirection="row" flexGrow={1}>
				{/* Left: Wing / Tail / CG Controls */}
				<box
					flexDirection="column"
					width={36}
					border
					borderColor="#00d0ff"
					padding={1}
					title=" Configuration & CG "
				>
					<text fg="#00ff88">
						{`Airfoil: ${(state.selectedAirfoil?.name ?? "NACA 2412 (default)").slice(0, 24)}`}
					</text>
					<box height={1} />
					<For each={FIELDS}>
						{(f, i) => {
							const sel = () => i() === fieldIdx();
							return (
								<box flexDirection="row">
									<text
										fg={sel() ? "#0a0a1a" : "#cccccc"}
										bg={sel() ? "#00d0ff" : undefined}
									>
										{` ${sel() ? "›" : " "} ${f.label.padEnd(14)} `}
									</text>
									<text fg="#ffffff">{formatStabilityField(f.key, params()).padStart(12)}</text>
								</box>
							);
						}}
					</For>
					<box height={1} />
					<text fg="#888888">Presets:</text>
					<For each={PRESETS}>
						{(pr, idx) => <text fg="#666666">{`  ${idx() + 1}: ${pr.label}`}</text>}
					</For>
				</box>

				{/* Right: Neutral Point, Static Margin, CG Envelope & Trim Table */}
				<box
					flexDirection="column"
					flexGrow={1}
					marginLeft={1}
					border
					borderColor="#333333"
					padding={1}
					title=" Stability Derivatives & Trim Curve "
				>
					<Show when={running() && !report()}>
						<text fg="#ffbb33">● Solving longitudinal trim...</text>
					</Show>
					<Show when={errorMsg()}>
						{(msg: () => string) => <text fg="#ff5555">{`✗ ${msg()}`}</text>}
					</Show>
					<Show when={report()}>
						{(rep: () => LongitudinalStabilityReport) => {
							const r = () => rep();
							const s = () => r().stability;
							const d = () => r().derivatives;
							const t = () => r().trim;
							return (
								<box flexDirection="column">
									<text fg="#00d0ff">
										{`${r().configuration} · V_H=${r().geometry.tailVolumeVH.toFixed(3)} · dε/dα=${d().downwashSlope.toFixed(3)} · τ_e=${d().elevatorTau.toFixed(2)}`}
									</text>
									<text fg={stabilityColor(s().staticMargin)}>
										{`x_np=${(s().neutralPointMac * 100).toFixed(1)}% · CG=${(s().cgPositionMac * 100).toFixed(1)}% · SM=${s().staticMarginPct.toFixed(1)}% (${s().classification})`}
									</text>
									<text fg={s().cgWithinEnvelope ? "#22dd77" : "#ff5555"}>
										{`CG Envelope: ${(s().forwardCgLimitMac * 100).toFixed(1)}% – ${(s().aftCgLimitMac * 100).toFixed(1)}% MAC (${s().cgWithinEnvelope ? "IN ENVELOPE" : "OUT OF ENVELOPE"})`}
									</text>
									<text fg="#cccccc">{buildCompactCgBar(r())}</text>
									<box height={1} />
									<text fg="#ffffff">
										{`Cm_α=${d().cmAlphaPerRad.toFixed(3)}/rad · Cm_δe=${d().cmDeltaEPerRad.toFixed(3)}/rad · CL_α=${d().totalClAlphaPerRad.toFixed(2)}/rad`}
									</text>
									<text fg={t().elevatorSaturated ? "#ff5555" : "#00ff88"}>
										{`Trim @ CL=${t().targetCl}: α=${t().alphaTrimDeg.toFixed(2)}° · δe=${t().elevatorDeg.toFixed(2)}° (${(t().elevatorUtilization * 100).toFixed(0)}%) · CLt=${t().tailCl.toFixed(2)} · CDtr=${t().trimDragCd.toFixed(5)}`}
									</text>
									<box height={1} />
									<text fg="#aaaaaa">{" CL   α_trim  δ_e(°)  Auth%  CL_w    CL_t    CD_trim"}</text>
									<text fg="#333333">{"────────────────────────────────────────────────────"}</text>
									<For each={r().trimCurve}>
										{(pt) => (
											<text fg={pt.elevatorSaturated ? "#ff5555" : "#aaaaaa"}>
												{`${pt.targetCl.toFixed(2)}  ${pt.alphaTrimDeg.toFixed(1).padStart(5)}°  ${pt.elevatorDeg.toFixed(1).padStart(6)}°  ${(pt.elevatorUtilization * 100).toFixed(0).padStart(4)}%  ${pt.wingCl.toFixed(3).padStart(6)}  ${pt.tailCl.toFixed(3).padStart(6)}  ${pt.trimDragCd.toFixed(5)}${pt.elevatorSaturated ? " SAT" : ""}`}
											</text>
										)}
									</For>
								</box>
							);
						}}
					</Show>
				</box>
			</box>
		</box>
	);
}
