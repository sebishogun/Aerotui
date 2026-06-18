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
