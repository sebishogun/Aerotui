/**
 * Terminal 3D wireframe — parse an STL mesh (the format OpenVSP exports) and draw
 * it as a rotatable braille wireframe right in the terminal. This is AeroTUI's
 * "never leave the terminal" answer to 3D model preview: no browser, no GL window,
 * just the model projected to braille dots.
 */

export type Vec3 = [number, number, number];
export type Triangle = [Vec3, Vec3, Vec3];

const BRAILLE_BASE = 0x2800;
// Braille dot bit for each (row 0-3, col 0-1) sub-cell position.
const BRAILLE_DOT_MAP = [
	[0x01, 0x08],
	[0x02, 0x10],
	[0x04, 0x20],
	[0x40, 0x80],
];

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** Parse an STL mesh (ASCII or binary) into a list of triangles. */
export function parseStl(data: Uint8Array): Triangle[] {
	// ASCII STL contains the literal "facet normal"; binary never does in its
	// (otherwise free-form) 80-byte header followed by packed floats.
	const head = new TextDecoder().decode(data.subarray(0, Math.min(512, data.length)));
	return head.includes("facet") ? parseAsciiStl(data) : parseBinaryStl(data);
}

function parseAsciiStl(data: Uint8Array): Triangle[] {
	const text = new TextDecoder().decode(data);
	const verts: Vec3[] = [];
	// Each coord is a float that may use scientific notation with a SIGNED
	// exponent (OpenVSP exports e.g. "1.234e-05") — the exponent sign must be
	// inside the token, not just a leading minus.
	const num = String.raw`[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?`;
	const re = new RegExp(`vertex\\s+(${num})\\s+(${num})\\s+(${num})`, "g");
	let m: RegExpExecArray | null = re.exec(text);
	while (m !== null) {
		verts.push([Number(m[1]), Number(m[2]), Number(m[3])]);
		m = re.exec(text);
	}
	const tris: Triangle[] = [];
	for (let i = 0; i + 2 < verts.length; i += 3) {
		tris.push([verts[i], verts[i + 1], verts[i + 2]]);
	}
	return tris;
}

