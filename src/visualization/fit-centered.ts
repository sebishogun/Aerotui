/**
 * Letterbox helper for fullscreen raster views: render content centered at a
 * sane, capped size on a dark background instead of stretching it across an
 * ultra-wide viewport (which thins strokes and makes fixed-size text look
 * sparse). Used by the Learn reader's diagram/image viewer; available to any
 * KittyPlotImage renderBuffer. Deliberately NOT applied to the interactive 3-D
 * views (VSP/CFD) — those fill their box by design.
 */

const LETTERBOX_BG: readonly [number, number, number] = [10, 10, 26];

/**
 * Render a diagram/image centered at a sane, capped size inside the (possibly
 * huge, ultra-wide) fullscreen box, on a matching dark background. Without this,
 * diagrams get stretched across the whole viewport and their fixed-size fonts and
 * 2 px strokes look tiny and sparse — the "why is this so empty" problem. `ar` is
 * the desired width/height; `draw` paints at the chosen inner size.
 */
export function fitCentered(
	w: number,
	h: number,
	ar: number,
	draw: (dw: number, dh: number) => { data: Uint8ClampedArray; width: number; height: number },
): { data: Uint8ClampedArray; width: number; height: number } {
	const MAXW = 1200;
	const MAXH = 720;
	let dw = Math.min(Math.floor(w * 0.96), MAXW);
	let dh = Math.floor(dw / ar);
	const hcap = Math.min(Math.floor(h * 0.96), MAXH);
	if (dh > hcap) {
		dh = hcap;
		dw = Math.min(Math.floor(dh * ar), Math.floor(w * 0.96), MAXW);
	}
	dw = Math.max(8, dw);
	dh = Math.max(8, dh);
	const inner = draw(dw, dh);
	const out = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		out[i * 4] = LETTERBOX_BG[0];
		out[i * 4 + 1] = LETTERBOX_BG[1];
		out[i * 4 + 2] = LETTERBOX_BG[2];
		out[i * 4 + 3] = 255;
	}
	const ox = Math.floor((w - dw) / 2);
	const oy = Math.floor((h - dh) / 2);
	for (let y = 0; y < dh; y++) {
		const drow = ((y + oy) * w + ox) * 4;
		const srow = y * dw * 4;
		for (let x = 0; x < dw * 4; x++) out[drow + x] = inner.data[srow + x];
	}
	return { data: out, width: w, height: h };
}
