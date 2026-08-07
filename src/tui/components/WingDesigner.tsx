/**
 * Wing Designer — the composite "design pop window" for building a wing from
 * library airfoils. Add sections, pick each station's airfoil + chord, set each
 * segment's span/sweep/dihedral, watch a live shaded loft preview, then build the
 * real OpenVSP model (`onBuild`). Opens with W in the VSP tab; registered in
 * BLOCKING_OVERLAYS.
 *
 * Editing model: row 0 is the ROOT station (airfoil, chord); rows 1..N are
 * SECTIONS, each = the segment to the next station (span, sweep, dihedral) + that
 * station's airfoil + chord. j/k pick a row, Tab cycles the field, h/l adjusts it,
 * a/x add/remove a section, Enter/b builds, Esc closes.
 */
import { TextAttributes } from "@opentui/core";
import { For, Show, createEffect, createMemo, createResource, createSignal } from "solid-js";
import { createAirfoil } from "../../core/airfoil";
import { ensureDatabaseInitialized, getAirfoilDatabase } from "../../data/airfoil-database";
import { computeBounds } from "../../visualization/gpu-renderer";
import { orientSpanHorizontal, trianglesToPositions } from "../../visualization/fea-preview";
import { buildFeaGrid } from "../../visualization/scene-grid";
import {
	type WingDefinition,
	loftedWingSectionsToTriangles,
	stationAirfoilContour,
	stationFrames,
	validateWing,
	wingPlanform,
} from "../../integrations/openvsp/wing-builder";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeWingDesigner, requestAirfoilPick, setVspDesignerPreload, state } from "../stores/appStore";
import { KittySceneImage, type SceneLayer } from "./KittySceneImage";
import type { LineLayer } from "../../visualization/mesh-raster";

/** Common airfoils to cycle in the picker (all resolve via the NACA generator). */
const AIRFOILS = [
	"NACA 0012", "NACA 2412", "NACA 4412", "NACA 6412", "NACA 0009",
	"NACA 0015", "NACA 23012", "NACA 2415", "NACA 4415", "NACA 0006",
];

