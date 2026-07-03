/**
 * Learn diagrams — mathematics & numerics.
 */

import { drawLineAA } from "../kitty-airfoil-renderer";
import { ACCENT, COOL, DIM, GREEN, HOT, INK, arrow, dot, fillPoly, label, newBuf, type DiagramBuffer, type RGB } from "./helpers";

export /** Gradient ∇φ: a scalar field (graded background) + a field of uphill arrows. */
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

export /** Divergence: three labelled cells — source (out), sink (in), through (∇·u=0). */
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

export /** Curl: a uniform field (∇×u=0) vs a vortex (∇×u≠0), labelled. */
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

export /** Runge–Kutta RK4: the four slope samples that get weight-averaged into one step. */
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

export /** Unit circle: sin, cos and the angle θ as a point travelling round the circle. */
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

export /** Curvature: the osculating circle (radius R = 1/κ) kissing a curve at a point. */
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

export /** Saddle point of z = x² − y²: a min along one axis, a max along the other. */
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

export /** Dot product (projection) vs cross product (area ⟂ to both). */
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

export /** Calculus: derivative = slope of the tangent; integral = area under the curve. */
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

export /** A matrix is a linear map: it sends the unit square (basis i, j) to a parallelogram. */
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
