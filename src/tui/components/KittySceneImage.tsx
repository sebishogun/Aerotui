/**
 * Reusable kitty/sixel scene painter — CPU-rasterises one or more triangle-mesh
 * layers (viridis-coloured by scalar, or solid) with a shared camera and paints
 * the result into a host box via the terminal's graphics protocol (kitty z-index
 * placement, or sixel). The first layer is the opaque base (e.g. the CFD pressure
 * field or a solid model); later layers draw on top (glyphs, streamlines).
 *
 * It renders on the CPU — NOT the GPU — on purpose: bun-webgpu's async readback
 * (mapAsync) needs the device polled, and inside the OpenTUI render loop that
 * polling starves and the render hangs forever. CPU rasterisation is synchronous,
 * works on machines with no usable GPU (e.g. integrated APUs), and is fast enough
 * at terminal resolution (~10-30 ms).
 *
 * The host box is often rendered conditionally (a <Show>), so it can still be
 * 1×1 (un-laid-out) the instant the data arrives; the painter therefore RETRIES
 * the measurement for a short window until the box has real dimensions.
 */
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import { getTheme } from "../../config/theme";
import type { Bounds, GpuMesh } from "../../visualization/gpu-renderer";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import { deleteKittyImage } from "../../visualization/kitty-airfoil-renderer";
import {
	type LineLayer,
	type RasterLayer,
	rasterizeScene,
} from "../../visualization/mesh-raster";
import { rgbaToPositionedGraphics } from "../../visualization/sixel-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../visualization/terminal-graphics-detect";
import {
	displayState,
	isAnyOverlayOpen,
	layoutEpoch,
} from "../stores/appStore";
import {
	type KittyPlacement,
	cellGridPaintDelayMs,
	clearCellGridImage,
	computePreviewPlacement,
	samePlacement,
} from "../utils/preview-placement";

/** One scene layer: a mesh, optionally a solid colour when it has no scalars. */
export interface SceneLayer {
	mesh: GpuMesh;
	color?: [number, number, number];
	/** flat-shade a solid layer by its face normals (3D form, not a flat cutout) */
	shade?: boolean;
}

function writeTerminalRaw(
	renderer: ReturnType<typeof useRenderer>,
	data: string,
): void {
	const internal = renderer as unknown as {
		realStdoutWrite?: (
			this: typeof process.stdout,
			chunk: string,
			encoding?: BufferEncoding,
		) => boolean;
	};
	if (typeof internal.realStdoutWrite === "function") {
		internal.realStdoutWrite.call(process.stdout, data, "utf8");
		return;
	}
	process.stdout.write(data);
}

interface KittySceneImageProps {
	/** [base (opaque), ...overlays]; empty clears. */
	layers: () => SceneLayer[];
	boxId: string;
	imageId: number;
	active: () => boolean;
	yaw: () => number;
	pitch: () => number;
	/** zoom factor (>1 = closer/bigger); default 1. */
	zoom?: () => number;
	/** line overlays (grid, axes) drawn behind the mesh. */
	lines?: () => LineLayer[];
	/** shared camera framing (defaults to the base layer's bounds) */
	fitBounds?: () => Bounds | null | undefined;
	layoutTick?: () => number;
	/** paint even while an overlay is open — for a scene that lives INSIDE one. */
	paintOverOverlay?: boolean;
}

