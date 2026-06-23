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
	renderWireframeToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import { rgbaToPositionedSixel } from "../../visualization/sixel-airfoil-renderer";
import type { Triangle } from "../../visualization/stl-wireframe";
import { computePreviewPlacement } from "../utils/preview-placement";
import {
	displayState,
	isAnyOverlayOpen,
	layoutEpoch,
} from "../stores/appStore";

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
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let retries = 0;

	const clear = (): void => {
		if (writeTimer) clearTimeout(writeTimer);
		if (retryTimer) clearTimeout(retryTimer);
		writeTimer = undefined;
		retryTimer = undefined;
		if (activeImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeImageId));
			activeImageId = null;
		}
	};

	// Measure the host box → render the wireframe → paint via kitty (or sixel).
	// The box is mounted by a <Show> on the same tick, so it can still be 1×1 the
	// first time this runs; retry briefly until it has real dimensions (same fix as
	// KittySceneImage — without it the wireframe silently never paints).
	const tryPaint = (): void => {
		const tris = props.triangles();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const draw =
			props.active() &&
			mode === "graphics" &&
			(protocol === "kitty" || protocol === "sixel") &&
			tris.length > 0 &&
			!isAnyOverlayOpen();
		if (!draw) {
			clear();
			return;
		}

		const box = renderer.root.findDescendantById(props.boxId);
		const placement = box ? computePreviewPlacement(box) : null;
		if (!placement || placement.rows < 4 || placement.cols < 4) {
			if (retries++ < 12) {
				if (retryTimer) clearTimeout(retryTimer);
				retryTimer = setTimeout(tryPaint, 50);
			}
			return;
		}
		retries = 0;

		const width = Math.max(160, Math.round(placement.cols * 10 * 1.5));
		const height = Math.max(120, Math.round(placement.rows * 20 * 1.5));
		const wf = {
			width,
			height,
			backgroundColor: "#0a0a1a",
			color: "#00d0ff",
			yaw: props.yaw(),
			pitch: props.pitch(),
		};

		if (writeTimer) clearTimeout(writeTimer);
		writeTimer = setTimeout(() => {
			if (isAnyOverlayOpen() || !props.active()) return;
			if (protocol === "sixel") {
				const buf = renderWireframeToBuffer(tris, wf);
				writeTerminalRaw(
					renderer,
					rgbaToPositionedSixel(buf, placement.row, placement.col),
				);
				activeImageId = null; // sixel isn't id-addressable
			} else {
				const overlay = renderWireframeKittyPositioned(tris, {
					...wf,
					row: placement.row,
					col: placement.col,
					cols: placement.cols,
					rows: placement.rows,
					imageId: props.imageId,
					zIndex: 10,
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
		props.triangles();
		props.yaw();
		props.pitch();
		props.active();
		void displayState.mode;
		retries = 0;
		if (retryTimer) clearTimeout(retryTimer);
		tryPaint();
	});

	onCleanup(clear);
	return null;
}
