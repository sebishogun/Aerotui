/**
 * Airfoils Tab - Main airfoil browser and preview view
 */

import { TextAttributes } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
} from "solid-js";
import { getTheme } from "../../config/theme";
import { isTutorialActive, tutorialState } from "../../tutorials/store";
import { renderAirfoil } from "../../visualization/airfoil-renderer";
import { renderCpChart } from "../../visualization/ascii-charts";
import { getProtocol } from "../../visualization/graphics-airfoil-renderer";
import {
	deleteKittyImage,
	renderAirfoilToBuffer,
	renderCpVectorsToBuffer,
	renderKitty,
	renderPlotToBuffer,
} from "../../visualization/kitty-airfoil-renderer";
import {
	blSpecs,
	cpSpec,
	geometrySpec,
	hingeMomentSpec,
	type PlotSpec,
	polarSpecs,
} from "../../visualization/plot-adapters";
import { spawnImageWindow } from "../../visualization/plot-window";
import {
	renderIterm,
	renderSixel,
	rgbaToPositionedGraphics,
} from "../../visualization/sixel-airfoil-renderer";
import { isInlineGraphicsProtocol } from "../../visualization/terminal-graphics-detect";
import { AirfoilBrowser } from "../components/AirfoilBrowser";
import { BLAnalysisPanel } from "../components/BLAnalysisPanel";
import { OperationTimer } from "../components/OperationTimer";
import { themedScrollbarOptions } from "../components/ui";
import {
	type KittyPlacement,
	cellGridPaintDelayMs,
	clearCellGridImage,
	computePreviewPlacement,
	samePlacement,
} from "../utils/preview-placement";
import { useGuardedKeyboard } from "../hooks/useGuardedKeyboard";
import { savePlotWithStatus } from "../save-plot";
import {
	analysisSourceLabel,
	displayState,
	fetchCpDistribution,
	isAnyOverlayOpen,
	layoutEpoch,
	setCurrentCp,
	setStatusMessage,
	isPanelEngaged,
	state,
	openFigureStudio,
} from "../stores/appStore";

// Fixed id for the airfoil preview image: re-transmitting the same id replaces
// the placement, so redraws can't leave a stale duplicate on screen.
const AIRFOIL_PREVIEW_IMAGE_ID = 4242;

// Compact tab-bar labels for each plot view (the full titles live in the box
// title); falls back to the spec title for anything not listed.
const TAB_LABELS: Record<string, string> = {
	"cl-alpha": "CL-α",
	"drag-polar": "drag",
	"cm-alpha": "CM-α",
	"ld-alpha": "L/D",
	"xtr-alpha": "Xtr",
	"cd-breakdown": "CDp",
	"bl-cf": "Cf",
	"bl-h": "H",
	"bl-thickness": "δ*/θ",
	cp: "Cp",
	"cp-vectors": "CpV",
	"hinge-moment": "Ch",
	geometry: "geom",
};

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

// =============================================================================
// Airfoil Preview Component
// =============================================================================

