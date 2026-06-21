/**
 * Flow-field visualisation geometry — vector glyphs and streamlines built from a
 * parsed OpenFOAM volume, in the x-z flow plane, as GPU-renderable triangle meshes
 * (the in-terminal equivalent of ParaView's Glyph + StreamTracer filters).
 *
 * The shared primitive is {@link VelocitySampler}: a uniform-grid point locator
 * over the near-field front faces that returns the (interpolated) velocity at any
 * (x,z). Glyphs sample it on a regular grid; streamlines RK4-integrate through it.
 * Geometry is built into pre-sized typed-array arenas (no per-vertex allocation).
 */
import type { NearField, VolumeRaw } from "./service";

/** A GPU-ready mesh with scalars PRE-NORMALISED to 0..1; `range` is the raw span. */
export interface VizMesh {
	positions: Float32Array;
	scalars: Float32Array;
	range: [number, number];
}

/** The flow plane's constant y (the front-face span station) + a magnitude. */
function vlen(x: number, y: number, z: number): number {
	return Math.sqrt(x * x + y * y + z * z);
}

/**
 * Uniform-grid velocity locator over the near-field front faces. Each face is split
 * into two triangles, binned by bounding box into a `res`×`res` grid; `sample(x,z)`
 * finds the containing triangle and barycentric-interpolates the corner velocities.
 */
export class VelocitySampler {
	readonly planeY: number;
	private gx: number;
	private gz: number;
	private x0: number;
	private z0: number;
	private invDx: number;
	private invDz: number;
	private near: NearField;
	private bins: Int32Array[]; // gx*gz, each a list of triangle indices
	// per-triangle 2D corners (x,z ×3 = 6) and corner velocities (xyz ×3 = 9)
	private tx: Float32Array;
	private tu: Float32Array;
	private nTris = 0;

