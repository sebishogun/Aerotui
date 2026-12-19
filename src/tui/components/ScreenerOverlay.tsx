/**
 * Interactive Mission-Constrained Airfoil Screener Overlay (`:screen` / `:screener`)
 *
 * Lets the user adjust mission constraints (objective, Re, cruise target CL,
 * thickness bounds, min CL_max, max |CM|, candidate budget), run geometry-pruned
 * screening over the UIUC database with live abort support, inspect ranked
 * survivors, and press Enter to load any candidate straight into the workspace.
 */

import { For, Show, createSignal, onCleanup } from "solid-js";
import { useKeyboard } from "@opentui/solid";
import {
	SCREENING_OBJECTIVES,
	screenAirfoils,
	type AirfoilScreeningReport,
	type ScreenedAirfoilResult,
	type ScreeningObjective,
} from "../../analysis/screener";
import { createAirfoil } from "../../core/airfoil";
import type { Airfoil } from "../../core/types";
import { getPalette } from "../../config/theme";
import { getAirfoilByIdAsync, searchAirfoilsAsync, toAirfoil } from "../../data/airfoil-database";
import { pushConceptualWingToVsp } from "../sizing-to-vsp";
import {
	closeScreener,
	selectAirfoil,
	setStatusMessage,
	state,
} from "../stores/appStore";

const RE_STEPS = [50_000, 100_000, 200_000, 300_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000] as const;

type ParamKey =
	| "objective"
	| "reIndex"
	| "targetCl"
	| "minThicknessPct"
	| "maxThicknessPct"
	| "minClMax"
	| "maxAbsCm"
	| "maxCandidates";

interface ScreenerParams {
	objective: ScreeningObjective;
	reIndex: number;
	targetCl: number | null;
	minThicknessPct: number | null;
	maxThicknessPct: number | null;
	minClMax: number | null;
	maxAbsCm: number | null;
	maxCandidates: number;
}

interface MissionPreset {
	readonly label: string;
	readonly params: ScreenerParams;
}

const PRESETS: readonly MissionPreset[] = [
	{
		label: "UAV Endurance",
		params: {
			objective: "min-power",
			reIndex: 2, // 200k
			targetCl: 0.6,
			minThicknessPct: 11,
			maxThicknessPct: 16,
			minClMax: 1.2,
			maxAbsCm: null,
			maxCandidates: 30,
		},
	},
	{
		label: "GA Cruise",
		params: {
			objective: "max-ld",
			reIndex: 6, // 2M
			targetCl: 0.4,
			minThicknessPct: 12,
			maxThicknessPct: 16,
			minClMax: 1.3,
			maxAbsCm: 0.1,
			maxCandidates: 30,
		},
	},
	{
		label: "Sailplane",
		params: {
			objective: "max-ld",
			reIndex: 4, // 500k
			targetCl: 0.7,
			minThicknessPct: 12,
			maxThicknessPct: 15,
			minClMax: null,
			maxAbsCm: null,
			maxCandidates: 30,
		},
	},
	{
		label: "Flying Wing",
		params: {
			objective: "balanced",
			reIndex: 3, // 300k
			targetCl: 0.4,
			minThicknessPct: 10,
			maxThicknessPct: 15,
			minClMax: null,
			maxAbsCm: 0.03,
			maxCandidates: 40,
		},
	},
];

const FIELDS: ReadonlyArray<{ key: ParamKey; label: string; hint: string }> = [
	{ key: "objective", label: "Objective", hint: "max-ld · min-cd · max-clmax · min-power · balanced" },
	{ key: "reIndex", label: "Reynolds (Re)", hint: "50k to 10M flow regime" },
	{ key: "targetCl", label: "Target CL", hint: "cruise CL interpolation (off = peak polar)" },
	{ key: "minThicknessPct", label: "Min t/c (%)", hint: "structural spar depth lower bound" },
	{ key: "maxThicknessPct", label: "Max t/c (%)", hint: "drag/volume upper bound" },
	{ key: "minClMax", label: "Min CL_max", hint: "stall lift floor (off = none)" },
	{ key: "maxAbsCm", label: "Max |CM|", hint: "trim moment ceiling (off = none)" },
	{ key: "maxCandidates", label: "Candidates", hint: "strided pool budget (10–120)" },
];