function AirfoilPreview() {
	// Make it reactive by accessing state directly
	const airfoil = () => state.selectedAirfoil;
	const currentCp = () => state.currentCp;
	const loading = () => state.loading;
	const renderer = useRenderer();

	// Get current graphics protocol for display
	const graphicsProtocol = () => {
		if (displayState.mode === "graphics") {
			return getProtocol();
		}
		return "none";
	};

	const [previewLayoutTick, setPreviewLayoutTick] = createSignal(0);
	const [previewTextSize, setPreviewTextSize] = createSignal({
		width: 52,
		height: 10,
	});
	let activeKittyPreviewImageId: number | null = null;
	let activeCellRect: KittyPlacement | null = null;
	let lastThemeId: string | null = null;
	let kittyWriteTimer: ReturnType<typeof setTimeout> | undefined;

	const clearPreviewGraphics = (): void => {
		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
			kittyWriteTimer = undefined;
		}
		if (activeKittyPreviewImageId !== null) {
			writeTerminalRaw(renderer, deleteKittyImage(activeKittyPreviewImageId));
			activeKittyPreviewImageId = null;
		}
		if (activeCellRect !== null) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
		}
	};

	// Cyclable main preview: index 0 is the airfoil (with the Cp overlay when a Cp
	// distribution is loaded); indices 1.. are graph-paper plot views built from
	// the current polar / boundary layer / Cp. Cycle with "." / "," (graphics mode).
	const [previewIndex, setPreviewIndex] = createSignal(0);
	const plotViews = createMemo<PlotSpec[]>(() => {
		const specs: PlotSpec[] = [];
		// Geometry (thickness/camber) is always available from the section itself.
		const coords = airfoil()?.coordinates;
		if (coords) specs.push(geometrySpec(coords));
		if (state.currentPolar) specs.push(...polarSpecs([state.currentPolar]));
		if (state.currentBLData) specs.push(...blSpecs(state.currentBLData));
		if (state.currentCp) {
			specs.push(cpSpec(state.currentCp));
			// CPV pressure-vector view (rendered specially, not as an XY graph).
			specs.push({ id: "cp-vectors", title: "Cp vectors", series: [], opts: {} });
			// Hinge moment about the flap hinge (default 0.75c, set via :hmom).
			specs.push(hingeMomentSpec(state.currentCp, state.hingeX));
		}
		return specs;
	});
	const previewTitle = createMemo(() => {
		const name = airfoil()?.name ?? "";
		const specs = plotViews();
		const i = Math.min(previewIndex(), specs.length);
		return i > 0 ? `${name} · ${specs[i - 1].title}` : name;
	});
	// Tab-bar model: a visible header per view (airfoil + each plot), so all the
	// available views read at a glance instead of having to blind-cycle to find one.
	const viewTabs = createMemo(() => [
		"airfoil",
		...plotViews().map((s) => TAB_LABELS[s.id] ?? s.title),
	]);
	const activeViewIdx = createMemo(() => Math.min(previewIndex(), plotViews().length));

	createEffect(() => {
		previewLayoutTick();
		void layoutEpoch();
		const previewBox = renderer.root.findDescendantById("airfoil-preview-box");
		if (!previewBox) return;

		setPreviewTextSize({
			width: Math.max(24, previewBox.width - 4),
			height: Math.max(6, previewBox.height - 3),
		});
	});

	// Crisp Kitty airfoil image, painted into the (blank) preview box via a
	// position-anchored raw write. Done "correctly": sized in CELLS (kitty c=/r=)
	// so it fills the box at any font; a FIXED image id so redraws REPLACE rather
	// than leave duplicates; suppressed whenever any overlay is open; and the
	// pending write is cancelled if the tab/overlay state changes mid-debounce.
	createEffect(() => {
		previewLayoutTick();
		void layoutEpoch(); // re-paint at the new box position after a resize settles
		const theme = getTheme();
		const themeChanged = lastThemeId !== null && lastThemeId !== theme.name;
		lastThemeId = theme.name;
		const a = airfoil();
		const mode = displayState.mode;
		const protocol = mode === "graphics" ? getProtocol() : "none";
		const coords = a?.coordinates;
		const shouldUseKittyOverlay =
			state.activeTab === "airfoils" &&
			mode === "graphics" &&
			isInlineGraphicsProtocol(protocol) &&
			!!coords &&
			!isAnyOverlayOpen();

		if (!shouldUseKittyOverlay) {
			clearPreviewGraphics();
			return;
		}

		if (!coords) {
			return;
		}

		const previewBox = renderer.root.findDescendantById("airfoil-preview-box");
		if (!previewBox) {
			clearPreviewGraphics();
			return;
		}

		// Placement math is unit-tested in preview-placement.test.ts (guards that
		// the image never touches/crosses the border and stays centered).
		const placement = computePreviewPlacement(previewBox);
		const contentCol = placement.col;
		const contentRow = placement.row;
		const contentWidthCells = placement.cols;
		let contentHeightCells = placement.rows;

		// The tutorial banner is an absolute box pinned to the bottom 16 rows
		// (bottom:2 + height:14). The kitty image is a raw terminal write and
		// always wins z-order, so if the preview extends into those rows it covers
		// the tutorial text. Shrink the image to sit above the banner (rather than
		// hiding it) so the preview still shows during the guided tour.
		if (tutorialState.activeTutorial && tutorialState.overlayVisible) {
			const maxBottom = renderer.height - 16 - 1; // 1-row gap above the banner
			if (contentRow + contentHeightCells > maxBottom) {
				contentHeightCells = maxBottom - contentRow;
			}
		}

		// Too little room left above the banner to draw a sensible airfoil — clear
		// the image rather than squash it into a sliver.
		if (contentHeightCells < 4) {
			clearPreviewGraphics();
			return;
		}

		const effectivePlacement: KittyPlacement = {
			row: contentRow,
			col: contentCol,
			cols: contentWidthCells,
			rows: contentHeightCells,
		};

		const proto = protocol;
		const rectChanged =
			proto !== "kitty" &&
			activeCellRect !== null &&
			!samePlacement(activeCellRect, effectivePlacement);
		if (rectChanged && activeCellRect !== null) {
			clearCellGridImage(renderer, activeCellRect, (d) =>
				writeTerminalRaw(renderer, d),
			);
			activeCellRect = null;
		}

		// Pixel buffer keeps a ~2:1 cell aspect; kitty c=/r= and iTerm2 IIP
		// width=/height= then scale it cleanly to the exact box cells.
		// Labelled plots render at 1.5x so axis text anti-aliases cleanly.
		const specs = plotViews();
		const viewIdx = Math.min(previewIndex(), specs.length);
		const sup =
			proto === "sixel"
				? 1
				: state.currentCp || viewIdx > 0
					? 1.5
					: 1;
		const imageWidthPx = Math.max(120, Math.round(contentWidthCells * 10 * sup));
		const imageHeightPx = Math.max(72, Math.round(contentHeightCells * 20 * sup));

		// View 0 = airfoil (Cp overlaid when present); 1.. = standalone plot views.
		// Render to ONE opaque buffer then emit kitty, sixel, OR iTerm2 IIP via the
		// shared dispatcher so previews match across desktop terminals and --web.
		const backgroundColor =
			theme.mode === "dark" ? (theme.palette.bg ?? "#0a0a1a") : "#0a0a1a";
		const geom = {
			width: imageWidthPx,
			height: imageHeightPx,
			backgroundColor,
		};
		const buf =
			viewIdx === 0
				? renderAirfoilToBuffer(coords, {
						...geom,
						showChord: true,
						lineColor: "#00ff88",
						chordColor: "#444444",
						lineWidth: 3,
						interpolationPoints: 1200,
						// When a Cp distribution is available, overlay it on the airfoil
						// (XFOIL CPx-style) so the pressure on the section reads in one image.
						cp: state.currentCp ?? undefined,
					})
				: specs[viewIdx - 1].id === "cp-vectors" && state.currentCp
					? renderCpVectorsToBuffer(coords, state.currentCp, geom)
					: renderPlotToBuffer(specs[viewIdx - 1].series, {
							...geom,
							...specs[viewIdx - 1].opts,
							// Show the section under each plot too, like the Analysis tab.
							airfoil: coords,
						});
		const overlay = rgbaToPositionedGraphics(
			buf,
			proto,
			contentRow,
			contentCol,
			{
				cols: contentWidthCells,
				rows: contentHeightCells,
				zIndex: 10,
				imageId: AIRFOIL_PREVIEW_IMAGE_ID,
			},
		);

		const preDelete =
			proto === "kitty" ? deleteKittyImage(AIRFOIL_PREVIEW_IMAGE_ID) : "";
		if (kittyWriteTimer) {
			clearTimeout(kittyWriteTimer);
		}
		const delayMs =
			proto === "kitty"
				? 16
				: Math.max(
						activeCellRect === null || themeChanged || rectChanged ? 45 : 16,
						cellGridPaintDelayMs(),
					);
		kittyWriteTimer = setTimeout(() => {
			if (isAnyOverlayOpen() || state.activeTab !== "airfoils") {
				return;
			}
			writeTerminalRaw(renderer, preDelete + overlay);
			if (proto !== "kitty") {
				activeCellRect = effectivePlacement;
			}
		}, delayMs);

		activeKittyPreviewImageId =
			proto === "kitty" ? AIRFOIL_PREVIEW_IMAGE_ID : null;
	});

	onCleanup(clearPreviewGraphics);

	// =========================================================================
	// Fullscreen Graphics Preview (Kitty + Sixel)
	// =========================================================================
	// Press 'g' to show fullscreen graphics (exits TUI temporarily)
	// Supports both Kitty graphics protocol and Sixel protocol.
	// This is the only reliable way since graphics are cleared by design
	// when entering alternate screen mode (which all TUI frameworks use).

	// Fullscreen FIGURE BOARD — the four headline polar plots as one 2×2 image
	// (the on-screen twin of the exported figures). Same suspend/print/resume
	// pattern as showFullscreenGraphics.
	const showFigureBoard = async () => {
		const polar = state.currentPolar;
		const protocol = getProtocol();
		if (!polar || polar.points.length === 0) {
			setStatusMessage("No polar yet — press p first, then F for the figures");
			return;
		}
		if (!isInlineGraphicsProtocol(protocol)) {
			setStatusMessage("Figure board needs kitty, sixel, or iTerm2 graphics");
			return;
		}
		const { renderFigureBoard } = await import("../../visualization/figure-board");
		const cols = process.stdout.columns ?? 120;
		const rows = process.stdout.rows ?? 35;
		// ~8×16 px per cell; leave margin rows for the header/footer text
		const board = renderFigureBoard(polar, Math.min(1800, cols * 8), Math.min(1400, (rows - 5) * 16));
		const img = rgbaToPositionedGraphics(board, protocol, 3, 1, {
			cols: Math.max(20, cols - 2),
			rows: Math.max(8, rows - 4),
			imageId: 77,
		});

		renderer.suspend();
		process.stdout.write("\x1b[2J\x1b[H");
		process.stdout.write(
			`\x1b[1;36m${polar.airfoil.name} — Re ${polar.Re.toExponential(1)} · ${polar.points.length} pts · ${polar.source}\x1b[0m\n`,
		);
		process.stdout.write(img);
		process.stdout.write(`\x1b[${rows};1H\x1b[90mPress any key to return to AeroTUI…\x1b[0m`);
		await new Promise<void>((resolve) => {
			process.stdin.setRawMode?.(true);
			process.stdin.once("data", () => {
				process.stdin.setRawMode?.(false);
				resolve();
			});
		});
		if (protocol === "kitty") process.stdout.write(deleteKittyImage(77));
		renderer.resume();
	};

	const showFullscreenGraphics = async () => {
		const a = airfoil();
		const protocol = getProtocol();

		// Exit if no airfoil or no graphics support
		if (!a?.coordinates || protocol === "none") {
			return;
		}

		// Generate graphics based on detected protocol
		let graphicsOutput: string;
		if (protocol === "kitty") {
			graphicsOutput = renderKitty(a.coordinates, {
				width: 600,
				height: 200,
				showChord: true,
				lineColor: "#00ff88",
				chordColor: "#444444",
				backgroundColor: "#0a0a1a",
				lineWidth: 3,
				imageId: 1,
			});
		} else if (protocol === "sixel") {
			graphicsOutput = renderSixel(a.coordinates, {
				width: 600,
				height: 200,
				showChord: true,
				lineColor: "#00ff88",
				chordColor: "#444444",
				backgroundColor: "#0a0a1a",
				lineWidth: 3,
			});
		} else if (protocol === "iterm") {
			graphicsOutput = renderIterm(a.coordinates, {
				width: 600,
				height: 200,
				showChord: true,
				lineColor: "#00ff88",
				chordColor: "#444444",
				backgroundColor: "#0a0a1a",
				lineWidth: 3,
			});
		} else {
			return;
		}

		// Exit TUI (suspend rendering, leave alternate screen)
		renderer.suspend();

		// Clear screen and show graphics
		process.stdout.write("\x1b[2J\x1b[H"); // Clear + home cursor
		process.stdout.write(`\x1b[1;36m${a.name}\x1b[0m\n\n`);
		process.stdout.write(graphicsOutput);
		process.stdout.write(
			"\n\n\x1b[90mPress any key to return to AeroTUI...\x1b[0m",
		);

		// Wait for keypress
		await new Promise<void>((resolve) => {
			process.stdin.setRawMode?.(true);
			process.stdin.once("data", () => {
				process.stdin.setRawMode?.(false);
				resolve();
			});
		});

		// Clean up fullscreen image and resume TUI
		if (protocol === "kitty") {
			process.stdout.write(deleteKittyImage(1));
		}
		renderer.resume();
	};

	// Generate ASCII art representation of airfoil using unified renderer
	// Arc-length interpolation is now used by default for XFOIL-like smoothness
	// NOTE: This memo is pure - no side effects (setStatusMessage etc.)
	const airfoilLines = createMemo(() => {
		const a = airfoil();
		if (!a?.coordinates) return [];
		const mode = displayState.mode;
		const textSize = previewTextSize();

		// In kitty/sixel graphics mode the preview box is left blank and painted by
		// the position-anchored image overlay below (sized in cells so it fills the
		// box). Any other protocol falls back to braille text.
		if (mode === "graphics") {
			const proto = getProtocol();
			if (isInlineGraphicsProtocol(proto)) {
				return Array.from({ length: textSize.height }, () => " ");
			}

			return renderAirfoil(a.coordinates, {
				mode: "braille",
				width: textSize.width,
				height: textSize.height,
				showChord: true,
				interpolationPoints: 800,
			});
		}

		// Higher interpolation for smoother curves (especially at leading edge)
		// WebGPU mode falls back to braille sync rendering, async handled separately
		const interpolationPoints = mode === "points" ? 0 : 800;

		return renderAirfoil(a.coordinates, {
			mode,
			width: textSize.width,
			height: textSize.height,
			showChord: true,
			interpolationPoints,
		});
	});

	// Generate Cp chart when available
	const cpChart = createMemo(() => {
		const cp = currentCp();
		if (!cp || cp.x.length === 0) return [];
		return renderCpChart(cp, { width: 50, height: 10 });
	});

	// Render the current preview (airfoil or active plot view) to a PNG buffer —
	// shared by the 'w' (open in a window) and 'S' (save to the project) keys.
	const buildViewBuffer = () => {
		const a = airfoil();
		const coords = a?.coordinates;
		if (!coords) return null;
		const specs = plotViews();
		const viewIdx = Math.min(previewIndex(), specs.length);
		const buf =
			viewIdx === 0
				? renderAirfoilToBuffer(coords, {
						width: 960,
						height: 720,
						showChord: true,
						lineColor: "#00ff88",
						chordColor: "#444444",
						backgroundColor: "#0a0a1a",
						lineWidth: 3,
						interpolationPoints: 1200,
						cp: state.currentCp ?? undefined,
					})
				: // cp-vectors has an EMPTY series (it's drawn from the Cp field, not a
					// plotted curve) — mirror the on-screen special case or the export is a
					// blank plot.
					specs[viewIdx - 1].id === "cp-vectors" && state.currentCp
					? renderCpVectorsToBuffer(coords, state.currentCp, {
							width: 960,
							height: 720,
							backgroundColor: "#0a0a1a",
						})
					: renderPlotToBuffer(specs[viewIdx - 1].series, {
							width: 960,
							height: 720,
							backgroundColor: "#0a0a1a",
							...specs[viewIdx - 1].opts,
						});
		const label = viewIdx === 0 ? (a?.name ?? "airfoil") : specs[viewIdx - 1].id;
		return { buf, label, name: `${a?.name ?? "airfoil"}-${label}` };
	};

	// Handle keyboard for Cp fetch and display mode
	useGuardedKeyboard("base", (key) => {

		// Must be on airfoils tab
		if (state.activeTab !== "airfoils") return;

		// While a text input is focused (the browser search filter), keys are text —
		// don't let "." / "," ALSO cycle the preview plot. App.tsx guards this exact
		// case with state.inputMode; the tab must too.
		if (state.inputMode) return;

		// NOTE: Display mode cycling ('v') is handled globally in App.tsx
		// Do NOT duplicate here or it will be called twice, skipping modes

		// Cycle the main preview: airfoil <-> plot views (polar / BL / Cp). "."
		// next, "," previous; works from any panel on the tab (like the Analysis
		// tab). No-op when there are no plots yet.
		if (key.sequence === "." || key.sequence === ",") {
			const n = plotViews().length + 1;
			if (n > 1) {
				const dir = key.sequence === "." ? 1 : -1;
				setPreviewIndex((previewIndex() + dir + n) % n);
			}
			return;
		}

		// These require main panel focus
		if (!isPanelEngaged("main")) return;

		switch (key.name) {
			case "f":
			case "F": {
				// Shift+F — Figure Studio: live-styled 2×2 board + keyboard menu
				// (key.name is lowercase+shift on most terminals, literal "F" on some)
				if (key.name === "f" && !key.shift) break;
				openFigureStudio();
				break;
			}
			case "g": {
				// Fullscreen graphics preview (Kitty or Sixel)
				// IMPORTANT: Use setTimeout to defer async call outside the keyboard handler
				// to avoid race conditions with renderer.suspend() and stdin management
				setTimeout(() => showFullscreenGraphics(), 0);
				break;
			}
			case "c": {
				// Fetch Cp distribution at current result's alpha or default 5°
				const alpha = state.currentResult?.alpha ?? 5;
				if (airfoil()) {
					fetchCpDistribution(alpha);
				}
				break;
			}
			case "w": {
				// Spawn the current preview view in its own OS window (a PNG opened in
				// the default image viewer — works on any compositor). Deferred so the
				// encode/write happens off the keyboard handler.
				setTimeout(() => {
					try {
						const r = buildViewBuffer();
						if (r) void spawnImageWindow(r.buf, r.label);
					} catch {
						/* best-effort: a missing image viewer shouldn't crash the TUI */
					}
				}, 0);
				break;
			}
			case "s": {
				// Shift+S (arrives as name "s" + shift) — save the current preview as a
				// kept PNG under the project vault, so graphs persist per-project.
				if (!key.shift) break;
				setTimeout(() => {
					try {
						const r = buildViewBuffer();
						if (!r) return;
						void savePlotWithStatus(r.buf, r.name);
					} catch {
						/* best-effort */
					}
				}, 0);
				break;
			}
			case "escape":
				// Clear Cp display
				setCurrentCp(null);
				break;
		}
	});

	return (
		<Show
			when={airfoil()}
			fallback={
				<box
					flexDirection="column"
					justifyContent="center"
					alignItems="center"
					height="100%"
				>
					<text fg="#666666">Select an airfoil to preview</text>
					<box height={1} />
					<text fg="#444444">Use j/k to navigate, Enter to select</text>
				</box>
			}
		>
			<box flexDirection="column" padding={1} flexGrow={1}>
				{/* Plot-view tab bar — a visible header per view (airfoil + each plot)
				    so all views read at a glance; the active one is highlighted.
				    Navigate with "." / "," ; "w" pops the active view to its own
				    window. Only shown once there are plots to switch between. */}
				<Show when={plotViews().length > 0}>
					<box flexDirection="row" gap={1} flexWrap="wrap" paddingBottom={1} flexShrink={0}>
						<For each={viewTabs()}>
							{(tab, i) => (
								<text
									fg={i() === activeViewIdx() ? "#0a0a1a" : "#777777"}
									bg={i() === activeViewIdx() ? "#00d0ff" : undefined}
								>
									{` ${tab} `}
								</text>
							)}
						</For>
					</box>
				</Show>
				{/* Airfoil shape (unified renderer). The airfoil name lives in the
				    box's border-title slot so it can't collide with the panel
				    border (it used to be a separate row above). The box grows to
				    fill the Main panel instead of a fixed height={13}. */}
				<box
					id="airfoil-preview-box"
					border
					borderColor="#333333"
					title={previewTitle()}
					titleAlignment="left"
					padding={1}
					flexGrow={1}
					minHeight={10}
					flexDirection="column"
					onSizeChange={() => setPreviewLayoutTick((value) => value + 1)}
				>
					<For each={airfoilLines()}>
						{(line) => <text fg="#00ff88">{line}</text>}
					</For>
				</box>

				{/* Cp distribution (ASCII) — only in text mode. In graphics mode the
				    Cp is drawn directly on the airfoil image instead, so both fit in
				    one view. */}
				<Show
					when={
						cpChart().length > 0 &&
						!loading() &&
						displayState.mode !== "graphics"
					}
				>
					<box paddingTop={1} flexDirection="column" flexShrink={0}>
						<For each={cpChart()}>
							{(line) => <text fg="#00aaff">{line}</text>}
						</For>
					</box>
				</Show>

				<Show when={loading()}>
					<box paddingTop={1} flexShrink={0}>
						<text fg="#ffff00">Loading...</text>
					</box>
				</Show>

				{/* Airfoil info */}
				<Show when={!currentCp() || cpChart().length === 0}>
					<box paddingTop={1} flexDirection="column" flexShrink={0}>
						<text fg="#888888">Source: {airfoil()?.source ?? ""}</text>

						<Show when={airfoil()?.metadata}>
							{(() => {
								const thickness = (
									(airfoil()?.metadata?.maxThickness ?? 0) * 100
								).toFixed(1);
								const camber = (
									(airfoil()?.metadata?.maxCamber ?? 0) * 100
								).toFixed(1);
								const camberLoc = (
									(airfoil()?.metadata?.maxCamberLocation ?? 0) * 100
								).toFixed(0);
								const hasCamber = (airfoil()?.metadata?.maxCamber ?? 0) > 0;
								return (
									<>
										<text fg="#888888">{`Thickness: ${thickness}%`}</text>
										{hasCamber ? (
											<text fg="#888888">{`Camber: ${camber}% at ${camberLoc}% chord`}</text>
										) : (
											<text fg="#888888">Camber: symmetric</text>
										)}
									</>
								);
							})()}
						</Show>

						<Show when={airfoil()?.kulfan}>
							<text fg="#666666">Kulfan parameters: available</text>
						</Show>
					</box>
				</Show>

				{/* Actions hint (pinned below the grown preview box) */}
				<box
					borderColor="#333333"
					border={["top"]}
					paddingTop={1}
					flexDirection="column"
					flexShrink={0}
				>
					<text fg="#555555">
						[a] analyze | [p] polar | [c] Cp | [e] export | [g] graphics
					</text>
					<text fg="#444444">
						[v] display: {displayState.mode}
						{graphicsProtocol() !== "none" ? ` (${graphicsProtocol()})` : ""}
					</text>
				</box>
			</box>
		</Show>
	);
}

