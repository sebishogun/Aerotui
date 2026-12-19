/**
 * Interactive Mission Performance & Breguet Range/Endurance Overlay (`:mission` / `:breguet`)
 *
 * Couples the active selected airfoil (via 3D Prandtl Lifting-Line) or explicit
 * drag polar with ISO 2533 atmosphere and electric / propeller / jet propulsion
 * models. Live displays V_s, V_bg, V_be, V_br, Breguet range & endurance,
 * climb performance (V_x, V_y, RC_max), ISA service ceiling, and an ASCII
 * power-required vs. airspeed envelope curve.
 */

import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
	analyzeMissionPerformance,
	PROPULSION_TYPES,
	type FlightSpeedPoint,
	type MissionPerformanceReport,
	type PropulsionType,
} from "../../analysis/mission-performance";
import { createAirfoil } from "../../core/airfoil";
import { getPalette } from "../../config/theme";
import { pushConceptualWingToVsp } from "../sizing-to-vsp";
import { closeMission, setStatusMessage, state } from "../stores/appStore";

type MissionFieldKey =
	| "propulsionType"
	| "takeoffMassKg"
	| "energyOrFuelKg"
	| "spanM"
	| "aspectRatio"
	| "altitudeM"
	| "maxPowerOrThrust"
	| "deltaCd0";

interface MissionOverlayParams {
	propulsionType: PropulsionType;
	takeoffMassKg: number;
	energyOrFuelKg: number; // battery kg (electric) or fuel kg (prop/jet)
	spanM: number;
	aspectRatio: number;
	altitudeM: number;
	maxPowerOrThrust: number; // kW (electric/prop) or kN (jet)
	deltaCd0: number;
}

interface MissionPreset {
	readonly label: string;
	readonly params: MissionOverlayParams;
}

const PRESETS: readonly MissionPreset[] = [
	{
		label: "Electric UAV",
		params: {
			propulsionType: "electric",
			takeoffMassKg: 12,
			energyOrFuelKg: 3.5,
			spanM: 3.4,
			aspectRatio: 11,
			altitudeM: 500,
			maxPowerOrThrust: 1.2, // kW
			deltaCd0: 0.012,
		},
	},
	{
		label: "GA Piston",
		params: {
			propulsionType: "propeller",
			takeoffMassKg: 1150,
			energyOrFuelKg: 160,
			spanM: 11.0,
			aspectRatio: 7.5,
			altitudeM: 2500,
			maxPowerOrThrust: 135, // kW
			deltaCd0: 0.02,
		},
	},
	{
		label: "Solar / HALE",
		params: {
			propulsionType: "electric",
			takeoffMassKg: 45,
			energyOrFuelKg: 18,
			spanM: 16.0,
			aspectRatio: 22,
			altitudeM: 8000,
			maxPowerOrThrust: 2.5, // kW
			deltaCd0: 0.008,
		},
	},
	{
		label: "Light Jet",
		params: {
			propulsionType: "jet",
			takeoffMassKg: 4500,
			energyOrFuelKg: 1200,
			spanM: 14.5,
			aspectRatio: 9.0,
			altitudeM: 10000,
			maxPowerOrThrust: 16.0, // kN
			deltaCd0: 0.016,
		},
	},
];

const FIELDS: ReadonlyArray<{
	key: MissionFieldKey;
	label: string;
}> = [
	{ key: "propulsionType", label: "Propulsion" },
	{ key: "takeoffMassKg", label: "Takeoff Mass" },
	{ key: "energyOrFuelKg", label: "Battery / Fuel" },
	{ key: "spanM", label: "Wingspan (b)" },
	{ key: "aspectRatio", label: "Aspect Ratio" },
	{ key: "altitudeM", label: "ISA Altitude" },
	{ key: "maxPowerOrThrust", label: "Max P / Thrust" },
	{ key: "deltaCd0", label: "Parasite ΔCD0" },
];

