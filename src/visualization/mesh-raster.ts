/**
 * CPU triangle-mesh rasteriser — projects 3D triangle layers and fills them into
 * an RGBA buffer, viridis-colour-mapped by a per-vertex scalar (or a solid colour).
 * This is the in-terminal field renderer: unlike the GPU path (bun-webgpu), it runs
 * SYNCHRONOUSLY on the CPU, so it works inside the OpenTUI render loop where the
 * GPU's async readback (mapAsync) starves and never resolves. Same projection math
 * as the GPU renderer, so framing matches; fast enough at terminal resolution
 * (a few thousand triangles, a few hundred pixels).
 */
import { type Bounds, computeBounds } from "./gpu-renderer";

export interface RasterLayer {
	/** flat positions, 3 floats/vertex, 3 vertices/triangle */
	positions: Float32Array;
	/** optional per-vertex scalar → viridis colour-mapped (normalised over the layer) */
	scalars?: Float32Array;
	/** solid colour 0..1 when there are no scalars (default cyan) */
	color?: [number, number, number];
	/** draw on top of earlier layers regardless of depth (overlays) */
	overlay?: boolean;
	/**
	 * Flat-shade solid (no-scalar) triangles by their face normal so the surface
	 * reads as a 3D form instead of a flat cutout — used by the FEA mesh view.
	 * Two-sided (a thin FEM shell is seen from both faces). No effect on scalar
	 * layers; opt-in so existing solid callers are unchanged.
	 */
	shade?: boolean;
}

// Light direction in eye space (upper-front-left), normalised. Brightness ramps
// from AMBIENT (faces edge-on/away) to 1 (faces toward the light).
const LIGHT_DIR: [number, number, number] = [0.41, 0.51, 0.76];
const SHADE_AMBIENT = 0.4;

export interface RasterOptions {
	width: number;
	height: number;
	yaw: number;
	pitch: number;
	/** shared camera framing (defaults to the first layer's bounds) */
	fitBounds?: Bounds;
	background?: [number, number, number];
	/** supersampling factor for anti-aliasing (render N× then box-downsample; default 1) */
	supersample?: number;
	/** zoom factor: >1 fills more of the frame (closer), <1 backs off. Default 1. */
	zoom?: number;
	/** line overlays (a ground grid, axes) drawn behind the mesh in the same camera */
	lines?: LineLayer[];
}

/** A set of 3D line segments to draw in the scene camera (grid, axes). */
export interface LineLayer {
	/** flat segment endpoints: [x0,y0,z0, x1,y1,z1, …] — 6 floats per segment. */
	positions: Float32Array;
	color: [number, number, number];
	/** 0..1 opacity (default 1). */
	alpha?: number;
}

/** Box-downsample an RGBA buffer by an integer factor (averaging supersamples). */
function downsampleBox(
	src: Uint8Array,
	sw: number,
	sh: number,
	factor: number,
): Uint8Array {
	const dw = Math.floor(sw / factor);
	const dh = Math.floor(sh / factor);
	const out = new Uint8Array(dw * dh * 4);
	const n = factor * factor;
	for (let dy = 0; dy < dh; dy++) {
		for (let dx = 0; dx < dw; dx++) {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let fy = 0; fy < factor; fy++) {
				const sy = dy * factor + fy;
				let si = (sy * sw + dx * factor) * 4;
				for (let fx = 0; fx < factor; fx++) {
					r += src[si];
					g += src[si + 1];
					b += src[si + 2];
					si += 4;
				}
			}
			const o = (dy * dw + dx) * 4;
			out[o] = (r / n) | 0;
			out[o + 1] = (g / n) | 0;
			out[o + 2] = (b / n) | 0;
			out[o + 3] = 255;
		}
	}
	return out;
}