// =============================================================================
// Quick Info Panel
// =============================================================================

function QuickInfo() {
	const airfoil = () => state.selectedAirfoil;
	const result = () => state.currentResult;
	const loading = () => state.loading;
	const status = () => state.statusMessage;
	const settings = () => state.analysisSettings;

	// Format Reynolds number
	const formatRe = (re: number) => {
		if (re >= 1e6) return `${(re / 1e6).toFixed(1)}M`;
		if (re >= 1e3) return `${(re / 1e3).toFixed(0)}k`;
		return re.toString();
	};

	// L/D quality color
	const getLDColor = (ld: number) => {
		if (ld > 100) return "#00ff88"; // Excellent - bright green
		if (ld > 50) return "#88ff00"; // Very good - yellow-green
		if (ld > 25) return "#ffff00"; // Good - yellow
		if (ld > 10) return "#ffaa00"; // Fair - orange
		return "#ff6644"; // Poor - red-orange
	};

	return (
		<box flexDirection="column" height="100%" padding={1}>
			{/* Header */}
			<text flexShrink={0} fg="#00aaff" attributes={TextAttributes.BOLD}>
				Quick Info
			</text>

			<scrollbox
				flexGrow={1}
				minHeight={0}
				scrollX={false}
				focusable={false}
				contentOptions={{ flexDirection: "column", paddingRight: 1 }}
				verticalScrollbarOptions={themedScrollbarOptions()}
			>
			<Show
				when={airfoil()}
				fallback={
					<box marginTop={1} flexShrink={0}>
						<text fg="#555555">Select an airfoil</text>
					</box>
				}
			>
				{/* Airfoil name - prominent */}
				<text flexShrink={0} fg="#00ffff" attributes={TextAttributes.BOLD}>
					{airfoil()?.name ?? ""}
				</text>

				{/* Current settings - subtle */}
				<text flexShrink={0} fg="#666666">
					Re={formatRe(settings().Re)} {settings().viscous ? "visc" : "inv"} (
					{settings().engine})
				</text>
				<box height={1} flexShrink={0} />

				{/* Loading indicator — live spinner + elapsed timer + estimate. */}
				<Show when={loading()}>
					<OperationTimer
						active={loading}
						label={() => "Analyzing"}
						startedAt={() => state.loadingStartedAt}
					/>
					<box height={1} flexShrink={0} />
				</Show>

				{/* Analysis results - colorful */}
				<Show when={result() && !loading()}>
					<text flexShrink={0} fg="#00ff88" attributes={TextAttributes.BOLD}>
						━━ Results (α={result()?.alpha}°) ━━
					</text>
					<box height={1} flexShrink={0} />

					{/* Main coefficients with labels */}
					<box flexDirection="row" flexShrink={0}>
						<text fg="#888888">CL </text>
						<text fg="#ffffff" attributes={TextAttributes.BOLD}>
							{result()?.CL.toFixed(4)}
						</text>
					</box>
					<box flexDirection="row" flexShrink={0}>
						<text fg="#888888">CD </text>
						<text fg="#ffaa00" attributes={TextAttributes.BOLD}>
							{result()?.CD.toFixed(5)}
						</text>
					</box>
					<box flexDirection="row" flexShrink={0}>
						<text fg="#888888">CM </text>
						<text fg="#aaaaff">{result()?.CM.toFixed(4)}</text>
					</box>
					<box height={1} flexShrink={0} />

					{/* L/D - highlighted */}
					<box flexDirection="row" flexShrink={0}>
						<text fg="#888888">L/D </text>
						<text
							fg={getLDColor((result()?.CL ?? 0) / (result()?.CD ?? 1))}
							attributes={TextAttributes.BOLD}
						>
							{((result()?.CL ?? 0) / (result()?.CD ?? 1)).toFixed(1)}
						</text>
					</box>
					<box height={1} flexShrink={0} />

					{/* Transition locations */}
					<Show when={settings().viscous}>
						<text flexShrink={0} fg="#666666">
							Xtr ▲{((result()?.Top_Xtr ?? 0) * 100).toFixed(0)}% ▼
							{((result()?.Bot_Xtr ?? 0) * 100).toFixed(0)}%
						</text>
					</Show>

					{/* CPmin (suction peak) + critical Mach — from a fetched Cp ('c') */}
					<Show when={result()?.CPmin != null}>
						<box flexDirection="row" flexShrink={0}>
							<text fg="#888888">CPmin </text>
							<text fg="#66ccff">{result()?.CPmin?.toFixed(3)}</text>
							<Show when={(result()?.Mcrit ?? 1) < 1}>
								<text fg="#888888">  Mcrit </text>
								<text fg={(result()?.Mcrit ?? 1) < 0.6 ? "#ff8844" : "#66ddaa"}>
									{result()?.Mcrit?.toFixed(3)}
								</text>
							</Show>
						</box>
					</Show>

					{/* Convergence warning */}
					<Show when={result()?.converged === false}>
						<text flexShrink={0} fg="#ff4444" attributes={TextAttributes.BOLD}>
							⚠ Not converged
						</text>
					</Show>

					{/* Source */}
					<Show when={result()?.source}>
						<text flexShrink={0} fg="#444444">via {analysisSourceLabel(result()?.source)}</text>
					</Show>
				</Show>

				{/* No results yet - prompt to analyze */}
				<Show when={!result() && !loading()}>
					<text flexShrink={0} fg="#888888">Ready for analysis</text>
				</Show>

				{/* Actions - more visible */}
				<box
					flexShrink={0}
					borderColor="#333333"
					border={["top"]}
					paddingTop={1}
					marginTop={1}
				>
					<box flexDirection="row" flexShrink={0}>
						<text fg="#00aaff">[a]</text>
						<text fg="#888888"> Quick </text>
					</box>
					<box flexDirection="row" flexShrink={0}>
						<text fg="#00aaff">[p]</text>
						<text fg="#888888"> Polar </text>
					</box>
					<box flexDirection="row" flexShrink={0}>
						<text fg="#00aaff">[e]</text>
						<text fg="#888888"> Export</text>
					</box>
				</box>

				{/* Status message */}
				<Show when={status()}>
					<box marginTop={1} flexShrink={0}>
						<text fg="#ffff88">{status()}</text>
					</box>
				</Show>
			</Show>
			</scrollbox>
		</box>
	);
}

// =============================================================================
// Results Panel - Shows QuickInfo or BL Analysis
// =============================================================================

function ResultsPanel() {
	// Show BL panel when BL data is available, otherwise show QuickInfo
	const hasBLData = () => state.currentBLData !== null;

	return (
		<Show when={hasBLData()} fallback={<QuickInfo />}>
			<BLAnalysisPanel />
		</Show>
	);
}

// =============================================================================
// Main Tab Component
// =============================================================================

export function AirfoilsTab() {
	return {
		browser: <AirfoilBrowser />,
		main: <AirfoilPreview />,
		results: <ResultsPanel />,
	};
}
