/**
 * GPU 3D render preview (no TUI, no OpenFOAM): render the demo wing solid-shaded
 * and scalar-field-coloured on the GPU (WebGPU/Vulkan), dump PNGs. Proves the
 * terminal-3D pipeline used by the OpenVSP wireframe + the CFD field view.
 * Run:  bun run scripts/dev/gpu-preview.ts
 * View: kitten icat scripts/e2e/out/gpu-field.png
 */
import { type GpuMesh, isGPUAvailable, renderMeshGPU } from "../../src/visualization/gpu-renderer";
import { encodePng } from "../../src/visualization/png-encoder";

if (!(await isGPUAvailable())) {
	console.error("No GPU device — WebGPU unavailable on this machine.");
	process.exit(1);
}

// Demo swept/tapered wing (same geometry as the OpenVSP wireframe).
const t = 0.12;
const v = [
	[0, 0, 0], [1, 0, 0], [1, 0, t], [0, 0, t],
	[0.8, 3, 0], [1.3, 3, 0], [1.3, 3, t], [0.8, 3, t],
];
const faces = [
	[0, 1, 2], [0, 2, 3], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
	[2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 3, 7], [0, 7, 4],
];
const positions = new Float32Array(faces.length * 9);
const scalars = new Float32Array(faces.length * 3); // fake field = chordwise x
let o = 0;
let si = 0;
for (const f of faces) {
	for (const idx of f) {
		positions[o++] = v[idx][0];
		positions[o++] = v[idx][1];
		positions[o++] = v[idx][2];
		scalars[si++] = v[idx][0];
	}
}

async function dump(name: string, mesh: GpuMesh) {
	const img = await renderMeshGPU(mesh, { width: 600, height: 400, yaw: 0.85, pitch: 0.4 });
	await Bun.write(`scripts/e2e/out/${name}.png`, encodePng(img.data, img.width, img.height));
	console.log(`wrote scripts/e2e/out/${name}.png  (${img.width}x${img.height})`);
}

await dump("gpu-solid", { positions });
await dump("gpu-field", { positions, scalars });
console.log("view: kitten icat scripts/e2e/out/gpu-field.png");
