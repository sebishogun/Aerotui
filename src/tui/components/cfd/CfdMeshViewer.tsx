import { type BoxRenderable, TextAttributes } from "@opentui/core";
import { For, Show, batch, createEffect, createMemo, createSignal } from "solid-js";
import type { PreparedCfdMeshPreview } from "../../../integrations/cfd/mesh/prepare-preview";
import { CFD_MESH_GRADING_COLORS, createCfdMeshScene, fitCfdMeshCamera, renderCfdMeshBraille,
	renderCfdMeshPixels, zoomCfdMeshCamera, type CfdMeshCamera, type CfdMeshDrawStats, type CfdMeshRegion } from "../../../visualization/cfd-mesh";
import { PixelBuffer } from "../../../visualization/kitty-airfoil-renderer";
import { getProtocol } from "../../../visualization/graphics-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../../visualization/terminal-graphics-detect";
import { displayState } from "../../stores/appStore";
import { KittyPlotImage } from "../KittyPlotImage";

interface MeshViewerKey { readonly name?: string; readonly ctrl?: boolean }
interface MeshViewerProps {
	readonly preview: () => PreparedCfdMeshPreview | null;
	readonly active: () => boolean;
}
const length = (value: number): string => value < 0.001 || value >= 1000 ? value.toExponential(2) : Number(value.toPrecision(4)).toString();

