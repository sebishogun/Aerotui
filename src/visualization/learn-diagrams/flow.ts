/**
 * Learn diagrams — fluid-flow physics.
 */

import { generateNACA4 } from "../../core/airfoil";
import { drawLineAA } from "../kitty-airfoil-renderer";
import { ACCENT, COOL, DIM, GREEN, HOT, INK, arrow, dot, fillPoly, label, newBuf, type DiagramBuffer, type RGB } from "./helpers";

export /** Streamlines over a lifting airfoil — with flow-direction arrows + labels. */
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

export /** Boundary layer along a wall: profiles thickening laminar → turbulent → separation. */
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

export /** Transonic flow: a supersonic pocket over the airfoil terminated by a shock. */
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
	// the terminating shock (bold near-vertical line closing the pocket). lift(xSh)
	// is 0 by construction (sin(π)=0 at the pocket's downstream end), so use the
	// pocket's peak amplitude for a visible shock standing off the surface.
	const [shx, shTop] = upper(xSh);
	const shockHeight = h * 0.12;
	drawLineAA(buf, shx, shTop - shockHeight, shx, shTop, HOT[0], HOT[1], HOT[2], 3);
	label(buf, "SHOCK", shx + 8, shTop - shockHeight * 0.5, HOT, 3);
	label(buf, "M GT 1  SUPERSONIC POCKET", cx - chord * 0.24, cy - h * 0.16, [220, 220, 120], 3);
	label(buf, "SONIC LINE  M EQUALS 1", cx - chord * 0.36, cy - h * 0.32, DIM, 3);
	label(buf, "M LT 1", w * 0.05, cy - h * 0.42, COOL, 3);
	label(buf, "M LT 1 AGAIN", w * 0.8, cy - h * 0.42, COOL, 3);
	label(buf, "TRANSONIC FLOW  SHOCK MAKES WAVE DRAG", w * 0.04, h * 0.05, INK, 3);
	return { data: buf.data, width: w, height: h };
}

export /** A body-fitted CFD mesh around an airfoil — cells clustered near the wall. */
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

export /** Reynolds number: low-Re (viscous, attached, smooth) vs high-Re (inertia, separated wake). */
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

export /** Boundary-layer separation: an adverse pressure gradient reverses the near-wall flow. */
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

export /** Downwash / flow turning: the wing deflects air down; the reaction is lift up. */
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

export /** Mach cone: subsonic waves spread; supersonic waves pile into a cone + shock. */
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

export /** Boundary-layer thicknesses: δ (99%), δ* (displacement), θ (momentum). */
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

export /** Stagnation point: the flow stops, kinetic energy → pressure (p0 = p∞ + ½ρV²). */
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

export /** Circulation: the bound vortex Γ on the airfoil + the equal-opposite starting vortex (Kelvin). */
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

export /** Bernoulli: H is constant ALONG a streamline always; ACROSS only if irrotational. */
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

export /** Actuator disc: the streamtube widens as the rotor slows the flow (U∞→U(1−a)→U(1−2a)). */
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
