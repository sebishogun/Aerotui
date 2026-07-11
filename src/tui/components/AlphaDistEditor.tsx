/**
 * Alpha point-distribution editor — where you place polar points per region.
 *
 * Define alpha SEGMENTS (interval + point count, equally spaced within); the
 * points from every segment merge into the sweep. Concentrate density where
 * the physics is interesting (stall bucket, laminar bubble) and go coarse in
 * the linear range. Shared by every polar engine (XFOIL/NeuralFoil/CFD).
 *
 * A live number-line shows exactly where the points land. Save the whole
 * distribution as a named preset to reuse it on any other airfoil.
 *
 * Keys: j/k pick a segment · Tab cycles the field (start/end/count) · h/l
 * adjust · a add · d delete · u reset to uniform · S save preset · L load ·
 * Enter apply+close · Esc close.
 */

import { For, Show, createMemo, createSignal } from "solid-js";
import { TextAttributes } from "@opentui/core";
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
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeAlphaDist, setAlphaSegments, setStatusMessage, state } from "../stores/appStore";

type Field = "start" | "end" | "count";
const FIELDS: Field[] = ["start", "end", "count"];

export function AlphaDistEditor() {
	const settings = () => state.analysisSettings;
	// Working copy — commit on Enter (apply), discard on Esc.
	const [segs, setSegs] = createSignal<AlphaSegment[]>(
		settings().alphaSegments.length
			? settings().alphaSegments.map((s) => ({ ...s }))
			: [uniformSegment(settings().alphaMin, settings().alphaMax, 9)],
	);
	const [sel, setSel] = createSignal(0);
	const [field, setField] = createSignal<Field>("count");
	// Preset picker + inline name entry.
	const [presets, setPresets] = createSignal<AlphaPreset[]>(listAlphaPresets());
	const [mode, setMode] = createSignal<"edit" | "load" | "name">("edit");
	const [presetSel, setPresetSel] = createSignal(0);
	const [nameBuf, setNameBuf] = createSignal("");

	const alphas = createMemo(() => distributeAlphas(segs()));
	const cur = () => segs()[sel()];

	const patch = (d: Partial<AlphaSegment>) =>
		setSegs((ss) => ss.map((s, i) => (i === sel() ? { ...s, ...d } : s)));

	const adjust = (dir: number) => {
		const c = cur();
		if (!c) return;
		if (field() === "count") patch({ count: Math.max(1, Math.round(c.count + dir)) });
		else if (field() === "start") patch({ start: Math.round((c.start + dir * 0.5) * 100) / 100 });
		else patch({ end: Math.round((c.end + dir * 0.5) * 100) / 100 });
	};

	const addSegment = () => {
		const c = cur() ?? { start: 0, end: 5, count: 5 };
		setSegs((ss) => [...ss, { start: c.end, end: c.end + 5, count: 5 }]);
		setSel(segs().length - 1);
	};
	const delSegment = () => {
		if (segs().length <= 1) {
			setStatusMessage("Keep at least one segment (u = reset to uniform)");
			return;
		}
		setSegs((ss) => ss.filter((_, i) => i !== sel()));
		setSel((s) => Math.max(0, Math.min(s, segs().length - 1)));
	};

	// A compact number-line: the alpha axis with a mark per solved point, so the
	// density is visible at a glance.
	const numberLine = createMemo(() => {
		const a = alphas();
		if (a.length === 0) return { line: "", lo: 0, hi: 0 };
		const lo = a[0];
		const hi = a[a.length - 1];
		const W = 60;
		const cells = new Array(W).fill(" ");
		const span = hi - lo || 1;
		for (const x of a) {
			const i = Math.min(W - 1, Math.max(0, Math.round(((x - lo) / span) * (W - 1))));
			cells[i] = cells[i] === " " ? "|" : ":"; // ":" = two points share a cell (dense)
		}
		return { line: cells.join(""), lo, hi };
	});

	const applyAndClose = () => {
		// An all-covering single uniform segment ⇒ store [] so the plain uniform
		// path (and the "polar points" knob) takes over; otherwise store the segs.
		setAlphaSegments(segs());
		setStatusMessage(`Alpha distribution set: ${alphas().length} points across ${segs().length} segment(s)`);
		closeAlphaDist();
	};

	useGuardedKeyboard("alpha-dist", (key) => {
		if (mode() === "name") {
			if (key.name === "escape") {
				setMode("edit");
				return;
			}
			if (key.name === "return") {
				const nm = nameBuf().trim();
				if (nm) {
					saveAlphaPreset(nm, segs(), Date.now());
					setPresets(listAlphaPresets());
					setStatusMessage(`Saved preset "${nm}"`);
				}
				setMode("edit");
				return;
			}
			if (key.name === "backspace") {
				setNameBuf((b) => b.slice(0, -1));
				return;
			}
			if (key.sequence && key.sequence.length === 1 && !key.ctrl) setNameBuf((b) => b + key.sequence);
			return;
		}

		if (mode() === "load") {
			switch (key.name) {
				case "escape":
					setMode("edit");
					return;
				case "j":
				case "down":
					setPresetSel((i) => Math.min(i + 1, Math.max(0, presets().length - 1)));
					return;
				case "k":
				case "up":
					setPresetSel((i) => Math.max(0, i - 1));
					return;
				case "d": {
					const p = presets()[presetSel()];
					if (p) {
						deleteAlphaPreset(p.name);
						setPresets(listAlphaPresets());
						setPresetSel((i) => Math.max(0, Math.min(i, presets().length - 1)));
					}
					return;
				}
				case "return": {
					const p = presets()[presetSel()];
					if (p) {
						setSegs(p.segments.map((s) => ({ ...s })));
						setSel(0);
						setStatusMessage(`Loaded preset "${p.name}"`);
					}
					setMode("edit");
					return;
				}
			}
			return;
		}

		// edit mode
		switch (key.name) {
			case "escape":
				closeAlphaDist();
				return;
			case "return":
				applyAndClose();
				return;
			case "j":
			case "down":
				setSel((s) => Math.min(s + 1, segs().length - 1));
				return;
			case "k":
			case "up":
				setSel((s) => Math.max(0, s - 1));
				return;
			case "tab":
				setField((f) => FIELDS[(FIELDS.indexOf(f) + 1) % FIELDS.length]);
				return;
			case "h":
			case "left":
				adjust(-1);
				return;
			case "l":
			case "right":
				adjust(1);
				return;
			case "a":
				addSegment();
				return;
			case "d":
				delSegment();
				return;
			case "u":
				setSegs([uniformSegment(settings().alphaMin, settings().alphaMax, 9)]);
				setSel(0);
				return;
			case "S":
				setNameBuf("");
				setMode("name");
				return;
			case "L":
				setPresets(listAlphaPresets());
				setPresetSel(0);
				setMode("load");
				return;
		}
		if (key.sequence === "S") {
			setNameBuf("");
			setMode("name");
		} else if (key.sequence === "L") {
			setPresets(listAlphaPresets());
			setMode("load");
		}
	});

	const fieldColor = (f: Field) => (field() === f ? "#00ff88" : "#c8d0dc");

	return (
		<Show when={state.alphaDistOpen}>
			<box
				position="absolute"
				top={0}
				left={0}
				width="100%"
				height="100%"
				zIndex={92}
				flexDirection="column"
				alignItems="center"
				justifyContent="center"
			>
			<box
				border
				borderColor="#00d0ff"
				backgroundColor="#0a0a1a"
				flexDirection="column"
				padding={1}
				width="72%"
				title="Alpha Point Distribution"
				titleAlignment="center"
			>
				<text fg="#8a94a4" flexShrink={0}>
					Place polar points per region — fine where the physics is
					interesting, coarse elsewhere. Shared by every engine.
				</text>
				<box height={1} flexShrink={0} />

				{/* Segment table */}
				<box flexDirection="row" flexShrink={0}>
					<text fg="#556">{"  segment".padEnd(10)}</text>
					<text fg="#556">{"start".padEnd(10)}</text>
					<text fg="#556">{"end".padEnd(10)}</text>
					<text fg="#556">{"count".padEnd(10)}</text>
					<text fg="#556">spacing</text>
				</box>
				<For each={segs()}>
					{(s, i) => {
						const n = Math.max(1, Math.round(s.count));
						const spacing = n > 1 ? Math.abs(s.end - s.start) / (n - 1) : 0;
						const active = () => i() === sel();
						return (
							<box flexDirection="row" flexShrink={0}>
								<text fg={active() ? "#00d0ff" : "#666"}>
									{(active() ? "> " : "  ") + `#${i() + 1}`.padEnd(8)}
								</text>
								<text fg={active() && field() === "start" ? fieldColor("start") : "#c8d0dc"}>
									{`${s.start}°`.padEnd(10)}
								</text>
								<text fg={active() && field() === "end" ? fieldColor("end") : "#c8d0dc"}>
									{`${s.end}°`.padEnd(10)}
								</text>
								<text fg={active() && field() === "count" ? fieldColor("count") : "#c8d0dc"}>
									{`${n}`.padEnd(10)}
								</text>
								<text fg="#888">{n > 1 ? `${spacing.toFixed(2)}°` : "—"}</text>
							</box>
						);
					}}
				</For>

				<box height={1} flexShrink={0} />
				{/* Live number-line preview */}
				<text fg="#556" flexShrink={0}>
					{alphas().length} total points ({totalPoints(segs())} after de-dupe) ·{" "}
					{numberLine().lo}° → {numberLine().hi}°
				</text>
				<text fg="#22dd77" flexShrink={0}>
					{numberLine().line}
				</text>

				<box height={1} flexShrink={0} />

				{/* Mode-specific footer */}
				<Show when={mode() === "load"}>
					<box flexDirection="column" flexShrink={0} marginTop={1}>
						<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
							Load preset (j/k · Enter load · d delete · Esc back)
						</text>
						<Show
							when={presets().length}
							fallback={<text fg="#666">No saved presets yet — build one and press S.</text>}
						>
							<For each={presets()}>
								{(p, i) => (
									<text fg={i() === presetSel() ? "#00ff88" : "#c8d0dc"}>
										{(i() === presetSel() ? "> " : "  ") + p.name} ·{" "}
										{p.segments.length} seg · {distributeAlphas(p.segments).length} pts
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
						j/k segment · Tab field · h/l adjust · a add · d delete · u
						uniform · S save · L load · Enter apply · Esc cancel
					</text>
				</Show>
			</box>
			</box>
		</Show>
	);
}