export function KittySceneImage(props: KittySceneImageProps): null {
	const renderer = useRenderer();
	let activeImageId: number | null = null;
	let activeCellRect: KittyPlacement | null = null;
	let lastThemeId: string | null = null;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	let throttleTimer: ReturnType<typeof setTimeout> | undefined;
	let lastPaintAt = 0;
	let retries = 0;

	const clear = (): void => {
		if (retryTimer) clearTimeout(retryTimer);
		if (settleTimer) clearTimeout(settleTimer);
		if (throttleTimer) clearTimeout(throttleTimer);
		retryTimer = undefined;
		settleTimer = undefined;
		throttleTimer = undefined;
		if (activeImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeImageId));
			activeImageId = null;
		}
		if (activeCellRect !== null) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
		}
	};

	// Measure → rasterise at `ss`× supersampling → write to the terminal NOW.
	// Re-reads the accessors so each paint uses the CURRENT yaw/pitch/zoom. Returns
	// "not-laid-out" so the caller can retry until the host box has real dimensions.
	const paintNow = (ss: number): "painted" | "cleared" | "not-laid-out" => {
		const layers = props.layers();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const drawable =
			props.active() &&
			mode === "graphics" &&
			isInlineGraphicsProtocol(protocol) &&
			layers.length > 0 &&
			layers[0].mesh.positions.length > 0 &&
			(props.paintOverOverlay || !isAnyOverlayOpen());
		if (!drawable) {
			clear();
			return "cleared";
		}

		const box = renderer.root.findDescendantById(props.boxId);
		const placement = box ? computePreviewPlacement(box) : null;
		if (!placement || placement.rows < 4 || placement.cols < 4) return "not-laid-out";
		retries = 0;

		if (protocol !== "kitty" && activeCellRect !== null && !samePlacement(activeCellRect, placement)) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
			return "not-laid-out";
		}

		// Output ≈ the box's pixel size (kitty/iip rescale via cell spans; sixel paints 1:1).
		const W = Math.max(120, Math.round(placement.cols * 9));
		const H = Math.max(90, Math.round(placement.rows * 18));
		const rasterLayers: RasterLayer[] = layers.map((layer, idx) => ({
			positions: layer.mesh.positions,
			scalars: layer.mesh.scalars,
			color: layer.color,
			shade: layer.shade,
			overlay: idx > 0,
		}));
		const data = rasterizeScene(rasterLayers, {
			width: W,
			height: H,
			yaw: props.yaw(),
			pitch: props.pitch(),
			zoom: props.zoom?.(),
			lines: props.lines?.(),
			fitBounds: props.fitBounds?.() ?? undefined,
			background: [0.039, 0.039, 0.102],
			supersample: ss,
		});
		const img = { data, width: W, height: H };
		const overlay = rgbaToPositionedGraphics(img, protocol, placement.row, placement.col, {
			cols: placement.cols,
			rows: placement.rows,
			zIndex: 10,
			imageId: props.imageId,
		});
		const preDelete = protocol === "kitty" ? deleteKittyImage(props.imageId) : "";
		writeTerminalRaw(renderer, preDelete + overlay);
		activeImageId = protocol === "kitty" ? props.imageId : null;
		activeCellRect = protocol !== "kitty" ? placement : null;
		lastPaintAt = Date.now();
		return "painted";
	};

	// One ss=1 (fast) paint + schedule the ss=2 (crisp) re-paint once rotation
	// settles. Retries briefly while the box has no real size yet.
	const paintFastThenSettle = (): void => {
		const r = paintNow(1);
		if (r === "not-laid-out") {
			if (retries++ < 12) {
				if (retryTimer) clearTimeout(retryTimer);
				retryTimer = setTimeout(paintFastThenSettle, 50);
			}
			return;
		}
		if (r === "cleared") return;
		if (settleTimer) clearTimeout(settleTimer);
		settleTimer = setTimeout(() => paintNow(2), 160);
	};

	// THROTTLE, not debounce. The old code reset a 16 ms write timer on every
	// change, so during continuous rotation (held arrow / mouse-drag) NOTHING drew
	// until input stopped — "rotates on release". Throttling paints intermediate
	// frames at ~25 fps while the input keeps coming, with a trailing paint so the
	// final orientation is never dropped.
	const PAINT_MIN_INTERVAL = 40;
	const requestPaint = (deferMs = 0): void => {
		if (deferMs > 0) {
			if (throttleTimer) clearTimeout(throttleTimer);
			throttleTimer = setTimeout(() => {
				throttleTimer = undefined;
				paintFastThenSettle();
			}, deferMs);
			return;
		}
		const since = Date.now() - lastPaintAt;
		if (since >= PAINT_MIN_INTERVAL) {
			if (throttleTimer) {
				clearTimeout(throttleTimer);
				throttleTimer = undefined;
			}
			paintFastThenSettle();
		} else if (!throttleTimer) {
			throttleTimer = setTimeout(() => {
				throttleTimer = undefined;
				paintFastThenSettle();
			}, PAINT_MIN_INTERVAL - since);
		}
	};

	createEffect(() => {
		// Track reactive deps so the paint re-runs when any change.
		props.layoutTick?.();
		void layoutEpoch(); // re-measure + re-paint after a window resize settles
		const themeId = getTheme().name;
		const themeChanged = lastThemeId !== null && lastThemeId !== themeId;
		lastThemeId = themeId;
		props.layers();
		props.yaw();
		props.pitch();
		props.zoom?.();
		props.lines?.();
		props.active();
		void displayState.mode;
		// A new change cancels a pending crisp/retry paint; the throttle keeps the
		// live repaint rate bounded while showing intermediate frames.
		if (settleTimer) {
			clearTimeout(settleTimer);
			settleTimer = undefined;
		}
		if (retryTimer) {
			clearTimeout(retryTimer);
			retryTimer = undefined;
		}
		retries = 0;
		const isActive = props.active();
		const overlayBlocks = props.paintOverOverlay ? false : isAnyOverlayOpen();
		if (!isActive || overlayBlocks || displayState.mode !== "graphics") {
			clear();
			return;
		}
		const protocol = getProtocol();
		const isCellGrid = protocol === "sixel" || protocol === "iterm";
		const needsDefer =
			isCellGrid &&
			(activeCellRect === null || themeChanged || cellGridPaintDelayMs() > 0);
		requestPaint(needsDefer ? Math.max(45, cellGridPaintDelayMs()) : 0);
	});

	onCleanup(clear);
	return null;
}
