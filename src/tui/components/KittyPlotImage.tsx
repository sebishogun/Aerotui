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
import { getTheme } from "../../config/theme";
import type { AirfoilCoordinates } from "../../core/types";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	renderPlotToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import { rgbaToPositionedGraphics } from "../../visualization/sixel-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../visualization/terminal-graphics-detect";
import type { PlotSpec } from "../../visualization/plot-adapters";
import {
	type KittyPlacement,
	cellGridPaintDelayMs,
	clearCellGridImage,
	computePreviewPlacement,
	samePlacement,
} from "../utils/preview-placement";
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
	/**
	 * Custom buffer renderer (e.g. the PPAR panel view). When set it's used instead
	 * of renderPlotToBuffer, sized to the host box so it scales/redraws responsively.
	 */
	renderBuffer?: (
		width: number,
		height: number,
	) => { data: Uint8ClampedArray; width: number; height: number };
	/**
	 * Paint even while an overlay is open — for a graphic that lives INSIDE an
	 * overlay (otherwise the painter clears whenever any overlay is open).
	 */
	paintOverOverlay?: boolean;
	/**
	 * Pixel supersample factor (default 1.5, for crisp AA'd axis labels). A view
	 * with no fine text (e.g. the interactive airfoil) can pass 1.0 for a much
	 * smaller buffer → faster render + encode → smoother live editing.
	 */
	supersample?: () => number;
}

export function KittyPlotImage(props: KittyPlotImageProps): null {
	const renderer = useRenderer();
	let activeImageId: number | null = null;
	let activeCellRect: KittyPlacement | null = null;
	let lastThemeId: string | null = null;
	let throttleTimer: ReturnType<typeof setTimeout> | undefined;
	let retryTimer: ReturnType<typeof setTimeout> | undefined;
	let lastPaintAt = 0;
	let retries = 0;

	const clear = (): void => {
		if (throttleTimer) clearTimeout(throttleTimer);
		if (retryTimer) clearTimeout(retryTimer);
		throttleTimer = undefined;
		retryTimer = undefined;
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

	// Measure host box → render plot to one buffer → paint via kitty, sixel, OR
	// iTerm2 IIP (`aerotui --web`) NOW. The host box can be 1×1 on the first tick
	// (mounted by a <Show>), so the caller retries until it's laid out.
	const paintNow = (): "painted" | "cleared" | "not-laid-out" => {
		const spec = props.spec();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const overlayBlocks = props.paintOverOverlay ? false : isAnyOverlayOpen();
		const draw =
			props.active() &&
			mode === "graphics" &&
			isInlineGraphicsProtocol(protocol) &&
			(!!spec || !!props.renderBuffer) &&
			!overlayBlocks;
		if (!draw) {
			clear();
			return "cleared";
		}

		const box = renderer.root.findDescendantById(props.boxId);
		const placement = box ? computePreviewPlacement(box) : null;
		if (!placement || placement.rows < 4 || placement.cols < 4) return "not-laid-out";
		retries = 0;

		const proto = protocol;
		if (proto !== "kitty" && activeCellRect !== null && !samePlacement(activeCellRect, placement)) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
			return "not-laid-out";
		}

		// Supersample so axis labels anti-alias when the protocol scales down; an
		// interactive text-free view can lower it (props.supersample) for speed.
		// Sixel prints the buffer 1:1 (no rescale), whereas both Kitty (c=/r=) and
		// iTerm2 IIP (width/height in cells) cleanly downscale supersampled buffers.
		const ss = proto === "sixel" ? 1 : (props.supersample?.() ?? 1.5);
		const width = Math.max(120, Math.round(placement.cols * 10 * ss));
		const height = Math.max(72, Math.round(placement.rows * 20 * ss));
		const theme = getTheme();
		const backgroundColor =
			theme.mode === "dark" ? (theme.palette.bg ?? "#0a0a1a") : "#0a0a1a";
		const buf = props.renderBuffer
			? props.renderBuffer(width, height)
			: renderPlotToBuffer((spec as PlotSpec).series, {
					width,
					height,
					backgroundColor,
					...(spec as PlotSpec).opts,
					airfoil: props.airfoil?.(),
				});
		const overlay = rgbaToPositionedGraphics(
			buf,
			proto,
			placement.row,
			placement.col,
			{ cols: placement.cols, rows: placement.rows, zIndex: 10, imageId: props.imageId },
		);
		const preDelete = proto === "kitty" ? deleteKittyImage(props.imageId) : "";

		if ((!props.paintOverOverlay && isAnyOverlayOpen()) || !props.active()) return "cleared";
		writeTerminalRaw(renderer, preDelete + overlay);
		activeImageId = proto === "kitty" ? props.imageId : null;
		activeCellRect = proto !== "kitty" ? placement : null;
		lastPaintAt = Date.now();
		return "painted";
	};

	// THROTTLE, not debounce. A 16 ms write timer reset on every change meant that
	// during a continuous drag (held arrow / mouse-drag) NOTHING drew until input
	// stopped — "rotates on release". Throttle to ~25 fps with a trailing paint so
	// the final frame is never dropped (mirrors KittySceneImage).
	const PAINT_MIN_INTERVAL = 40;
	const run = (): void => {
		const r = paintNow();
		if (r === "not-laid-out" && retries++ < 12) {
			if (retryTimer) clearTimeout(retryTimer);
			retryTimer = setTimeout(run, 50);
		}
	};
	const requestPaint = (deferMs = 0): void => {
		if (deferMs > 0) {
			if (throttleTimer) clearTimeout(throttleTimer);
			throttleTimer = setTimeout(() => {
				throttleTimer = undefined;
				run();
			}, deferMs);
			return;
		}
		const since = Date.now() - lastPaintAt;
		if (since >= PAINT_MIN_INTERVAL) {
			if (throttleTimer) {
				clearTimeout(throttleTimer);
				throttleTimer = undefined;
			}
			run();
		} else if (!throttleTimer) {
			throttleTimer = setTimeout(() => {
				throttleTimer = undefined;
				run();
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
		props.spec();
		props.active();
		props.airfoil?.();
		props.renderBuffer?.(1, 1); // track param changes for the custom renderer
		void displayState.mode;
		retries = 0;
		if (retryTimer) clearTimeout(retryTimer);
		const isActive = props.active();
		const overlayBlocks = props.paintOverOverlay ? false : isAnyOverlayOpen();
		if (!isActive || overlayBlocks || displayState.mode !== "graphics") {
			clear();
			return;
		}
		const protocol = getProtocol();
		const isCellGrid = protocol === "sixel" || protocol === "iterm";
		// Cell-grid images are overwritten when OpenTUI commits a new screen/tab/theme;
		// defer the initial or post-clear paint slightly so it lands AFTER OpenTUI's frame.
		const needsDefer =
			isCellGrid &&
			(activeCellRect === null || themeChanged || cellGridPaintDelayMs() > 0);
		requestPaint(needsDefer ? Math.max(45, cellGridPaintDelayMs()) : 0);
	});

	onCleanup(clear);
	return null;
}
