/**
 * Learn diagrams — flight mechanics & performance.
 */

import { generateNACA4 } from "../../core/airfoil";
import { drawLineAA } from "../kitty-airfoil-renderer";
import { ACCENT, COOL, DIM, GREEN, HOT, INK, arrow, dot, fillPoly, label, newBuf, type DiagramBuffer, type RGB } from "./helpers";

export /** The four forces on an aircraft in steady flight, labelled. */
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

export /** Blade-element velocity triangle: how a turbine/propeller blade section sees the wind. */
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

export /** The four forces in steady level flight: lift = weight, thrust = drag. */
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

export /** Gliding flight: glide ratio = L/D = horizontal range / height lost = 1/tan γ. */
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

export /** The drag polar: CL vs CD, with the max-L/D tangent from the origin. */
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

export /** The lift curve: CL rises ~linearly with α (slope 2π/rad), then stalls at CLmax. */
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

export /** The approximation ladder: exact+expensive at the top, cheap+approximate at the bottom. */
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
