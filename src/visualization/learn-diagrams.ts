/**
 * Learn-tab diagrams — real anti-aliased line drawings (kitty/sixel), with the
 * ASCII art in the content as the always-available fallback.
 *
 * Each diagram is a pure function (width, height) → RGBA buffer, drawn with the
 * shared PixelBuffer + drawLineAA + drawText primitives. They are proper labeled
 * VECTOR FIELDS (arrows showing the flow), not just a few lines. Returned in the
 * { data, width, height } shape KittyPlotImage's `renderBuffer` expects, so they
 * paint dual-protocol + responsively.
 */

import { generateNACA4 } from "../core/airfoil";
import { PixelBuffer, drawLineAA, drawText } from "./kitty-airfoil-renderer";

export interface DiagramBuffer {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

type RGB = [number, number, number];
const BG: RGB = [10, 10, 26];
const INK: RGB = [205, 214, 230];
const ACCENT: RGB = [0, 208, 255];
const HOT: RGB = [255, 120, 80];
const COOL: RGB = [120, 180, 255];
const GREEN: RGB = [90, 255, 150];
const DIM: RGB = [120, 130, 150];

/** Arrow = shaft + two head barbs. Pixel coordinates. */
function arrow(buf: PixelBuffer, x0: number, y0: number, x1: number, y1: number, [r, g, b]: RGB, th = 2): void {
	drawLineAA(buf, x0, y0, x1, y1, r, g, b, th);
	const ang = Math.atan2(y1 - y0, x1 - x0);
	const head = Math.max(6, th * 3.6);
	// Barbs point BACK toward the tail, ~29° off the shaft (small spread). Using a
	// wide spread (e.g. 2.7 rad) puts them on the FORWARD side of the tip, which
	// draws the arrowhead reversed — the long-standing "arrows point the wrong way"
	// bug across every learn diagram.
	for (const s of [0.5, -0.5]) {
		drawLineAA(buf, x1, y1, x1 - head * Math.cos(ang + s), y1 - head * Math.sin(ang + s), r, g, b, th);
	}
}

/** Label using the shared 3x5 bitmap font (A–Z, digits). `s` = pixel scale. */
function label(buf: PixelBuffer, text: string, x: number, y: number, c: RGB, s = 3): void {
	drawText(buf, text.toUpperCase(), x, y, s, c[0], c[1], c[2]);
}

function newBuf(w: number, h: number): PixelBuffer {
	const buf = new PixelBuffer(w, h);
	buf.fill(...BG);
	return buf;
}

/** Streamlines over a lifting airfoil — with flow-direction arrows + labels. */
function streamlines(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.5;
	const cy = h * 0.54;
	const chord = w * 0.42;

	const coords = generateNACA4("2412").coordinates!;
	const aoa = -0.12;
	const tx = (x: number, y: number): [number, number] => {
		const xr = (x - 0.5) * chord;
		const yr = -y * chord;
		return [cx + xr * Math.cos(aoa) - yr * Math.sin(aoa), cy + xr * Math.sin(aoa) + yr * Math.cos(aoa)];
	};
	for (let i = 0; i < coords.x.length - 1; i++) {
		const [ax, ay] = tx(coords.x[i], coords.y[i]);
		const [bx, by] = tx(coords.x[i + 1], coords.y[i + 1]);
		drawLineAA(buf, ax, ay, bx, by, ...INK, 2.4);
	}

	const x0 = cx - chord * 1.0;
	const x1 = cx + chord * 1.2;
	const bump = (px: number, above: boolean, gap: number): number => {
		const t = (px - (cx - chord / 2)) / chord;
		if (t < -0.3 || t > 1.3) return 0;
		const env = Math.exp(-((t - 0.35) ** 2) / 0.12);
		const strength = (above ? 1 : 0.5) * Math.exp(-gap / (h * 0.18));
		return env * strength * (above ? -1 : 1) * h * 0.17;
	};
	const rows = 8;
	for (let k = 1; k <= rows; k++) {
		for (const above of [true, false]) {
			const gap = (k / rows) * h * 0.46;
			const yb = cy + (above ? -gap : gap);
			const col: RGB = above ? COOL : INK;
			const pts: Array<[number, number]> = [];
			for (let px = x0; px <= x1; px += 4) pts.push([px, yb + bump(px, above, gap)]);
			for (let i = 1; i < pts.length; i++) {
				drawLineAA(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], col[0], col[1], col[2], above && k <= 2 ? 1.8 : 1.2);
			}
			// flow-direction arrowheads along the streamline (left → right)
			for (const frac of [0.18, 0.86]) {
				const j = Math.floor(frac * (pts.length - 1));
				if (j > 1) arrow(buf, pts[j - 1][0], pts[j - 1][1], pts[j][0], pts[j][1], col, 1.6);
			}
		}
	}