function parseBinaryStl(data: Uint8Array): Triangle[] {
	if (data.length < 84) return [];
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const count = view.getUint32(80, true);
	const tris: Triangle[] = [];
	let off = 84;
	for (let i = 0; i < count && off + 50 <= data.length; i++) {
		off += 12; // skip the per-facet normal
		const v: Vec3[] = [];
		for (let k = 0; k < 3; k++) {
			v.push([
				view.getFloat32(off, true),
				view.getFloat32(off + 4, true),
				view.getFloat32(off + 8, true),
			]);
			off += 12;
		}
		off += 2; // attribute byte count
		tris.push([v[0], v[1], v[2]]);
	}
	return tris;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

export interface WireframeOptions {
	cols?: number; // terminal columns (each = 2 braille dots wide)
	rows?: number; // terminal rows (each = 4 braille dots tall)
	yaw?: number; // rotation about the vertical (Y) axis, radians
	pitch?: number; // rotation about the horizontal (X) axis, radians
}

/** Rotate a point about Y (yaw) then X (pitch). */
function rotate(p: Vec3, yaw: number, pitch: number): Vec3 {
	const [x, y, z] = p;
	const cy = Math.cos(yaw);
	const sy = Math.sin(yaw);
	const x1 = x * cy + z * sy;
	const z1 = -x * sy + z * cy;
	const cp = Math.cos(pitch);
	const sp = Math.sin(pitch);
	const y2 = y * cp - z1 * sp;
	return [x1, y2, 0];
}

/**
 * Render `triangles` as a braille wireframe string. Each triangle contributes its
 * three edges; the mesh is centred, rotated (default isometric-ish) and scaled to
 * fit a cols×rows braille canvas. Returns "" for an empty mesh.
 */
export function renderWireframe(
	triangles: Triangle[],
	opts: WireframeOptions = {},
): string {
	const cols = opts.cols ?? 60;
	const rows = opts.rows ?? 24;
	const edges = projectEdges(triangles, opts.yaw ?? 0.6, opts.pitch ?? 0.5);
	if (!edges.length) return "";

	const dotsW = cols * 2;
	const dotsH = rows * 4;
	const grid: boolean[][] = Array.from({ length: dotsH }, () =>
		new Array<boolean>(dotsW).fill(false));
	const m = 0.06;
	const gx = (nx: number) => Math.round((m + nx * (1 - 2 * m)) * (dotsW - 1));
	// Flip Y so +Y points up on screen.
	const gy = (ny: number) => Math.round((m + (1 - ny) * (1 - 2 * m)) * (dotsH - 1));
	for (const e of edges) drawLine(grid, gx(e.ax), gy(e.ay), gx(e.bx), gy(e.by));
	return dotsToBraille(grid, cols, rows);
}

/** One projected edge in normalised [0,1]² coordinates (origin bottom-left, y up). */
export interface ProjectedEdge {
	ax: number;
	ay: number;
	bx: number;
	by: number;
}

/**
 * Project a mesh to normalised [0,1]² edges — centred, rotated (yaw about Y then
 * pitch about X) and orthographically flattened — ready to rasterise at any
 * resolution (braille dots or kitty pixels). Three edges per triangle.
 */
export function projectEdges(
	triangles: Triangle[],
	yaw = 0.6,
	pitch = 0.5,
): ProjectedEdge[] {
	if (!triangles.length) return [];
	let cx = 0;
	let cy = 0;
	let cz = 0;
	let n = 0;
	for (const t of triangles)
		for (const v of t) {
			cx += v[0];
			cy += v[1];
			cz += v[2];
			n++;
		}
	cx /= n;
	cy /= n;
	cz /= n;

	const pr = (v: Vec3): [number, number] => {
		const r = rotate([v[0] - cx, v[1] - cy, v[2] - cz], yaw, pitch);
		return [r[0], r[1]];
	};
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	const tri2 = triangles.map((t) =>
		t.map((v) => {
			const [x, y] = pr(v);
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
			return [x, y] as [number, number];
		}),
	);
	const sx = maxX - minX || 1;
	const sy = maxY - minY || 1;
	// Normalise BOTH axes by a single (common) scale so the projection keeps its aspect
	// ratio — dividing x by sx and y by sy independently squashed a 3:1 span into a
	// near-square. Centre the shorter axis in the unit box.
	const s = Math.max(sx, sy);
	const ox = (1 - sx / s) / 2;
	const oy = (1 - sy / s) / 2;
	const nrm = (p: [number, number]): [number, number] => [
		ox + (p[0] - minX) / s,
		oy + (p[1] - minY) / s,
	];
	const edges: ProjectedEdge[] = [];
	for (const t of tri2) {
		const a = nrm(t[0]);
		const b = nrm(t[1]);
		const c = nrm(t[2]);
		edges.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1] });
		edges.push({ ax: b[0], ay: b[1], bx: c[0], by: c[1] });
		edges.push({ ax: c[0], ay: c[1], bx: a[0], by: a[1] });
	}
	return edges;
}

/** Integer Bresenham line into the boolean dot grid. */
function drawLine(grid: boolean[][], x0: number, y0: number, x1: number, y1: number): void {
	const h = grid.length;
	const w = grid[0]?.length ?? 0;
	let x = x0;
	let y = y0;
	const dx = Math.abs(x1 - x0);
	const dy = -Math.abs(y1 - y0);
	const sx = x0 < x1 ? 1 : -1;
	const sy = y0 < y1 ? 1 : -1;
	let err = dx + dy;
	// Bound the loop so a degenerate input can't spin forever.
	for (let guard = 0; guard < w + h + 4; guard++) {
		if (x >= 0 && x < w && y >= 0 && y < h) grid[y][x] = true;
		if (x === x1 && y === y1) break;
		const e2 = 2 * err;
		if (e2 >= dy) {
			err += dy;
			x += sx;
		}
		if (e2 <= dx) {
			err += dx;
			y += sy;
		}
	}
}

/** Pack a boolean dot grid into braille rows (2 dots wide × 4 tall per cell). */
function dotsToBraille(grid: boolean[][], cols: number, rows: number): string {
	const dotsH = grid.length;
	const dotsW = grid[0]?.length ?? 0;
	const lines: string[] = [];
	for (let row = 0; row < rows; row++) {
		let line = "";
		for (let col = 0; col < cols; col++) {
			let pattern = 0;
			for (let dy = 0; dy < 4; dy++)
				for (let dx = 0; dx < 2; dx++) {
					const gy = row * 4 + dy;
					const gx = col * 2 + dx;
					if (gy < dotsH && gx < dotsW && grid[gy][gx])
						pattern |= BRAILLE_DOT_MAP[dy][dx];
				}
			line += String.fromCharCode(BRAILLE_BASE + pattern);
		}
		lines.push(line);
	}
	return lines.join("\n");
}
