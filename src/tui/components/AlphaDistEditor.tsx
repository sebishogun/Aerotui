/**
 * Point-distribution editor — where you place polar/panel points per region,
 * WITH the airfoil drawn so you see where they land.
 *
 * Two axes (toggle with `m`):
 *  • α sweep  — intervals are angle-of-attack bands; each places `count` polar
 *    points. The airfoil is drawn swept through the selected interval's angle
 *    range (start outline dim → end outline bright, a fan of the sampled angles),
 *    so you see the attitude you're sampling. Drives every polar engine.
 *  • x/c chord — intervals are chord bands (0..1); each places `count` panel
 *    stations. The stations are drawn ON the airfoil surface, and the selected
 *    interval's x/c band is highlighted. Drives XFOIL paneling.
 *
 * Define SEGMENTS (interval + count, equally spaced within); the points from
 * every segment merge. Concentrate density where the physics is interesting.
 * Save the whole distribution as a named preset (per axis) to reuse it anywhere.
 *
 * Keys: j/k pick a segment · Tab cycles the field (start/end/count) · h/l adjust
 * · a add · d delete · u reset to uniform · m switch axis · S save preset · L
 * load · Enter apply+close · Esc close.
 */

import { For, Show, createMemo, createSignal } from "solid-js";
import { TextAttributes } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { generateNACA4 } from "../../core/airfoil";
import {
	type AlphaSegment,
	distributeAlphas,
	totalPoints,
	uniformSegment,
} from "../../core/alpha-distribution";
import {
	type AlphaPreset,
	deleteAlphaPreset,
	listAlphaPresets,
	saveAlphaPreset,
} from "../../core/alpha-presets";
import type { AirfoilCoordinates } from "../../core/types";
import { renderAirfoilScene } from "../../visualization/kitty-airfoil-renderer";
import { buildPointDistScene } from "../../visualization/point-dist-scene";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import {
	closeAlphaDist,
	displayState,
	setAlphaSegments,
	setChordSegments,
	setStatusMessage,
	state,
} from "../stores/appStore";
import { KittyPlotImage } from "./KittyPlotImage";

type Axis = "alpha" | "chord";
type Field = "start" | "end" | "count";
const FIELDS: Field[] = ["start", "end", "count"];

interface AxisSpec {
	title: string;
	colStart: string;
	colEnd: string;
	unitLabel: string;
	fmt: (v: number) => string;
	adjStep: number; // start/end nudge per h/l
	addSpan: number; // width of a freshly-added segment
	clampLo: number;
	clampHi: number;
}

const ALPHA_SPEC: AxisSpec = {
	title: "α sweep — polar points",
	colStart: "α start",
	colEnd: "α end",
	unitLabel: "points",
	fmt: (v) => `${Math.round(v * 100) / 100}°`,
	adjStep: 0.5,
	addSpan: 5,
	clampLo: -30,
	clampHi: 30,
};
const CHORD_SPEC: AxisSpec = {
	title: "x/c chord — panel stations",
	colStart: "x/c start",
	colEnd: "x/c end",
	unitLabel: "stations",
	fmt: (v) => v.toFixed(2),
	adjStep: 0.02,
	addSpan: 0.2,
	clampLo: 0,
	clampHi: 1,
};

export function applyPointDistributionDrafts(
	alphaSegments: AlphaSegment[],
	chordSegments: AlphaSegment[],
): void {
	setAlphaSegments(alphaSegments);
	setChordSegments(chordSegments);
}