	const [lx, ly] = tx(0.25, 0);
	arrow(buf, lx, ly, lx, ly - h * 0.3, GREEN, 3);
	label(buf, "LIFT", lx + 8, ly - h * 0.3, GREEN, 3);
	arrow(buf, w * 0.03, cy, w * 0.12, cy, ACCENT, 2);
	label(buf, "FLOW", w * 0.03, cy + 10, ACCENT, 3);
	label(buf, "FAST LOW P", cx - 40, cy - h * 0.34, COOL, 3);
	label(buf, "SLOW HIGH P", cx - 40, cy + h * 0.36, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Gradient ∇φ: a scalar field (graded background) + a field of uphill arrows. */
function gradient(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	// Scalar field φ = a smooth hill (Gaussian peak). Brightness ∝ φ.
	const cx = w * 0.5;
	const cy = h * 0.54;
	const R = Math.min(w, h) * 0.44;
	const s2 = 0.5 * R * R;
	const phi = (x: number, y: number): number => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / s2);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const c = 14 + phi(x, y) * 66;
			buf.blendPixel(x, y, Math.round(c * 0.7), Math.round(c * 0.82), Math.round(c + 12), 255);
		}
	}
	// Contour lines (level sets) — the gradient is perpendicular to these.
	for (const lv of [0.15, 0.35, 0.55, 0.78]) {
		const r = Math.sqrt(-s2 * Math.log(lv));
		const segs = 56;
		for (let i = 0; i < segs; i++) {
			const a0 = (i / segs) * Math.PI * 2;
			const a1 = ((i + 1) / segs) * Math.PI * 2;
			drawLineAA(buf, cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1), DIM[0], DIM[1], DIM[2], 1.2);
		}
	}
	// Gradient arrows: each points UPHILL (toward the peak, ⟂ to the contours) and
	// its LENGTH is the steepness |∇φ| — longest on the mid-slope, ~0 at the flat
	// summit and the flat far field.
	const nx = 10;
	const ny = 7;
	for (let i = 0; i < nx; i++) {
		for (let j = 0; j < ny; j++) {
			const x = (w * (i + 0.5)) / nx;
			const y = (h * (j + 0.5)) / ny;
			const dx = cx - x;
			const dy = cy - y;
			const dist = Math.hypot(dx, dy);
			if (dist < 4) continue;
			const len = Math.min(R * 0.24, 1.8 * dist * phi(x, y)); // ∝ |∇φ|
			if (len < 8) continue;
			arrow(buf, x, y, x + (dx / dist) * len, y + (dy / dist) * len, ACCENT, 2);
		}
	}
	dot(buf, cx, cy, 4, HOT);
	label(buf, "PEAK  HIGH PHI", cx - 26, cy - 16, HOT, 3);
	label(buf, "GRAD PHI POINTS UPHILL   ARROW LENGTH IS STEEPNESS", w * 0.04, h * 0.05, INK, 3);
	label(buf, "CONTOURS ARE LEVEL SETS   GRAD IS PERPENDICULAR TO THEM", w * 0.04, h * 0.93, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Divergence: three labelled cells — source (out), sink (in), through (∇·u=0). */
function divergence(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cellW = w / 3;
	const cy = h * 0.52;
	const L = Math.min(cellW, h) * 0.3;
	const dirs: Array<[number, number]> = [
		[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7],
	];
	for (let c = 0; c < 3; c++) {
		const cx = cellW * (c + 0.5);
		if (c === 0) {
			for (const [dx, dy] of dirs) arrow(buf, cx, cy, cx + dx * L, cy + dy * L, HOT, 2);
			label(buf, "SOURCE", cx - 36, h - 26, HOT, 3);
			label(buf, "DIV GT 0", cx - 40, 8, HOT, 3);
		} else if (c === 1) {
			for (const [dx, dy] of dirs) arrow(buf, cx + dx * L, cy + dy * L, cx, cy, COOL, 2);
			label(buf, "SINK", cx - 24, h - 26, COOL, 3);
			label(buf, "DIV LT 0", cx - 40, 8, COOL, 3);
		} else {
			for (let i = -1; i <= 1; i++) arrow(buf, cx - L, cy + i * L * 0.6, cx + L, cy + i * L * 0.6, GREEN, 2);
			label(buf, "THROUGH", cx - 44, h - 26, GREEN, 3);
			label(buf, "DIV 0", cx - 28, 8, GREEN, 3);
		}
		if (c < 2) drawLineAA(buf, cellW * (c + 1), 0, cellW * (c + 1), h, 40, 46, 64, 1);
	}
	return { data: buf.data, width: w, height: h };
}

/** Curl: a uniform field (∇×u=0) vs a vortex (∇×u≠0), labelled. */
function curl(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const half = w / 2;
	for (let i = 0; i < 5; i++) {
		const y = (h * (i + 0.6)) / 6;
		arrow(buf, half * 0.16, y, half * 0.82, y, INK, 2);
	}
	label(buf, "NO SPIN", half * 0.2, h - 26, DIM, 3);
	label(buf, "CURL 0", half * 0.2, 8, INK, 3);

	const cx = half + half * 0.5;
	const cy = h * 0.5;
	for (const R of [Math.min(half, h) * 0.34, Math.min(half, h) * 0.2]) {
		const segs = 18;
		for (let i = 0; i < segs; i++) {
			const a0 = (i / segs) * Math.PI * 2;
			const a1 = ((i + 1) / segs) * Math.PI * 2;
			drawLineAA(buf, cx + R * Math.cos(a0), cy + R * Math.sin(a0), cx + R * Math.cos(a1), cy + R * Math.sin(a1), ACCENT[0], ACCENT[1], ACCENT[2], 2);
		}
		// tangential arrowheads (counter-clockwise) at a few stations
		for (const at of [0.2, Math.PI * 0.7, Math.PI * 1.3]) {
			const ax = cx + R * Math.cos(at), ay = cy + R * Math.sin(at);
			const tx = cx + R * Math.cos(at + 0.18), ty = cy + R * Math.sin(at + 0.18);
			arrow(buf, ax, ay, tx, ty, ACCENT, 2);
		}
	}
	label(buf, "VORTEX", cx - 36, h - 26, ACCENT, 3);
	label(buf, "CURL NE 0", cx - 48, 8, ACCENT, 3);
	return { data: buf.data, width: w, height: h };
}

/** The four forces on an aircraft in steady flight, labelled. */
function forces(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.5;
	const cy = h * 0.52;
	drawLineAA(buf, cx - w * 0.16, cy, cx + w * 0.18, cy, ...INK, 3);
	drawLineAA(buf, cx - w * 0.05, cy - h * 0.13, cx + w * 0.07, cy + h * 0.13, ...INK, 3);
	drawLineAA(buf, cx + w * 0.13, cy - h * 0.1, cx + w * 0.2, cy + h * 0.03, ...INK, 2);
	const Lp = Math.min(w, h) * 0.3;
	arrow(buf, cx, cy, cx, cy - Lp, GREEN, 3);
	label(buf, "LIFT", cx + 8, cy - Lp, GREEN, 3);
	arrow(buf, cx, cy, cx, cy + Lp, HOT, 3);
	label(buf, "WEIGHT", cx + 8, cy + Lp - 10, HOT, 3);
	arrow(buf, cx, cy, cx + Lp, cy, ACCENT, 3);
	label(buf, "THRUST", cx + Lp - 60, cy - 18, ACCENT, 3);
	arrow(buf, cx, cy, cx - Lp, cy, COOL, 3);
	label(buf, "DRAG", cx - Lp + 6, cy - 18, COOL, 3);
	return { data: buf.data, width: w, height: h };
}

/** Boundary layer along a wall: profiles thickening laminar → turbulent → separation. */
function boundaryLayer(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const wall = h * 0.84;
	const Umax = w * 0.07; // pixel length of a full-speed (u=U) arrow
	// the wall
	drawLineAA(buf, w * 0.04, wall, w * 0.97, wall, 90, 96, 112, 3);
	for (let x = w * 0.06; x < w * 0.96; x += 14) drawLineAA(buf, x, wall, x - 8, wall + 8, 70, 76, 92, 1); // hatching
	// free stream
	for (let i = 0; i < 4; i++) {
		const y = h * (0.08 + i * 0.07);
		arrow(buf, w * 0.05, y, w * 0.05 + Umax, y, COOL, 2);
	}
	label(buf, "U FREE STREAM", w * 0.06, h * 0.02, COOL, 3);

	const xtr = w * 0.5; // transition station
	const delta = (x: number): number => {
		const xc = (x - w * 0.08) / (w * 0.88);
		if (x < xtr) return h * 0.06 + h * 0.34 * Math.sqrt(Math.max(0, xc)); // laminar ~ sqrt(x)
		return h * 0.18 + h * 0.5 * Math.max(0, xc - 0.45) ** 0.8; // turbulent: thicker, fuller
	};
	// velocity profiles at stations
	const stations = [0.16, 0.3, 0.43, 0.6, 0.74, 0.9].map((f) => w * f);
	for (const xs of stations) {
		const turb = xs >= xtr;
		const d = Math.min(delta(xs), wall - h * 0.04);
		const pts: Array<[number, number]> = [];
		const N = 16;
		for (let k = 0; k <= N; k++) {
			const yf = k / N; // 0 wall .. 1 edge
			const uU = turb ? yf ** (1 / 7) : Math.sin((Math.PI / 2) * yf); // fuller vs concave
			pts.push([xs + uU * Umax, wall - yf * d]);
		}
		for (let i = 1; i < pts.length; i++) drawLineAA(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], turb ? HOT[0] : GREEN[0], turb ? HOT[1] : GREEN[1], turb ? HOT[2] : GREEN[2], 1.8);
		// a few u(y) arrows inside the profile
		for (const yf of [0.3, 0.6, 0.95]) {
			const uU = turb ? yf ** (1 / 7) : Math.sin((Math.PI / 2) * yf);
			arrow(buf, xs, wall - yf * d, xs + uU * Umax, wall - yf * d, turb ? HOT : GREEN, 1.2);
		}
		drawLineAA(buf, xs, wall, xs, wall - d, 70, 80, 100, 1); // δ marker
	}
	// transition marker
	for (let y = h * 0.1; y < wall; y += 10) drawLineAA(buf, xtr, y, xtr, y + 5, 200, 200, 90, 1);
	label(buf, "LAMINAR", w * 0.14, wall + 14, GREEN, 3);
	label(buf, "TRANSITION", xtr - 50, h * 0.06, [220, 220, 110], 3);
	label(buf, "TURBULENT", w * 0.66, wall + 14, HOT, 3);
	label(buf, "DELTA GROWS", w * 0.36, h * 0.92, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Runge–Kutta RK4: the four slope samples that get weight-averaged into one step. */
function rk4(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const x0 = w * 0.18;
	const x1 = w * 0.82;
	const h_step = x1 - x0;
	const baseY = h * 0.78;
	// true solution curve y(x) (just an illustrative rising curve)
	const yof = (xf: number): number => baseY - h * 0.5 * (1 - Math.cos(xf * 1.7)) * 0.6 - xf * h * 0.18;
	let px = x0;
	let py = yof(0);
	for (let t = 0.02; t <= 1.001; t += 0.02) {
		const cx = x0 + t * h_step;
		const cy = yof(t);
		drawLineAA(buf, px, py, cx, cy, 90, 100, 120, 1.4);
		px = cx;
		py = cy;
	}
	// step interval H
	drawLineAA(buf, x0, baseY + 18, x1, baseY + 18, DIM[0], DIM[1], DIM[2], 1);
	drawLineAA(buf, x0, baseY + 12, x0, baseY + 24, DIM[0], DIM[1], DIM[2], 1);
	drawLineAA(buf, x1, baseY + 12, x1, baseY + 24, DIM[0], DIM[1], DIM[2], 1);
	label(buf, "H", (x0 + x1) / 2 - 4, baseY + 22, DIM, 3);
	label(buf, "XN", x0 - 8, baseY + 30, DIM, 3);
	label(buf, "XN PLUS H", x1 - 50, baseY + 30, DIM, 3);

	// the four slope samples, as short tangent segments at their evaluation points
	const sl = h * 0.5; // visual segment half-length
	const seg = (cx: number, cy: number, slope: number, c: RGB, lab: string): void => {
		const dx = sl;
		drawLineAA(buf, cx - dx, cy - slope * dx, cx + dx, cy + slope * dx, c[0], c[1], c[2], 2.4);
		for (let r = 4; r <= 5; r++) drawLineAA(buf, cx - r, cy - r, cx + r, cy + r, c[0], c[1], c[2], 1);
		label(buf, lab, cx - 6, cy - 22, c, 3);
	};
	const yStart = yof(0);
	seg(x0, yStart, -0.25, GREEN, "K1"); // slope at the start
	seg((x0 + x1) / 2, yof(0.5) + h * 0.04, -0.55, ACCENT, "K2"); // midpoint, using k1
	seg((x0 + x1) / 2, yof(0.5) - h * 0.04, -0.7, COOL, "K3"); // midpoint, using k2
	seg(x1, yof(1), -0.95, HOT, "K4"); // end, using k3

	// the resulting step (weighted average) as a bold arrow start→next
	arrow(buf, x0, yStart, x1, yof(1), [230, 230, 120], 2.6);
	label(buf, "STEP", x1 - 90, yof(1) + 14, [230, 230, 120], 3);
	label(buf, "RK4 SLOPES", w * 0.04, h * 0.04, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Transonic flow: a supersonic pocket over the airfoil terminated by a shock. */
function transonic(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.52;
	const cy = h * 0.6;
	const chord = Math.min(w * 0.6, h * 1.25);
	const coords = generateNACA4("0012").coordinates!;
	const tx = (x: number, y: number): [number, number] => [cx + (x - 0.5) * chord, cy - y * chord];
	const foil: Array<[number, number]> = [];
	for (let i = 0; i < coords.x.length; i++) foil.push(tx(coords.x[i], coords.y[i]));
	// NACA 0012 upper-surface half-thickness → the point on the top surface at x/c
	const yt = (x: number): number =>
		0.6 * (0.2969 * Math.sqrt(Math.max(0, x)) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
	const upper = (x: number): [number, number] => tx(x, yt(x));
	// Supersonic pocket over the forward-upper surface: bounded below by the surface,
	// above by the sonic line (M=1), closed at the rear by a near-normal shock.
	const xLE = 0.05;
	const xSh = 0.52;
	const lift = (x: number): number => h * 0.12 * Math.sin((Math.PI * (x - xLE)) / (xSh - xLE));
	const poly: Array<[number, number]> = [];
	for (let x = xLE; x <= xSh + 1e-9; x += 0.02) poly.push(upper(x));
	for (let x = xSh; x >= xLE - 1e-9; x -= 0.02) {
		const [sx, sy] = upper(x);
		poly.push([sx, sy - lift(x)]);
	}
	fillPoly(buf, poly, [120, 110, 40], 90); // translucent M>1 pocket
	let sp: [number, number] | null = null;
	for (let x = xLE; x <= xSh; x += 0.02) {
		const [sx, sy] = upper(x);
		const p: [number, number] = [sx, sy - lift(x)];
		if (sp) drawLineAA(buf, sp[0], sp[1], p[0], p[1], 215, 215, 120, 1.8);
		sp = p;
	}
	// airfoil (over the fill)
	for (let i = 0; i < foil.length - 1; i++)
		drawLineAA(buf, foil[i][0], foil[i][1], foil[i + 1][0], foil[i + 1][1], INK[0], INK[1], INK[2], 2.4);
	// surface y-band for routing streamlines AROUND the airfoil (never through it)
	let fxMin = Number.POSITIVE_INFINITY;
	let fxMax = Number.NEGATIVE_INFINITY;
	for (const [px] of foil) {
		if (px < fxMin) fxMin = px;
		if (px > fxMax) fxMax = px;
	}
	const surf = (x: number): [number, number] | null => {
		if (x < fxMin || x > fxMax) return null;
		let top = Number.POSITIVE_INFINITY;
		let bot = Number.NEGATIVE_INFINITY;
		let found = false;
		for (const [px, py] of foil) {
			if (Math.abs(px - x) < chord * 0.04) {
				found = true;
				if (py < top) top = py;
				if (py > bot) bot = py;
			}
		}
		return found ? [top, bot] : null;
	};
	const margin = h * 0.02;
	for (let k = -3; k <= 3; k++) {
		if (k === 0) continue; // leave the centreline (stagnation streamline) clear
		const yb = cy + k * h * 0.11;
		const above = yb < cy;
		const pts: Array<[number, number]> = [];
		for (let x = w * 0.04; x <= w * 0.98; x += 5) {
			let y = yb;
			const s = surf(x);
			if (s) y = above ? Math.min(y, s[0] - margin) : Math.max(y, s[1] + margin);
			pts.push([x, y]);
		}
		for (let i = 1; i < pts.length; i++) drawLineAA(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], COOL[0], COOL[1], COOL[2], 1.3);
		if (pts.length > 6) arrow(buf, pts[2][0], pts[2][1], pts[5][0], pts[5][1], COOL, 1.4);
	}
	// the terminating shock (bold near-vertical line closing the pocket)
	const [shx, shTop] = upper(xSh);
	drawLineAA(buf, shx, shTop - lift(xSh), shx, shTop, HOT[0], HOT[1], HOT[2], 3);
	label(buf, "SHOCK", shx + 8, shTop - lift(xSh) * 0.5, HOT, 3);
	label(buf, "M GT 1  SUPERSONIC POCKET", cx - chord * 0.24, cy - h * 0.16, [220, 220, 120], 3);
	label(buf, "SONIC LINE  M EQUALS 1", cx - chord * 0.36, cy - h * 0.32, DIM, 3);
	label(buf, "M LT 1", w * 0.05, cy - h * 0.42, COOL, 3);
	label(buf, "M LT 1 AGAIN", w * 0.8, cy - h * 0.42, COOL, 3);
	label(buf, "TRANSONIC FLOW  SHOCK MAKES WAVE DRAG", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** A body-fitted CFD mesh around an airfoil — cells clustered near the wall. */
function mesh(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.5;
	const cy = h * 0.55;
	const chord = w * 0.4;
	const coords = generateNACA4("0012").coordinates!;
	const N = coords.x.length;
	const cxc = 0.5; // chord-fraction centre for the radial approximation

	// surface points + outward normals (radial from the chord centre — schematic)
	const surf: Array<{ x: number; y: number; nx: number; ny: number }> = [];
	for (let i = 0; i < N; i += 2) {
		const px = cx + (coords.x[i] - cxc) * chord;
		const py = cy - coords.y[i] * chord;
		let nx = px - cx;
		let ny = py - cy - 1; // bias up so upper/lower separate
		const len = Math.hypot(nx, ny) || 1;
		nx /= len;
		ny /= len;
		surf.push({ x: px, y: py, nx, ny });
	}
	// growth layers (geometric — fine near the wall)
	const layers = [0, 4, 10, 20, 36, 60, 96, 150, 230];
	// wrap-around grid lines (one per layer)
	for (const d of layers) {
		for (let i = 1; i < surf.length; i++) {
			const a = surf[i - 1];
			const b = surf[i];
			drawLineAA(buf, a.x + a.nx * d, a.y + a.ny * d, b.x + b.nx * d, b.y + b.ny * d, 70, 86, 120, d === 0 ? 2.2 : 1);
		}
	}
	// radial grid lines (every few stations)
	for (let i = 0; i < surf.length; i += 3) {
		const s = surf[i];
		const last = layers[layers.length - 1];
		drawLineAA(buf, s.x, s.y, s.x + s.nx * last, s.y + s.ny * last, 60, 74, 104, 1);
	}
	label(buf, "CFD MESH", w * 0.04, h * 0.04, INK, 3);
	label(buf, "FINE NEAR WALL", cx - 50, cy + chord * 0.4, GREEN, 3);
	label(buf, "FAR FIELD COARSE", w * 0.62, h * 0.08, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Blade-element velocity triangle: how a turbine/propeller blade section sees the wind. */
function bem(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const ox = w * 0.3;
	const oy = h * 0.4;
	const Sx = Math.min(w * 0.46, h * 0.8);
	const Sy = Sx * 0.55;
	const tipx = ox + Sx;
	const tipy = oy + Sy;
	const phi = Math.atan2(Sy, Sx); // inflow angle of W below the rotor plane

	// 1) axial free-stream component U(1−a) through the disc: →
	arrow(buf, ox, oy, tipx, oy, COOL, 2.4);
	label(buf, "U AXIAL", ox + Sx * 0.26, oy - 22, COOL, 3);
	// 2) tangential component Ω r (1+a′) from blade spin: ↓
	arrow(buf, ox, oy, ox, tipy, ACCENT, 2.4);
	label(buf, "OMEGA R", ox - 80, oy + Sy * 0.42, ACCENT, 3);
	// 3) resultant relative wind W — what the section actually feels (white hypotenuse)
	arrow(buf, ox, oy, tipx, tipy, INK, 3);
	label(buf, "W", tipx + 10, tipy - 4, INK, 4);
	label(buf, "REL WIND", tipx - 6, tipy + 18, INK, 3);

	// the blade chord, pitched above W by the angle of attack α
	const alpha = 0.26;
	const beta = phi - alpha; // chord sits above W (shallower angle)
	const len = Sx * 0.72;
	const back = 0.22; // a little leading-edge overhang behind O
	const lex = ox - Math.cos(beta) * len * back;
	const ley = oy - Math.sin(beta) * len * back;
	const tex = ox + Math.cos(beta) * len * (1 - back);
	const tey = oy + Math.sin(beta) * len * (1 - back);
	// the blade SECTION itself — a real (filled) airfoil laid along the chord,
	// pitched by α above the relative wind W. This is the "blade element".
	{
		const cvx = tex - lex;
		const cvy = tey - ley;
		const upx = cvy / len; // unit perpendicular toward the suction / lift side
		const upy = -cvx / len;
		const foil = generateNACA4("4415").coordinates!;
		const fpts: Array<[number, number]> = [];
		for (let i = 0; i < foil.x.length; i++)
			fpts.push([lex + foil.x[i] * cvx + foil.y[i] * len * upx, ley + foil.x[i] * cvy + foil.y[i] * len * upy]);
		fillPoly(buf, fpts, [70, 84, 112]);
		for (let i = 0; i < fpts.length - 1; i++)
			drawLineAA(buf, fpts[i][0], fpts[i][1], fpts[i + 1][0], fpts[i + 1][1], 150, 165, 195, 1.6);
	}
	label(buf, "CHORD", lex - 58, ley - 2, DIM, 3);
	// angle of attack α — the wedge between the chord and W, marked near O
	label(buf, "ALPHA", ox + Sx * 0.16, oy + Sy * 0.14, [225, 225, 120], 3);

	// forces at the aerodynamic centre (≈¼ chord): L ⟂ W, D ∥ W
	const acx = ox + Math.cos(beta) * len * 0.28;
	const acy = oy + Math.sin(beta) * len * 0.28;
	const fL = Sx * 0.34;
	const fD = Sx * 0.24;
	arrow(buf, acx, acy, acx - Math.sin(phi) * fL, acy - Math.cos(phi) * fL, GREEN, 2.4);
	label(buf, "LIFT", acx - Math.sin(phi) * fL - 30, acy - Math.cos(phi) * fL - 16, GREEN, 3);
	arrow(buf, acx, acy, acx + Math.cos(phi) * fD, acy + Math.sin(phi) * fD, HOT, 2.2);
	label(buf, "DRAG", acx + Math.cos(phi) * fD + 8, acy + Math.sin(phi) * fD + 6, HOT, 3);

	label(buf, "BLADE ELEMENT", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Filled dot (a small disc) — for scatter/population plots. */
function dot(buf: PixelBuffer, x: number, y: number, r: number, [cr, cg, cb]: RGB): void {
	for (let dy = -r; dy <= r; dy++) {
		for (let dx = -r; dx <= r; dx++) {
			if (dx * dx + dy * dy <= r * r) buf.blendPixel(Math.round(x + dx), Math.round(y + dy), cr, cg, cb, 255);
		}
	}
}

/** Scanline-fill a polygon (even-odd rule) — for solid silhouettes. */
function fillPoly(buf: PixelBuffer, pts: Array<[number, number]>, [cr, cg, cb]: RGB, alpha = 255): void {
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const [, y] of pts) {
		if (y < minY) minY = y;
		if (y > maxY) maxY = y;
	}
	for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
		const xs: number[] = [];
		for (let i = 0; i < pts.length; i++) {
			const [x1, y1] = pts[i];
			const [x2, y2] = pts[(i + 1) % pts.length];
			if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
		}
		xs.sort((a, b) => a - b);
		for (let k = 0; k + 1 < xs.length; k += 2) {
			for (let x = Math.round(xs[k]); x <= Math.round(xs[k + 1]); x++) buf.blendPixel(x, y, cr, cg, cb, alpha);
		}
	}
}

/**
 * Genetic-algorithm fitness landscape: a multimodal curve (a deceptive local
 * optimum + the true global peak), a scattered generation-0 population, and the
 * converged swarm that selection + mutation has climbed to the global best.
 */
function ga(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const mx = w * 0.1;
	const baseY = h * 0.86; // x-axis (fitness = 0)
	const topY = h * 0.16;
	const span = w - mx * 2;
	const amp = baseY - topY;
	// Fitness over the design variable x∈[0,1]: a tall global peak + a smaller local one.
	const fit = (t: number): number =>
		0.62 * Math.exp(-((t - 0.72) ** 2) / 0.012) + 0.34 * Math.exp(-((t - 0.28) ** 2) / 0.009) + 0.06;
	const px = (t: number): number => mx + t * span;
	const py = (t: number): number => baseY - fit(t) * amp;

	// axes
	drawLineAA(buf, mx, baseY, mx + span, baseY, DIM[0], DIM[1], DIM[2], 1.5);
	drawLineAA(buf, mx, baseY, mx, topY, DIM[0], DIM[1], DIM[2], 1.5);
	label(buf, "FITNESS", mx + 6, topY - 12, INK, 3);
	label(buf, "DESIGN VARIABLE", mx + span * 0.5 - 70, baseY + 16, INK, 3);

	// the fitness curve
	let prev: [number, number] | null = null;
	for (let i = 0; i <= 120; i++) {
		const t = i / 120;
		const p: [number, number] = [px(t), py(t)];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], ACCENT[0], ACCENT[1], ACCENT[2], 2);
		prev = p;
	}
	label(buf, "GLOBAL BEST", px(0.72) - 44, py(0.72) - 18, GREEN, 3);
	label(buf, "LOCAL OPTIMUM", px(0.28) - 52, py(0.28) - 18, HOT, 3);

	// generation-0 population: scattered along the design axis (dim, on the curve)
	const gen0 = [0.06, 0.15, 0.24, 0.33, 0.4, 0.5, 0.58, 0.66, 0.83, 0.93];
	for (const t of gen0) dot(buf, px(t), py(t), 3, DIM);
	label(buf, "GEN 0 SCATTER", px(0.04), baseY - amp * 0.12, DIM, 3);

	// converged swarm: clustered on the global peak (bright green)
	const conv = [0.69, 0.71, 0.72, 0.73, 0.745];
	for (const t of conv) dot(buf, px(t), py(t), 3, GREEN);

	// climb arrow: selection+mutation walks the population uphill toward the peak
	arrow(buf, px(0.45), py(0.45) - 10, px(0.66), py(0.7) - 10, INK, 2);
	label(buf, "SELECT MUTATE CLIMB", px(0.3), py(0.5) - 30, INK, 3);
	label(buf, "GENETIC SEARCH", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Unit circle: sin, cos and the angle θ as a point travelling round the circle. */
function unitCircle(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.44;
	const cy = h * 0.54;
	const R = Math.min(w, h) * 0.36;
	arrow(buf, cx - R * 1.25, cy, cx + R * 1.3, cy, DIM, 1.5);
	label(buf, "X", cx + R * 1.3 + 4, cy - 6, DIM, 3);
	arrow(buf, cx, cy + R * 1.25, cx, cy - R * 1.3, DIM, 1.5);
	label(buf, "Y", cx + 6, cy - R * 1.3 - 4, DIM, 3);
	const segs = 80;
	for (let i = 0; i < segs; i++) {
		const a0 = (i / segs) * Math.PI * 2;
		const a1 = ((i + 1) / segs) * Math.PI * 2;
		drawLineAA(buf, cx + R * Math.cos(a0), cy - R * Math.sin(a0), cx + R * Math.cos(a1), cy - R * Math.sin(a1), INK[0], INK[1], INK[2], 1.6);
	}
	const th = 0.92;
	const px = cx + R * Math.cos(th);
	const py = cy - R * Math.sin(th);
	arrow(buf, cx, cy, px, py, ACCENT, 2.4);
	label(buf, "R 1", cx + R * 0.5 * Math.cos(th) + 4, cy - R * 0.5 * Math.sin(th) - 12, ACCENT, 3);
	drawLineAA(buf, px, py, px, cy, GREEN[0], GREEN[1], GREEN[2], 2.4);
	label(buf, "SIN", px + 8, (py + cy) / 2 - 6, GREEN, 3);
	drawLineAA(buf, cx, cy, px, cy, COOL[0], COOL[1], COOL[2], 2.4);
	label(buf, "COS", (cx + px) / 2 - 12, cy + 10, COOL, 3);
	dot(buf, px, py, 4, HOT);
	label(buf, "P", px + 8, py - 16, HOT, 3);
	for (let i = 0; i <= 18; i++) {
		const a = (i / 18) * th;
		const rr = R * 0.22;
		buf.blendPixel(Math.round(cx + rr * Math.cos(a)), Math.round(cy - rr * Math.sin(a)), 225, 225, 120, 255);
	}
	label(buf, "THETA", cx + R * 0.26, cy - R * 0.12, [225, 225, 120], 3);
	label(buf, "UNIT CIRCLE", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Curvature: the osculating circle (radius R = 1/κ) kissing a curve at a point. */
function curvature(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const x0 = w * 0.08;
	const x1 = w * 0.82;
	const yOf = (x: number): number => h * 0.64 - Math.sin(((x - x0) / (x1 - x0)) * Math.PI) * h * 0.3;
	let prev: [number, number] | null = null;
	for (let x = x0; x <= x1; x += 3) {
		const p: [number, number] = [x, yOf(x)];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], INK[0], INK[1], INK[2], 2.6);
		prev = p;
	}
	label(buf, "CURVE", x1 - 36, yOf(x1) + 6, INK, 3);
	const xp = (x0 + x1) / 2;
	const yp = yOf(xp);
	const Rc = h * 0.2;
	const ccx = xp;
	const ccy = yp + Rc; // crest: tangent horizontal, centre directly below
	const segs = 72;
	for (let i = 0; i < segs; i++) {
		const a0 = (i / segs) * Math.PI * 2;
		const a1 = ((i + 1) / segs) * Math.PI * 2;
		drawLineAA(buf, ccx + Rc * Math.cos(a0), ccy + Rc * Math.sin(a0), ccx + Rc * Math.cos(a1), ccy + Rc * Math.sin(a1), ACCENT[0], ACCENT[1], ACCENT[2], 1.6);
	}
	drawLineAA(buf, ccx, ccy, xp, yp, COOL[0], COOL[1], COOL[2], 2);
	dot(buf, ccx, ccy, 3, ACCENT);
	dot(buf, xp, yp, 4, HOT);
	label(buf, "R 1 OVER K", ccx + 8, (ccy + yp) / 2 - 4, COOL, 3);
	label(buf, "CENTRE", ccx + 8, ccy + 4, ACCENT, 3);
	label(buf, "OSCULATING CIRCLE", ccx - Rc, ccy + Rc + 8, ACCENT, 3);
	label(buf, "CURVATURE K TANGENT TURN RATE", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Saddle point of z = x² − y²: a min along one axis, a max along the other. */
function saddle(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	label(buf, "SADDLE POINT  Z X2 MINUS Y2  TWO VIEWS", w * 0.04, h * 0.05, INK, 3);
	// ---- LEFT: the 3-D surface (a Pringle), oblique-projected wireframe ----
	const px = w * 0.27;
	const py = h * 0.54;
	const sc = Math.min(w, h) * 0.3;
	const proj = (u: number, v: number): [number, number] => {
		const z = u * u - v * v;
		return [px + (u - v) * 0.72 * sc, py + (u + v) * 0.34 * sc - z * 0.5 * sc];
	};
	const N = 8;
	for (let j = 0; j <= N; j++) {
		const v = -1 + (2 * j) / N;
		let prev: [number, number] | null = null;
		for (let i = 0; i <= N; i++) {
			const p = proj(-1 + (2 * i) / N, v);
			if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], HOT[0], HOT[1], HOT[2], 1.3);
			prev = p;
		}
	}
	for (let i = 0; i <= N; i++) {
		const u = -1 + (2 * i) / N;
		let prev: [number, number] | null = null;
		for (let j = 0; j <= N; j++) {
			const p = proj(u, -1 + (2 * j) / N);
			if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], COOL[0], COOL[1], COOL[2], 1.3);
			prev = p;
		}
	}
	const c0 = proj(0, 0);
	dot(buf, c0[0], c0[1], 5, GREEN);
	label(buf, "VALLEY MIN", proj(0.9, 0)[0] - 20, proj(0.9, 0)[1] - 12, HOT, 3);
	label(buf, "RIDGE MAX", proj(0, 0.9)[0] - 60, proj(0, 0.9)[1], COOL, 3);
	label(buf, "SEEN IN 3D  A PRINGLE", px - 64, h * 0.9, DIM, 3);
	// ---- RIGHT: the same surface from above (contours) ----
	const rx = w * 0.74;
	const ry = h * 0.54;
	const S = Math.min(w, h) * 0.32;
	drawLineAA(buf, rx - S, ry - S, rx + S, ry + S, DIM[0], DIM[1], DIM[2], 1.2);
	drawLineAA(buf, rx - S, ry + S, rx + S, ry - S, DIM[0], DIM[1], DIM[2], 1.2);
	for (const c of [0.3, 0.7]) {
		for (const sgn of [1, -1]) {
			let pa: [number, number] | null = null;
			let pb: [number, number] | null = null;
			for (let t = -1; t <= 1; t += 0.04) {
				const xa = sgn * Math.sqrt(c + t * t);
				if (Math.abs(xa) <= 1.05) {
					const p: [number, number] = [rx + xa * S, ry + t * S];
					if (pa) drawLineAA(buf, pa[0], pa[1], p[0], p[1], HOT[0], HOT[1], HOT[2], 1.4);
					pa = p;
				} else pa = null;
				const yb = sgn * Math.sqrt(c + t * t);
				if (Math.abs(yb) <= 1.05) {
					const p: [number, number] = [rx + t * S, ry + yb * S];
					if (pb) drawLineAA(buf, pb[0], pb[1], p[0], p[1], COOL[0], COOL[1], COOL[2], 1.4);
					pb = p;
				} else pb = null;
			}
		}
	}
	arrow(buf, rx, ry, rx + S * 0.92, ry, HOT, 2);
	arrow(buf, rx, ry, rx - S * 0.92, ry, HOT, 2);
	arrow(buf, rx, ry, rx, ry + S * 0.92, COOL, 2);
	arrow(buf, rx, ry, rx, ry - S * 0.92, COOL, 2);
	dot(buf, rx, ry, 5, GREEN);
	label(buf, "GRAD 0", rx + 8, ry + 12, GREEN, 3);
	label(buf, "FROM ABOVE  CONTOURS", rx - 70, h * 0.9, DIM, 3);
	drawLineAA(buf, w * 0.5, h * 0.16, w * 0.5, h * 0.84, 40, 46, 64, 1);
	return { data: buf.data, width: w, height: h };
}

/** The four forces in steady level flight: lift = weight, thrust = drag. */
function flightForces(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.48;
	const cy = h * 0.48;
	const S = Math.min(w, h) * 0.3;
	const X = (nx: number): number => cx + nx * S;
	const Y = (ny: number): number => cy + ny * S;
	const pp = (pts: Array<[number, number]>): Array<[number, number]> => pts.map(([nx, ny]) => [X(nx), Y(ny)]);
	const BODY: RGB = [66, 80, 108];
	const DARK: RGB = [46, 58, 82];
	const EDGE: RGB = [158, 172, 200];
	// solid filled shape + crisp outline
	const shape = (pts: Array<[number, number]>, fill: RGB, th = 2): void => {
		const p = pp(pts);
		fillPoly(buf, p, fill);
		for (let i = 0; i < p.length; i++) {
			const a = p[i];
			const b = p[(i + 1) % p.length];
			drawLineAA(buf, a[0], a[1], b[0], b[1], EDGE[0], EDGE[1], EDGE[2], th);
		}
	};
	// wing + tail behind, fuselage on top, so overlaps read cleanly
	shape([[0.32, 0.14], [-0.38, 0.54], [-0.14, 0.56], [0.06, 0.15]], DARK, 1.8); // swept wing
	shape([[-0.72, -0.15], [-1.14, -0.7], [-0.98, -0.7], [-0.9, -0.13]], DARK, 1.8); // vertical fin
	shape([[-0.98, -0.02], [-1.34, -0.17], [-1.22, -0.17], [-1.08, -0.02]], DARK, 1.6); // tailplane
	shape([[-0.26, 0.32], [-0.02, 0.32], [0.06, 0.4], [0.02, 0.48], [-0.3, 0.48], [-0.34, 0.4]], [58, 66, 86], 1.6); // engine
	shape(
		[
			[1.26, 0],
			[1.06, -0.1],
			[0.7, -0.16],
			[0.2, -0.18],
			[-0.4, -0.17],
			[-0.82, -0.13],
			[-1.06, -0.09],
			[-1.3, -0.03],
			[-1.06, 0.05],
			[-0.82, 0.11],
			[-0.4, 0.16],
			[0.2, 0.17],
			[0.7, 0.15],
			[1.06, 0.09],
		],
		BODY,
		2.4,
	); // fuselage
	// cockpit windscreen + a neat row of cabin windows
	fillPoly(buf, pp([[0.82, -0.11], [1.02, -0.06], [1.0, -0.02], [0.82, -0.05]]), [120, 165, 215]);
	for (let i = 0; i < 9; i++) dot(buf, X(0.6 - i * 0.14), Y(-0.02), 2, [185, 210, 240]);
	// The four forces, emanating FROM the aircraft.
	arrow(buf, X(-0.1), Y(0.14), X(-0.1), cy - S * 1.2, GREEN, 3.4); // lift, off the wing
	label(buf, "LIFT", X(-0.1) + 8, cy - S * 1.2, GREEN, 3);
	arrow(buf, X(0.02), Y(0.16), X(0.02), cy + S * 1.2, HOT, 3.4); // weight, off the belly
	label(buf, "WEIGHT", X(0.02) + 8, cy + S * 1.1, HOT, 3);
	arrow(buf, X(1.26), cy, cx + S * 1.6, cy, ACCENT, 3.4); // thrust, off the nose
	label(buf, "THRUST", cx + S * 1.62, cy - 14, ACCENT, 3);
	arrow(buf, X(-1.3), cy, cx - S * 1.6, cy, COOL, 3.4); // drag, off the tail
	label(buf, "DRAG", cx - S * 1.55, cy - 14, COOL, 3);
	label(buf, "STEADY LEVEL FLIGHT", w * 0.04, h * 0.05, INK, 3);
	label(buf, "LIFT BALANCES WEIGHT    THRUST BALANCES DRAG", w * 0.04, h * 0.93, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Gliding flight: glide ratio = L/D = horizontal range / height lost = 1/tan γ. */
function glide(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const x0 = w * 0.14;
	const y0 = h * 0.2;
	const x1 = w * 0.84;
	const y1 = h * 0.74;
	const ang = Math.atan2(y1 - y0, x1 - x0);
	// the right triangle: horizontal range (bottom) + height lost (left)
	drawLineAA(buf, x0, y1, x1, y1, DIM[0], DIM[1], DIM[2], 1.6);
	drawLineAA(buf, x0, y0, x0, y1, DIM[0], DIM[1], DIM[2], 1.6);
	label(buf, "RANGE", (x0 + x1) / 2 - 20, y1 + 6, DIM, 3);
	label(buf, "HEIGHT", x0 - 58, (y0 + y1) / 2, DIM, 3);
	// the flight path (hypotenuse), descending
	arrow(buf, x0, y0, x1, y1, INK, 3);
	label(buf, "FLIGHT PATH", (x0 + x1) / 2 - 6, (y0 + y1) / 2 + 10, INK, 3);
	// glide-angle arc at the top corner
	for (let i = 0; i <= 16; i++) {
		const a = (i / 16) * ang;
		const rr = Math.min(w, h) * 0.13;
		buf.blendPixel(Math.round(x0 + rr * Math.cos(a)), Math.round(y0 + rr * Math.sin(a)), 225, 225, 120, 255);
	}
	label(buf, "GAMMA", x0 + 30, y0 + 14, [225, 225, 120], 3);
	// forces on the glider at mid-path
	const mx = (x0 + x1) / 2;
	const my = (y0 + y1) / 2;
	const F = Math.min(w, h) * 0.26;
	dot(buf, mx, my, 4, HOT);
	arrow(buf, mx, my, mx + Math.sin(ang) * F, my - Math.cos(ang) * F, GREEN, 2.4); // lift ⟂ path (upper side)
	label(buf, "LIFT", mx + Math.sin(ang) * F - 30, my - Math.cos(ang) * F - 14, GREEN, 3);
	arrow(buf, mx, my, mx - Math.cos(ang) * F * 0.7, my - Math.sin(ang) * F * 0.7, COOL, 2.2); // drag ∥ path, backward
	label(buf, "DRAG", mx - Math.cos(ang) * F * 0.7 - 28, my - Math.sin(ang) * F * 0.7, COOL, 3);
	arrow(buf, mx, my, mx, my + F * 0.8, HOT, 2.2); // weight down
	label(buf, "WEIGHT", mx + 6, my + F * 0.8 - 10, HOT, 3);
	label(buf, "GLIDE RATIO  L OVER D  RANGE OVER HEIGHT  1 OVER TAN GAMMA", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Git's three local areas + the remote, and the commands that move work between them. */
function gitFlow(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const fs = Math.max(2, Math.round(Math.min(w, h) / 120)); // font scales with size
	const bw = w * 0.2;
	const bh = Math.min(h * 0.4, bw * 0.95); // cap height so boxes don't go hollow
	const by = h * 0.54 - bh / 2;
	const boxes: Array<{ x: number; label: string; c: RGB; kind: "files" | "commits"; n: number }> = [
		{ x: 0.02, label: "WORKING DIR", c: INK, kind: "files", n: 3 },
		{ x: 0.265, label: "STAGING", c: ACCENT, kind: "files", n: 2 },
		{ x: 0.51, label: "REPO (.git)", c: GREEN, kind: "commits", n: 3 },
		{ x: 0.775, label: "REMOTE", c: COOL, kind: "commits", n: 3 },
	];
	const rect = (x: number, y: number, ww: number, hh: number, c: RGB, th: number): void => {
		drawLineAA(buf, x, y, x + ww, y, c[0], c[1], c[2], th);
		drawLineAA(buf, x, y + hh, x + ww, y + hh, c[0], c[1], c[2], th);
		drawLineAA(buf, x, y, x, y + hh, c[0], c[1], c[2], th);
		drawLineAA(buf, x + ww, y, x + ww, y + hh, c[0], c[1], c[2], th);
	};
	for (const b of boxes) {
		const x = b.x * w;
		rect(x, by, bw, bh, b.c, 2);
		label(buf, b.label, x + bw * 0.08, by + bh * 0.09, b.c, fs);
		const top = by + bh * 0.32;
		if (b.kind === "files") {
			const cw = bw * 0.6;
			const chh = bh * 0.15;
			const gap = bh * 0.1;
			for (let k = 0; k < b.n; k++) {
				const fx = x + bw * 0.2;
				const fy = top + k * (chh + gap);
				// a little file "card" with a folded top-right corner
				fillPoly(
					buf,
					[
						[fx, fy],
						[fx + cw * 0.78, fy],
						[fx + cw, fy + chh * 0.4],
						[fx + cw, fy + chh],
						[fx, fy + chh],
					],
					[42, 50, 70],
				);
				rect(fx, fy, cw, chh, b.c, 1.4);
			}
		} else {
			// a little commit graph: dots on a branch line
			const gx = x + bw * 0.32;
			const bot = by + bh * 0.9;
			drawLineAA(buf, gx, top, gx, bot, b.c[0], b.c[1], b.c[2], 1.6);
			for (let k = 0; k < b.n; k++) {
				const gy = top + (k * (bot - top)) / Math.max(1, b.n - 1);
				dot(buf, gx, gy, Math.max(2, bh * 0.05), b.c);
			}
		}
	}
	const rightOf = (i: number): number => boxes[i].x * w + bw;
	const leftOf = (i: number): number => boxes[i].x * w;
	const cyTop = by - h * 0.09;
	const cyBot = by + bh + h * 0.09;
	const fwd: Array<[string, number]> = [
		["GIT ADD", 0],
		["GIT COMMIT", 1],
		["GIT PUSH", 2],
	];
	for (const [lab, i] of fwd) {
		arrow(buf, rightOf(i) + 2, cyTop, leftOf(i + 1) - 2, cyTop, GREEN, 2);
		label(buf, lab, (rightOf(i) + leftOf(i + 1)) / 2 - lab.length * fs * 1.6, cyTop - fs * 6, GREEN, fs);
	}
	arrow(buf, leftOf(3) - 2, cyBot, rightOf(2) + 2, cyBot, COOL, 2);
	label(buf, "GIT PULL", (rightOf(2) + leftOf(3)) / 2 - 4 * fs * 1.6, cyBot + fs * 2, COOL, fs);
	arrow(buf, leftOf(1) - 2, cyBot, rightOf(0) + 2, cyBot, HOT, 2);
	label(buf, "GIT RESTORE", (rightOf(0) + leftOf(1)) / 2 - 5 * fs * 1.6, cyBot + fs * 2, HOT, fs);
	label(buf, "GIT: THE THREE AREAS + THE REMOTE", w * 0.03, h * 0.06, INK, fs);
	label(buf, "EDIT  STAGE  COMMIT  SHARE", w * 0.03, h * 0.92, DIM, fs);
	return { data: buf.data, width: w, height: h };
}

/** Reynolds number: low-Re (viscous, attached, smooth) vs high-Re (inertia, separated wake). */
function reynolds(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const half = w / 2;
	const drawCyl = (cx: number, cy: number, r: number, c: RGB): void => {
		const segs = 40;
		for (let i = 0; i < segs; i++) {
			const a0 = (i / segs) * Math.PI * 2;
			const a1 = ((i + 1) / segs) * Math.PI * 2;
			drawLineAA(buf, cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1), c[0], c[1], c[2], 2);
		}
	};
	// LEFT: low Re — smooth streamlines wrapping the cylinder, no wake
	const lcx = half * 0.5;
	const cy = h * 0.52;
	const r = Math.min(half, h) * 0.16;
	drawCyl(lcx, cy, r, INK);
	for (let k = -2; k <= 2; k++) {
		const yb = cy + k * r * 0.9;
		const pts: Array<[number, number]> = [];
		for (let x = half * 0.06; x <= half * 0.94; x += 4) {
			const d = x - lcx;
			const bow = Math.exp(-(d * d) / (r * r * 6)) * (k === 0 ? 0 : Math.sign(k)) * r * 1.1;
			pts.push([x, yb + bow]);
		}
		const col: RGB = COOL;
		for (let i = 1; i < pts.length; i++) drawLineAA(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], col[0], col[1], col[2], 1.4);
		if (k !== 0 && pts.length > 4) arrow(buf, pts[2][0], pts[2][1], pts[4][0], pts[4][1], col, 1.4);
	}
	label(buf, "LOW RE", lcx - 26, h * 0.12, GREEN, 3);
	label(buf, "VISCOUS WINS", lcx - 44, h * 0.86, DIM, 3);
	label(buf, "SMOOTH ATTACHED", lcx - 56, h * 0.92, DIM, 3);
	// RIGHT: high Re — the flow separates and sheds a von Kármán vortex street
	const rcx = half + half * 0.34;
	drawCyl(rcx, cy, r, INK);
	// streamlines: outer ones sweep past (the wake widens); inner ones separate
	for (let k = -3; k <= 3; k++) {
		if (k === 0) continue;
		const yb = cy + k * r * 0.7;
		const outer = Math.abs(k) >= 2;
		const xEnd = outer ? half + half * 0.95 : rcx + r * 1.1; // inner ones stop at separation
		const pts: Array<[number, number]> = [];
		for (let x = half * 0.54; x <= xEnd; x += 4) {
			const d = x - rcx;
			let y = yb;
			if (d < 0) y = yb + Math.exp(-(d * d) / (r * r * 5)) * Math.sign(k) * r; // bow around the front
			else if (outer) y = yb + Math.sign(k) * r * 0.45 * Math.exp(-(d * d) / (r * r * 55)); // wake widening
			pts.push([x, y]);
		}
		for (let i = 1; i < pts.length; i++) drawLineAA(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], COOL[0], COOL[1], COOL[2], 1.4);
		if (outer && pts.length > 4) arrow(buf, pts[2][0], pts[2][1], pts[4][0], pts[4][1], COOL, 1.4);
	}
	// separation points on the aft shoulders
	dot(buf, rcx + r * 0.15, cy - r * 0.96, 3, HOT);
	dot(buf, rcx + r * 0.15, cy + r * 0.96, 3, HOT);
	// von Kármán street: alternating spinning vortices, decaying downstream
	for (let i = 0; i < 9; i++) {
		const vx = rcx + r * 1.25 + i * r * 0.82;
		if (vx > w - r * 0.4) break;
		const top = i % 2 === 0;
		const vy = cy + (top ? -1 : 1) * r * 0.5;
		const vr = r * 0.27 * (1 - i * 0.045);
		drawCyl(vx, vy, vr, HOT);
		// a ~270° rotation arc (sense alternates top/bottom) with an arrowhead
		const dir = top ? 1 : -1;
		const a0 = top ? -0.4 : 0.4;
		let pv: [number, number] | null = null;
		const rr = vr * 1.4;
		for (let s = 0; s <= 16; s++) {
			const a = a0 + dir * (s / 16) * Math.PI * 1.5;
			const p: [number, number] = [vx + rr * Math.cos(a), vy + rr * Math.sin(a)];
			if (pv) drawLineAA(buf, pv[0], pv[1], p[0], p[1], 255, 150, 90, 1.2);
			pv = p;
		}
		const aE = a0 + dir * Math.PI * 1.5;
		const ex = vx + rr * Math.cos(aE);
		const ey = vy + rr * Math.sin(aE);
		const tan = aE + dir * Math.PI * 0.5;
		arrow(buf, ex - 7 * Math.cos(tan), ey - 7 * Math.sin(tan), ex, ey, [255, 150, 90], 1.2);
	}
	arrow(buf, half + half * 0.03, cy, half + half * 0.14, cy, COOL, 2);
	label(buf, "HIGH RE", rcx - 30, h * 0.12, HOT, 3);
	label(buf, "INERTIA WINS", rcx - 44, h * 0.86, DIM, 3);
	label(buf, "SEPARATED WAKE", rcx - 52, h * 0.92, DIM, 3);
	drawLineAA(buf, half, h * 0.16, half, h * 0.84, 40, 46, 64, 1);
	label(buf, "RE  INERTIA OVER VISCOUS  RHO U L OVER MU", w * 0.04, h * 0.04, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Boundary-layer separation: an adverse pressure gradient reverses the near-wall flow. */
function separation(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	// a curved wall (the aft upper surface), pressure rising downstream
	const wallY = (x: number): number => h * 0.74 - Math.sin((x / w) * Math.PI * 0.5) * h * 0.12;
	let prev: [number, number] | null = null;
	for (let x = 0; x <= w; x += 3) {
		const p: [number, number] = [x, wallY(x)];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], 70, 86, 120, 3);
		prev = p;
	}
	label(buf, "WALL", w * 0.02, h * 0.8, DIM, 3);
	// free stream slowing (adverse gradient): arrows shrink downstream
	for (let i = 0; i < 5; i++) {
		const x = w * (0.1 + i * 0.18);
		const len = (w * 0.1) * (1 - i * 0.16);
		arrow(buf, x, h * 0.2, x + len, h * 0.2, COOL, 2);
	}
	label(buf, "FLOW SLOWS  PRESSURE RISES  ADVERSE GRADIENT", w * 0.08, h * 0.1, COOL, 3);
	// velocity profiles: full → inflected → reversed at the wall
	const sx = w * 0.66; // separation station
	const profile = (x: number, kind: "full" | "infl" | "rev"): void => {
		const wy = wallY(x);
		for (let j = 0; j <= 10; j++) {
			const yy = wy - j * h * 0.035;
			let u = j / 10;
			if (kind === "infl") u = (j / 10) ** 1.6;
			if (kind === "rev") u = j < 3 ? -(0.25 - j * 0.08) : (j / 10) ** 1.8;
			const px = x + u * w * 0.1;
			buf.blendPixel(Math.round(px), Math.round(yy), GREEN[0], GREEN[1], GREEN[2], 255);
			if (j > 0) drawLineAA(buf, x, yy, px, yy, GREEN[0], GREEN[1], GREEN[2], 1);
		}
		drawLineAA(buf, x, wy, x, wy - h * 0.35, GREEN[0], GREEN[1], GREEN[2], 1);
	};
	profile(w * 0.3, "full");
	profile(w * 0.5, "infl");
	profile(sx, "rev");
	dot(buf, sx, wallY(sx), 4, HOT);
	label(buf, "SEPARATION POINT", sx - 50, wallY(sx) - h * 0.4, HOT, 3);
	// reversed-flow bubble after separation
	for (let i = 0; i < 3; i++) {
		const bx = sx + w * 0.08 + i * w * 0.07;
		arrow(buf, bx + w * 0.04, wallY(bx) - h * 0.03, bx, wallY(bx) - h * 0.03, HOT, 1.6);
	}
	label(buf, "REVERSED FLOW", sx + w * 0.06, wallY(sx) + h * 0.06, HOT, 3);
	label(buf, "SEPARATION  THE BIRTH OF STALL", w * 0.04, h * 0.04, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** The drag polar: CL vs CD, with the max-L/D tangent from the origin. */
function dragPolar(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const ox = w * 0.16;
	const oy = h * 0.84;
	const sx = w * 0.7;
	const sy = h * 0.66;
	arrow(buf, ox, oy, ox + sx + w * 0.06, oy, DIM, 1.5);
	label(buf, "CD", ox + sx + w * 0.04, oy - 6, INK, 3);
	arrow(buf, ox, oy, ox, oy - sy - h * 0.06, DIM, 1.5);
	label(buf, "CL", ox + 6, oy - sy - h * 0.04, INK, 3);
	// polar: CD = CD0 + k CL²  → x(CL) curve, CL from -0.2..1.4
	const CD0 = 0.12;
	const k = 0.5;
	const xOf = (cl: number): number => ox + (CD0 + k * cl * cl) * sx;
	const yOf = (cl: number): number => oy - (cl + 0.2) / 1.6 * sy;
	let prev: [number, number] | null = null;
	for (let cl = -0.2; cl <= 1.4; cl += 0.03) {
		const p: [number, number] = [xOf(cl), yOf(cl)];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], ACCENT[0], ACCENT[1], ACCENT[2], 2.2);
		prev = p;
	}
	// max L/D = point where a line from the origin is tangent (max CL/CD)
	let best = 0.2;
	let bestLD = 0;
	for (let cl = 0.1; cl <= 1.4; cl += 0.01) {
		const ld = cl / (CD0 + k * cl * cl);
		if (ld > bestLD) {
			bestLD = ld;
			best = cl;
		}
	}
	drawLineAA(buf, ox, oy, xOf(best), yOf(best), GREEN[0], GREEN[1], GREEN[2], 1.6);
	dot(buf, xOf(best), yOf(best), 4, GREEN);
	label(buf, "MAX L OVER D", xOf(best) + 8, yOf(best) - 6, GREEN, 3);
	label(buf, "CD0 PARASITE", xOf(0) + 6, oy - 14, DIM, 3);
	label(buf, "DRAG POLAR  CD CD0 PLUS K CL2", w * 0.04, h * 0.06, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Downwash / flow turning: the wing deflects air down; the reaction is lift up. */
function downwash(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.5;
	const cy = h * 0.46;
	const chord = w * 0.4;
	const coords = generateNACA4("4412").coordinates!;
	const aoa = -0.16;
	const tx = (x: number, y: number): [number, number] => {
		const xr = (x - 0.5) * chord;
		const yr = -y * chord;
		return [cx + xr * Math.cos(aoa) - yr * Math.sin(aoa), cy + xr * Math.sin(aoa) + yr * Math.cos(aoa)];
	};
	const foil: Array<[number, number]> = [];
	for (let i = 0; i < coords.x.length; i++) foil.push(tx(coords.x[i], coords.y[i]));
	for (let i = 0; i < foil.length - 1; i++)
		drawLineAA(buf, foil[i][0], foil[i][1], foil[i + 1][0], foil[i + 1][1], INK[0], INK[1], INK[2], 2.4);
	let fxMin = Number.POSITIVE_INFINITY;
	let fxMax = Number.NEGATIVE_INFINITY;
	for (const [px] of foil) {
		if (px < fxMin) fxMin = px;
		if (px > fxMax) fxMax = px;
	}
	// top/bottom surface y at a screen x (or null outside the chord)
	const surf = (x: number): [number, number] | null => {
		if (x < fxMin || x > fxMax) return null;
		let top = Number.POSITIVE_INFINITY;
		let bot = Number.NEGATIVE_INFINITY;
		let found = false;
		for (const [px, py] of foil) {
			if (Math.abs(px - x) < chord * 0.04) {
				found = true;
				if (py < top) top = py;
				if (py > bot) bot = py;
			}
		}
		return found ? [top, bot] : null;
	};
	// incoming streamlines horizontal; they part AROUND the airfoil (never through
	// it) and leave deflected DOWN — the downwash.
	const margin = h * 0.02;
	for (let k = -3; k <= 3; k++) {
		const yb = cy + k * h * 0.1;
		const above = yb <= cy;
		const x0 = w * 0.04;
		const x1 = w * 0.97;
		const pts: Array<[number, number]> = [];
		for (let x = x0; x <= x1; x += 4) {
			const t = (x - cx) / chord;
			const turn = t > -0.5 ? Math.min(1, (t + 0.5) / 1.5) * h * 0.11 : 0;
			let y = yb + turn;
			const s = surf(x);
			if (s) y = above ? Math.min(y, s[0] - margin) : Math.max(y, s[1] + margin);
			pts.push([x, y]);
		}
		for (let i = 1; i < pts.length; i++)
			drawLineAA(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], COOL[0], COOL[1], COOL[2], 1.4);
		if (pts.length >= 3)
			arrow(buf, pts[pts.length - 3][0], pts[pts.length - 3][1], pts[pts.length - 1][0], pts[pts.length - 1][1], COOL, 1.6);
	}
	arrow(buf, w * 0.04, cy - h * 0.3, w * 0.16, cy - h * 0.3, ACCENT, 2);
	label(buf, "FLOW IN", w * 0.04, cy - h * 0.3 + 10, ACCENT, 3);
	label(buf, "AIR PUSHED DOWN  DOWNWASH", w * 0.6, h * 0.82, COOL, 3);
	const [lx, ly] = tx(0.3, 0);
	arrow(buf, lx, ly, lx, ly - h * 0.32, GREEN, 3);
	label(buf, "LIFT UP", lx + 8, ly - h * 0.32, GREEN, 3);
	label(buf, "NEWTON 3  PUSH AIR DOWN  AIR PUSHES WING UP", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Mach cone: subsonic waves spread; supersonic waves pile into a cone + shock. */
function machCone(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const half = w / 2;
	const cy = h * 0.52;
	const circ = (cx: number, r: number, c: RGB): void => {
		const segs = 36;
		for (let i = 0; i < segs; i++) {
			const a0 = (i / segs) * Math.PI * 2;
			const a1 = ((i + 1) / segs) * Math.PI * 2;
			drawLineAA(buf, cx + r * Math.cos(a0), cy + r * Math.sin(a0), cx + r * Math.cos(a1), cy + r * Math.sin(a1), c[0], c[1], c[2], 1.4);
		}
	};
	// LEFT: subsonic — source moved a little; wavefronts still nested, spread out
	const lcx = half * 0.5;
	for (let k = 1; k <= 4; k++) circ(lcx - k * half * 0.05, k * Math.min(half, h) * 0.09, COOL);
	dot(buf, lcx, cy, 4, HOT);
	label(buf, "SUBSONIC M LT 1", lcx - 56, h * 0.12, GREEN, 3);
	label(buf, "WAVES SPREAD", lcx - 46, h * 0.86, DIM, 3);
	// RIGHT: supersonic — source outran its waves; fronts pile into a cone
	const rcx = half + half * 0.62;
	for (let k = 1; k <= 4; k++) circ(rcx - k * half * 0.16, k * Math.min(half, h) * 0.09, HOT);
	dot(buf, rcx, cy, 4, HOT);
	// the Mach cone (tangent to all the circles), apex at the source
	const mu = 0.5; // half-angle
	drawLineAA(buf, rcx, cy, half + half * 0.06, cy - (rcx - (half + half * 0.06)) * Math.tan(mu), ACCENT[0], ACCENT[1], ACCENT[2], 2.2);
	drawLineAA(buf, rcx, cy, half + half * 0.06, cy + (rcx - (half + half * 0.06)) * Math.tan(mu), ACCENT[0], ACCENT[1], ACCENT[2], 2.2);
	label(buf, "SUPERSONIC M GT 1", rcx - 70, h * 0.12, HOT, 3);
	label(buf, "MACH CONE SHOCK", rcx - 60, h * 0.86, ACCENT, 3);
	label(buf, "SIN MU 1 OVER M", half + half * 0.1, cy - h * 0.28, ACCENT, 3);
	drawLineAA(buf, half, h * 0.16, half, h * 0.84, 40, 46, 64, 1);
	label(buf, "WHY SOUND BARRIER  WAVES CANT OUTRUN THE BODY", w * 0.04, h * 0.04, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Boundary-layer thicknesses: δ (99%), δ* (displacement), θ (momentum). */
function blThickness(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const ox = w * 0.3;
	const wallY = h * 0.82;
	const top = h * 0.2;
	const Hd = wallY - top;
	// wall
	drawLineAA(buf, w * 0.05, wallY, w * 0.95, wallY, 70, 86, 120, 3);
	label(buf, "WALL", w * 0.06, wallY + 8, DIM, 3);
	// free-stream reference line (u = U) and the δ edge
	const Ue = ox + w * 0.34;
	drawLineAA(buf, Ue, top, Ue, wallY, DIM[0], DIM[1], DIM[2], 1.2);
	label(buf, "U EDGE", Ue + 6, top + 4, DIM, 3);
	// the velocity profile u(y): 0 at wall, U at the edge (curved)
	const prof = (t: number): number => t ** 0.42; // u/U as function of y/δ
	let prev: [number, number] | null = null;
	for (let j = 0; j <= 40; j++) {
		const t = j / 40;
		const y = wallY - t * Hd;
		const x = ox + prof(t) * (Ue - ox);
		const p: [number, number] = [x, y];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], GREEN[0], GREEN[1], GREEN[2], 2.4);
		prev = p;
		// shade the velocity DEFICIT (U − u): the area that defines δ* / θ
		if (j % 2 === 0) drawLineAA(buf, x, y, Ue, y, 60, 110, 80, 1);
	}
	drawLineAA(buf, ox, wallY, ox, top, INK[0], INK[1], INK[2], 1.5);
	// δ marker (edge of the layer)
	drawLineAA(buf, ox - 10, top, Ue + 10, top, 80, 90, 110, 1);
	label(buf, "DELTA 99 PERCENT", w * 0.05, top - 6, INK, 3);
	label(buf, "U Y PROFILE", ox + w * 0.04, wallY - Hd * 0.5, GREEN, 3);
	label(buf, "DEFICIT U MINUS U  GIVES DELTA STAR AND THETA", ox - 10, wallY + 8, [120, 200, 140], 3);
	label(buf, "BOUNDARY LAYER THICKNESSES", w * 0.04, h * 0.04, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Stagnation point: the flow stops, kinetic energy → pressure (p0 = p∞ + ½ρV²). */
function stagnation(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cy = h * 0.54;
	const bodyR = Math.min(w * 0.5, h * 0.34); // half-height of the blunt body
	const nx = w * 0.56; // nose tip x (the stagnation point) — flow comes from the left
	const cxc = nx + bodyR; // centre of the round nose cap
	// The blunt body: a filled rounded nose facing the oncoming flow, extending
	// off the right edge. Its leftmost tip is exactly the stagnation point.
	const body: Array<[number, number]> = [];
	const capSegs = 30;
	for (let i = 0; i <= capSegs; i++) {
		const a = Math.PI / 2 + (i / capSegs) * Math.PI; // bottom → left tip → top
		body.push([cxc + bodyR * Math.cos(a), cy + bodyR * Math.sin(a)]);
	}
	body.push([w * 1.02, cy - bodyR]);
	body.push([w * 1.02, cy + bodyR]);
	fillPoly(buf, body, [40, 52, 74]);
	for (let i = 0; i < body.length - 1; i++)
		drawLineAA(buf, body[i][0], body[i][1], body[i + 1][0], body[i + 1][1], INK[0], INK[1], INK[2], 2);
	// Streamlines from the left. The centreline (green) runs straight into the nose
	// and STOPS at the stagnation point; the others (blue) curve up over / down
	// under the nose and continue past it.
	const x0 = w * 0.05;
	for (let k = -2; k <= 2; k++) {
		const yb = cy + k * h * 0.16;
		const col: RGB = k === 0 ? GREEN : COOL;
		if (k === 0) {
			drawLineAA(buf, x0, cy, nx, cy, col[0], col[1], col[2], 2.4);
			arrow(buf, x0 + (nx - x0) * 0.3, cy, x0 + (nx - x0) * 0.55, cy, col, 2.2);
			continue;
		}
		// divert around the nose: hold yb until near the body, then bend away to
		// clear the top/bottom, and continue to the right edge.
		const clear = Math.sign(k) * (bodyR + h * 0.03);
		const pts: Array<[number, number]> = [];
		for (let x = x0; x <= w * 0.98; x += 5) {
			const t = (x - x0) / (nx - x0);
			let y = yb;
			if (t > 0.35) {
				const s = Math.min(1, (t - 0.35) / 0.85);
				y = yb + (clear - (yb - cy)) * (s * s * (3 - 2 * s)); // smoothstep toward clearance
			}
			pts.push([x, y]);
		}
		for (let i = 1; i < pts.length; i++)
			drawLineAA(buf, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], col[0], col[1], col[2], 1.4);
		if (pts.length > 6) arrow(buf, pts[3][0], pts[3][1], pts[6][0], pts[6][1], col, 1.4);
	}
	// The stagnation point sits ON the nose tip.
	dot(buf, nx, cy, 6, HOT);
	label(buf, "STAGNATION POINT", nx - w * 0.02, cy - bodyR - h * 0.07, HOT, 3);
	label(buf, "FLOW AT REST   PRESSURE PEAKS", nx - w * 0.02, cy - bodyR - h * 0.02, DIM, 3);
	arrow(buf, x0, cy - h * 0.36, x0 + w * 0.1, cy - h * 0.36, ACCENT, 2.2);
	label(buf, "U INFINITY", x0, cy - h * 0.36 + 12, ACCENT, 3);
	label(buf, "STAGNATION PRESSURE  P0  P INF PLUS HALF RHO U2", w * 0.04, h * 0.05, INK, 3);
	label(buf, "KINETIC ENERGY BECOMES PRESSURE AT THE NOSE", w * 0.04, h * 0.93, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Circulation: the bound vortex Γ on the airfoil + the equal-opposite starting vortex (Kelvin). */
function circulation(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cx = w * 0.34;
	const cy = h * 0.5;
	const chord = w * 0.32;
	const coords = generateNACA4("2412").coordinates!;
	const aoa = -0.12;
	const tx = (x: number, y: number): [number, number] => {
		const xr = (x - 0.5) * chord;
		const yr = -y * chord;
		return [cx + xr * Math.cos(aoa) - yr * Math.sin(aoa), cy + xr * Math.sin(aoa) + yr * Math.cos(aoa)];
	};
	for (let i = 0; i < coords.x.length - 1; i++) {
		const [ax, ay] = tx(coords.x[i], coords.y[i]);
		const [bx, by] = tx(coords.x[i + 1], coords.y[i + 1]);
		drawLineAA(buf, ax, ay, bx, by, INK[0], INK[1], INK[2], 2.4);
	}
	// bound circulation: a clockwise loop around the airfoil (lift ⇒ Γ this way)
	const R = chord * 0.62;
	const segs = 40;
	for (let i = 0; i < segs; i++) {
		const a0 = (i / segs) * Math.PI * 2;
		const a1 = ((i + 1) / segs) * Math.PI * 2;
		drawLineAA(buf, cx + R * 1.05 * Math.cos(a0), cy + R * 0.62 * Math.sin(a0), cx + R * 1.05 * Math.cos(a1), cy + R * 0.62 * Math.sin(a1), GREEN[0], GREEN[1], GREEN[2], 1.8);
	}
	// Sense matters: with flow left→right and lift up, the bound vortex adds
	// velocity WITH the flow over the top — clockwise in screen coords (y down),
	// i.e. increasing parameter here. (This was drawn reversed once; the top
	// arrow must point downstream.)
	for (const at of [0.1, Math.PI * 0.7, Math.PI * 1.4]) {
		const ax = cx + R * 1.05 * Math.cos(at);
		const ay = cy + R * 0.62 * Math.sin(at);
		const bx = cx + R * 1.05 * Math.cos(at + 0.2);
		const by = cy + R * 0.62 * Math.sin(at + 0.2);
		arrow(buf, ax, ay, bx, by, GREEN, 1.8);
	}
	label(buf, "BOUND VORTEX", cx - 44, cy - R * 0.72 - 16, GREEN, 3);
	label(buf, "GAMMA", cx - 16, cy - 6, GREEN, 3);
	// starting vortex shed at the trailing edge, opposite sense, drifting downstream
	const sx = w * 0.78;
	const sy = cy + h * 0.04;
	for (const rr of [chord * 0.18, chord * 0.1]) {
		for (let i = 0; i < segs; i++) {
			const a0 = (i / segs) * Math.PI * 2;
			const a1 = ((i + 1) / segs) * Math.PI * 2;
			drawLineAA(buf, sx + rr * Math.cos(a0), sy + rr * Math.sin(a0), sx + rr * Math.cos(a1), sy + rr * Math.sin(a1), HOT[0], HOT[1], HOT[2], 1.6);
		}
	}
	// Kelvin: the shed starting vortex carries −Γ — the OPPOSITE sense
	// (counterclockwise on screen), so the two spins must visibly disagree.
	for (const at of [0.3, Math.PI, Math.PI * 1.6]) {
		const ax = sx + chord * 0.18 * Math.cos(at);
		const ay = sy + chord * 0.18 * Math.sin(at);
		const bx = sx + chord * 0.18 * Math.cos(at - 0.2);
		const by = sy + chord * 0.18 * Math.sin(at - 0.2);
		arrow(buf, ax, ay, bx, by, HOT, 1.6);
	}
	label(buf, "STARTING VORTEX", sx - 50, sy + chord * 0.3, HOT, 3);
	label(buf, "MINUS GAMMA", sx - 32, sy - chord * 0.34, HOT, 3);
	const [tex, tey] = tx(1, 0);
	drawLineAA(buf, tex, tey, sx - chord * 0.2, sy, 80, 90, 110, 1);
	arrow(buf, w * 0.04, cy - h * 0.36, w * 0.13, cy - h * 0.36, ACCENT, 2);
	label(buf, "FLOW", w * 0.04, cy - h * 0.36 + 10, ACCENT, 3);
	label(buf, "KELVIN  TOTAL CIRCULATION STAYS ZERO  BOUND PLUS STARTING 0", w * 0.04, h * 0.05, INK, 3);
	label(buf, "LIFT PER SPAN  L RHO U GAMMA", w * 0.04, h * 0.92, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Dot product (projection) vs cross product (area ⟂ to both). */
function vectors(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const half = w / 2;
	const ox = half * 0.28;
	const oy = h * 0.72;
	const ax = ox + half * 0.42;
	const ay = oy - h * 0.42;
	const bx = ox + half * 0.5;
	const by = oy - h * 0.08;
	arrow(buf, ox, oy, ax, ay, GREEN, 2.6);
	label(buf, "A", ax + 4, ay - 6, GREEN, 3);
	arrow(buf, ox, oy, bx, by, COOL, 2.6);
	label(buf, "B", bx + 6, by, COOL, 3);
	const bdx = bx - ox;
	const bdy = by - oy;
	const t = ((ax - ox) * bdx + (ay - oy) * bdy) / (bdx * bdx + bdy * bdy);
	const fx = ox + t * bdx;
	const fy = oy + t * bdy;
	drawLineAA(buf, ax, ay, fx, fy, 110, 120, 140, 1.2);
	drawLineAA(buf, ox, oy, fx, fy, HOT[0], HOT[1], HOT[2], 3);
	label(buf, "A DOT B", ox + 6, oy + 10, HOT, 3);
	label(buf, "PROJECTION", ox - 6, oy + 24, DIM, 3);
	label(buf, "DOT  A B COS THETA", half * 0.04, h * 0.08, INK, 3);
	drawLineAA(buf, half, h * 0.12, half, h * 0.88, 40, 46, 64, 1);
	const rx = half + half * 0.3;
	const ry = h * 0.72;
	const rax = rx + half * 0.32;
	const ray = ry - h * 0.12;
	const rbx = rx + half * 0.12;
	const rby = ry - h * 0.46;
	const cxp = rax + (rbx - rx);
	const cyp = ray + (rby - ry);
	for (const [p, q] of [
		[[rx, ry], [rax, ray]],
		[[rax, ray], [cxp, cyp]],
		[[cxp, cyp], [rbx, rby]],
		[[rbx, rby], [rx, ry]],
	] as [number[], number[]][]) {
		drawLineAA(buf, p[0], p[1], q[0], q[1], 70, 110, 80, 1.6);
	}
	arrow(buf, rx, ry, rax, ray, GREEN, 2.6);
	label(buf, "A", rax + 4, ray + 6, GREEN, 3);
	arrow(buf, rx, ry, rbx, rby, COOL, 2.6);
	label(buf, "B", rbx - 16, rby, COOL, 3);
	const sxp = (rx + cxp) / 2;
	const syp = (ry + cyp) / 2 - h * 0.04;
	for (let i = 0; i < 24; i++) {
		const a0 = (i / 24) * Math.PI * 2;
		buf.blendPixel(Math.round(sxp + 9 * Math.cos(a0)), Math.round(syp + 9 * Math.sin(a0)), HOT[0], HOT[1], HOT[2], 255);
	}
	dot(buf, sxp, syp, 2, HOT);
	label(buf, "A CROSS B OUT", sxp + 12, syp - 4, HOT, 3);
	label(buf, "AREA", (rx + cxp) / 2 - 14, (ry + cyp) / 2 + 6, [120, 200, 140], 3);
	label(buf, "CROSS  A B SIN THETA  AREA", half + half * 0.04, h * 0.08, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** The lift curve: CL rises ~linearly with α (slope 2π/rad), then stalls at CLmax. */
function liftCurve(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const ox = w * 0.14;
	const oy = h * 0.84;
	const sx = w * 0.74;
	const sy = h * 0.64;
	arrow(buf, ox, oy, ox + sx + w * 0.06, oy, DIM, 1.5);
	label(buf, "ALPHA", ox + sx + w * 0.02, oy + 8, INK, 3);
	arrow(buf, ox, oy, ox, oy - sy - h * 0.06, DIM, 1.5);
	label(buf, "CL", ox + 6, oy - sy - h * 0.04, INK, 3);
	const aL0 = -3;
	const a0 = 0.1;
	// Smooth stall: linear (slope a0) up to the onset, then a quadratic "stall
	// deficit" rounds the curve over to CLmax and lets it droop gently past it —
	// no sharp corner. Peak sits at α = onset + a0/(2·c1) = 12°.
	const onset = 8;
	const c1 = 0.0125;
	const aStall = onset + a0 / (2 * c1); // = 12
	const clOf = (al: number): number => a0 * (al - aL0) - (al < onset ? 0 : c1 * (al - onset) * (al - onset));
	const xOf = (al: number): number => ox + ((al + 5) / 25) * sx;
	const yOf = (cl: number): number => oy - (cl / 1.6) * sy;
	let prev: [number, number] | null = null;
	for (let al = -5; al <= 20; al += 0.2) {
		const p: [number, number] = [xOf(al), yOf(clOf(al))];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], ACCENT[0], ACCENT[1], ACCENT[2], 2.4);
		prev = p;
	}
	// dashed continuation of the linear (inviscid) slope — the lift you'd keep
	// WITHOUT stall, to show how much separation costs.
	for (let al = onset; al <= 19; al += 0.6) {
		const p: [number, number] = [xOf(al), yOf(a0 * (al - aL0))];
		buf.blendPixel(Math.round(p[0]), Math.round(p[1]), DIM[0], DIM[1], DIM[2], 200);
	}
	dot(buf, xOf(aStall), yOf(clOf(aStall)), 4, GREEN);
	label(buf, "CLMAX", xOf(aStall) - 14, yOf(clOf(aStall)) - 16, GREEN, 3);
	label(buf, "STALL  SEPARATION", xOf(13), yOf(clOf(15)) + 10, HOT, 3);
	dot(buf, xOf(aL0), oy, 4, HOT);
	label(buf, "ALPHA L0", xOf(aL0) - 20, oy - 16, HOT, 3);
	label(buf, "SLOPE 2 PI PER RAD", xOf(1), yOf(clOf(1)) + 12, DIM, 3);
	label(buf, "LIFT CURVE  CL VS ALPHA", w * 0.04, h * 0.06, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Bernoulli: H is constant ALONG a streamline always; ACROSS only if irrotational. */
function bernoulli(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const half = w / 2;
	const y0 = h * 0.5;
	const pts: Array<[number, number]> = [];
	for (let x = half * 0.08; x <= half * 0.9; x += 4) pts.push([x, y0 + Math.sin((x / half) * 4) * h * 0.05]);
	for (let j = 1; j < pts.length; j++) drawLineAA(buf, pts[j - 1][0], pts[j - 1][1], pts[j][0], pts[j][1], GREEN[0], GREEN[1], GREEN[2], 2);
	if (pts.length >= 3) arrow(buf, pts[pts.length - 3][0], pts[pts.length - 3][1], pts[pts.length - 1][0], pts[pts.length - 1][1], GREEN, 2);
	label(buf, "H1", half * 0.1, y0 - 18, GREEN, 3);
	label(buf, "H1", half * 0.78, y0 - 18, GREEN, 3);
	label(buf, "ALONG  H CONSTANT", half * 0.1, h * 0.78, GREEN, 3);
	label(buf, "BERNOULLI ALWAYS OK", half * 0.1, h * 0.86, DIM, 3);
	label(buf, "ALONG A STREAMLINE", half * 0.04, h * 0.08, INK, 3);
	drawLineAA(buf, half, h * 0.12, half, h * 0.88, 40, 46, 64, 1);
	const rx0 = half + half * 0.08;
	const rx1 = half + half * 0.9;
	for (let k = 0; k < 4; k++) {
		const yb = h * 0.3 + k * h * 0.13;
		drawLineAA(buf, rx0, yb, rx1, yb, COOL[0], COOL[1], COOL[2], k === 1 ? 2.4 : 1.4);
		arrow(buf, rx1 - 30, yb, rx1, yb, COOL, 1.6);
		label(buf, `H${k + 1}`, rx1 + 6, yb - 6, COOL, 3);
	}
	label(buf, "ACROSS  H DIFFERS", rx0, h * 0.86, COOL, 3);
	label(buf, "ACROSS STREAMLINES  ONLY IF IRROTATIONAL", half + half * 0.04, h * 0.08, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** Actuator disc: the streamtube widens as the rotor slows the flow (U∞→U(1−a)→U(1−2a)). */
function actuatorDisc(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const cy = h * 0.5;
	const tube = (x: number): number => h * 0.16 + h * 0.16 * Math.max(0, (x - w * 0.1) / (w * 0.8));
	let pu: [number, number] | null = null;
	let pl: [number, number] | null = null;
	for (let x = w * 0.06; x <= w * 0.94; x += 4) {
		const r = tube(x);
		const up: [number, number] = [x, cy - r];
		const lo: [number, number] = [x, cy + r];
		if (pu) drawLineAA(buf, pu[0], pu[1], up[0], up[1], DIM[0], DIM[1], DIM[2], 1.6);
		if (pl) drawLineAA(buf, pl[0], pl[1], lo[0], lo[1], DIM[0], DIM[1], DIM[2], 1.6);
		pu = up;
		pl = lo;
	}
	const cx = w * 0.5;
	drawLineAA(buf, cx, cy - tube(cx), cx, cy + tube(cx), ACCENT[0], ACCENT[1], ACCENT[2], 3);
	label(buf, "ROTOR DISC", cx - 30, cy - tube(cx) - 14, ACCENT, 3);
	for (let i = 0; i < 5; i++) {
		const x = w * (0.12 + i * 0.17);
		arrow(buf, x, cy, x + w * 0.08 * (1 - i * 0.12), cy, COOL, 2);
	}
	label(buf, "U INF", w * 0.07, cy - h * 0.04, COOL, 3);
	label(buf, "U 1 MINUS A", cx - 36, cy + tube(cx) + 8, GREEN, 3);
	label(buf, "U 1 MINUS 2A WAKE", w * 0.7, cy + h * 0.04, HOT, 3);
	label(buf, "ACTUATOR DISC  STREAMTUBE EXPANDS AS FLOW SLOWS", w * 0.04, h * 0.06, INK, 3);
	return { data: buf.data, width: w, height: h };
}

/** CAD pipeline: section → 3-D solid → CAD detailing → manufacture (.dat/STEP/STL). */
function cadPipeline(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const fs = Math.max(2, Math.round(Math.min(w, h) / 120));
	const bw = w * 0.2;
	const bh = Math.min(h * 0.4, bw * 0.95);
	const by = h * 0.54 - bh / 2;
	const boxes: Array<{ x: number; label: string; c: RGB; kind: "foil" | "loft" | "detail" | "make" }> = [
		{ x: 0.02, label: "SECTION", c: GREEN, kind: "foil" },
		{ x: 0.265, label: "3D SOLID", c: ACCENT, kind: "loft" },
		{ x: 0.51, label: "CAD DETAIL", c: INK, kind: "detail" },
		{ x: 0.775, label: "MANUFACTURE", c: COOL, kind: "make" },
	];
	const foil = generateNACA4("2412").coordinates!;
	const drawFoil = (rx: number, ry: number, rw: number, c: RGB): void => {
		let prev: [number, number] | null = null;
		for (let i = 0; i < foil.x.length; i++) {
			const p: [number, number] = [rx + foil.x[i] * rw, ry - foil.y[i] * rw];
			if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], c[0], c[1], c[2], 1.6);
			prev = p;
		}
	};
	for (const b of boxes) {
		const x = b.x * w;
		drawLineAA(buf, x, by, x + bw, by, b.c[0], b.c[1], b.c[2], 2);
		drawLineAA(buf, x, by + bh, x + bw, by + bh, b.c[0], b.c[1], b.c[2], 2);
		drawLineAA(buf, x, by, x, by + bh, b.c[0], b.c[1], b.c[2], 2);
		drawLineAA(buf, x + bw, by, x + bw, by + bh, b.c[0], b.c[1], b.c[2], 2);
		label(buf, b.label, x + bw * 0.08, by + bh * 0.09, b.c, fs);
		const rx = x + bw * 0.14;
		const rw = bw * 0.7;
		const my = by + bh * 0.62;
		if (b.kind === "foil") {
			drawFoil(rx, my, rw, b.c);
		} else if (b.kind === "loft") {
			// extruded wing: two sections offset along an isometric depth axis
			const dx = rw * 0.26;
			const dy = -bh * 0.16;
			drawFoil(rx, my, rw * 0.72, b.c);
			drawFoil(rx + dx, my + dy, rw * 0.72, b.c);
			for (const t of [0, 0.5, 1]) {
				const i = Math.min(foil.x.length - 1, Math.round(t * (foil.x.length - 1)));
				drawLineAA(buf, rx + foil.x[i] * rw * 0.72, my - foil.y[i] * rw * 0.72, rx + dx + foil.x[i] * rw * 0.72, my + dy - foil.y[i] * rw * 0.72, b.c[0], b.c[1], b.c[2], 1.2);
			}
		} else if (b.kind === "detail") {
			// a wing-box solid with internal ribs + a bolt hole (CAD detailing)
			const bx = rx;
			const bw2 = rw;
			const bh2 = bh * 0.32;
			const byy = my - bh2 * 0.5;
			drawLineAA(buf, bx, byy, bx + bw2, byy, b.c[0], b.c[1], b.c[2], 1.6);
			drawLineAA(buf, bx, byy + bh2, bx + bw2, byy + bh2, b.c[0], b.c[1], b.c[2], 1.6);
			drawLineAA(buf, bx, byy, bx, byy + bh2, b.c[0], b.c[1], b.c[2], 1.6);
			drawLineAA(buf, bx + bw2, byy, bx + bw2, byy + bh2, b.c[0], b.c[1], b.c[2], 1.6);
			for (let k = 1; k < 4; k++) drawLineAA(buf, bx + (k * bw2) / 4, byy, bx + (k * bw2) / 4, byy + bh2, DIM[0], DIM[1], DIM[2], 1);
			dot(buf, bx + bw2 * 0.5, byy + bh2 * 0.5, Math.max(2, bh * 0.04), DIM);
		} else {
			// layered part (3-D print / manufacture) — stacked deposition lines
			const layers = 6;
			for (let k = 0; k < layers; k++) {
				const ly = my - bh * 0.16 + (k * bh * 0.32) / layers;
				const inset = rw * 0.12 * Math.sin((k / layers) * Math.PI);
				drawLineAA(buf, rx + inset, ly, rx + rw - inset, ly, b.c[0], b.c[1], b.c[2], 1.4);
			}
		}
	}
	const fmts = ["DAT", "STEP", "STL"];
	for (let i = 0; i < 3; i++) {
		const r = boxes[i].x * w + bw;
		const l = boxes[i + 1].x * w;
		arrow(buf, r + 2, by + bh / 2, l - 2, by + bh / 2, INK, 2);
		label(buf, fmts[i], (r + l) / 2 - fmts[i].length * fs * 1.6, by + bh / 2 - fs * 6, INK, fs);
	}
	label(buf, "AIRFOIL TO PART:  OPTIMISE  LOFT  DETAIL  MAKE", w * 0.03, h * 0.06, INK, fs);
	label(buf, "STEP FOR CAD   STL FOR PRINT AND MESH", w * 0.03, h * 0.92, DIM, fs);
	return { data: buf.data, width: w, height: h };
}

/** The approximation ladder: exact+expensive at the top, cheap+approximate at the bottom. */
function approxLadder(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const fs = Math.max(2, Math.round(Math.min(w, h) / 120));
	const rungs: Array<{ label: string; tool: string; c: RGB }> = [
		{ label: "DNS  RESOLVE EVERY EDDY", tool: "YEARS", c: HOT },
		{ label: "RANS CFD", tool: "MINUTES   CFD TAB", c: ACCENT },
		{ label: "BOUNDARY LAYER", tool: "100 MS   XFOIL", c: GREEN },
		{ label: "PANEL POTENTIAL", tool: "MS   XFOIL CORE", c: COOL },
		{ label: "ML SURROGATE", tool: "1 MS   NEURALFOIL", c: INK },
	];
	const n = rungs.length;
	const x0 = w * 0.16;
	const xEnd = w * 0.92;
	const yTop = h * 0.2;
	const yBot = h * 0.82;
	const stepW = (xEnd - x0) / n;
	const stepDH = (yBot - yTop) / n;
	const line = (a: number, b: number, c: number, d: number, col: RGB, t: number): void => drawLineAA(buf, a, b, c, d, col[0], col[1], col[2], t);
	// axes: cost rises UP the ladder, speed grows to the RIGHT
	arrow(buf, x0 - w * 0.06, yBot, x0 - w * 0.06, yTop - h * 0.03, HOT, 2);
	label(buf, "COST  EXACT", x0 - w * 0.06 - 6, yTop - h * 0.08, HOT, fs);
	arrow(buf, x0 - w * 0.03, yBot + h * 0.07, xEnd, yBot + h * 0.07, GREEN, 2);
	label(buf, "FASTER   CHEAPER   APPROXIMATE", xEnd - w * 0.34, yBot + h * 0.09, GREEN, fs);
	// the staircase: each method is a tread; risers connect them, descending right
	for (let i = 0; i < n; i++) {
		const x = x0 + i * stepW;
		const y = yTop + i * stepDH;
		const tw = stepW * 1.7;
		const th = stepDH * 0.72;
		const c = rungs[i].c;
		fillPoly(buf, [[x, y], [x + tw, y], [x + tw, y + th], [x, y + th]], [Math.round(c[0] * 0.28), Math.round(c[1] * 0.3), Math.round(c[2] * 0.36)]);
		line(x, y, x + tw, y, c, 2);
		line(x, y + th, x + tw, y + th, c, 2);
		line(x, y, x, y + th, c, 2);
		line(x + tw, y, x + tw, y + th, c, 2);
		label(buf, rungs[i].label, x + tw * 0.05, y + th * 0.14, c, fs);
		label(buf, rungs[i].tool, x + tw * 0.05, y + th * 0.56, DIM, fs);
		if (i < n - 1) line(x + stepW, y + th, x + stepW, y + stepDH, c, 2); // riser to next tread
	}
	label(buf, "THE APPROXIMATION LADDER  STAND ON ANY RUNG", w * 0.04, h * 0.05, INK, fs);
	return { data: buf.data, width: w, height: h };
}

/** Calculus: derivative = slope of the tangent; integral = area under the curve. */
function calculus(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	const half = w / 2;
	// a shared curve f(x) = gentle cubic-ish bump
	const fy = (t: number): number => 0.5 + 0.42 * Math.sin(t * Math.PI * 0.9 - 0.4);
	// LEFT — derivative: curve + tangent at a point
	const lx0 = half * 0.12;
	const lx1 = half * 0.9;
	const ly = (t: number): number => h * 0.82 - fy(t) * h * 0.6;
	let prev: [number, number] | null = null;
	for (let i = 0; i <= 60; i++) {
		const t = i / 60;
		const p: [number, number] = [lx0 + t * (lx1 - lx0), ly(t)];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], INK[0], INK[1], INK[2], 2.4);
		prev = p;
	}
	const tp = 0.42;
	const px = lx0 + tp * (lx1 - lx0);
	const py = ly(tp);
	// tangent slope via finite difference in screen space
	const dxScreen = (lx1 - lx0) * 0.02;
	const slope = (ly(tp + 0.02) - ly(tp - 0.02)) / (2 * dxScreen);
	const tl = half * 0.28;
	drawLineAA(buf, px - tl, py - slope * tl, px + tl, py + slope * tl, GREEN[0], GREEN[1], GREEN[2], 2.4);
	// little rise/run triangle
	drawLineAA(buf, px, py, px + tl * 0.6, py, DIM[0], DIM[1], DIM[2], 1.4);
	drawLineAA(buf, px + tl * 0.6, py, px + tl * 0.6, py + slope * tl * 0.6, DIM[0], DIM[1], DIM[2], 1.4);
	dot(buf, px, py, 4, HOT);
	label(buf, "DF DX SLOPE", px + 8, py - 18, GREEN, 3);
	label(buf, "RUN", px + tl * 0.2, py + 8, DIM, 3);
	label(buf, "DERIVATIVE  RATE OF CHANGE", half * 0.04, h * 0.08, INK, 3);
	drawLineAA(buf, half, h * 0.12, half, h * 0.88, 40, 46, 64, 1);
	// RIGHT — integral: same curve, shaded area under it (Riemann strips)
	const rx0 = half + half * 0.12;
	const rx1 = half + half * 0.9;
	const ry = (t: number): number => h * 0.82 - fy(t) * h * 0.6;
	const base = h * 0.82;
	for (let i = 0; i <= 24; i++) {
		const t = i / 24;
		const x = rx0 + t * (rx1 - rx0);
		drawLineAA(buf, x, base, x, ry(t), 60, 90, 130, 1);
	}
	prev = null;
	for (let i = 0; i <= 60; i++) {
		const t = i / 60;
		const p: [number, number] = [rx0 + t * (rx1 - rx0), ry(t)];
		if (prev) drawLineAA(buf, prev[0], prev[1], p[0], p[1], ACCENT[0], ACCENT[1], ACCENT[2], 2.4);
		prev = p;
	}
	drawLineAA(buf, rx0, base, rx1, base, DIM[0], DIM[1], DIM[2], 1.4);
	label(buf, "AREA", (rx0 + rx1) / 2 - 14, base - h * 0.18, [120, 170, 220], 3);
	label(buf, "INTEGRAL  ACCUMULATED AREA", half + half * 0.04, h * 0.08, INK, 3);
	label(buf, "FTC  INTEGRAL UNDOES THE DERIVATIVE", w * 0.04, h * 0.93, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** A matrix is a linear map: it sends the unit square (basis i, j) to a parallelogram. */
function matrices(w: number, h: number): DiagramBuffer {
	const buf = newBuf(w, h);
	// The matrix A = [[a,b],[c,d]] — its COLUMNS are where î and ĵ land. det ≈ 1.1
	// (a mild stretch + shear), so the parallelogram is a touch bigger than the
	// unit square: that area IS the determinant.
	const a = 1.2;
	const b = 0.5;
	const c = 0.3;
	const d = 1.05;
	// Size + centre the whole figure (unit square ∪ parallelogram) in the frame.
	const maxX = Math.max(1, a, b, a + b);
	const maxY = Math.max(1, c, d, c + d);
	const u = Math.min((w * 0.82) / maxX, (h * 0.72) / maxY); // one unit in pixels
	const ox = (w - maxX * u) / 2;
	const oy = (h + maxY * u) / 2;
	const P = (x: number, y: number): [number, number] => [ox + x * u, oy - y * u];
	for (let g = 0; g <= 2; g++) {
		drawLineAA(buf, ox + g * u, oy, ox + g * u, oy - 2 * u, 42, 48, 66, 1);
		drawLineAA(buf, ox, oy - g * u, ox + 2 * u, oy - g * u, 42, 48, 66, 1);
	}
	const sq = (p: [number, number], q: [number, number], r: [number, number], s: [number, number], col: RGB, th: number): void => {
		drawLineAA(buf, p[0], p[1], q[0], q[1], col[0], col[1], col[2], th);
		drawLineAA(buf, q[0], q[1], r[0], r[1], col[0], col[1], col[2], th);
		drawLineAA(buf, r[0], r[1], s[0], s[1], col[0], col[1], col[2], th);
		drawLineAA(buf, s[0], s[1], p[0], p[1], col[0], col[1], col[2], th);
	};
	const O = P(0, 0);
	const Ai = P(a, c); // image of î = first column
	const Aj = P(b, d); // image of ĵ = second column
	const Aij = P(a + b, c + d);
	fillPoly(buf, [O, Ai, Aij, Aj], [28, 54, 82]); // shaded = the determinant (area)
	sq(P(0, 0), P(1, 0), P(1, 1), P(0, 1), DIM, 1.4); // the original unit square
	sq(O, Ai, Aij, Aj, ACCENT, 2.2); // transformed → parallelogram
	arrow(buf, O[0], O[1], Ai[0], Ai[1], GREEN, 2.6);
	label(buf, "A I", Ai[0] + 6, Ai[1] + 6, GREEN, 3);
	arrow(buf, O[0], O[1], Aj[0], Aj[1], HOT, 2.6);
	label(buf, "A J", Aj[0] - 22, Aj[1] - 4, HOT, 3);
	const cen = P((a + b) / 2, (c + d) / 2);
	label(buf, "DET IS THE AREA", cen[0] - 34, cen[1], [130, 190, 255], 3);
	label(buf, "MATRIX A  A LINEAR MAP OF SPACE", w * 0.04, h * 0.06, INK, 3);
	label(buf, "COLUMNS OF A ARE WHERE I AND J LAND", w * 0.04, h * 0.93, DIM, 3);
	return { data: buf.data, width: w, height: h };
}

/** Diagram id → drawing function. The `ascii` block's `diagramId` selects one. */
export const DIAGRAMS: Record<string, (w: number, h: number) => DiagramBuffer> = {
	streamlines,
	gradient,
	divergence,
	curl,
	forces,
	boundaryLayer,
	rk4,
	transonic,
	mesh,
	bem,
	ga,
	unitCircle,
	curvature,
	saddle,
	flightForces,
	glide,
	gitFlow,
	reynolds,
	separation,
	dragPolar,
	downwash,
	machCone,
	blThickness,
	stagnation,
	circulation,
	vectors,
	liftCurve,
	bernoulli,
	actuatorDisc,
	cadPipeline,
	approxLadder,
	calculus,
	matrices,
};

export type DiagramId = keyof typeof DIAGRAMS;