	constructor(raw: VolumeRaw, vel: Float32Array, near: NearField, res = 96) {
		this.near = near;
		this.gx = res;
		this.gz = res;
		this.x0 = near.xmin;
		this.z0 = near.zmin;
		this.invDx = res / Math.max(near.xmax - near.xmin, 1e-9);
		this.invDz = res / Math.max(near.zmax - near.zmin, 1e-9);

		// Collect near-field front-face triangles (corner pos + velocity).
		const maxTris = raw.nFaces * 2;
		this.tx = new Float32Array(maxTris * 6);
		this.tu = new Float32Array(maxTris * 9);
		let sumY = 0;
		let nY = 0;
		const inBox = (x: number, z: number) =>
			x >= near.xmin && x <= near.xmax && z >= near.zmin && z <= near.zmax;
		const addTri = (a: number, b: number, c: number) => {
			const t = this.nTris;
			for (let k = 0; k < 3; k++) {
				const v = k === 0 ? a : k === 1 ? b : c;
				this.tx[t * 6 + k * 2] = raw.pts[v * 3];
				this.tx[t * 6 + k * 2 + 1] = raw.pts[v * 3 + 2];
				this.tu[t * 9 + k * 3] = vel[v * 3];
				this.tu[t * 9 + k * 3 + 1] = vel[v * 3 + 1];
				this.tu[t * 9 + k * 3 + 2] = vel[v * 3 + 2];
			}
			this.nTris++;
		};
		for (let f = 0; f < raw.nFaces; f++) {
			const a = raw.faces[f * 4];
			const b = raw.faces[f * 4 + 1];
			const c = raw.faces[f * 4 + 2];
			const d = raw.faces[f * 4 + 3];
			let any = false;
			for (const v of [a, b, c, d]) {
				if (inBox(raw.pts[v * 3], raw.pts[v * 3 + 2])) any = true;
			}
			if (!any) continue;
			sumY += raw.pts[a * 3 + 1];
			nY++;
			addTri(a, b, c);
			addTri(a, c, d);
		}
		this.planeY = nY ? sumY / nY : 0;

		// Bin triangles into the grid by bounding box (two passes → CSR-ish Int32Array bins).
		const counts = new Int32Array(this.gx * this.gz);
		const cellRange = (t: number) => {
			let minX = Infinity;
			let maxX = -Infinity;
			let minZ = Infinity;
			let maxZ = -Infinity;
			for (let k = 0; k < 3; k++) {
				const x = this.tx[t * 6 + k * 2];
				const z = this.tx[t * 6 + k * 2 + 1];
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (z < minZ) minZ = z;
				if (z > maxZ) maxZ = z;
			}
			const i0 = Math.max(0, Math.floor((minX - this.x0) * this.invDx));
			const i1 = Math.min(this.gx - 1, Math.floor((maxX - this.x0) * this.invDx));
			const j0 = Math.max(0, Math.floor((minZ - this.z0) * this.invDz));
			const j1 = Math.min(this.gz - 1, Math.floor((maxZ - this.z0) * this.invDz));
			return { i0, i1, j0, j1 };
		};
		for (let t = 0; t < this.nTris; t++) {
			const { i0, i1, j0, j1 } = cellRange(t);
			for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) counts[j * this.gx + i]++;
		}
		this.bins = new Array(this.gx * this.gz);
		const fill = new Int32Array(this.gx * this.gz);
		for (let b = 0; b < this.bins.length; b++) this.bins[b] = new Int32Array(counts[b]);
		for (let t = 0; t < this.nTris; t++) {
			const { i0, i1, j0, j1 } = cellRange(t);
			for (let j = j0; j <= j1; j++) {
				for (let i = i0; i <= i1; i++) {
					const b = j * this.gx + i;
					this.bins[b][fill[b]++] = t;
				}
			}
		}
	}

	/** Interpolated velocity at (x,z), or null if outside the meshed near-field. */
	sample(x: number, z: number, out: Float32Array): boolean {
		if (x < this.near.xmin || x > this.near.xmax || z < this.near.zmin || z > this.near.zmax)
			return false;
		const i = Math.min(this.gx - 1, Math.max(0, Math.floor((x - this.x0) * this.invDx)));
		const j = Math.min(this.gz - 1, Math.max(0, Math.floor((z - this.z0) * this.invDz)));
		const bin = this.bins[j * this.gx + i];
		for (let n = 0; n < bin.length; n++) {
			const t = bin[n];
			const x0 = this.tx[t * 6];
			const z0 = this.tx[t * 6 + 1];
			const x1 = this.tx[t * 6 + 2];
			const z1 = this.tx[t * 6 + 3];
			const x2 = this.tx[t * 6 + 4];
			const z2 = this.tx[t * 6 + 5];
			const denom = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
			if (Math.abs(denom) < 1e-12) continue;
			const w0 = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / denom;
			const w1 = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / denom;
			const w2 = 1 - w0 - w1;
			if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
			out[0] = w0 * this.tu[t * 9] + w1 * this.tu[t * 9 + 3] + w2 * this.tu[t * 9 + 6];
			out[1] = w0 * this.tu[t * 9 + 1] + w1 * this.tu[t * 9 + 4] + w2 * this.tu[t * 9 + 7];
			out[2] = w0 * this.tu[t * 9 + 2] + w1 * this.tu[t * 9 + 5] + w2 * this.tu[t * 9 + 8];
			return true;
		}
		return false;
	}
}

