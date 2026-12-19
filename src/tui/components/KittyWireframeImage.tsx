/**
 * Reusable kitty wireframe painter — draws an STL mesh as a crisp anti-aliased
 * kitty image into a host box (found by id), exactly like {@link KittyPlotImage}
 * does for plots/airfoils. Renders nothing itself (returns null); the PARENT
 * renders the host `<box id={boxId}>` (with a braille fallback inside it) and this
 * paints the kitty image over it when graphics + kitty are available.
 */
import { useRenderer } from "@opentui/solid";
import { createEffect, onCleanup } from "solid-js";
import { getTheme } from "../../config/theme";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	renderWireframeKittyPositioned,
	renderWireframeToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import { rgbaToPositionedGraphics } from "../../visualization/sixel-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../visualization/terminal-graphics-detect";
import type { Triangle } from "../../visualization/stl-wireframe";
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

	// Measure the host box → render the wireframe → paint via kitty, sixel, or iTerm2 IIP.
	// The box is mounted by a <Show> on the same tick, so it can still be 1×1 the
	// first time this runs; the caller retries until it has real dimensions (same
	// fix as KittySceneImage — without it the wireframe silently never paints).
	const paintNow = (): "painted" | "cleared" | "not-laid-out" => {
		const tris = props.triangles();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const draw =
			props.active() &&
			mode === "graphics" &&
			isInlineGraphicsProtocol(protocol) &&
			tris.length > 0 &&
			!isAnyOverlayOpen();
		if (!draw) {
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

		const ss = protocol === "sixel" ? 1 : 1.5;
		const width = Math.max(160, Math.round(placement.cols * 10 * ss));
		const height = Math.max(120, Math.round(placement.rows * 20 * ss));
		const theme = getTheme();
		const backgroundColor =
			theme.mode === "dark" ? (theme.palette.bg ?? "#0a0a1a") : "#0a0a1a";
		const wf = {
			width,
			height,
			backgroundColor,
			color: "#00d0ff",
			yaw: props.yaw(),
			pitch: props.pitch(),
		};

		if (protocol === "kitty") {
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
			activeCellRect = null;
		} else {
			const buf = renderWireframeToBuffer(tris, wf);
			writeTerminalRaw(
				renderer,
				rgbaToPositionedGraphics(buf, protocol, placement.row, placement.col, {
					cols: placement.cols,
					rows: placement.rows,
				}),
			);
			activeImageId = null;
			activeCellRect = placement;
		}
		lastPaintAt = Date.now();
		return "painted";
	};

	// THROTTLE, not debounce. A 16 ms write timer reset on every change meant that
	// during a continuous drag (held arrow / mouse-drag) NOTHING drew until input
	// stopped — "rotates on release". Throttle to ~25 fps with a trailing paint so
	// the final orientation is never dropped (mirrors KittySceneImage).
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
		props.triangles();
		props.yaw();
		props.pitch();
		props.active();
		void displayState.mode;
		retries = 0;
		if (retryTimer) clearTimeout(retryTimer);
		const isActive = props.active();
		if (!isActive || isAnyOverlayOpen() || displayState.mode !== "graphics") {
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