export function createCfdMeshViewer(props: MeshViewerProps) {
	const [size, setSize] = createSignal({ cols: 40, rows: 12 });
	const [layoutTick, setLayoutTick] = createSignal(0);
	const [camera, setCamera] = createSignal<CfdMeshCamera | null>(null);
	const [region, setRegion] = createSignal<CfdMeshRegion | null>("model");
	const [grading, setGrading] = createSignal(false);
	const [selectedCell, setSelectedCell] = createSignal<number>();
	const [pixelStats, setPixelStats] = createSignal<CfdMeshDrawStats>({ drawnEdges: 0, hiddenSubpixelEdges: 0 });
	let host: BoxRenderable | undefined;
	const sceneState = createMemo(() => {
		const preview = props.preview();
		try { return { scene: preview ? createCfdMeshScene(preview.mesh, preview.geometry, preview.chord) : null, error: null }; }
		catch (error) { return { scene: null, error: String(error) }; }
	});
	const scene = () => sceneState().scene;
	const aspect = () => size().rows * 2 / size().cols;
	createEffect(() => {
		props.preview();
		batch(() => { setRegion("model"); setSelectedCell(undefined); setGrading(false); });
	});
	createEffect(() => {
		const current = scene(), fit = region(), ratio = aspect();
		if (!current) setCamera(null);
		else if (fit) setCamera(fitCfdMeshCamera(current, fit, ratio));
	});
	const inlineGraphics = () => displayState.mode === "graphics" && isInlineGraphicsProtocol(getProtocol());
	const drawOptions = () => ({ grading: grading(), selectedCell: selectedCell() });
	const textFrame = createMemo(() => {
		const current = scene(), view = camera();
		return current && view && props.active() && !inlineGraphics()
			? renderCfdMeshBraille(current, view, size().cols, size().rows, drawOptions()) : null;
	});
	const stats = () => textFrame()?.stats ?? pixelStats();
	const fit = (target: CfdMeshRegion): void => {
		const current = scene(); if (!current) return;
		batch(() => { setRegion(target); setCamera(fitCfdMeshCamera(current, target, aspect()));
			setSelectedCell(target === "grading" ? current.greatestGradingCell : undefined);
			if (target === "grading") setGrading(true); });
	};
	const handleKey = (key: MeshViewerKey, engaged: boolean): boolean => {
		const current = scene(), view = camera();
		if (!props.active() || !engaged || !current || !view || key.ctrl) return false;
		const name = key.name?.toLowerCase();
		if (name === "home" || name === "end" || name === "pageup" || name === "pagedown" || name === "g") {
			fit(name === "home" ? "model" : name === "end" ? "domain" : name === "pageup" ? "leading" : name === "pagedown" ? "trailing" : "grading");
			return true;
		}
		if (name === "c") { setGrading(value => !value); return true; }
		if (["+", "=", "equal", "-", "minus"].includes(name ?? "")) {
			batch(() => { setRegion(null); setCamera(zoomCfdMeshCamera(current, view, name === "-" || name === "minus" ? 1.5 : 1 / 1.5)); });
			return true;
		}
		if (["h", "left", "j", "down", "k", "up", "l", "right"].includes(name ?? "")) {
			const domain = current.domainBounds, margin = Math.max(domain.maxX - domain.minX, domain.maxZ - domain.minZ);
			const dx = name === "h" || name === "left" ? -1 : name === "l" || name === "right" ? 1 : 0;
			const dz = name === "j" || name === "down" ? -1 : name === "k" || name === "up" ? 1 : 0;
			batch(() => { setRegion(null); setCamera({ ...view,
				x: Math.max(domain.minX - margin, Math.min(domain.maxX + margin, view.x + dx * view.width * 0.12)),
				z: Math.max(domain.minZ - margin, Math.min(domain.maxZ + margin, view.z + dz * view.width * 0.12)) }); });
			return true;
		}
		return false;
	};
	const view = () => <box flexDirection="column" flexGrow={1} minHeight={0}>
		<Show when={props.preview()}>{(preview: () => PreparedCfdMeshPreview) => <box flexDirection="column" flexShrink={0}>
			<text fg="#55d5df" attributes={TextAttributes.BOLD}>Mesh · {preview().preset} · {preview().mesh.inspection.cellCount.toLocaleString()} cells</text>
			<text fg="#aaaaaa">2D section · chord {length(preview().chord)} m</text>
			<Show when={preview().mesh.qualityFailure}><text fg="#ffaa44">{preview().mesh.qualityFailure}</text></Show>
		</box>}</Show>
		<Show when={grading()}><box flexDirection="row" flexShrink={0}>
			<text fg="#aaaaaa">Ratio 1 </text><For each={CFD_MESH_GRADING_COLORS.filter((_, i) => i % 4 === 0)}>{color => <text fg={color}>█</text>}</For>
			<text fg="#aaaaaa"> {scene()?.mesh.maximumAdjacentVolumeRatio.toPrecision(3)}</text>
		</box></Show>
		<Show when={sceneState().error}><text fg="#ffaa44">{sceneState().error}</text></Show>
		<box id="cfd-mesh-box" ref={node => { host = node; }} flexDirection="column" flexGrow={1} minHeight={1}
			onSizeChange={() => { setSize({ cols: Math.max(1, Math.floor(host?.width ?? 40)), rows: Math.max(1, Math.floor(host?.height ?? 12)) }); setLayoutTick(value => value + 1); }}>
			<Show when={textFrame()}>{(frame: () => ReturnType<typeof renderCfdMeshBraille>) => <For each={frame().lines}>{runs => <text wrapMode="none" flexShrink={0}>
				<For each={runs}>{run => <span style={{ fg: run.color }}>{run.text}</span>}</For>
			</text>}</For>}</Show>
		</box>
		<text fg="#aaaaaa">View width: {camera() ? length(camera()!.width) : "—"} m</text>
		<Show when={stats().hiddenSubpixelEdges > 0}><text fg="#777777">Subpixel edges hidden; zoom for detail</text></Show>
		<KittyPlotImage spec={() => null} boxId="cfd-mesh-box" imageId={4710} layoutTick={layoutTick}
			active={() => props.active() && !!scene() && !!camera()} supersample={() => 1}
			renderBuffer={(width, height) => {
				const current = scene(), view = camera(), options = drawOptions();
				// KittyPlotImage calls 1x1 to track dependencies without painting.
				if (!current || !view || width === 1 || height === 1) return new PixelBuffer(1, 1);
				const rendered = renderCfdMeshPixels(current, view, width, height, options);
				setPixelStats(rendered.stats); return rendered.buffer;
			}} />
	</box>;
	const details = () => <box flexDirection="column" flexShrink={0}>
		<text fg="#00aaff">Mesh controls</text>
		<text>m: return · Shift+M: remesh</text><text>Arrows / hjkl: pan</text><text>+ / -: zoom</text>
		<text>Home: fit model</text><text>End: fit whole domain</text><text>PgUp: leading edge</text><text>PgDn: trailing edge</text>
		<text>c: neighbour ratio colour</text><text>g: largest grading jump</text><text>Esc: leave panel</text><text>r: run point</text>
		<text fg="#eeeeee">White: selected model</text><text fg="#777777">Enter Main to navigate</text>
		<Show when={props.preview()}>{(preview: () => PreparedCfdMeshPreview) => <box flexDirection="column" flexShrink={0}>
			<text fg="#00aaff">Mesh measurements</text>
			<text>Neighbour volume ratio: {preview().mesh.maximumAdjacentVolumeRatio.toPrecision(4)}</text>
			<text>Skewness: {preview().mesh.inspection.maximumSkewness?.toPrecision(4) ?? "unavailable"}</text>
			<text>Non-orthogonality: {preview().mesh.inspection.maximumNonOrthogonality === undefined ? "unavailable" : `${preview().mesh.inspection.maximumNonOrthogonality}°`}</text>
			<text fg="#777777">{preview().files.generatorVersion} · {preview().mesh.inspection.digest.slice(0, 10)}</text>
			<text fg="#777777">Mesh inspection does not establish CFD accuracy.</text>
		</box>}</Show>
	</box>;
	return { view, details, handleKey, camera, grading, selectedCell };
}
