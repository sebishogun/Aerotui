/**
 * Reusable kitty plot painter: draws a single PlotSpec as a crisp kitty image
 * into a host box (found by id), via a position-anchored raw write — the same
 * technique the airfoil preview uses, factored out so any tab can show a plot.
 *
 * It renders nothing itself (returns null); the PARENT renders the host `<box
 * id={boxId}>` and this component paints over it. Gated by `active()` so the
 * image clears when the view/tab is hidden, an overlay opens, or graphics/kitty
 * isn't available. A fixed `imageId` means redraws REPLACE rather than stack.
 */
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import type { AirfoilCoordinates } from "../../core/types";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	renderPlotKittyPositioned,
} from "../../visualization/kitty-airfoil-renderer";
import type { PlotSpec } from "../../visualization/plot-adapters";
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

interface KittyPlotImageProps {
	/** The plot to draw, or null to clear. */
	spec: () => PlotSpec | null;
	/** Id of the host box to paint into. */
	boxId: string;
	/** Stable kitty image id (unique per host so redraws replace, not stack). */
	imageId: number;
	/** Only paint while true (e.g. tab + view active). */
	active: () => boolean;
	/** Re-run trigger when the host box resizes/moves (parent's layout tick). */
	layoutTick?: () => number;
	/** Optional airfoil to draw as an inset on the plot. */
	airfoil?: () => AirfoilCoordinates | undefined;
}

export function KittyPlotImage(props: KittyPlotImageProps): null {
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
		const spec = props.spec();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const draw =
			props.active() &&
			mode === "graphics" &&
			protocol === "kitty" &&
			!!spec &&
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

		// 1.5x supersample so the axis labels anti-alias when kitty scales down.
		const width = Math.max(120, Math.round(placement.cols * 10 * 1.5));
		const height = Math.max(72, Math.round(placement.rows * 20 * 1.5));
		const overlay = renderPlotKittyPositioned((spec as PlotSpec).series, {
			row: placement.row,
			col: placement.col,
			width,
			height,
			cols: placement.cols,
			rows: placement.rows,
			backgroundColor: "#0a0a1a",
			...(spec as PlotSpec).opts,
			airfoil: props.airfoil?.(),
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