// --- column-major mat4 (out = m * v), matching gpu-renderer.ts ---
type Mat4 = Float32Array;
function identity(): Mat4 {
	const m = new Float32Array(16);
	m[0] = m[5] = m[10] = m[15] = 1;
	return m;
}
function multiply(a: Mat4, b: Mat4): Mat4 {
	const o = new Float32Array(16);
	for (let c = 0; c < 4; c++)
		for (let r = 0; r < 4; r++) {
			let s = 0;
			for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
			o[c * 4 + r] = s;
		}
	return o;
}
function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
	const f = 1 / Math.tan(fovy / 2);
	const m = new Float32Array(16);
	m[0] = f / aspect;
	m[5] = f;
	m[10] = far / (near - far);
	m[11] = -1;
	m[14] = (far * near) / (near - far);
	return m;
}
function translate(x: number, y: number, z: number): Mat4 {
	const m = identity();
	m[12] = x;
	m[13] = y;
	m[14] = z;
	return m;
}
function rotateY(a: number): Mat4 {
	const c = Math.cos(a);
	const s = Math.sin(a);
	const m = identity();
	m[0] = c;
	m[2] = -s;
	m[8] = s;
	m[10] = c;
	return m;
}
function rotateX(a: number): Mat4 {
	const c = Math.cos(a);
	const s = Math.sin(a);
	const m = identity();
	m[5] = c;
	m[6] = s;
	m[9] = -s;
	m[10] = c;
	return m;
}

/** viridis-ish colormap matching the GPU shader's 3-stop ramp. */
function viridis(t: number, out: [number, number, number]): void {
	const x = t < 0 ? 0 : t > 1 ? 1 : t;
	const c0 = [0.27, 0.0, 0.33];
	const c1 = [0.13, 0.57, 0.55];
	const c2 = [0.99, 0.91, 0.14];
	if (x < 0.5) {
		const u = x * 2;
		out[0] = c0[0] + (c1[0] - c0[0]) * u;
		out[1] = c0[1] + (c1[1] - c0[1]) * u;
		out[2] = c0[2] + (c1[2] - c0[2]) * u;
	} else {
		const u = (x - 0.5) * 2;
		out[0] = c1[0] + (c2[0] - c1[0]) * u;
		out[1] = c1[1] + (c2[1] - c1[1]) * u;
		out[2] = c1[2] + (c2[2] - c1[2]) * u;
	}
}

/** DDA line into an RGBA buffer with alpha blend — for the grid/axes overlay. */
function drawLine(
	rgba: Uint8Array,
	W: number,
	H: number,
	x0: number,
	y0: number,
	x1: number,
	y1: number,
	r: number,
	g: number,
	b: number,
	a: number,
): void {
	const dx = x1 - x0;
	const dy = y1 - y0;
	const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
	for (let i = 0; i <= steps; i++) {
		const x = Math.round(x0 + (dx * i) / steps);
		const y = Math.round(y0 + (dy * i) / steps);
		if (x < 0 || x >= W || y < 0 || y >= H) continue;
		const o = (y * W + x) * 4;
		rgba[o] = Math.round(rgba[o] * (1 - a) + r * a);
		rgba[o + 1] = Math.round(rgba[o + 1] * (1 - a) + g * a);
		rgba[o + 2] = Math.round(rgba[o + 2] * (1 - a) + b * a);
	}
}

/**
 * Rasterise the scene to a tight RGBA buffer (opaque). The first layer is the base;
 * later layers paint on top (each with its own depth pass) so overlays sit over the
 * field. Returns width*height*4 bytes.
 */