/** Write one in-plane arrow (3 triangles = 9 verts) into the arena at vo/so. */
function writeArrow(
	pos: Float32Array,
	scl: Float32Array,
	vo: number,
	so: number,
	cx: number,
	cz: number,
	y: number,
	dx: number,
	dz: number,
	length: number,
	width: number,
	sval: number,
): void {
	const px = -dz; // in-plane perpendicular
	const pz = dx;
	const w = width * 0.5;
	const shaft = length * 0.6;
	const mx = cx + dx * shaft;
	const mz = cz + dz * shaft;
	const tx = cx + dx * length;
	const tz = cz + dz * length;
	const hw = width * 1.6; // head half-width
	const v = (x: number, z: number, n: number) => {
		pos[vo + n * 3] = x;
		pos[vo + n * 3 + 1] = y;
		pos[vo + n * 3 + 2] = z;
		scl[so + n] = sval;
	};
	// shaft quad (A,B,C),(A,C,D)
	v(cx - px * w, cz - pz * w, 0);
	v(cx + px * w, cz + pz * w, 1);
	v(mx + px * w, mz + pz * w, 2);
	v(cx - px * w, cz - pz * w, 3);
	v(mx + px * w, mz + pz * w, 4);
	v(mx - px * w, mz - pz * w, 5);
	// head triangle
	v(mx - px * hw, mz - pz * hw, 6);
	v(mx + px * hw, mz + pz * hw, 7);
	v(tx, tz, 8);
}

export interface GlyphOptions {
	/** glyphs across the near-field width (default 26) */
	density?: number;
	/** sampler grid resolution (default 96) */
	samplerRes?: number;
}

/**
 * Vector glyphs: sample the velocity on a regular grid over the near-field and draw
 * an in-plane arrow at each meshed point, length scaled by speed, scalar = speed
 * (pre-normalised 0..1). Returns null if no velocity field is present.
 */
export function buildGlyphs(
	raw: VolumeRaw,
	field = "U",
	near: NearField,
	opts: GlyphOptions = {},
): VizMesh | null {
	const vel = raw.vectors[field];
	if (!vel) return null;
	const density = opts.density ?? 26;
	const sampler = new VelocitySampler(raw, vel, near, opts.samplerRes ?? 96);

	const w = near.xmax - near.xmin;
	const h = near.zmax - near.zmin;
	const nx = density;
	const nz = Math.max(2, Math.round(density * (h / w)));
	const spacing = w / nx;
	const base = spacing * 0.85;

	const max = nx * nz;
	const pos = new Float32Array(max * 27);
	const scl = new Float32Array(max * 9);
	const u = new Float32Array(3);
	let count = 0;
	let sMin = Number.POSITIVE_INFINITY;
	let sMax = Number.NEGATIVE_INFINITY;
	const speeds = new Float32Array(max);
	const cxs = new Float32Array(max);
	const czs = new Float32Array(max);
	const dxs = new Float32Array(max);
	const dzs = new Float32Array(max);

	for (let jz = 0; jz < nz; jz++) {
		for (let ix = 0; ix < nx; ix++) {
			const cx = near.xmin + (ix + 0.5) * spacing;
			const cz = near.zmin + (jz + 0.5) * (h / nz);
			if (!sampler.sample(cx, cz, u)) continue;
			const inPlane = Math.hypot(u[0], u[2]);
			if (inPlane < 1e-6) continue;
			const speed = vlen(u[0], u[1], u[2]);
			cxs[count] = cx;
			czs[count] = cz;
			dxs[count] = u[0] / inPlane;
			dzs[count] = u[2] / inPlane;
			speeds[count] = speed;
			if (speed < sMin) sMin = speed;
			if (speed > sMax) sMax = speed;
			count++;
		}
	}
	if (!count) return null;
	const span = sMax - sMin || 1;
	for (let g = 0; g < count; g++) {
		const norm = (speeds[g] - sMin) / span;
		const length = base * (0.35 + 0.65 * norm);
		writeArrow(
			pos,
			scl,
			g * 27,
			g * 9,
			cxs[g],
			czs[g],
			sampler.planeY,
			dxs[g],
			dzs[g],
			length,
			base * 0.16,
			norm,
		);
	}
	return {
		positions: pos.subarray(0, count * 27),
		scalars: scl.subarray(0, count * 9),
		range: [sMin, sMax],
	};
}
