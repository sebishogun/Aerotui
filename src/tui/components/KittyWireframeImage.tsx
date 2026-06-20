/**
 * Reusable kitty wireframe painter — draws an STL mesh as a crisp anti-aliased
 * kitty image into a host box (found by id), exactly like {@link KittyPlotImage}
 * does for plots/airfoils. Renders nothing itself (returns null); the PARENT
 * renders the host `<box id={boxId}>` (with a braille fallback inside it) and this
 * paints the kitty image over it when graphics + kitty are available.
 */
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	renderWireframeKittyPositioned,
} from "../../visualization/kitty-airfoil-renderer";
import type { Triangle } from "../../visualization/stl-wireframe";
import { computePreviewPlacement } from "../utils/preview-placement";
import { displayState, isAnyOverlayOpen } from "../stores/appStore";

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

interface KittyWireframeImageProps {
	/** Mesh to draw (empty clears). */
	triangles: () => Triangle[];
	boxId: string;
	imageId: number;
	active: () => boolean;
	yaw: () => number;
	pitch: () => number;
	layoutTick?: () => number;
}

export function KittyWireframeImage(props: KittyWireframeImageProps): null {
	const renderer = useRenderer();
	let activeImageId: number | null = null;
	let writeTimer: ReturnType<typeof setTimeout> | undefined;

	const clear = (): void => {
		if (writeTimer) {
			clearTimeout(writeTimer);
			writeTimer = undefined;
		}
		if (activeImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeImageId));
			activeImageId = null;
		}
	};

	createEffect(() => {
		props.layoutTick?.();
		const tris = props.triangles();
		const yaw = props.yaw();
		const pitch = props.pitch();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const draw =
			props.active() &&
			mode === "graphics" &&
			protocol === "kitty" &&
			tris.length > 0 &&
			!isAnyOverlayOpen();
		if (!draw) {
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
		const overlay = renderWireframeKittyPositioned(tris, {
			row: placement.row,
			col: placement.col,
			width,
			height,
			cols: placement.cols,
			rows: placement.rows,
			backgroundColor: "#0a0a1a",
			color: "#00d0ff",
			yaw,
			pitch,
			imageId: props.imageId,
			zIndex: 10,
		});

		const preDelete = deleteKittyImage(props.imageId);
		if (writeTimer) clearTimeout(writeTimer);
		writeTimer = setTimeout(() => {
			if (isAnyOverlayOpen() || !props.active()) return;
			writeTerminalRaw(renderer, preDelete + overlay);
		}, 16);
		activeImageId = props.imageId;
	});

	onCleanup(clear);
	return null;
}
