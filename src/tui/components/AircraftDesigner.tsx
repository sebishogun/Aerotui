/**
 * Aircraft Designer — the composite "design pop window" for building a WHOLE
 * airframe: a main wing (with an airfoil), an optional fuselage, and optional
 * horizontal / vertical tails. Watch a live shaded preview of the assembled
 * aircraft, then build the real OpenVSP model (`onBuild`) — one model, ready for
 * the 3D wireframe, VSPAERO and (via a section) CFD. Opens with `A` in the VSP
 * Create view; registered in BLOCKING_OVERLAYS.
 *
 * Editing: j/k pick a row (Wing / Fuselage / H-Tail / V-Tail), Tab cycles the
 * field, h/l adjusts it (toggles enable on/off for the tails + fuselage), Enter
 * builds, Esc closes.
 */
import { TextAttributes } from "@opentui/core";
import { For, Show, createMemo, createSignal } from "solid-js";
import { computeBounds } from "../../visualization/gpu-renderer";
import { orientSpanHorizontal, trianglesToPositions } from "../../visualization/fea-preview";
import { buildFeaGrid } from "../../visualization/scene-grid";
import { type AircraftPreset, presetToTriangles } from "../../integrations/openvsp/param-geometry";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { closeAircraftDesigner, requestAirfoilPick, state } from "../stores/appStore";
import { KittySceneImage, type SceneLayer } from "./KittySceneImage";
import type { LineLayer } from "../../visualization/mesh-raster";

/** Common wing airfoils to cycle (all resolve via the NACA generator). */
const AIRFOILS = [
	"NACA 2412", "NACA 0012", "NACA 4412", "NACA 23012", "NACA 0015",
	"NACA 2415", "NACA 4415", "NACA 6412", "NACA 0009", "NACA 0006",
];

const r1 = (n: number): number => Math.round(n * 10) / 10;
const nextAirfoil = (a: string, d: number): string => {
	const i = AIRFOILS.indexOf(a);
	const j = i < 0 ? 0 : (i + d + AIRFOILS.length) % AIRFOILS.length;
	return AIRFOILS[j];
};

interface WingState { airfoil: string; span: number; root: number; tip: number; sweep: number; dihedral: number }
interface FuseState { enabled: boolean; length: number; diameter: number }
interface TailState { enabled: boolean; span: number; chord: number }

// The four editable rows and their fields (drives j/k rows + Tab fields).
const ROWS = ["Wing", "Fuselage", "H-Tail", "V-Tail"] as const;
const FIELDS: Record<number, string[]> = {
	0: ["airfoil", "span", "root", "tip", "sweep", "dihedral"],
	1: ["enabled", "length", "diameter"],
	2: ["enabled", "span", "chord"],
	3: ["enabled", "span", "chord"],
};