function formatMissionField(key: MissionFieldKey, p: MissionOverlayParams): string {
	switch (key) {
		case "propulsionType":
			return p.propulsionType;
		case "takeoffMassKg":
			return `${p.takeoffMassKg.toFixed(0)} kg`;
		case "energyOrFuelKg":
			return `${p.energyOrFuelKg.toFixed(1)} kg`;
		case "spanM":
			return `${p.spanM.toFixed(1)} m`;
		case "aspectRatio":
			return p.aspectRatio.toFixed(1);
		case "altitudeM":
			return `${p.altitudeM.toFixed(0)} m`;
		case "maxPowerOrThrust":
			return p.propulsionType === "jet"
				? `${p.maxPowerOrThrust.toFixed(1)} kN`
				: `${p.maxPowerOrThrust.toFixed(1)} kW`;
		case "deltaCd0":
			return p.deltaCd0.toFixed(3);
	}
}

function buildCompactPowerRows(envelope: readonly FlightSpeedPoint[]): string[] {
	const barWidth = 20;
	const maxP = Math.max(...envelope.map((p) => Math.max(p.powerRequiredW, p.powerAvailableW ?? 0)), 1);
	const rows: string[] = [
		" V(m/s)  CL   L/D   P(kW)  RC    Power (█ req · │ avail)",
		"─────────────────────────────────────────────────────────",
	];
	const targetRows = 8;
	const n = envelope.length;
	for (let r = 0; r < targetRows; r++) {
		const idx = n <= targetRows ? r : Math.min(n - 1, Math.round((r * (n - 1)) / (targetRows - 1)));
		if (idx >= n) break;
		const p = envelope[idx];
		const req = Math.max(0, Math.min(barWidth, Math.round((p.powerRequiredW / maxP) * barWidth)));
		const avail =
			p.powerAvailableW !== null
				? Math.max(0, Math.min(barWidth - 1, Math.round((p.powerAvailableW / maxP) * (barWidth - 1))))
				: -1;
		let bar = "";
		for (let c = 0; c < barWidth; c++) {
			if (c === avail) bar += c < req ? "▓" : "│";
			else bar += c < req ? "█" : " ";
		}
		const rcStr = p.rateOfClimbMs !== null ? p.rateOfClimbMs.toFixed(1).padStart(5) : "  n/a";
		rows.push(
			`${p.airspeedMs.toFixed(1).padStart(6)} ${p.CL.toFixed(2).padStart(5)} ${p.LD.toFixed(1).padStart(5)} ${(p.powerRequiredW / 1000).toFixed(2).padStart(6)} ${rcStr}  ${bar}`,
		);
	}
	return rows;
}

export interface MissionOverlayProps {
	readonly engine?: "auto" | "neuralfoil" | "xfoil" | "analytical";
}

