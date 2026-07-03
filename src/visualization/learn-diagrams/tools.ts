/**
 * Learn diagrams — tooling & workflows.
 */

import { generateNACA4 } from "../../core/airfoil";
import { drawLineAA } from "../kitty-airfoil-renderer";
import { ACCENT, COOL, DIM, GREEN, HOT, INK, arrow, dot, fillPoly, label, newBuf, type DiagramBuffer, type RGB } from "./helpers";

export /**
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

export /** Git's three local areas + the remote, and the commands that move work between them. */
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

export /** CAD pipeline: section → 3-D solid → CAD detailing → manufacture (.dat/STEP/STL). */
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