interface Section {
	span: number;
	sweep: number;
	dihedral: number;
	airfoil: string;
	chord: number;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;
const nextAirfoil = (a: string, d: number): string => {
	const i = AIRFOILS.indexOf(a);
	const j = i < 0 ? 0 : (i + d + AIRFOILS.length) % AIRFOILS.length;
	return AIRFOILS[j];
};

export function WingDesigner(props: {
	onBuild: (def: WingDefinition) => Promise<{ ok: boolean; error?: string }>;
}) {
	const [name, setName] = createSignal("DesignWing");
	const [rootAirfoil, setRootAirfoil] = createSignal("NACA 2412");
	const [rootChord, setRootChord] = createSignal(1.5);
	const [sections, setSections] = createSignal<Section[]>([
		{ span: 4, sweep: 3, dihedral: 3, airfoil: "NACA 0012", chord: 0.8 },
	]);
	const [sel, setSel] = createSignal(0); // 0 = root, 1..N = sections
	const [field, setField] = createSignal(0);
	const [building, setBuilding] = createSignal(false);
	const [msg, setMsg] = createSignal("");
	const [yaw] = createSignal(0.6);
	const [pitch] = createSignal(0.5);
	const [layoutTick, setLayoutTick] = createSignal(0);

	// --- inline airfoil type-in (an alternative to h/l cycling or the full picker) ---
	const [typing, setTyping] = createSignal(false);
	const [typeBuf, setTypeBuf] = createSignal("");
	const [allNames] = createResource(async () => {
		await ensureDatabaseInitialized();
		return getAirfoilDatabase().map((e) => e.name);
	});
	// Top matches for the current buffer — exact/prefix first, then substring.
	const suggestions = createMemo<string[]>(() => {
		const q = typeBuf().trim().toLowerCase();
		if (!q) return [];
		const names = allNames() ?? [];
		return names
			.map((n) => {
				const l = n.toLowerCase();
				return { n, s: l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : 3 };
			})
			.filter((x) => x.s < 3)
			.sort((a, b) => a.s - b.s)
			.slice(0, 5)
			.map((x) => x.n);
	});

	const rowCount = () => sections().length + 1;
	// Field lists per row kind.
	const fieldsFor = (row: number): string[] =>
		row === 0 ? ["airfoil", "chord"] : ["span", "sweep", "dihedral", "airfoil", "chord"];

	const def = createMemo<WingDefinition>(() => ({
		name: name(),
		stations: [
			{ airfoil: rootAirfoil(), chord: rootChord() },
			...sections().map((s) => ({ airfoil: s.airfoil, chord: s.chord })),
		],
		segments: sections().map((s) => ({ span: s.span, sweep: s.sweep, dihedral: s.dihedral })),
	}));
	const plan = createMemo(() => wingPlanform(def()));

	// One-shot parametric preload (filmstrip restore from the chat): when the
	// designer opens WITH a stored definition, load it into the editing state so
	// b/Enter rebuilds it as-is — the editable restore path. Consumed + cleared
	// on the first open, so a plain `W` open always starts from the defaults.
	createEffect(() => {
		if (!state.wingDesignerOpen) return;
		const preload = state.vspDesignerPreload;
		if (!preload) return;
		const root = preload.stations[0];
		if (root) {
			setName(preload.name);
			setRootAirfoil(root.airfoil);
			setRootChord(root.chord);
		}
		setSections(
			preload.segments.map((seg, i) => {
				const st = preload.stations[i + 1];
				return {
					span: seg.span,
					sweep: seg.sweep ?? 0,
					dihedral: seg.dihedral ?? 0,
					airfoil: st?.airfoil ?? "NACA 0012",
					chord: st?.chord ?? 0.8,
				};
			}),
		);
		setSel(0);
		setField(0);
		setMsg("");
		setVspDesignerPreload(null);
	});

	// --- live shaded loft preview ---
	const positions = createMemo(() => orientSpanHorizontal(trianglesToPositions(loftedWingSectionsToTriangles(def()))));
	const bounds = createMemo(() => (positions().length ? computeBounds(positions()) : null));
	const layers = (): SceneLayer[] =>
		positions().length ? [{ mesh: { positions: positions() }, color: [0.62, 0.66, 0.72], shade: true }] : [];
	// Outline the SELECTED station's airfoil on the model (bright amber, both
	// half-spans) so you see WHICH section you're editing and where along the span
	// the profile sits — "where it changes" made visible on the 3D model.
	const selectedOutline = createMemo((): LineLayer[] => {
		const d = def();
		const frames = stationFrames(d);
		const i = Math.min(sel(), frames.length - 1);
		const f = frames[i];
		const contour = stationAirfoilContour(d.stations[i]?.airfoil ?? "NACA 0012");
		if (!f || contour.length < 3) return [];
		const P = contour.length;
		// A HALO: the section outline with thickness scaled out so the ring floats
		// just outside the opaque skin (pokes above + below) — otherwise it's buried
		// in the surface and invisible. Reads from the top-down default view AND edge-on.
		const HALO = 1.6;
		const seg: number[] = [];
		for (const side of [1, -1] as const) {
			for (let p = 0; p < P; p++) {
				const [xa, ya] = contour[p];
				const [xb, yb] = contour[(p + 1) % P];
				seg.push(
					f.xLE + xa * f.chord, side * f.y, f.z + ya * f.chord * HALO,
					f.xLE + xb * f.chord, side * f.y, f.z + yb * f.chord * HALO,
				);
			}
		}
		return [{ positions: orientSpanHorizontal(new Float32Array(seg)), color: [1.0, 0.82, 0.1] }];
	});
	const gridLines = createMemo((): LineLayer[] => {
		const b = bounds();
		if (!b) return [];
		const g = buildFeaGrid(b);
		return [
			{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.5 },
			{ positions: g.axisX, color: [0.9, 0.35, 0.35] },
			{ positions: g.axisY, color: [0.35, 0.9, 0.45] },
			{ positions: g.axisZ, color: [0.4, 0.55, 1.0] },
			...selectedOutline(),
		];
	});

	// --- editing ---
	const adjust = (dir: number): void => {
		const f = fieldsFor(sel())[field()];
		if (sel() === 0) {
			if (f === "airfoil") setRootAirfoil((a) => nextAirfoil(a, dir));
			else setRootChord((c) => Math.max(0.05, r1(c + dir * 0.1)));
			return;
		}
		const i = sel() - 1;
		setSections((arr) =>
			arr.map((s, k) => {
				if (k !== i) return s;
				const n = { ...s };
				if (f === "span") n.span = Math.max(0.1, r1(s.span + dir * 0.5));
				else if (f === "sweep") n.sweep = Math.max(-45, Math.min(60, r1(s.sweep + dir * 1)));
				else if (f === "dihedral") n.dihedral = Math.max(-15, Math.min(30, r1(s.dihedral + dir * 1)));
				else if (f === "airfoil") n.airfoil = nextAirfoil(s.airfoil, dir);
				else n.chord = Math.max(0.05, r1(s.chord + dir * 0.1));
				return n;
			}),
		);
	};
	const addSection = (): void => {
		setSections((arr) => {
			const last = arr[arr.length - 1] ?? { span: 3, sweep: 5, dihedral: 2, airfoil: "NACA 0010", chord: 0.6 };
			return [...arr, { ...last, chord: Math.max(0.2, r1(last.chord * 0.7)) }];
		});
		// Select the new last section. setSections is synchronous, so sections().length
		// is ALREADY the new count (N+1) = the new section's row (root=0, sections=1..N+1).
		// rowCount() here would be N+2 — one past the end, leaving nothing selected.
		setSel(sections().length);
		setField(0);
	};
	const removeSection = (): void => {
		if (sections().length <= 1) return; // keep at least one segment
		const i = sel() - 1;
		if (i < 0) return;
		setSections((arr) => arr.filter((_, k) => k !== i));
		setSel((s) => Math.min(s, sections().length)); // clamp
	};

	const onAirfoilField = () => fieldsFor(sel())[field()] === "airfoil";
	const currentAirfoilName = (): string =>
		sel() === 0 ? rootAirfoil() : (sections()[sel() - 1]?.airfoil ?? "");
	const setAirfoilForSelected = (nm: string): void => {
		if (sel() === 0) return void setRootAirfoil(nm);
		const i = sel() - 1;
		setSections((arr) => arr.map((s, k) => (k === i ? { ...s, airfoil: nm } : s)));
	};
	const openPicker = (): void => {
		requestAirfoilPick(currentAirfoilName(), (nm) => setAirfoilForSelected(nm));
	};

	// Inline type-in: start empty, commit the exact name if it resolves (NACA / a
	// classic / a catalogue id), else the top search suggestion; Esc cancels.
	const startTyping = (): void => {
		setTypeBuf("");
		setMsg("");
		setTyping(true);
	};
	const commitTyping = (): void => {
		const raw = typeBuf().trim();
		let resolved: string | null = null;
		if (raw) {
			try {
				createAirfoil(raw);
				resolved = raw;
			} catch {
				resolved = suggestions()[0] ?? null;
			}
		}
		if (resolved) {
			setAirfoilForSelected(resolved);
			setTyping(false);
			setMsg("");
		} else {
			setMsg(`No airfoil matches "${raw}"`);
		}
	};

	const build = async (): Promise<void> => {
		const err = validateWing(def());
		if (err) {
			setMsg(err);
			return;
		}
		setBuilding(true);
		setMsg("Building…");
		const res = await props.onBuild(def());
		setBuilding(false);
		if (res.ok) closeWingDesigner();
		else setMsg(res.error ?? "build failed");
	};

	useGuardedKeyboard("wing-designer", (key) => {
		if (building()) return;
		// While typing an airfoil name, keystrokes build the buffer — nav is off until
		// Enter (commit the exact name or the top suggestion) or Esc (cancel).
		if (typing()) {
			if (key.name === "escape") return void setTyping(false);
			if (key.name === "return") return void commitTyping();
			if (key.name === "backspace") return void setTypeBuf((b) => b.slice(0, -1));
			const ch = key.sequence;
			if (ch && ch.length === 1 && !key.ctrl && !key.meta && ch >= " ")
				return void setTypeBuf((b) => b + ch);
			return;
		}
		if (key.name === "escape" || key.name === "q") return closeWingDesigner();
		// `i` on an airfoil field starts inline type-in.
		if (key.name === "i" && onAirfoilField()) return startTyping();
		if (key.name === "j" || key.name === "down") {
			setSel((s) => Math.min(rowCount() - 1, s + 1));
			setField(0);
			return;
		}
		if (key.name === "k" || key.name === "up") {
			setSel((s) => Math.max(0, s - 1));
			setField(0);
			return;
		}
		if (key.name === "tab" || key.sequence === " ")
			return void setField((f) => (f + 1) % fieldsFor(sel()).length);
		if (key.name === "h" || key.name === "left") return adjust(-1);
		if (key.name === "l" || key.name === "right") return adjust(1);
		if (key.name === "a") return addSection();
		if (key.name === "x") return removeSection();
		// Enter on an airfoil field opens the FULL picker (search all 1,681); else it
		// builds. `b` always builds.
		if (key.name === "return") return onAirfoilField() ? openPicker() : void build();
		if (key.name === "b") return void build();
	});

	const fieldHint = (): string => {
		const f = fieldsFor(sel())[field()];
		if (f === "airfoil") return "h/l cycle · i type a name · Enter: search all 1,681";
		return "h/l: decrease / increase";
	};

	const cell = (row: number, f: string, text: string) => {
		const on = () => sel() === row && fieldsFor(row)[field()] === f;
		return (
			<text fg={on() ? "#ffffff" : "#cccccc"} attributes={on() ? TextAttributes.BOLD : undefined}>
				{on() ? "‹" : " "}
				{text}
				{on() ? "›" : " "}
			</text>
		);
	};

	return (
		<Show when={state.wingDesignerOpen}>
			<box
				position="absolute"
				top={2}
				left={2}
				right={2}
				bottom={2}
				zIndex={200}
				border
				borderColor="#00aaff"
				backgroundColor="#0a0a1a"
				flexDirection="column"
				padding={1}
			>
				<box flexDirection="row" flexShrink={0}>
					<text fg="#00d0ff" attributes={TextAttributes.BOLD}>
						Wing Designer
					</text>
					<box flexGrow={1} />
					<text fg="#556677">
						j/k row · Tab field · a/x add/del section · Esc close
					</text>
				</box>
				<box height={1} />
				<box flexDirection="row" flexGrow={1}>
					{/* ---- section list ---- */}
					<box flexDirection="column" width={54} flexShrink={0}>
						{/* root */}
						<box flexDirection="row">
							<text fg={sel() === 0 ? "#00d0ff" : "#8a94a4"} attributes={sel() === 0 ? TextAttributes.BOLD : undefined}>
								{sel() === 0 ? "▸ " : "  "}
								Root
							</text>
							{cell(0, "airfoil", rootAirfoil())}
							<text fg="#667">  ·  </text>
							{cell(0, "chord", `${rootChord()} m`)}
						</box>
						<For each={sections()}>
							{(s, i) => {
								const row = () => i() + 1;
								const isSel = () => sel() === row();
								return (
									<box flexDirection="column">
										<box flexDirection="row">
											<text fg={isSel() ? "#00d0ff" : "#8a94a4"} attributes={isSel() ? TextAttributes.BOLD : undefined}>
												{isSel() ? "▸ " : "  "}
												Sec {row()}
											</text>
											{cell(row(), "span", `span ${s.span}`)}
											{cell(row(), "sweep", `Λ ${s.sweep}°`)}
											{cell(row(), "dihedral", `Γ ${s.dihedral}°`)}
										</box>
										<box flexDirection="row">
											<text fg="#667">        → </text>
											{cell(row(), "airfoil", s.airfoil)}
											<text fg="#667">  ·  </text>
											{cell(row(), "chord", `${s.chord} m`)}
										</box>
									</box>
								);
							}}
						</For>
						<box height={1} />
						<text fg="#88aaff">
							span {plan().span.toFixed(1)} m · area {plan().area.toFixed(1)} m² · MAC {plan().meanChord.toFixed(2)} m
						</text>
						<box height={1} />
						<Show
							when={typing()}
							fallback={<text fg="#ffcc00">▸ this field: {fieldHint()}</text>}
						>
							<box flexDirection="column">
								<text fg="#00ffaa" attributes={TextAttributes.BOLD}>⌨ type airfoil: {typeBuf() || "_"}▏</text>
								<text fg="#88ccff">
									{suggestions().length ? `→ ${suggestions().join("  ·  ")}` : "(keep typing — NACA 2412, e423, clark-y…)"}
								</text>
								<text fg="#667">Enter: use {suggestions()[0] ?? (typeBuf().trim() || "typed name")} · Esc cancel</text>
							</box>
						</Show>
						<text fg="#00d0ff" attributes={TextAttributes.BOLD}>b or Enter — build this wing</text>
						<text fg="#667">build → becomes the working model (survives tab switches; resets on quit).</text>
						<Show when={msg()}>
							<text fg={building() ? "#ffcc00" : "#ff6666"}>{building() ? "⏳ " : ""}{msg()}</text>
						</Show>
					</box>
					{/* ---- live loft preview ---- */}
					<box
						id="wing-designer-preview"
						flexGrow={1}
						marginLeft={2}
						onSizeChange={() => setLayoutTick((v) => v + 1)}
					>
						<Show when={!positions().length}>
							<text fg="#556">(preview)</text>
						</Show>
					</box>
					<KittySceneImage
						layers={layers}
						boxId="wing-designer-preview"
						imageId={4720}
						active={() => state.wingDesignerOpen && !state.airfoilPickerOpen}
						yaw={yaw}
						pitch={pitch}
						lines={gridLines}
						fitBounds={bounds}
						layoutTick={layoutTick}
						paintOverOverlay
					/>
				</box>
			</box>
		</Show>
	);
}