function closestReIndex(re: number): number {
	let best = 4;
	let bestDist = Number.POSITIVE_INFINITY;
	for (let i = 0; i < RE_STEPS.length; i++) {
		const d = Math.abs(Math.log10(Math.max(1, re)) - Math.log10(RE_STEPS[i]));
		if (d < bestDist) {
			bestDist = d;
			best = i;
		}
	}
	return best;
}

function formatParamValue(key: ParamKey, p: ScreenerParams): string {
	switch (key) {
		case "objective":
			return p.objective;
		case "reIndex": {
			const re = RE_STEPS[p.reIndex];
			return re >= 1_000_000 ? `${(re / 1_000_000).toFixed(0)}M` : `${(re / 1_000).toFixed(0)}k`;
		}
		case "targetCl":
			return p.targetCl === null ? "off" : p.targetCl.toFixed(2);
		case "minThicknessPct":
			return p.minThicknessPct === null ? "off" : `${p.minThicknessPct.toFixed(0)}%`;
		case "maxThicknessPct":
			return p.maxThicknessPct === null ? "off" : `${p.maxThicknessPct.toFixed(0)}%`;
		case "minClMax":
			return p.minClMax === null ? "off" : p.minClMax.toFixed(2);
		case "maxAbsCm":
			return p.maxAbsCm === null ? "off" : p.maxAbsCm.toFixed(2);
		case "maxCandidates":
			return String(p.maxCandidates);
	}
}

export interface ScreenerOverlayProps {
	/** Optional explicit candidate set (used in deterministic headless tests). */
	readonly candidates?: readonly Airfoil[];
}

