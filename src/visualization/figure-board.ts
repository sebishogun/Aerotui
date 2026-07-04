/**
 * The in-terminal figure board — the four headline polar plots (lift curve,
 * drag polar, pitching moment, L/D) composed into ONE 2×2 image, ready to
 * print fullscreen over kitty or sixel. The on-screen twin of the exported
 * figures/matplotlib script: same specs, same layout.
 *
 * Pure compose logic (buffers in → buffer out), unit-tested; the caller
 * (Analysis tab `F`, `:figures`) handles suspend/print/resume.
 */

import type { Polar } from "../core/types";
import { polarFigureSpecs } from "./figure-export";
import {
	type FigureSettings,
	DEFAULT_FIGURE_SETTINGS,
	applyPanelStyle,
} from "./figure-settings";
import { PixelBuffer, drawText, renderPlotToBuffer } from "./kitty-airfoil-renderer";

export interface FigureBoard {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

/** Compose the four headline plots into a 2×2 board with per-cell titles. */
export function renderFigureBoard(
	polar: Polar,
	width = 1500,
	height = 1050,
	settings: FigureSettings = DEFAULT_FIGURE_SETTINGS,
): FigureBoard {
	const specs = polarFigureSpecs(polar)
		.slice(0, 4)
		.map((sp) => applyPanelStyle(sp, settings))
		.map((sp) => ({
			...sp,
			series: sp.series.map((se) => ({ ...se, color: settings.color })),
		}));
	const gap = 8;
	const titleH = 22;
	const cellW = Math.floor((width - gap) / 2);
	const cellH = Math.floor((height - gap) / 2) - titleH;
	const board = new PixelBuffer(width, height);
	board.fill(10, 10, 26, 255);
	specs.forEach((spec, i) => {
		const cell = renderPlotToBuffer(spec.series, {
			...spec.opts,
			width: cellW,
			height: cellH,
		});
		const ox = (i % 2) * (cellW + gap);
		const oy = Math.floor(i / 2) * (cellH + titleH + gap);
		drawText(board, spec.title.toUpperCase(), ox + 10, oy + 4, 2, 0, 208, 255);
		for (let y = 0; y < cellH; y++) {
			const src = y * cellW * 4;
			const dst = ((oy + titleH + y) * width + ox) * 4;
			board.data.set(cell.data.subarray(src, src + cellW * 4), dst);
		}
	});
	return { data: board.data, width, height };
}