export function rasterizeScene(layers: RasterLayer[], opts: RasterOptions): Uint8Array {
	// Render at supersample× then box-downsample for anti-aliasing.
	const ss = Math.max(1, Math.floor(opts.supersample ?? 1));
	const W = opts.width * ss;
	const H = opts.height * ss;
	const rgba = new Uint8Array(W * H * 4);
	const bg = opts.background ?? [0.039, 0.039, 0.102];
	for (let i = 0; i < W * H; i++) {
		rgba[i * 4] = Math.round(bg[0] * 255);
		rgba[i * 4 + 1] = Math.round(bg[1] * 255);
		rgba[i * 4 + 2] = Math.round(bg[2] * 255);
		rgba[i * 4 + 3] = 255;
	}
	const finish = (buf: Uint8Array): Uint8Array =>
		ss > 1 ? downsampleBox(buf, W, H, ss) : buf;
	if (!layers.length || layers[0].positions.length < 9) return finish(rgba);

	const { cx, cy, cz, radius } = opts.fitBounds ?? computeBounds(layers[0].positions);
	const aspect = W / H;
	const model = multiply(rotateX(opts.pitch), rotateY(opts.yaw));
	const view = translate(0, 0, -3.0);
	const proj = perspective(Math.PI / 4, aspect, 0.1, 100);
	const mvp = multiply(proj, multiply(view, model));
	// Zoom shrinks the normalisation radius so the model fills more of the frame.
	const r = radius / Math.max(0.05, opts.zoom ?? 1);

	// Grid/axes overlays: project + draw FIRST so the mesh occludes them naturally.
	if (opts.lines?.length) {
		const projLine = (px: number, py: number, pz: number): [number, number, number] => {
			const x = (px - cx) / r;
			const y = (py - cy) / r;
			const z = (pz - cz) / r;
			const cxx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
			const cyy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
			const cww = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
			if (cww <= 0) return [0, 0, -1];
			return [((cxx / cww) * 0.5 + 0.5) * (W - 1), (1 - ((cyy / cww) * 0.5 + 0.5)) * (H - 1), 1];
		};
		for (const layer of opts.lines) {
			const a = layer.alpha ?? 1;
			const [cr, cg, cb] = [layer.color[0] * 255, layer.color[1] * 255, layer.color[2] * 255];
			const p = layer.positions;
			for (let s = 0; s + 5 < p.length; s += 6) {
				const p0 = projLine(p[s], p[s + 1], p[s + 2]);
				const p1 = projLine(p[s + 3], p[s + 4], p[s + 5]);
				if (p0[2] < 0 || p1[2] < 0) continue;
				drawLine(rgba, W, H, p0[0], p0[1], p1[0], p1[1], cr, cg, cb, a);
			}
		}
	}

	const zbuf = new Float32Array(W * H);
	// Project a normalised vertex (centred + scaled) to screen x,y + ndc depth.
	const sx = new Float32Array(3);
	const sy = new Float32Array(3);
	const sz = new Float32Array(3);
	// normalised model-space verts of the current triangle (for face shading)
	const mx = new Float32Array(3);
	const my = new Float32Array(3);
	const mz = new Float32Array(3);
	const col = [0, 0, 0] as [number, number, number];

	for (let li = 0; li < layers.length; li++) {
		const layer = layers[li];
		const pos = layer.positions;
		const sc = layer.scalars;
		// normalise this layer's scalars
		let sMin = Number.POSITIVE_INFINITY;
		let sMax = Number.NEGATIVE_INFINITY;
		if (sc) {
			for (let k = 0; k < sc.length; k++) {
				if (sc[k] < sMin) sMin = sc[k];
				if (sc[k] > sMax) sMax = sc[k];
			}
			if (sMax - sMin < 1e-9) sMax = sMin + 1;
		}
		const solid = layer.color ?? [0.0, 0.82, 1.0];
		// overlay layers get a fresh depth buffer so they sit on top of the base
		if (li === 0 || layer.overlay) zbuf.fill(Number.POSITIVE_INFINITY);

		for (let t = 0; t + 8 < pos.length; t += 9) {
			let visible = true;
			for (let k = 0; k < 3; k++) {
				const x = (pos[t + k * 3] - cx) / r;
				const y = (pos[t + k * 3 + 1] - cy) / r;
				const z = (pos[t + k * 3 + 2] - cz) / r;
				mx[k] = x;
				my[k] = y;
				mz[k] = z;
				const cxx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
				const cyy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
				const czz = mvp[2] * x + mvp[6] * y + mvp[10] * z + mvp[14];
				const cww = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
				if (cww <= 0) {
					visible = false;
					break;
				}
				sx[k] = (cxx / cww * 0.5 + 0.5) * (W - 1);
				sy[k] = (1 - (cyy / cww * 0.5 + 0.5)) * (H - 1);
				sz[k] = czz / cww;
			}
			if (!visible) continue;

			// per-vertex scalars (interpolated per pixel below for a smooth gradient);
			// solid-colour layers precompute their single colour.
			const vi = (t / 3) | 0;
			const v0 = sc ? sc[vi] : 0;
			const v1 = sc ? sc[vi + 1] : 0;
			const v2 = sc ? sc[vi + 2] : 0;
			const sSpan = sMax - sMin;
			let shade = 1;
			if (layer.shade && !sc) {
				// face normal (normalised model space) rotated into eye space by the
				// model matrix's 3×3, lit two-sided → brightness in [AMBIENT, 1].
				const ex1 = mx[1] - mx[0];
				const ey1 = my[1] - my[0];
				const ez1 = mz[1] - mz[0];
				const ex2 = mx[2] - mx[0];
				const ey2 = my[2] - my[0];
				const ez2 = mz[2] - mz[0];
				let nx = ey1 * ez2 - ez1 * ey2;
				let ny = ez1 * ex2 - ex1 * ez2;
				let nz = ex1 * ey2 - ey1 * ex2;
				const rx = model[0] * nx + model[4] * ny + model[8] * nz;
				const ry = model[1] * nx + model[5] * ny + model[9] * nz;
				const rz = model[2] * nx + model[6] * ny + model[10] * nz;
				const len = Math.hypot(rx, ry, rz) || 1;
				nx = rx / len;
				ny = ry / len;
				nz = rz / len;
				const d = Math.abs(nx * LIGHT_DIR[0] + ny * LIGHT_DIR[1] + nz * LIGHT_DIR[2]);
				shade = SHADE_AMBIENT + (1 - SHADE_AMBIENT) * Math.min(1, d);
			}
			const solidR = Math.round(solid[0] * 255 * shade);
			const solidG = Math.round(solid[1] * 255 * shade);
			const solidB = Math.round(solid[2] * 255 * shade);

			// bounding box
			let minX = Math.floor(Math.min(sx[0], sx[1], sx[2]));
			let maxX = Math.ceil(Math.max(sx[0], sx[1], sx[2]));
			let minY = Math.floor(Math.min(sy[0], sy[1], sy[2]));
			let maxY = Math.ceil(Math.max(sy[0], sy[1], sy[2]));
			if (minX < 0) minX = 0;
			if (minY < 0) minY = 0;
			if (maxX > W - 1) maxX = W - 1;
			if (maxY > H - 1) maxY = H - 1;
			const area =
				(sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
			if (Math.abs(area) < 1e-9) continue;
			const invArea = 1 / area;

			for (let py = minY; py <= maxY; py++) {
				for (let px = minX; px <= maxX; px++) {
					const w0 =
						((sx[1] - px) * (sy[2] - py) - (sx[2] - px) * (sy[1] - py)) * invArea;
					const w1 =
						((sx[2] - px) * (sy[0] - py) - (sx[0] - px) * (sy[2] - py)) * invArea;
					const w2 = 1 - w0 - w1;
					if (w0 < 0 || w1 < 0 || w2 < 0) continue;
					const depth = w0 * sz[0] + w1 * sz[1] + w2 * sz[2];
					const zi = py * W + px;
					if (depth >= zbuf[zi]) continue;
					zbuf[zi] = depth;
					const o = zi * 4;
					if (sc) {
						// interpolate the scalar at this pixel → viridis (smooth gradient)
						const s = (w0 * v0 + w1 * v1 + w2 * v2 - sMin) / sSpan;
						viridis(s, col);
						rgba[o] = Math.round(col[0] * 255);
						rgba[o + 1] = Math.round(col[1] * 255);
						rgba[o + 2] = Math.round(col[2] * 255);
					} else {
						rgba[o] = solidR;
						rgba[o + 1] = solidG;
						rgba[o + 2] = solidB;
					}
					rgba[o + 3] = 255;
				}
			}
		}
	}
	return finish(rgba);
}