export function AlphaDistEditor() {
	const settings = () => state.analysisSettings;
	// Size the modal in DEFINITE cells from the terminal — OpenTUI's absolute box
	// won't resolve a percentage width against the root, so a %-width collapses to
	// content width. Integer cols (like Layout does) size + center reliably, and
	// re-compute on resize (the hook is reactive).
	const term = useTerminalDimensions();
	const boxW = (): number => Math.max(64, Math.floor(term().width * 0.9));
	const boxH = (): number => Math.max(18, Math.floor(term().height * 0.86));
	const boxLeft = (): number => Math.max(0, Math.floor((term().width - boxW()) / 2));
	const boxTop = (): number => Math.max(1, Math.floor((term().height - boxH()) / 2));

	const alphaDefault = (): AlphaSegment[] =>
		settings().alphaSegments.length
			? settings().alphaSegments.map((s) => ({ ...s }))
			: [uniformSegment(settings().alphaMin, settings().alphaMax, 9)];
	const chordDefault = (): AlphaSegment[] =>
		settings().chordSegments.length
			? settings().chordSegments.map((s) => ({ ...s }))
			: [{ start: 0, end: 1, count: 20 }];

	const [axis, setAxis] = createSignal<Axis>("alpha");
	const [alphaSegs, setAlphaSegs] = createSignal<AlphaSegment[]>(alphaDefault());
	const [chordSegs, setChordSegs] = createSignal<AlphaSegment[]>(chordDefault());
	const [sel, setSel] = createSignal(0);
	const [field, setField] = createSignal<Field>("count");
	const [presets, setPresets] = createSignal<AlphaPreset[]>(listAlphaPresets());
	const [mode, setMode] = createSignal<"edit" | "load" | "name">("edit");
	const [presetSel, setPresetSel] = createSignal(0);
	const [nameBuf, setNameBuf] = createSignal("");
	const [layoutTick, setLayoutTick] = createSignal(0);
	const alphaWasConfigured = settings().alphaSegments.length > 0;
	const chordWasConfigured = settings().chordSegments.length > 0;
	let alphaDraftChanged = false;
	let chordDraftChanged = false;

	const spec = (): AxisSpec => (axis() === "alpha" ? ALPHA_SPEC : CHORD_SPEC);
	const segs = (): AlphaSegment[] => (axis() === "alpha" ? alphaSegs() : chordSegs());
	const setSegs = (u: (ss: AlphaSegment[]) => AlphaSegment[]): void => {
		if (axis() === "alpha") {
			alphaDraftChanged = true;
			setAlphaSegs(u);
		} else {
			chordDraftChanged = true;
			setChordSegs(u);
		}
	};

	const alphas = createMemo(() => distributeAlphas(segs()));
	const cur = (): AlphaSegment | undefined => segs()[sel()];
	const clampV = (v: number): number => Math.max(spec().clampLo, Math.min(spec().clampHi, v));

	const patch = (d: Partial<AlphaSegment>): void =>
		setSegs((ss) => ss.map((s, i) => (i === sel() ? { ...s, ...d } : s)));

	const adjust = (dir: number): void => {
		const c = cur();
		if (!c) return;
		const step = spec().adjStep;
		if (field() === "count") patch({ count: Math.max(1, Math.round(c.count + dir)) });
		else if (field() === "start")
			patch({ start: Math.round(clampV(c.start + dir * step) * 100) / 100 });
		else patch({ end: Math.round(clampV(c.end + dir * step) * 100) / 100 });
	};

	const addSegment = (): void => {
		const c = cur();
		const s = spec();
		const start = clampV(c ? c.end : s.clampLo);
		const end = clampV(start + s.addSpan);
		setSegs((ss) => [...ss, { start, end, count: 5 }]);
		setSel(segs().length - 1);
	};
	const delSegment = (): void => {
		if (segs().length <= 1) {
			setStatusMessage("Keep at least one segment (u = reset to uniform)");
			return;
		}
		setSegs((ss) => ss.filter((_, i) => i !== sel()));
		setSel((s) => Math.max(0, Math.min(s, segs().length - 1)));
	};
	const resetUniform = (): void => {
		const uniform =
			axis() === "alpha"
				? [uniformSegment(settings().alphaMin, settings().alphaMax, 9)]
				: [{ start: 0, end: 1, count: 20 }];
		setSegs(() => uniform);
		setSel(0);
	};

	// The airfoil the points land on: the current selection, else a NACA 0012 ref.
	const coords = (): AirfoilCoordinates => {
		const af = state.selectedAirfoil;
		if (af?.coordinates && af.coordinates.x.length > 4) return af.coordinates;
		return generateNACA4("0012").coordinates ?? { x: [], y: [] };
	};

	// A compact number-line: the axis with a mark per point, density at a glance.
	const numberLine = createMemo(() => {
		const a = alphas();
		if (a.length === 0) return { line: "", lo: 0, hi: 0 };
		const lo = a[0];
		const hi = a[a.length - 1];
		const W = 56;
		const cells = new Array(W).fill(" ");
		const span = hi - lo || 1;
		for (const x of a) {
			const i = Math.min(W - 1, Math.max(0, Math.round(((x - lo) / span) * (W - 1))));
			cells[i] = cells[i] === " " ? "|" : ":";
		}
		return { line: cells.join(""), lo, hi };
	});

	// Render the airfoil scene for the current axis + selection. Reads reactive
	// signals so KittyPlotImage repaints on every edit / selection move / toggle.
	const renderScene = (
		w: number,
		h: number,
	): { data: Uint8ClampedArray; width: number; height: number } =>
		renderAirfoilScene(buildPointDistScene(coords(), axis(), segs(), sel()), w, h);

	const applyAndClose = (): void => {
		const alpha = alphaWasConfigured || alphaDraftChanged ? alphaSegs() : settings().alphaSegments;
		const chord = chordWasConfigured || chordDraftChanged ? chordSegs() : settings().chordSegments;
		applyPointDistributionDrafts(alpha, chord);
		setStatusMessage(
			`Point distributions set: ${alpha.length ? `${distributeAlphas(alpha).length} α points` : "default α sweep"}, ${chord.length ? `${distributeAlphas(chord).length} chord stations` : "preset chord paneling"}`,
		);
		closeAlphaDist();
	};

	const visiblePresets = (): AlphaPreset[] => presets().filter((p) => p.axis === axis());

	useGuardedKeyboard("alpha-dist", (key) => {
		if (mode() === "name") {
			if (key.name === "escape") return setMode("edit");
			if (key.name === "return") {
				const nm = nameBuf().trim();
				if (nm) {
					saveAlphaPreset(nm, segs(), Date.now(), axis());
					setPresets(listAlphaPresets());
					setStatusMessage(`Saved ${axis() === "alpha" ? "α" : "x/c"} preset "${nm}"`);
				}
				return setMode("edit");
			}
			if (key.name === "backspace") return setNameBuf((b) => b.slice(0, -1));
			if (key.sequence && key.sequence.length === 1 && !key.ctrl)
				setNameBuf((b) => b + key.sequence);
			return;
		}

		if (mode() === "load") {
			switch (key.name) {
				case "escape":
					return setMode("edit");
				case "j":
				case "down":
					return setPresetSel((i) => Math.min(i + 1, Math.max(0, visiblePresets().length - 1)));
				case "k":
				case "up":
					return setPresetSel((i) => Math.max(0, i - 1));
				case "d": {
					const p = visiblePresets()[presetSel()];
					if (p) {
						deleteAlphaPreset(p.name, p.axis);
						setPresets(listAlphaPresets());
						setPresetSel((i) => Math.max(0, Math.min(i, visiblePresets().length - 1)));
					}
					return;
				}
				case "return": {
					const p = visiblePresets()[presetSel()];
					if (p) {
						setSegs(() => p.segments.map((s) => ({ ...s })));
						setSel(0);
						setStatusMessage(`Loaded preset "${p.name}"`);
					}
					return setMode("edit");
				}
			}
			return;
		}

		// edit mode
		switch (key.name) {
			case "escape":
				return closeAlphaDist();
			case "return":
				return applyAndClose();
			case "j":
			case "down":
				return setSel((s) => Math.min(s + 1, segs().length - 1));
			case "k":
			case "up":
				return setSel((s) => Math.max(0, s - 1));
			case "tab":
				return setField((f) => FIELDS[(FIELDS.indexOf(f) + 1) % FIELDS.length]);
			case "h":
			case "left":
				return adjust(-1);
			case "l":
			case "right":
				return adjust(1);
			case "a":
				return addSegment();
			case "d":
				return delSegment();
			case "u":
				return resetUniform();
			case "m":
				setAxis((a) => (a === "alpha" ? "chord" : "alpha"));
				setSel(0);
				setField("count");
				return;
			case "S":
				setNameBuf("");
				return setMode("name");
			case "L":
				setPresets(listAlphaPresets());
				setPresetSel(0);
				return setMode("load");
		}
		if (key.sequence === "S") {
			setNameBuf("");
			setMode("name");
		} else if (key.sequence === "L") {
			setPresets(listAlphaPresets());
			setMode("load");
		} else if (key.sequence === "m") {
			setAxis((a) => (a === "alpha" ? "chord" : "alpha"));
			setSel(0);
			setField("count");
		}
	});

	const fieldColor = (f: Field): string => (field() === f ? "#00ff88" : "#c8d0dc");

	return (
		<Show when={state.alphaDistOpen}>
			<box
				position="absolute"
				top={boxTop()}
				left={boxLeft()}
				width={boxW()}
				height={boxH()}
				zIndex={92}
				border
				borderColor="#00d0ff"
				backgroundColor="#0a0a1a"
				flexDirection="column"
				padding={1}
				title="Point Distribution"
				titleAlignment="center"
			>
					<box flexDirection="row" flexShrink={0}>
						<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
							{`Axis: ${spec().title}`}
						</text>
						<text fg="#8a94a4">{"   (m = switch axis)"}</text>
					</box>
					<box height={1} flexShrink={0} />

					<box flexDirection="row" flexGrow={1}>
						{/* Left: interval table + number-line */}
						<box flexDirection="column" width={54} flexShrink={0}>
							<box flexDirection="row" flexShrink={0}>
								<text fg="#556">{"  seg".padEnd(6)}</text>
								<text fg="#556">{spec().colStart.padEnd(11)}</text>
								<text fg="#556">{spec().colEnd.padEnd(11)}</text>
								<text fg="#556">{"count".padEnd(7)}</text>
								<text fg="#556">step</text>
							</box>
							<For each={segs()}>
								{(s, i) => {
									const n = Math.max(1, Math.round(s.count));
									const stepv = n > 1 ? Math.abs(s.end - s.start) / (n - 1) : 0;
									const active = () => i() === sel();
									return (
										<box flexDirection="row" flexShrink={0}>
											<text fg={active() ? "#00d0ff" : "#666"}>
												{(active() ? "> " : "  ") + `#${i() + 1}`.padEnd(4)}
											</text>
											<text fg={active() && field() === "start" ? fieldColor("start") : "#c8d0dc"}>
												{spec().fmt(s.start).padEnd(11)}
											</text>
											<text fg={active() && field() === "end" ? fieldColor("end") : "#c8d0dc"}>
												{spec().fmt(s.end).padEnd(11)}
											</text>
											<text fg={active() && field() === "count" ? fieldColor("count") : "#c8d0dc"}>
												{`${n}`.padEnd(7)}
											</text>
											<text fg="#888">{n > 1 ? spec().fmt(stepv) : "—"}</text>
										</box>
									);
								}}
							</For>

							<box height={1} flexShrink={0} />
							<text fg="#556" flexShrink={0}>
								{`${alphas().length} ${spec().unitLabel} (${totalPoints(segs())} after de-dupe) · ${spec().fmt(numberLine().lo)} → ${spec().fmt(numberLine().hi)}`}
							</text>
							<text fg="#22dd77" flexShrink={0}>
								{numberLine().line}
							</text>
						</box>

						{/* Right: the airfoil with the points drawn on it */}
						<box
							id="pointdist-airfoil"
							flexGrow={1}
							marginLeft={2}
							border
							borderColor="#333"
							title={axis() === "alpha" ? " airfoil · swept α " : " airfoil · panel stations "}
							onSizeChange={() => setLayoutTick((v) => v + 1)}
						>
							<Show when={displayState.mode !== "graphics"}>
								<text fg="#667">
									{"  (kitty/sixel graphics needed to draw the airfoil here)"}
								</text>
							</Show>
						</box>
					</box>

					{/* Mode-specific footer */}
					<Show when={mode() === "load"}>
						<box flexDirection="column" flexShrink={0} marginTop={1}>
							<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
								{`Load ${axis() === "alpha" ? "α" : "x/c"} preset (j/k · Enter load · d delete · Esc back)`}
							</text>
							<Show
								when={visiblePresets().length}
								fallback={<text fg="#666">No saved presets for this axis — build one and press S.</text>}
							>
								<For each={visiblePresets()}>
									{(p, i) => (
										<text fg={i() === presetSel() ? "#00ff88" : "#c8d0dc"}>
											{`${i() === presetSel() ? "> " : "  "}${p.name} · ${p.segments.length} seg · ${distributeAlphas(p.segments).length} pts`}
										</text>
									)}
								</For>
							</Show>
						</box>
					</Show>
					<Show when={mode() === "name"}>
						<box flexShrink={0} marginTop={1}>
							<text fg="#00d0ff">Preset name: {nameBuf()}_ (Enter save · Esc cancel)</text>
						</box>
					</Show>
					<Show when={mode() === "edit"}>
						<text fg="#556" flexShrink={0} marginTop={1}>
							j/k seg · Tab field · h/l adjust · a add · d del · u uniform · m axis
							· S save · L load · Enter apply · Esc
						</text>
					</Show>
			</box>

			<KittyPlotImage
				spec={() => null}
				renderBuffer={renderScene}
				boxId="pointdist-airfoil"
				imageId={4381}
				active={() => state.alphaDistOpen}
				paintOverOverlay
				layoutTick={layoutTick}
				supersample={() => 1}
			/>
		</Show>
	);
}
