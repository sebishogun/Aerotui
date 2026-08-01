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
import type { Bounds, GpuMesh } from "../../visualization/gpu-renderer";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	rgbaToPositionedKitty,
} from "../../visualization/kitty-airfoil-renderer";
import {
	type LineLayer,
	type RasterLayer,
	rasterizeScene,
} from "../../visualization/mesh-raster";
import { rgbaToPositionedSixel } from "../../visualization/sixel-airfoil-renderer";
import {
	displayState,
	isAnyOverlayOpen,
	layoutEpoch,
} from "../stores/appStore";
import { computePreviewPlacement } from "../utils/preview-placement";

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
}

export function KittySceneImage(props: KittySceneImageProps): null {
	const renderer = useRenderer();
	let activeImageId: number | null = null;
	let writeTimer: ReturnType<typeof setTimeout> | undefined;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	let retries = 0;

	const clear = (): void => {
		if (writeTimer) clearTimeout(writeTimer);
		if (retryTimer) clearTimeout(retryTimer);
		if (settleTimer) clearTimeout(settleTimer);
		writeTimer = undefined;
		retryTimer = undefined;
		settleTimer = undefined;
		if (activeImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeImageId));
			activeImageId = null;
		}
	};

	// Measure → rasterise at `ss`× supersampling → paint. Re-reads the accessors so
	// a retry/settle uses current state. Rotation paints at ss=1 (fast, low latency)
	// then re-paints at ss=2 once it settles (crisp when static).
	const tryPaint = (ss: number): void => {
		const layers = props.layers();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const drawable =
			props.active() &&
			mode === "graphics" &&
			(protocol === "kitty" || protocol === "sixel") &&
			layers.length > 0 &&
			layers[0].mesh.positions.length > 0 &&
			!isAnyOverlayOpen();
		if (!drawable) {
			clear();
			return;
		}

		const box = renderer.root.findDescendantById(props.boxId);
		const placement = box ? computePreviewPlacement(box) : null;
		if (!placement || placement.rows < 4 || placement.cols < 4) {
			// Box not laid out yet — retry briefly until it has real dimensions.
			if (retries++ < 12) {
				if (retryTimer) clearTimeout(retryTimer);
				retryTimer = setTimeout(() => tryPaint(ss), 50);
			}
			return;
		}
		retries = 0;

		// Output ≈ the box's pixel size (kitty rescales via c/r; sixel paints 1:1).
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

		// After a fast (ss=1) paint, schedule a crisp (ss=2) re-paint once it settles;
		// any new change cancels it, so active rotation stays at ss=1.
		if (settleTimer) clearTimeout(settleTimer);
		if (ss < 2) settleTimer = setTimeout(() => tryPaint(2), 160);

		if (writeTimer) clearTimeout(writeTimer);
		writeTimer = setTimeout(() => {
			if (!props.active() || isAnyOverlayOpen()) return;
			if (protocol === "sixel") {
				writeTerminalRaw(renderer, rgbaToPositionedSixel(img, placement.row, placement.col));
				activeImageId = null; // sixel isn't id-addressable
			} else {
				const overlay = rgbaToPositionedKitty(img, placement.row, placement.col, {
					cols: placement.cols,
					rows: placement.rows,
					zIndex: 10,
					imageId: props.imageId,
				});
				writeTerminalRaw(renderer, deleteKittyImage(props.imageId) + overlay);
				activeImageId = props.imageId;
			}
		}, 16);
	};

	createEffect(() => {
		// Track reactive deps so the paint re-runs when any change.
		props.layoutTick?.();
		void layoutEpoch(); // re-measure + re-paint after a window resize settles
		props.layers();
		props.yaw();
		props.pitch();
		props.zoom?.();
		props.lines?.();
		props.active();
		void displayState.mode;
		retries = 0;
		if (retryTimer) clearTimeout(retryTimer);
		if (settleTimer) clearTimeout(settleTimer);
		tryPaint(1); // fast first; tryPaint schedules the crisp ss=2 settle
	});

	onCleanup(clear);
	return null;
}