export function AircraftDesigner(props: {
	onBuild: (name: string, preset: AircraftPreset, wingAirfoil: string) => Promise<{ ok: boolean; error?: string }>;
}) {
	const [name] = createSignal("MyAircraft");
	const [wing, setWing] = createSignal<WingState>({ airfoil: "NACA 2412", span: 9, root: 1.4, tip: 0.7, sweep: 3, dihedral: 4 });
	const [fuse, setFuse] = createSignal<FuseState>({ enabled: true, length: 7, diameter: 1.0 });
	const [hTail, setHTail] = createSignal<TailState>({ enabled: true, span: 3, chord: 0.7 });
	const [vTail, setVTail] = createSignal<TailState>({ enabled: true, span: 1.2, chord: 0.7 });
	const [sel, setSel] = createSignal(0);
	const [field, setField] = createSignal(0);
	const [building, setBuilding] = createSignal(false);
	const [msg, setMsg] = createSignal("");
	const [yaw] = createSignal(0.6);
	const [pitch] = createSignal(0.5);
	const [layoutTick, setLayoutTick] = createSignal(0);

	// Tails sit aft — behind the fuselage (or ~3× the wing chord back if no fuselage).
	const tailX = (): number => (fuse().enabled ? r1(fuse().length * 0.82) : r1(wing().root * 3));

	const preset = createMemo<AircraftPreset>(() => {
		const w = wing();
		return {
			wing: { name: "Wing", span: w.span, rootChord: w.root, tipChord: w.tip, sweep: w.sweep, dihedral: w.dihedral },
			hTail: hTail().enabled
				? { name: "HTail", span: hTail().span, rootChord: hTail().chord, tipChord: r1(hTail().chord * 0.6), xLoc: tailX() }
				: undefined,
			vTail: vTail().enabled
				? { name: "VTail", span: vTail().span, rootChord: vTail().chord, tipChord: r1(vTail().chord * 0.6), xLoc: tailX(), vertical: true }
				: undefined,
			fuselage: fuse().enabled ? { name: "Fuselage", length: fuse().length, diameter: fuse().diameter } : undefined,
		};
	});

	// Rough planform readout for feedback.
	const wingArea = createMemo(() => r1(wing().span * (wing().root + wing().tip) / 2));
	const overallLen = createMemo(() => (fuse().enabled ? fuse().length : r1(tailX() + hTail().chord)));

	// --- live shaded aircraft preview ---
	const positions = createMemo(() => orientSpanHorizontal(trianglesToPositions(presetToTriangles(preset()))));
	const bounds = createMemo(() => (positions().length ? computeBounds(positions()) : null));
	const layers = (): SceneLayer[] =>
		positions().length ? [{ mesh: { positions: positions() }, color: [0.64, 0.68, 0.74], shade: true }] : [];
	const gridLines = createMemo((): LineLayer[] => {
		const b = bounds();
		if (!b) return [];
		const g = buildFeaGrid(b);
		return [
			{ positions: g.grid, color: [0.3, 0.34, 0.42], alpha: 0.5 },
			{ positions: g.axisX, color: [0.9, 0.35, 0.35] },
			{ positions: g.axisY, color: [0.35, 0.9, 0.45] },
			{ positions: g.axisZ, color: [0.4, 0.55, 1.0] },
		];
	});

	// --- editing ---
	const adjust = (dir: number): void => {
		const f = FIELDS[sel()][field()];
		if (sel() === 0) {
			setWing((w) => {
				const n = { ...w };
				if (f === "airfoil") n.airfoil = nextAirfoil(w.airfoil, dir);
				else if (f === "span") n.span = Math.max(0.5, r1(w.span + dir * 0.5));
				else if (f === "root") n.root = Math.max(0.1, r1(w.root + dir * 0.1));
				else if (f === "tip") n.tip = Math.max(0.05, r1(w.tip + dir * 0.1));
				else if (f === "sweep") n.sweep = Math.max(-30, Math.min(60, r1(w.sweep + dir)));
				else n.dihedral = Math.max(-15, Math.min(30, r1(w.dihedral + dir)));
				return n;
			});
		} else if (sel() === 1) {
			setFuse((s) => {
				const n = { ...s };
				if (f === "enabled") n.enabled = dir > 0;
				else if (f === "length") n.length = Math.max(0.5, r1(s.length + dir * 0.5));
				else n.diameter = Math.max(0.1, r1(s.diameter + dir * 0.1));
				return n;
			});
		} else {
			const setT = sel() === 2 ? setHTail : setVTail;
			setT((s) => {
				const n = { ...s };
				if (f === "enabled") n.enabled = dir > 0;
				else if (f === "span") n.span = Math.max(0.2, r1(s.span + dir * 0.2));
				else n.chord = Math.max(0.1, r1(s.chord + dir * 0.1));
				return n;
			});
		}
	};

	const onAirfoilField = () => sel() === 0 && FIELDS[0][field()] === "airfoil";

	// Fields actually SHOWN for a row: a disabled part renders only its "enabled"
	// cell (the rest are under <Show when={enabled}>), so Tab must cycle within these
	// — otherwise it lands focus on hidden length/span/… fields and h/l edits a value
	// you can't see.
	const visibleFields = (row: number): string[] => {
		if (row === 0) return FIELDS[0];
		const on = row === 1 ? fuse().enabled : row === 2 ? hTail().enabled : vTail().enabled;
		return on ? FIELDS[row] : ["enabled"];
	};
	const openPicker = (): void =>
		requestAirfoilPick(wing().airfoil, (nm) => setWing((w) => ({ ...w, airfoil: nm })));

	const build = async (): Promise<void> => {
		setBuilding(true);
		setMsg("Building…");
		const res = await props.onBuild(name(), preset(), wing().airfoil);
		setBuilding(false);
		if (res.ok) closeAircraftDesigner();
		else setMsg(res.error ?? "build failed");
	};

	useGuardedKeyboard("aircraft-designer", (key) => {
		if (building()) return;
		if (key.name === "escape" || key.name === "q") return closeAircraftDesigner();
		if (key.name === "j" || key.name === "down") { setSel((s) => Math.min(ROWS.length - 1, s + 1)); setField(0); return; }
		if (key.name === "k" || key.name === "up") { setSel((s) => Math.max(0, s - 1)); setField(0); return; }
		if (key.name === "tab" || key.sequence === " ") {
			const vis = visibleFields(sel());
			const curName = FIELDS[sel()][field()];
			const nextName = vis[(Math.max(0, vis.indexOf(curName)) + 1) % vis.length];
			return void setField(FIELDS[sel()].indexOf(nextName));
		}
		if (key.name === "h" || key.name === "left") return adjust(-1);
		if (key.name === "l" || key.name === "right") return adjust(1);
		// On the airfoil field, Enter opens the FULL airfoil picker (search all 1,681);
		// everywhere else Enter builds. `b` always builds regardless of field.
		if (key.name === "return") return onAirfoilField() ? openPicker() : void build();
		if (key.name === "b") return void build();
	});

	// What h/l does for the currently-selected field — shown live so the controls
	// are never a mystery.
	const fieldHint = (): string => {
		const f = FIELDS[sel()][field()];
		if (f === "airfoil") return "h/l cycle · Enter: search all 1,681 airfoils";
		if (f === "enabled") return "h/l: turn this part off / on";
		return "h/l: decrease / increase";
	};

	const cell = (row: number, f: string, text: string) => {
		const on = () => sel() === row && FIELDS[row][field()] === f;
		return (
			<text fg={on() ? "#ffffff" : "#cccccc"} attributes={on() ? TextAttributes.BOLD : undefined}>
				{on() ? "‹" : " "}{text}{on() ? "›" : " "}
			</text>
		);
	};
	const rowHead = (row: number, label: string, enabled = true) => (
		<text
			fg={sel() === row ? "#00d0ff" : enabled ? "#8a94a4" : "#556"}
			attributes={sel() === row ? TextAttributes.BOLD : undefined}
		>
			{sel() === row ? "▸ " : "  "}{label}
		</text>
	);

	return (
		<Show when={state.aircraftDesignerOpen}>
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
					<text fg="#00d0ff" attributes={TextAttributes.BOLD}>Aircraft Designer</text>
					<box flexGrow={1} />
					<text fg="#556677">j/k pick row · Tab pick field · Esc close</text>
				</box>
				<box height={1} />
				<box flexDirection="row" flexGrow={1}>
					{/* ---- editor ---- */}
					<box flexDirection="column" width={52} flexShrink={0}>
						{/* Wing */}
						<box flexDirection="row">{rowHead(0, "Wing  ")}{cell(0, "airfoil", wing().airfoil)}</box>
						<box flexDirection="row">
							<text fg="#667">        </text>
							{cell(0, "span", `b ${wing().span}`)}{cell(0, "root", `cr ${wing().root}`)}{cell(0, "tip", `ct ${wing().tip}`)}
						</box>
						<box flexDirection="row">
							<text fg="#667">        </text>
							{cell(0, "sweep", `Λ ${wing().sweep}°`)}{cell(0, "dihedral", `Γ ${wing().dihedral}°`)}
						</box>
						<box height={1} />
						{/* Fuselage */}
						<box flexDirection="row">
							{rowHead(1, "Fuselage", fuse().enabled)}
							{cell(1, "enabled", fuse().enabled ? "ON" : "off")}
							<Show when={fuse().enabled}>
								{cell(1, "length", `L ${fuse().length}`)}{cell(1, "diameter", `D ${fuse().diameter}`)}
							</Show>
						</box>
						<box height={1} />
						{/* H-Tail */}
						<box flexDirection="row">
							{rowHead(2, "H-Tail  ", hTail().enabled)}
							{cell(2, "enabled", hTail().enabled ? "ON" : "off")}
							<Show when={hTail().enabled}>
								{cell(2, "span", `b ${hTail().span}`)}{cell(2, "chord", `c ${hTail().chord}`)}
							</Show>
						</box>
						{/* V-Tail */}
						<box flexDirection="row">
							{rowHead(3, "V-Tail  ", vTail().enabled)}
							{cell(3, "enabled", vTail().enabled ? "ON" : "off")}
							<Show when={vTail().enabled}>
								{cell(3, "span", `b ${vTail().span}`)}{cell(3, "chord", `c ${vTail().chord}`)}
							</Show>
						</box>
						<box height={1} />
						<text fg="#88aaff">
							wing area {wingArea()} m² · length {overallLen()} m
						</text>
						<box height={1} />
						{/* Contextual control legend — what the current field does, so the
						    controls are never a mystery. */}
						<text fg="#ffcc00">▸ this field: {fieldHint()}</text>
						<text fg="#00d0ff" attributes={TextAttributes.BOLD}>b or Enter — build this aircraft</text>
						<text fg="#667">
							build → becomes the working model (survives tab switches; resets on quit).
						</text>
						<text fg="#667">save to a .vsp3 from the Model view · analyze with a→p · C on Model → CFD</text>
						<Show when={msg()}>
							<text fg={building() ? "#ffcc00" : "#ff6666"}>{building() ? "⏳ " : ""}{msg()}</text>
						</Show>
					</box>
					{/* ---- live aircraft preview ---- */}
					<box
						id="aircraft-designer-preview"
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
						boxId="aircraft-designer-preview"
						imageId={4726}
						active={() => state.aircraftDesignerOpen && !state.airfoilPickerOpen}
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
