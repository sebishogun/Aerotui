/**
 * Reusable kitty/sixel scene painter — GPU-renders one or more triangle-mesh
 * layers with a SHARED camera, alpha-composites them into a single opaque image,
 * and paints it into a host box via the terminal's graphics protocol (kitty z-index
 * placement, or sixel for terminals that speak it). The first layer is the opaque
 * base (e.g. the CFD pressure field or a solid model); the rest are transparent
 * overlays (glyphs, streamlines) composited on top.
 *
 * Compositing in JS (rather than separate z-index images) means the SAME pipeline
 * drives both kitty and sixel — sixel has no layering, so the overlays must be
 * baked into one image first. Renders nothing itself (returns null); the parent
 * renders the host `<box id={boxId}>` with a text fallback.
 */
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import {
	type Bounds,
	type GpuMesh,
	computeBounds,
	renderMeshGPU,
} from "../../visualization/gpu-renderer";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	rgbaToPositionedKitty,
} from "../../visualization/kitty-airfoil-renderer";
import { rgbaToPositionedSixel } from "../../visualization/sixel-airfoil-renderer";
import { displayState, isAnyOverlayOpen } from "../stores/appStore";
import { computePreviewPlacement } from "../utils/preview-placement";

/** One scene layer: a mesh, optionally a solid colour when it has no scalars. */
export interface SceneLayer {
	mesh: GpuMesh;
	color?: [number, number, number];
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

/** Alpha-composite `over` onto `base` in place (base stays opaque). */
function compositeOver(base: Uint8Array, over: Uint8Array): void {
	for (let i = 0; i < base.length; i += 4) {
		const a = over[i + 3] / 255;
		if (a <= 0) continue;
		base[i] = Math.round(over[i] * a + base[i] * (1 - a));
		base[i + 1] = Math.round(over[i + 1] * a + base[i + 1] * (1 - a));
		base[i + 2] = Math.round(over[i + 2] * a + base[i + 2] * (1 - a));
	}
}

interface KittySceneImageProps {
	/** [base (opaque), ...overlays (transparent)]; empty clears. */
	layers: () => SceneLayer[];
	boxId: string;
	imageId: number;
	active: () => boolean;
	yaw: () => number;
	pitch: () => number;
	/** shared camera framing (defaults to the base layer's bounds) */
	fitBounds?: () => Bounds | null | undefined;
	layoutTick?: () => number;
}

export function KittySceneImage(props: KittySceneImageProps): null {
	const renderer = useRenderer();
	let activeImageId: number | null = null;
	let renderToken = 0;

	const clear = (): void => {
		if (activeImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeImageId));
			activeImageId = null;
		}
	};

	createEffect(() => {
		props.layoutTick?.();
		const layers = props.layers();
		const yaw = props.yaw();
		const pitch = props.pitch();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const token = ++renderToken;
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
		if (!box) {
			clear();
			return;
		}
		const placement = computePreviewPlacement(box);
		if (placement.rows < 4 || placement.cols < 4) {
			clear();
			return;
		}

		// Kitty rescales via c/r (oversample for crispness); sixel paints at pixel
		// size, so render near the box's pixel size directly.
		const cw = protocol === "sixel" ? 10 : 15;
		const ch = protocol === "sixel" ? 20 : 30;
		const W = Math.max(160, Math.round(placement.cols * cw));
		const H = Math.max(120, Math.round(placement.rows * ch));
		const bounds = props.fitBounds?.() ?? computeBounds(layers[0].mesh.positions);

		Promise.all(
			layers.map((layer, idx) =>
				renderMeshGPU(layer.mesh, {
					width: W,
					height: H,
					yaw,
					pitch,
					color: layer.color,
					fitBounds: bounds,
					transparent: idx > 0, // base opaque, overlays transparent
					background: [0.039, 0.039, 0.102],
				}),
			),
		)
			.then((imgs) => {
				if (token !== renderToken || isAnyOverlayOpen() || !props.active()) return;
				const out = new Uint8Array(imgs[0].data); // opaque base
				for (let l = 1; l < imgs.length; l++) compositeOver(out, imgs[l].data);
				const img = { data: out, width: W, height: H };
				if (protocol === "sixel") {
					writeTerminalRaw(
						renderer,
						rgbaToPositionedSixel(img, placement.row, placement.col),
					);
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
			})
			.catch(() => {
				/* GPU/readback failed — leave the text fallback */
			});
	});

	onCleanup(clear);
	return null;
}
