/**
 * GPU 3D renderer — renders triangle meshes to an offscreen WebGPU texture and
 * reads back RGBA pixels, for display in the terminal via the kitty graphics
 * protocol. WebGPU here is bun-webgpu (wgpu/Vulkan under the hood), initialised
 * via createGPUInstance (the navigator.gpu shim is unreliable).
 *
 * Two shading modes: solid Lambert (a single colour, for geometry like the
 * OpenVSP wireframe) and scalar-field colour-mapping (e.g. pressure on a CFD
 * surface — ParaView-style, in the terminal).
 */

// WebGPU usage flags (numeric — avoids depending on the globals being set up).
const TU = { COPY_SRC: 1, RENDER_ATTACHMENT: 16 };
const BU = { MAP_READ: 1, COPY_DST: 8, COPY_SRC: 4, UNIFORM: 64, VERTEX: 32 };
const MAP_READ = 1;

// bun-webgpu ships no types; the device is the standard WebGPU surface.
type GPU = any;

let devicePromise: Promise<GPU> | null = null;

async function getDevice(): Promise<GPU> {
	if (!devicePromise) {
		devicePromise = (async () => {
			// Dynamic import via Function so tsc doesn't resolve the optional,
			// unpublished `bun-webgpu` at typecheck (it isn't a declared dependency).
			const importer = new Function("m", "return import(m)") as (
				m: string,
			) => Promise<unknown>;
			const wgpu = (await importer("bun-webgpu")) as {
				createGPUInstance: () => GPU;
			};
			const instance = wgpu.createGPUInstance();
			const adapter = await instance.requestAdapter();
			if (!adapter) throw new Error("no WebGPU adapter");
			return await adapter.requestDevice();
		})();
	}
	return devicePromise;
}

/** Whether a GPU device can be created on this machine. */
export async function isGPUAvailable(): Promise<boolean> {
	try {
		await getDevice();
		return true;
	} catch {
		return false;
	}
}

export interface GpuMesh {
	/** flat positions, 3 floats/vertex, 3 vertices/triangle */
	positions: Float32Array;
	/** optional per-vertex scalar (e.g. pressure) → colour-mapped when present */
	scalars?: Float32Array;
}

export interface Bounds {
	cx: number;
	cy: number;
	cz: number;
	radius: number;
}

export interface GpuRenderOptions {
	width: number;
	height: number;
	/** rotation about the vertical axis (radians) */
	yaw: number;
	/** rotation about the horizontal axis (radians) */
	pitch: number;
	/** solid colour 0..1 when the mesh has no scalars */
	color?: [number, number, number];
	background?: [number, number, number];
	/**
	 * Override the auto-fit centre + radius. Pass the SAME bounds to several renders
	 * so they share one camera and align — e.g. a field + its glyph/streamline
	 * overlays, each rendered separately then composited by kitty z-index.
	 */
	fitBounds?: Bounds;
	/** Override the scalar colour range (e.g. [0,1] for pre-normalised scalars). */
	scalarRange?: [number, number];
	/** Clear to transparent (alpha 0) instead of the background — for overlays. */
	transparent?: boolean;
}

export interface GpuImage {
	data: Uint8Array;
	width: number;
	height: number;
}

/** Centre + bounding radius of a flat positions array (3 floats/vertex). */
export function computeBounds(positions: Float32Array): Bounds {
	let minX = Infinity;
	let minY = Infinity;
	let minZ = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	let maxZ = -Infinity;
	for (let i = 0; i < positions.length; i += 3) {
		minX = Math.min(minX, positions[i]);
		maxX = Math.max(maxX, positions[i]);
		minY = Math.min(minY, positions[i + 1]);
		maxY = Math.max(maxY, positions[i + 1]);
		minZ = Math.min(minZ, positions[i + 2]);
		maxZ = Math.max(maxZ, positions[i + 2]);
	}
	// Empty input, or a NaN on ANY axis → a unit box, not {cx:NaN,…}. A NaN centre
	// would poison every transformed vertex of any other layer (grid/lines) drawn
	// over the mesh. Guard every extent, not just minX — a vertex with a single NaN
	// component leaves the other axes finite (pass-10 #5).
	const finite =
		Number.isFinite(minX) && Number.isFinite(maxX) &&
		Number.isFinite(minY) && Number.isFinite(maxY) &&
		Number.isFinite(minZ) && Number.isFinite(maxZ);
	if (!finite) return { cx: 0, cy: 0, cz: 0, radius: 1 };
	return {
		cx: (minX + maxX) / 2,
		cy: (minY + maxY) / 2,
		cz: (minZ + maxZ) / 2,
		radius: Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-6) / 2,
	};
}

