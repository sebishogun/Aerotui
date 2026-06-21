/**
 * Reusable kitty mesh painter — GPU-renders a triangle mesh (solid Lambert, or
 * scalar-colour-mapped when the mesh carries scalars) and paints it as a crisp
 * kitty image into a host box. The in-terminal 3D surface: used for OpenFOAM
 * fields (pressure/velocity, with scalars) and solid-shaded geometry (the VSP
 * model, no scalars). Mirrors {@link KittyWireframeImage}, but the render is
 * asynchronous (WebGPU readback), so a render token discards stale frames when
 * the view rotates or the mesh changes. Renders nothing itself (returns null);
 * the PARENT renders the host `<box id={boxId}>` (with a text fallback inside)
 * and this paints over it when graphics + kitty are available.
 */
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import {
	type Bounds,
	type GpuMesh,
	renderMeshGPU,
} from "../../visualization/gpu-renderer";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	rgbaToPositionedKitty,
} from "../../visualization/kitty-airfoil-renderer";
import { displayState, isAnyOverlayOpen } from "../stores/appStore";
import { computePreviewPlacement } from "../utils/preview-placement";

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

interface KittyMeshImageProps {
	/** Mesh to draw (null clears). Solid-shaded unless it carries `scalars`. */
	mesh: () => GpuMesh | null;
	boxId: string;
	imageId: number;
	active: () => boolean;
	yaw: () => number;
	pitch: () => number;
	/** solid colour 0..1 when the mesh has no scalars (default cyan) */
	color?: [number, number, number];
	/** shared camera framing — pass the field's bounds so an overlay lines up */
	fitBounds?: () => Bounds | null | undefined;
	/** clear to transparent (overlay) so kitty composites it over the layer below */
	transparent?: boolean;
	layoutTick?: () => number;
}

export function KittyMeshImage(props: KittyMeshImageProps): null {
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
		const mesh = props.mesh();
		const yaw = props.yaw();
		const pitch = props.pitch();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		// Bump the token every run so any in-flight async render is discarded.
		const token = ++renderToken;
		const draw =
			props.active() &&
			mode === "graphics" &&
			protocol === "kitty" &&
			!!mesh &&
			mesh.positions.length > 0 &&
			!isAnyOverlayOpen();
		if (!draw || !mesh) {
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

		const width = Math.max(160, Math.round(placement.cols * 10 * 1.5));
		const height = Math.max(120, Math.round(placement.rows * 20 * 1.5));
		renderMeshGPU(mesh, {
			width,
			height,
			yaw,
			pitch,
			color: props.color,
			background: [0.039, 0.039, 0.102],
			fitBounds: props.fitBounds?.() ?? undefined,
			transparent: props.transparent,
		})
			.then((img) => {
				// Stale (rotated/changed/closed since this render started) → drop it.
				if (token !== renderToken || isAnyOverlayOpen() || !props.active()) return;
				const overlay = rgbaToPositionedKitty(img, placement.row, placement.col, {
					cols: placement.cols,
					rows: placement.rows,
					zIndex: 10,
					imageId: props.imageId,
				});
				writeTerminalRaw(renderer, deleteKittyImage(props.imageId) + overlay);
				activeImageId = props.imageId;
			})
			.catch(() => {
				/* GPU unavailable or readback failed — leave the text fallback */
			});
	});

	onCleanup(clear);
	return null;
}
