/** The retained OpenFOAM field viewer, scoped to one case and async generation. */
import { For, Show, batch, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { extractSurfaceField, extractVolumeField, extractStreamlines, extractVelocityGlyphs, type SurfaceField } from "../../../integrations/openfoam/service";
import type { VizMesh } from "../../../integrations/openfoam/field-viz";
import { getProtocol } from "../../../visualization/graphics-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../../visualization/terminal-graphics-detect";
import { displayState } from "../../stores/appStore";
import { computeBounds } from "../../../visualization/gpu-renderer";
import { KittySceneImage, type SceneLayer } from "../KittySceneImage";
import { createDragRotate } from "../../utils/drag-rotate";

interface FieldViewerProps {
	caseDir(): string | null;
	fields(): readonly string[];
	external(): boolean;
	active(): boolean;
	message(text: string): void;
}
export interface CfdFieldKey { name?: string; shift?: boolean; ctrl?: boolean; }
const units: Record<string, string> = { p: "Pa", U: "m/s", Ma: "" };
function viridisHex(t: number): string {
	const a = t < 0.5 ? [0.27, 0, 0.33] : [0.13, 0.57, 0.55];
	const b = t < 0.5 ? [0.13, 0.57, 0.55] : [0.99, 0.91, 0.14], u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
	return `#${a.map((v, i) => Math.round((v + (b[i] - v) * u) * 255).toString(16).padStart(2, "0")).join("")}`;
}

export function createCfdFieldViewer(props: FieldViewerProps) {
	const [mode, setMode] = createSignal<"none" | "surface" | "volume">("none");
	const [field, setField] = createSignal("p"), [data, setData] = createSignal<SurfaceField | null>(null);
	const [error, setError] = createSignal<string | null>(null), [loading, setLoading] = createSignal(false);
	const [yaw, setYaw] = createSignal(0.15), [pitch, setPitch] = createSignal(-1.35), [layoutTick, setLayoutTick] = createSignal(0);
	const [glyphs, setGlyphs] = createSignal<VizMesh | null>(null), [streams, setStreams] = createSignal<VizMesh | null>(null);
	const [showGlyphs, setShowGlyphs] = createSignal(false), [showStreams, setShowStreams] = createSignal(false);
	const drag = createDragRotate(setYaw, setPitch);
	let fieldGeneration = 0, glyphGeneration = 0, streamGeneration = 0;
	onCleanup(() => { fieldGeneration++; glyphGeneration++; streamGeneration++; });
	createEffect(() => {
		const path = props.caseDir(), external = props.external(), fields = props.fields();
		batch(() => {
			setField(fields.includes("p") ? "p" : fields[0] ?? "p"); setGlyphs(null); setStreams(null);
			if (!path) setMode("none");
			else if (external) { setMode("volume"); setYaw(0); setPitch(-Math.PI / 2); }
		});
	});
	createEffect(() => {
		const path = props.caseDir(), selectedMode = mode(), name = field(), generation = ++fieldGeneration;
		setData(null); setError(null); setLoading(!!path && selectedMode !== "none");
		if (!path || selectedMode === "none") return;
		void (selectedMode === "surface" ? extractSurfaceField(path, name) : extractVolumeField(path, name)).then(value => {
			if (generation === fieldGeneration) { setData(value); setLoading(false); }
		}).catch(failure => { if (generation === fieldGeneration) { setError(String(failure)); setLoading(false); } });
	});
	createEffect(() => {
		const path = props.caseDir(), enabled = showGlyphs() && mode() === "volume", generation = ++glyphGeneration;
		setGlyphs(null); if (!path || !enabled) return;
		void extractVelocityGlyphs(path).then(value => { if (generation === glyphGeneration) setGlyphs(value); })
			.catch(failure => { if (generation === glyphGeneration) setError(`Glyphs: ${String(failure)}`); });
	});
	createEffect(() => {
		const path = props.caseDir(), enabled = showStreams() && mode() === "volume", generation = ++streamGeneration;
		setStreams(null); if (!path || !enabled) return;
		void extractStreamlines(path).then(value => { if (generation === streamGeneration) setStreams(value); })
			.catch(failure => { if (generation === streamGeneration) setError(`Streamlines: ${String(failure)}`); });
	});
	const bounds = createMemo(() => data() ? computeBounds(data()!.positions) : null);
	const layers = (): SceneLayer[] => {
		const base = data(); if (!base) return [];
		const items: SceneLayer[] = [{ mesh: base }];
		if (mode() === "volume") {
			const s = streams(), g = glyphs();
			if (showStreams() && s) items.push({ mesh: { positions: s.positions, scalars: s.scalars } });
			if (showGlyphs() && g) items.push({ mesh: { positions: g.positions }, color: [0.95, 0.97, 1] });
		}
		return items;
	};
	const cycle = (): void => {
		if (!props.caseDir()) { props.message("Select an OpenFOAM result or load a case with :foam <path>"); return; }
		const next = mode() === "none" ? "surface" : mode() === "surface" ? "volume" : "none";
		batch(() => { setMode(next); setYaw(next === "surface" ? 0.15 : 0); setPitch(next === "surface" ? -1.35 : -Math.PI / 2); });
	};
	const handleKey = (key: CfdFieldKey, engaged: boolean): boolean => {
		if (key.ctrl) return false;
		if (key.name?.toLowerCase() === "f") {
			if (key.shift || key.name === "F") { const fields = props.fields(); if (fields.length) setField(fields[(fields.indexOf(field()) + 1) % fields.length]); }
			else cycle(); return true;
		}
		if (key.name === "g" || (key.name === "s" && !key.shift)) {
			if (mode() !== "volume") props.message("Press f to show the flow view before adding glyphs or streamlines");
			else if (key.name === "g") setShowGlyphs(value => !value); else setShowStreams(value => !value);
			return true;
		}
		if (!engaged || mode() === "none") return false;
		if (["h", "left", "l", "right"].includes(key.name ?? "")) { setYaw(value => value + (["h", "left"].includes(key.name!) ? -0.15 : 0.15)); return true; }
		if (["j", "down", "k", "up"].includes(key.name ?? "")) { setPitch(value => value + (["k", "up"].includes(key.name!) ? -0.12 : 0.12)); return true; }
		return false;
	};
	const inlineGraphics = () => displayState.mode === "graphics" && isInlineGraphicsProtocol(getProtocol());
	const view = () => (
		<box flexDirection="column" flexGrow={1} minHeight={0}>
			<text fg="#aaaaaa">{mode() === "surface" ? "Surface" : "Flow plane"}: {field()} {units[field()] ?? ""}</text>
			<Show when={data()}>{(value: () => SurfaceField) => <box flexDirection="row" flexShrink={0}>
				<text fg="#aaaaaa">{value().range[0].toPrecision(3)} </text>
				<For each={Array.from({ length: 16 })}>{(_, index) => <text fg={viridisHex(index() / 15)}>█</text>}</For>
				<text fg="#aaaaaa"> {value().range[1].toPrecision(3)}</text>
			</box>}</Show>
			<text fg="#777777">Arrows rotate · f view · Shift+F field</text>
			<Show when={mode() === "volume"}><text fg="#777777">g glyphs {showGlyphs() ? "on" : "off"} · s streamlines {showStreams() ? "on" : "off"}</text></Show>
			<Show when={loading()}><text fg="#ffaa44">Loading field…</text></Show>
			<Show when={error()}><text fg="#ffaa44">{error()}</text></Show>
			<Show when={data() && !inlineGraphics()}><text fg="#777777">Numeric field range above · v opens ParaView</text></Show>
			<box id="cfd-field-box" flexGrow={1} minHeight={1} onSizeChange={() => setLayoutTick(v => v + 1)}
				onMouseDown={drag.onMouseDown} onMouseDrag={drag.onMouseDrag} onMouseDragEnd={drag.onMouseDragEnd}>
			</box>
			<KittySceneImage layers={layers} boxId="cfd-field-box" imageId={4700} layoutTick={layoutTick}
				active={() => props.active() && mode() !== "none" && !!data()} fitBounds={bounds} yaw={yaw} pitch={pitch} />
		</box>
	);
	return { mode, view, handleKey };
}