// --- column-major mat4 helpers (WGSL convention: out = m * v) ---
type Mat4 = Float32Array;
function identity(): Mat4 {
	const m = new Float32Array(16);
	m[0] = m[5] = m[10] = m[15] = 1;
	return m;
}
function multiply(a: Mat4, b: Mat4): Mat4 {
	const o = new Float32Array(16);
	for (let c = 0; c < 4; c++) {
		for (let r = 0; r < 4; r++) {
			let s = 0;
			for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
			o[c * 4 + r] = s;
		}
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

const WGSL = `
struct Uniforms { mvp: mat4x4f, model: mat4x4f, mode: vec4f };
@group(0) @binding(0) var<uniform> u: Uniforms;
struct VOut { @builtin(position) pos: vec4f, @location(0) normal: vec3f, @location(1) scalar: f32 };

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) scalar: f32) -> VOut {
  var o: VOut;
  o.pos = u.mvp * vec4f(position, 1.0);
  o.normal = (u.model * vec4f(normal, 0.0)).xyz;
  o.scalar = scalar;
  return o;
}

// viridis-ish colour map for scalar fields
fn colormap(t: f32) -> vec3f {
  let x = clamp(t, 0.0, 1.0);
  let c0 = vec3f(0.27, 0.00, 0.33);
  let c1 = vec3f(0.13, 0.57, 0.55);
  let c2 = vec3f(0.99, 0.91, 0.14);
  if (x < 0.5) { return mix(c0, c1, x * 2.0); }
  return mix(c1, c2, (x - 0.5) * 2.0);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let n = normalize(in.normal);
  let lightDir = normalize(vec3f(0.4, 0.7, 0.6));
  let diff = max(dot(n, lightDir), 0.0);
  let intensity = 0.35 + 0.65 * diff;          // ambient + diffuse
  var base: vec3f;
  if (u.mode.x > 0.5) { base = colormap(in.scalar); }
  else { base = u.mode.yzw; }
  return vec4f(base * intensity, 1.0);
}`;

/** Render a triangle mesh to an RGBA buffer on the GPU. */
export async function renderMeshGPU(mesh: GpuMesh, opts: GpuRenderOptions): Promise<GpuImage> {
	const device = await getDevice();
	const W = opts.width;
	const H = opts.height;
	const pos = mesh.positions;
	const vertexCount = pos.length / 3;

	// Bounds → centre + uniform scale so the model fits the view. Callers can pass
	// shared bounds so overlays line up with the field they sit on.
	const { cx, cy, cz, radius } = opts.fitBounds ?? computeBounds(pos);

	// Scalar range for colour mapping (overridable for pre-normalised scalars).
	let sMin = 0;
	let sMax = 1;
	if (opts.scalarRange) {
		[sMin, sMax] = opts.scalarRange;
	} else if (mesh.scalars && mesh.scalars.length) {
		sMin = Infinity;
		sMax = -Infinity;
		// Skip non-finite scalars (a diverged CFD field can carry NaN/Inf) — one NaN
		// otherwise poisons Math.min/max → a NaN colour range → broken colouring.
		for (const s of mesh.scalars) {
			if (!Number.isFinite(s)) continue;
			sMin = Math.min(sMin, s);
			sMax = Math.max(sMax, s);
		}
		if (!Number.isFinite(sMin) || !Number.isFinite(sMax)) {
			sMin = 0;
			sMax = 1;
		}
	}
	if (sMax - sMin < 1e-9) sMax = sMin + 1;

	// Interleaved vertex data: position(3) normal(3) scalar(1) = 7 floats.
	const stride = 7;
	const vdata = new Float32Array(vertexCount * stride);
	for (let t = 0; t < vertexCount; t += 3) {
		// flat normal per triangle
		const ax = pos[t * 3];
		const ay = pos[t * 3 + 1];
		const az = pos[t * 3 + 2];
		const bx = pos[(t + 1) * 3];
		const by = pos[(t + 1) * 3 + 1];
		const bz = pos[(t + 1) * 3 + 2];
		const cxp = pos[(t + 2) * 3];
		const cyp = pos[(t + 2) * 3 + 1];
		const czp = pos[(t + 2) * 3 + 2];
		const ux = bx - ax;
		const uy = by - ay;
		const uz = bz - az;
		const vx = cxp - ax;
		const vy = cyp - ay;
		const vz = czp - az;
		let nx = uy * vz - uz * vy;
		let ny = uz * vx - ux * vz;
		let nz = ux * vy - uy * vx;
		const nl = Math.hypot(nx, ny, nz) || 1;
		nx /= nl;
		ny /= nl;
		nz /= nl;
		for (let k = 0; k < 3; k++) {
			const vi = t + k;
			const o = vi * stride;
			vdata[o] = (pos[vi * 3] - cx) / radius;
			vdata[o + 1] = (pos[vi * 3 + 1] - cy) / radius;
			vdata[o + 2] = (pos[vi * 3 + 2] - cz) / radius;
			vdata[o + 3] = nx;
			vdata[o + 4] = ny;
			vdata[o + 5] = nz;
			vdata[o + 6] = mesh.scalars ? (mesh.scalars[vi] - sMin) / (sMax - sMin) : 0;
		}
	}

	// MVP.
	const aspect = W / H;
	const model = multiply(rotateX(opts.pitch), rotateY(opts.yaw));
	const view = translate(0, 0, -3.0);
	const proj = perspective(Math.PI / 4, aspect, 0.1, 100);
	const mvp = multiply(proj, multiply(view, model));

	const uni = new Float32Array(36); // mat4 + mat4 + vec4
	uni.set(mvp, 0);
	uni.set(model, 16);
	const col = opts.color ?? [0.0, 0.82, 1.0];
	uni.set(mesh.scalars ? [1, col[0], col[1], col[2]] : [0, col[0], col[1], col[2]], 32);

	const vbuf = device.createBuffer({ size: vdata.byteLength, usage: BU.VERTEX | BU.COPY_DST });
	device.queue.writeBuffer(vbuf, 0, vdata);
	const ubuf = device.createBuffer({ size: uni.byteLength, usage: BU.UNIFORM | BU.COPY_DST });
	device.queue.writeBuffer(ubuf, 0, uni);

	const shader = device.createShaderModule({ code: WGSL });
	const pipeline = device.createRenderPipeline({
		layout: "auto",
		vertex: {
			module: shader,
			entryPoint: "vs",
			buffers: [
				{
					arrayStride: stride * 4,
					attributes: [
						{ shaderLocation: 0, offset: 0, format: "float32x3" },
						{ shaderLocation: 1, offset: 12, format: "float32x3" },
						{ shaderLocation: 2, offset: 24, format: "float32" },
					],
				},
			],
		},
		fragment: { module: shader, entryPoint: "fs", targets: [{ format: "rgba8unorm" }] },
		primitive: { topology: "triangle-list", cullMode: "none" },
		depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
	});
	const bindGroup = device.createBindGroup({
		layout: pipeline.getBindGroupLayout(0),
		entries: [{ binding: 0, resource: { buffer: ubuf } }],
	});

	const colorTex = device.createTexture({
		size: [W, H],
		format: "rgba8unorm",
		usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC,
	});
	const depthTex = device.createTexture({
		size: [W, H],
		format: "depth24plus",
		usage: TU.RENDER_ATTACHMENT,
	});

	const bg = opts.background ?? [0.043, 0.055, 0.078];
	// Overlays clear to transparent so kitty composites them over the field below.
	const clearValue = opts.transparent
		? { r: 0, g: 0, b: 0, a: 0 }
		: { r: bg[0], g: bg[1], b: bg[2], a: 1 };
	const enc = device.createCommandEncoder();
	const pass = enc.beginRenderPass({
		colorAttachments: [
			{
				view: colorTex.createView(),
				clearValue,
				loadOp: "clear",
				storeOp: "store",
			},
		],
		depthStencilAttachment: {
			view: depthTex.createView(),
			depthClearValue: 1,
			depthLoadOp: "clear",
			depthStoreOp: "store",
		},
	});
	pass.setPipeline(pipeline);
	pass.setBindGroup(0, bindGroup);
	pass.setVertexBuffer(0, vbuf);
	pass.draw(vertexCount);
	pass.end();

	// copyTextureToBuffer needs bytesPerRow aligned to 256.
	const bpr = Math.ceil((W * 4) / 256) * 256;
	const readBuf = device.createBuffer({ size: bpr * H, usage: BU.MAP_READ | BU.COPY_DST });
	enc.copyTextureToBuffer({ texture: colorTex }, { buffer: readBuf, bytesPerRow: bpr }, [W, H]);
	device.queue.submit([enc.finish()]);

	await readBuf.mapAsync(MAP_READ);
	const padded = new Uint8Array(readBuf.getMappedRange().slice(0));
	readBuf.unmap();

	// Strip row padding → tight RGBA.
	const data = new Uint8Array(W * H * 4);
	for (let y = 0; y < H; y++) {
		data.set(padded.subarray(y * bpr, y * bpr + W * 4), y * W * 4);
	}
	return { data, width: W, height: H };
}