export function ScreenerOverlay(props: ScreenerOverlayProps) {
	const [params, setParams] = createSignal<ScreenerParams>({
		objective: "max-ld",
		reIndex: closestReIndex(state.analysisSettings.Re),
		targetCl: 0.5,
		minThicknessPct: 10,
		maxThicknessPct: 16,
		minClMax: null,
		maxAbsCm: null,
		maxCandidates: 30,
	});
	const [pane, setPane] = createSignal<"params" | "results">("params");
	const [fieldIdx, setFieldIdx] = createSignal(0);
	const [resultIdx, setResultIdx] = createSignal(0);
	const [running, setRunning] = createSignal(false);
	const [errorMsg, setErrorMsg] = createSignal<string | null>(null);
	const [report, setReport] = createSignal<AirfoilScreeningReport | null>(null);

	let activeController: AbortController | null = null;
	let runEpoch = 0;

	const cancelActive = () => {
		if (activeController) {
			activeController.abort();
			activeController = null;
		}
	};

	onCleanup(cancelActive);

	const runScreening = async (overrideParams?: ScreenerParams): Promise<void> => {
		cancelActive();
		const myEpoch = ++runEpoch;
		const controller = new AbortController();
		activeController = controller;
		const p = overrideParams ?? params();

		setRunning(true);
		setErrorMsg(null);
		try {
			const engineSetting = state.analysisSettings.engine;
			const engine =
				engineSetting === "neuralfoil" ||
				engineSetting === "xfoil" ||
				engineSetting === "analytical"
					? engineSetting
					: "auto";
			const res = await screenAirfoils({
				Re: RE_STEPS[p.reIndex],
				Mach: state.analysisSettings.Mach,
				Ncrit: state.analysisSettings.Ncrit,
				engine,
				objective: p.objective,
				targetCl: p.targetCl ?? undefined,
				minThicknessPct: p.minThicknessPct ?? undefined,
				maxThicknessPct: p.maxThicknessPct ?? undefined,
				minClMax: p.minClMax ?? undefined,
				maxAbsCm: p.maxAbsCm ?? undefined,
				maxCandidates: p.maxCandidates,
				top: 12,
				candidates: props.candidates,
				signal: controller.signal,
			});
			if (myEpoch !== runEpoch) return;
			setReport(res);
			setResultIdx(0);
			if (res.results.length > 0) {
				setPane("results");
			}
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

	const resolveCandidateAirfoil = async (
		candidate: ScreenedAirfoilResult,
	): Promise<Airfoil | null> => {
		let af: Airfoil | null =
			props.candidates?.find((c) => c.id === candidate.id || c.name === candidate.name) ?? null;
		if (!af) af = await getAirfoilByIdAsync(candidate.id);
		if (!af) {
			const hits = await searchAirfoilsAsync(candidate.name, { limit: 1 });
			if (hits.length > 0) af = toAirfoil(hits[0]!);
		}
		if (!af && /^NACA\s*\d{4}$/i.test(candidate.name)) {
			af = createAirfoil(candidate.name);
		}
		return af;
	};

	const loadSelectedCandidate = async (candidate: ScreenedAirfoilResult): Promise<void> => {
		try {
			const af = await resolveCandidateAirfoil(candidate);
			if (!af) {
				setErrorMsg(`Could not load airfoil "${candidate.name}"`);
				return;
			}
			selectAirfoil(af);
			setStatusMessage(
				`Screener loaded #${candidate.rank} ${af.name} (L/Dmax=${candidate.LD_max}, CLmax=${candidate.CL_max})`,
			);
			closeScreener();
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	};

	const pushSelectedCandidateToVsp = async (candidate: ScreenedAirfoilResult): Promise<void> => {
		try {
			const af = await resolveCandidateAirfoil(candidate);
			if (!af) {
				setErrorMsg(`Could not load airfoil "${candidate.name}"`);
				return;
			}
			selectAirfoil(af);
			closeScreener();
			await pushConceptualWingToVsp({
				name: `${af.name} Screened Wing`,
				span: 10,
				aspectRatio: 9,
				taperRatio: 0.55,
				twistDeg: -2,
				airfoil: af,
				sourceLabel: `Screener #${candidate.rank}`,
			});
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : String(err));
		}
	};

	const adjustParam = (dir: -1 | 1): void => {
		const key = FIELDS[fieldIdx()].key;
		setParams((cur) => {
			const next = { ...cur };
			switch (key) {
				case "objective": {
					const idx = SCREENING_OBJECTIVES.indexOf(cur.objective);
					const nextIdx = (idx + dir + SCREENING_OBJECTIVES.length) % SCREENING_OBJECTIVES.length;
					next.objective = SCREENING_OBJECTIVES[nextIdx];
					break;
				}
				case "reIndex":
					next.reIndex = Math.max(0, Math.min(RE_STEPS.length - 1, cur.reIndex + dir));
					break;
				case "targetCl": {
					if (cur.targetCl === null) {
						next.targetCl = dir > 0 ? 0.2 : null;
					} else {
						const v = Math.round((cur.targetCl + dir * 0.1) * 10) / 10;
						next.targetCl = v <= 0 ? null : Math.min(1.8, v);
					}
					break;
				}
				case "minThicknessPct": {
					if (cur.minThicknessPct === null) {
						next.minThicknessPct = dir > 0 ? 6 : null;
					} else {
						const v = cur.minThicknessPct + dir;
						next.minThicknessPct = v < 4 ? null : Math.min(24, v);
					}
					if (
						next.minThicknessPct !== null &&
						next.maxThicknessPct !== null &&
						next.minThicknessPct > next.maxThicknessPct
					) {
						next.maxThicknessPct = next.minThicknessPct;
					}
					break;
				}
				case "maxThicknessPct": {
					if (cur.maxThicknessPct === null) {
						next.maxThicknessPct = dir > 0 ? 12 : null;
					} else {
						const v = cur.maxThicknessPct + dir;
						next.maxThicknessPct = v < 6 ? null : Math.min(30, v);
					}
					if (
						next.minThicknessPct !== null &&
						next.maxThicknessPct !== null &&
						next.maxThicknessPct < next.minThicknessPct
					) {
						next.minThicknessPct = next.maxThicknessPct;
					}
					break;
				}
				case "minClMax": {
					if (cur.minClMax === null) {
						next.minClMax = dir > 0 ? 1.0 : null;
					} else {
						const v = Math.round((cur.minClMax + dir * 0.1) * 10) / 10;
						next.minClMax = v < 0.8 ? null : Math.min(2.2, v);
					}
					break;
				}
				case "maxAbsCm": {
					if (cur.maxAbsCm === null) {
						next.maxAbsCm = dir > 0 ? 0.05 : null;
					} else {
						const v = Math.round((cur.maxAbsCm + dir * 0.01) * 100) / 100;
						next.maxAbsCm = v < 0.01 ? null : Math.min(0.25, v);
					}
					break;
				}
				case "maxCandidates":
					next.maxCandidates = Math.max(10, Math.min(120, cur.maxCandidates + dir * 10));
					break;
			}
			return next;
		});
	};

	useKeyboard((key) => {
		if (!state.screenerOpen) return;
		switch (key.name) {
			case "escape":
				if (running()) {
					cancelActive();
					setRunning(false);
					setErrorMsg("Screening cancelled");
					return;
				}
				closeScreener();
				return;
			case "tab": {
				const resCount = report()?.results.length ?? 0;
				if (pane() === "params" && resCount > 0) setPane("results");
				else setPane("params");
				return;
			}
			case "r":
				void runScreening();
				return;
			case "j":
			case "down":
				if (pane() === "params") {
					setFieldIdx((i) => (i + 1) % FIELDS.length);
				} else {
					const len = report()?.results.length ?? 0;
					if (len > 0) setResultIdx((i) => (i + 1) % len);
				}
				return;
			case "k":
			case "up":
				if (pane() === "params") {
					setFieldIdx((i) => (i - 1 + FIELDS.length) % FIELDS.length);
				} else {
					const len = report()?.results.length ?? 0;
					if (len > 0) setResultIdx((i) => (i - 1 + len) % len);
				}
				return;
			case "h":
			case "left":
				if (pane() === "params") adjustParam(-1);
				return;
			case "l":
			case "right":
				if (pane() === "params") adjustParam(1);
				return;
			case "return": {
				if (pane() === "params") {
					void runScreening();
					return;
				}
				const candidate = report()?.results[resultIdx()];
				if (candidate) void loadSelectedCandidate(candidate);
				return;
			}
			case "v": {
				const candidate = report()?.results[resultIdx()];
				if (candidate) void pushSelectedCandidateToVsp(candidate);
				return;
			}
		}
		if (key.sequence && /^[1-4]$/.test(key.sequence)) {
			const preset = PRESETS[Number(key.sequence) - 1];
			if (preset) {
				setParams({ ...preset.params });
				setStatusMessage(`Screener preset: ${preset.label}`);
				void runScreening(preset.params);
			}
		}
	});

	if (!state.screenerOpen) return null;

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
			title=" Mission Airfoil Screener — :screen "
		>
			<text fg={getPalette().muted}>
				j/k move · h/l adjust · r/Enter screen · Tab results · Enter load · v push → OpenVSP · 1-4 presets · Esc close
			</text>
			<box height={1} />

			<box flexDirection="row" flexGrow={1}>
				{/* Left: Mission Constraints */}
				<box
					flexDirection="column"
					width={40}
					border
					borderColor={pane() === "params" ? "#00d0ff" : "#333333"}
					padding={1}
					title=" Mission Constraints "
				>
					<For each={FIELDS}>
						{(f, i) => {
							const sel = () => pane() === "params" && i() === fieldIdx();
							return (
								<box flexDirection="column">
									<box flexDirection="row">
										<text
											fg={sel() ? "#0a0a1a" : "#cccccc"}
											bg={sel() ? "#00d0ff" : undefined}
										>
											{` ${sel() ? "›" : " "} ${f.label.padEnd(15)} `}
										</text>
										<text fg="#ffffff">{` ${formatParamValue(f.key, params()).padStart(10)}`}</text>
									</box>
									<text fg="#555555">{`   ${f.hint.slice(0, 33)}`}</text>
								</box>
							);
						}}
					</For>
					<box height={1} />
					<text fg="#888888">
						{`Presets: ${PRESETS.map((p, idx) => `${idx + 1}:${p.label}`).join(" · ")}`}
					</text>
				</box>

				{/* Right: Ranked Survivors */}
				<box
					flexDirection="column"
					flexGrow={1}
					marginLeft={1}
					border
					borderColor={pane() === "results" ? "#00d0ff" : "#333333"}
					padding={1}
					title=" Ranked Candidates "
				>
					<Show when={running()}>
						<text fg="#ffbb33">● Screening candidates... (press Esc to cancel)</text>
					</Show>
					<Show when={errorMsg()}>
						{(msg: () => string) => <text fg="#ff5555">{`✗ ${msg()}`}</text>}
					</Show>
					<Show
						when={report()}
						fallback={
							<box flexDirection="column" marginTop={1}>
								<text fg="#888888">Press r or Enter to screen the UIUC catalogue against your mission.</text>
								<text fg="#555555">Geometry constraints prune before aero evaluation for sub-second ranking.</text>
							</box>
						}
					>
						{(rep: () => AirfoilScreeningReport) => {
							const r = () => rep();
							const hasTarget = () => r().conditions.targetCl !== null;
							return (
								<box flexDirection="column">
									<text fg="#00ff88">
										{`Objective: ${r().objective} · Re=${r().conditions.Re.toExponential(1)}${hasTarget() ? ` · CL=${r().conditions.targetCl}` : ""} (${r().elapsedMs} ms)`}
									</text>
									<text fg="#888888">
										{`Pool ${r().stats.totalInPool} · Pruned ${r().stats.geometryPruned} · Eval ${r().stats.evaluated} · Passed ${r().stats.passedAllConstraints}`}
									</text>
									<box height={1} />
									<Show
										when={r().results.length > 0}
										fallback={
											<text fg="#ffbb33">
												No airfoils satisfied all constraints. Relax min CL_max, max |CM|, or target CL.
											</text>
										}
									>
										<text fg="#aaaaaa">
											{hasTarget()
												? " #  Airfoil             t/c    L/D@CL  CL³/²/CD  CLmax    CM"
												: " #  Airfoil             t/c    L/Dmax  CL³/²/CD  CLmax    CM"}
										</text>
										<text fg="#333333">
											{"──────────────────────────────────────────────────────────────"}
										</text>
										<For each={r().results}>
											{(item, idx) => {
												const sel = () => pane() === "results" && idx() === resultIdx();
												const tc =
													item.maxThicknessPct !== null
														? `${item.maxThicknessPct.toFixed(1)}%`
														: "  - ";
												const ld = item.designPoint ? item.designPoint.LD : item.LD_max;
												const endur = item.designPoint
													? item.designPoint.enduranceFactor
													: item.enduranceMax;
												const cm = item.designPoint ? item.designPoint.CM : item.CM_eval;
												const row = `${String(item.rank).padStart(2)}  ${item.name.slice(0, 18).padEnd(18)} ${tc.padStart(5)}  ${ld.toFixed(1).padStart(6)}  ${endur.toFixed(1).padStart(8)}  ${item.CL_max.toFixed(2).padStart(5)}  ${cm.toFixed(3).padStart(6)}`;
												return (
													<text
														fg={sel() ? "#0a0a1a" : idx() === 0 ? "#00ff88" : "#dddddd"}
														bg={sel() ? "#00d0ff" : undefined}
													>
														{row}
													</text>
												);
											}}
										</For>
									</Show>
								</box>
							);
						}}
					</Show>
				</box>
			</box>
		</box>
	);
}
