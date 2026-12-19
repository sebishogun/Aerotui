/**
 * Kitty/graphics preview placement math.
 *
 * The airfoil preview is a terminal-graphics image painted into a bordered box
 * via a position-anchored raw write. Getting the anchor/size wrong makes the
 * image sit on top of the border, overflow it, or float off-centre. This module
 * isolates that math so it can be unit-tested (see preview-placement.test.ts)
 * instead of eyeballed.
 */

export interface BoxRect {
	/**
	 * Box geometry in OpenTUI cell coordinates: 0-indexed top-left, and width/
	 * height that INCLUDE the 1-cell border on each side. (These are exactly the
	 * `.x`, `.y`, `.width`, `.height` of a bordered BoxRenderable.)
	 */
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface KittyPlacement {
	/** 1-indexed cursor target for the `\x1b[row;colH` move before transmit. */
	row: number;
	col: number;
	/** Image span in terminal cells (kitty `c=`/`r=`). */
	cols: number;
	rows: number;
}

/**
 * Place an image to fill the INTERIOR of a bordered box — one cell inside the
 * border on every side, centred — so it never touches or crosses the border.
 *
 * Indexing: box coords are 0-indexed; the border occupies columns `x` and
 * `x+width-1` and rows `y` and `y+height-1`. The first interior cell is the
 * 0-indexed `(x+1, y+1)`. Cursor escapes are 1-indexed, so that cell is reached
 * with `col = x+2`, `row = y+2`. The interior is `width-2` x `height-2` cells.
 */
export function computePreviewPlacement(box: BoxRect): KittyPlacement {
	const cols = Math.max(1, box.width - 2);
	const rows = Math.max(1, box.height - 2);
	return { col: box.x + 2, row: box.y + 2, cols, rows };
}

/** 0-indexed inclusive screen bounds the placement actually occupies. */
export function placementBounds(p: KittyPlacement): {
	left: number;
	top: number;
	right: number;
	bottom: number;
} {
	const left = p.col - 1; // cursor is 1-indexed
	const top = p.row - 1;
	return { left, top, right: left + p.cols - 1, bottom: top + p.rows - 1 };
}

/** True when two placements cover the exact same cell rectangle. */
export function samePlacement(
	a: KittyPlacement | null,
	b: KittyPlacement | null,
): boolean {
	return (
		a !== null &&
		b !== null &&
		a.row === b.row &&
		a.col === b.col &&
		a.cols === b.cols &&
		a.rows === b.rows
	);
}

/**
 * Overwrite a previously painted cell-grid image rectangle (Sixel / iTerm2 IIP)
 * with blank spaces so terminals like xterm.js (`@xterm/addon-image`) strip
 * extended image tile attributes from every cell in that region.
 */
export function eraseTerminalCellRect(p: KittyPlacement): string {
	if (p.cols <= 0 || p.rows <= 0) return "";
	const blank = " ".repeat(p.cols);
	let out = "\x1b[s\x1b[0m";
	for (let r = 0; r < p.rows; r++) {
		out += `\x1b[${p.row + r};${p.col}H${blank}`;
	}
	return `${out}\x1b[u`;
}

// Timestamp of the latest full-screen OpenTUI repaint triggered after clearing
// a cell-grid image (Sixel/IIP). Incoming cell-grid painters defer until that
// frame commits (~45 ms) so OpenTUI's full repaint does not erase a freshly
// drawn graphic on the destination tab/overlay.
let lastCellGridRepaintAt = 0;
const CELL_GRID_REPAINT_SETTLE_MS = 45;

/**
 * Remaining delay (ms) before a cell-grid painter should transmit so any
 * recently requested full OpenTUI repaint finishes committing first.
 */
export function cellGridPaintDelayMs(): number {
	const elapsed = Date.now() - lastCellGridRepaintAt;
	return elapsed < CELL_GRID_REPAINT_SETTLE_MS
		? CELL_GRID_REPAINT_SETTLE_MS - elapsed
		: 0;
}

/**
 * Erase a previously painted cell-grid image rectangle (Sixel / iTerm2 IIP)
 * and trigger a full OpenTUI repaint so overlapping UI (modals, newly active
 * tabs, braille fallbacks, or borders) renders cleanly without ghost tiles.
 */
export function clearCellGridImage(
	renderer: unknown,
	rect: KittyPlacement,
	writeRaw: (data: string) => void,
): void {
	const seq = eraseTerminalCellRect(rect);
	if (seq) writeRaw(seq);
	const r = renderer as {
		forceFullRepaintRequested?: boolean;
		requestRender?: () => void;
	};
	r.forceFullRepaintRequested = true;
	r.requestRender?.();
	lastCellGridRepaintAt = Date.now();
}