export function MissionOverlay(props: MissionOverlayProps) {
	const [params, setParams] = createSignal<MissionOverlayParams>({ ...PRESETS[0].params });
	const [fieldIdx, setFieldIdx] = createSignal(0);
	const [running, setRunning] = createSignal(false);
	const [errorMsg, setErrorMsg] = createSignal<string | null>(null);
	const [report, setReport] = createSignal<MissionPerformanceReport | null>(null);

	let activeController: AbortController | null = null;
	let runEpoch = 0;

	const cancelActive = () => {
		if (activeController) {
			activeController.abort();
			activeController = null;
		}
	};

	onCleanup(cancelActive);

	const solve = async (p: MissionOverlayParams): Promise<void> => {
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
			const res = await analyzeMissionPerformance({
				aircraft: {
					takeoffMassKg: p.takeoffMassKg,
					parasiteDragDeltaCd0: p.deltaCd0,
					wing: {
						span: p.spanM,
						aspectRatio: p.aspectRatio,
						taperRatio: 0.55,
						twistDeg: -2,
						airfoil,
						engine,
					},
				},
				propulsion:
					p.propulsionType === "electric"
						? {
								type: "electric",
								batteryMassKg: Math.min(p.energyOrFuelKg, p.takeoffMassKg * 0.65),
								maxPowerW: p.maxPowerOrThrust * 1000,
							}
						: p.propulsionType === "propeller"
							? {
									type: "propeller",
									fuelMassKg: Math.min(p.energyOrFuelKg, p.takeoffMassKg * 0.65),
									maxPowerW: p.maxPowerOrThrust * 1000,
								}
							: {
									type: "jet",
									fuelMassKg: Math.min(p.energyOrFuelKg, p.takeoffMassKg * 0.65),
									maxThrustN: p.maxPowerOrThrust * 1000,
								},
				altitudeM: p.altitudeM,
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
		if (!state.missionOpen) return;
		const p = params();
		void state.selectedAirfoil?.id;
		void solve(p);
	});

	const adjust = (dir: -1 | 1): void => {
		const key = FIELDS[fieldIdx()].key;
		setParams((cur) => {
			const next = { ...cur };
			switch (key) {
				case "propulsionType": {
					const idx = PROPULSION_TYPES.indexOf(cur.propulsionType);
					next.propulsionType = PROPULSION_TYPES[(idx + dir + PROPULSION_TYPES.length) % PROPULSION_TYPES.length];
					break;
				}
				case "takeoffMassKg": {
					const step = cur.takeoffMassKg >= 500 ? 50 : cur.takeoffMassKg >= 50 ? 10 : 2;
					next.takeoffMassKg = Math.max(2, Math.min(50_000, Math.round(cur.takeoffMassKg + dir * step)));
					next.energyOrFuelKg = Math.min(next.energyOrFuelKg, next.takeoffMassKg * 0.6);
					break;
				}
				case "energyOrFuelKg": {
					const step = cur.takeoffMassKg >= 500 ? 20 : cur.takeoffMassKg >= 50 ? 2 : 0.5;
					const maxCarry = Math.max(0.5, cur.takeoffMassKg * 0.6);
					next.energyOrFuelKg = Math.round(Math.max(0.5, Math.min(maxCarry, cur.energyOrFuelKg + dir * step)) * 10) / 10;
					break;
				}
				case "spanM":
					next.spanM = Math.round(Math.max(1, Math.min(40, cur.spanM + dir * 0.5)) * 10) / 10;
					break;
				case "aspectRatio":
					next.aspectRatio = Math.round(Math.max(4, Math.min(30, cur.aspectRatio + dir * 0.5)) * 10) / 10;
					break;
				case "altitudeM":
					next.altitudeM = Math.max(0, Math.min(15_000, cur.altitudeM + dir * 500));
					break;
				case "maxPowerOrThrust": {
					const step = cur.maxPowerOrThrust >= 50 ? 10 : cur.maxPowerOrThrust >= 10 ? 2 : 0.2;
					next.maxPowerOrThrust = Math.round(Math.max(0.2, Math.min(5000, cur.maxPowerOrThrust + dir * step)) * 10) / 10;
					break;
				}
				case "deltaCd0":
					next.deltaCd0 = Math.round(Math.max(0.002, Math.min(0.08, cur.deltaCd0 + dir * 0.002)) * 1000) / 1000;
					break;
			}
			return next;
		});
	};

	useKeyboard((key) => {
		if (!state.missionOpen) return;
		switch (key.name) {
			case "escape":
				cancelActive();
				closeMission();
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
			case "v": {
				const p = params();
				const af = state.selectedAirfoil ?? createAirfoil("NACA 2412");
				cancelActive();
				closeMission();
				void pushConceptualWingToVsp({
					name: `${af.name} Mission Wing`,
					span: p.spanM,
					aspectRatio: p.aspectRatio,
					taperRatio: 0.55,
					twistDeg: -2,
					airfoil: af,
					sourceLabel: `Mission (${p.propulsionType})`,
				});
				return;
			}
		}
		if (key.sequence && /^[1-4]$/.test(key.sequence)) {
			const preset = PRESETS[Number(key.sequence) - 1];
			if (preset) {
				setParams({ ...preset.params });
				setStatusMessage(`Mission preset: ${preset.label}`);
			}
		}
	});

	if (!state.missionOpen) return null;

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
			title=" Mission Performance & Breguet Range/Endurance — :mission "
		>
			<text fg={getPalette().muted}>
				j/k field · h/l adjust · 1-4 aircraft presets · v push → OpenVSP · r refresh · Esc close
			</text>
			<box height={1} />

			<box flexDirection="row" flexGrow={1}>
				{/* Left: Aircraft & Propulsion */}
				<box
					flexDirection="column"
					width={36}
					border
					borderColor="#00d0ff"
					padding={1}
					title=" Aircraft & Propulsion "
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
									<text fg="#ffffff">{formatMissionField(f.key, params()).padStart(12)}</text>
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

				{/* Right: Breguet Range, Endurance, Climb & Power Curve */}
				<box
					flexDirection="column"
					flexGrow={1}
					marginLeft={1}
					border
					borderColor="#333333"
					padding={1}
					title=" Breguet Performance & Flight Envelope "
				>
					<Show when={running() && !report()}>
						<text fg="#ffbb33">● Computing mission envelope...</text>
					</Show>
					<Show when={errorMsg()}>
						{(msg: () => string) => <text fg="#ff5555">{`✗ ${msg()}`}</text>}
					</Show>
					<Show when={report()}>
						{(rep: () => MissionPerformanceReport) => {
							const r = () => rep();
							const p = () => r().polar;
							const s = () => r().speeds;
							const m = () => r().mission;
							const climbLine = () => {
								const cl = r().climb;
								return cl
									? `Climb: RC=${cl.maxRateOfClimbMs}m/s (${cl.maxRateOfClimbFpm}fpm) @ Vy=${cl.vySpeedMs} · Ceil=${cl.serviceCeilingM ?? "n/a"}m`
									: "Climb: set Max Power/Thrust for climb & ceiling";
							};
							const powerRows = () => buildCompactPowerRows(r().envelope);
							return (
								<box flexDirection="column">
									<text fg="#00d0ff">
										{`S=${p().wingAreaM2}m² · AR=${p().aspectRatio} · CD0=${p().cd0} · e=${p().oswaldEfficiency} · (L/D)max=${p().ldMax}`}
									</text>
									<text fg="#888888">
										{`ISA h=${r().atmosphere.altitudeM}m · ρ=${r().atmosphere.densityKgM3.toFixed(3)} · W/S=${r().aircraft.wingLoadingNM2}N/m² · m1=${r().aircraft.landingMassKg}kg`}
									</text>
									<box height={1} />
									<text fg="#00ff88">
										{`Best Range: ${m().bestRangeKm.toFixed(1)} km (${m().bestRangeNm.toFixed(1)} nm) @ V_br=${s().bestRangeSpeedMs} m/s`}
									</text>
									<text fg="#00ff88">
										{`Best Endurance: ${m().bestEnduranceHr.toFixed(2)} hr (${(m().bestEnduranceHr * 60).toFixed(0)} min) @ V_be=${s().bestEnduranceSpeedMs} m/s`}
									</text>
									<text fg="#ffffff">
										{`Speeds: V_s=${s().stallSpeedMs} · V_bg=${s().bestGlideSpeedMs} (sink ${s().minSinkRateMs}m/s) · M=${s().cruiseMach}`}
									</text>
									<text fg="#ffbb33">{climbLine()}</text>
									<box height={1} />
									<For each={powerRows()}>
										{(line) => <text fg="#aaaaaa">{line}</text>}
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
