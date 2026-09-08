/** Actual planar CFD edges, with one physical projection for pixels and braille. */
import type { CfdPlanarMesh } from "../integrations/cfd/mesh/planar";
import type { CfdGeometrySnapshot } from "../integrations/cfd/types";
import { PixelBuffer, drawLineAA } from "./kitty-airfoil-renderer";

export interface MeshBounds { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }
export interface CfdMeshCamera { readonly x: number; readonly z: number; readonly width: number }
export interface CfdMeshScene {
	readonly mesh: CfdPlanarMesh;
	readonly model: Float64Array;
	readonly chord: number;
	readonly modelBounds: MeshBounds;
	readonly domainBounds: MeshBounds;
	readonly greatestGradingCell: number;
}
export type CfdMeshRegion = "model" | "domain" | "leading" | "trailing" | "grading";
export interface CfdMeshDrawOptions { readonly grading?: boolean; readonly selectedCell?: number }
export interface CfdMeshDrawStats { readonly drawnEdges: number; readonly hiddenSubpixelEdges: number }
interface Stroke { readonly rgb: readonly [number, number, number]; readonly hex: string; readonly rank: number; readonly width: number }
type Segment = readonly [number, number, number, number];

function stroke(rgb: readonly [number, number, number], rank: number, width = 1): Stroke {
	return { rgb, rank, width, hex: `#${rgb.map(value => value.toString(16).padStart(2, "0")).join("")}` };
}
const interior = stroke([58, 111, 145], 1), farfield = stroke([126, 139, 164], 50);
const wall = stroke([35, 215, 223], 60), model = stroke([239, 243, 250], 100, 1.5);
const selected = stroke([255, 192, 55], 110, 2);
// Relative logarithmic scale, not a pass/fail threshold.
const grading = Array.from({ length: 32 }, (_, i) => {
	const anchors = [[53, 92, 168], [47, 182, 155], [225, 223, 91], [237, 117, 56], [237, 70, 72]];
	const position = i * 4 / 31, start = Math.min(3, Math.floor(position)), t = position - start;
	const rgb = anchors[start].map((value, channel) => Math.round(value + (anchors[start + 1][channel] - value) * t)) as [number, number, number];
	return stroke(rgb, i + 1);
});
export const CFD_MESH_GRADING_COLORS: readonly string[] = Object.freeze(grading.map(style => style.hex));

function bounds(points: Float64Array): MeshBounds {
	if (points.length < 2 || points.length % 2) throw new TypeError("Mesh view needs x-z point pairs");
	let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
	for (let i = 0; i < points.length; i += 2) {
		const x = points[i], z = points[i + 1];
		if (!Number.isFinite(x) || !Number.isFinite(z)) throw new TypeError("Mesh view coordinates must be finite");
		minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
	}
	return { minX, maxX, minZ, maxZ };
}

export function createCfdMeshScene(mesh: CfdPlanarMesh, geometry: CfdGeometrySnapshot, chord: number): CfdMeshScene {
	if (!Number.isFinite(chord) || chord <= 0) throw new TypeError("Mesh view chord must be positive and finite");
	const x = geometry.x, y = geometry.y;
	if (x.length !== y.length || x.length < 4) throw new TypeError("Mesh view needs the selected closed profile");
	const model = new Float64Array(x.length * 2);
	for (let i = 0; i < x.length; i++) { model[i * 2] = x[i] * chord; model[i * 2 + 1] = y[i] * chord; }
	let cell = 0;
	for (let i = 1; i < mesh.cellVolumes.length; i++) {
		if (mesh.adjacentVolumeRatios[i] > mesh.adjacentVolumeRatios[cell]
			|| (mesh.adjacentVolumeRatios[i] === mesh.adjacentVolumeRatios[cell] && mesh.cellVolumes[i] < mesh.cellVolumes[cell])) cell = i;
	}
	return { mesh, model, chord, modelBounds: bounds(model), domainBounds: bounds(mesh.positions), greatestGradingCell: cell };
}

export function fitCfdMeshCamera(scene: CfdMeshScene, region: CfdMeshRegion, aspect = 1): CfdMeshCamera {
	if (!Number.isFinite(aspect) || aspect <= 0) throw new TypeError("Mesh viewport aspect must be positive");
	let box = region === "domain" ? scene.domainBounds : scene.modelBounds;
	if (region === "leading" || region === "trailing") {
		const x = region === "leading" ? box.minX : box.maxX;
		let z = 0, count = 0;
		for (let i = 0; i < scene.model.length - 2; i += 2) if (Math.abs(scene.model[i] - x) <= scene.chord * 1e-10) {
			z += scene.model[i + 1]; count++;
		}
		return { x, z: count ? z / count : 0, width: scene.chord * 0.08 };
	}
	if (region === "grading") {
		const cell = scene.greatestGradingCell, mesh = scene.mesh;
		const points = new Float64Array((mesh.cellOffsets[cell + 1] - mesh.cellOffsets[cell]) * 2);
		for (let i = mesh.cellOffsets[cell], j = 0; i < mesh.cellOffsets[cell + 1]; i++, j += 2) {
			const vertex = mesh.cellVertices[i] * 2; points[j] = mesh.positions[vertex]; points[j + 1] = mesh.positions[vertex + 1];
		}
		box = bounds(points);
	}
	return { x: box.minX + (box.maxX - box.minX) / 2, z: box.minZ + (box.maxZ - box.minZ) / 2,
		width: Math.max(scene.chord * 1e-8, box.maxX - box.minX, (box.maxZ - box.minZ) / aspect) * (region === "grading" ? 6 : 1.15) };
}

export function zoomCfdMeshCamera(scene: CfdMeshScene, camera: CfdMeshCamera, factor: number): CfdMeshCamera {
	if (!Number.isFinite(factor) || factor <= 0) throw new TypeError("Mesh zoom factor must be positive");
	const maximum = Math.max(scene.domainBounds.maxX - scene.domainBounds.minX, scene.domainBounds.maxZ - scene.domainBounds.minZ) * 4;
	return { ...camera, width: Math.max(scene.chord * 1e-9, Math.min(maximum, camera.width * factor)) };
}

function clip(x0: number, y0: number, x1: number, y1: number, width: number, height: number): Segment | null {
	if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
	const code = (x: number, y: number): number => (x < 0 ? 1 : x > width - 1 ? 2 : 0) | (y < 0 ? 4 : y > height - 1 ? 8 : 0);
	let a = code(x0, y0), b = code(x1, y1);
	for (let attempt = 0; attempt < 8; attempt++) {
		if (!(a | b)) return [x0, y0, x1, y1];
		if (a & b) return null;
		const outside = a || b;
		let x: number, y: number;
		if (outside & 8) { y = height - 1; x = x0 + (x1 - x0) * (y - y0) / (y1 - y0); }
		else if (outside & 4) { y = 0; x = x0 + (x1 - x0) * -y0 / (y1 - y0); }
		else if (outside & 2) { x = width - 1; y = y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
		else { x = 0; y = y0 + (y1 - y0) * -x0 / (x1 - x0); }
		if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
		if (outside === a) { x0 = x; y0 = y; a = code(x, y); } else { x1 = x; y1 = y; b = code(x, y); }
	}
	return null;
}

/** Shared projection/visibility walk: no triangle diagonals are ever introduced. */
export function drawCfdMeshSegments(scene: CfdMeshScene, camera: CfdMeshCamera, width: number, height: number,
	options: CfdMeshDrawOptions, draw: (line: Segment, style: Stroke) => void): CfdMeshDrawStats {
	if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value <= 8192)
		|| ![camera.x, camera.z, camera.width].every(Number.isFinite) || camera.width <= 0) throw new TypeError("Invalid mesh viewport");
	const scale = width / camera.width, mesh = scene.mesh;
	let drawnEdges = 0, hiddenSubpixelEdges = 0;
	const project = (points: Float64Array, a: number, b: number): Segment | null => clip(
		(points[a] - camera.x) * scale + width / 2, height / 2 - (points[a + 1] - camera.z) * scale,
		(points[b] - camera.x) * scale + width / 2, height / 2 - (points[b + 1] - camera.z) * scale, width, height);
	const maximumLog = Math.log(scene.mesh.maximumAdjacentVolumeRatio) || 1;
	for (let edge = 0; edge < mesh.edgeOwners.length; edge++) {
		const line = project(mesh.positions, mesh.edges[edge * 2] * 2, mesh.edges[edge * 2 + 1] * 2);
		if (!line) continue;
		const marker = mesh.edgeMarkers[edge], owner = mesh.edgeOwners[edge], neighbour = mesh.edgeNeighbours[edge];
		const selectedEdge = options.selectedCell === owner || options.selectedCell === neighbour;
		if (!marker && !selectedEdge && Math.max(Math.abs(line[2] - line[0]), Math.abs(line[3] - line[1])) < 0.7) {
			hiddenSubpixelEdges++; continue;
		}
		let style = marker === 2 ? wall : marker === 1 ? farfield : interior;
		if (!marker && options.grading) {
			const ratio = Math.max(mesh.adjacentVolumeRatios[owner], neighbour >= 0 ? mesh.adjacentVolumeRatios[neighbour] : 1);
			style = grading[Math.max(0, Math.min(31, Math.round(Math.log(ratio) / maximumLog * 31)))];
		}
		draw(line, style); drawnEdges++;
	}
	for (let i = 2; i < scene.model.length; i += 2) {
		const line = project(scene.model, i - 2, i); if (line) draw(line, model);
	}
	const cell = options.selectedCell;
	if (cell !== undefined && cell >= 0 && cell < mesh.cellVolumes.length) {
		const start = mesh.cellOffsets[cell], end = mesh.cellOffsets[cell + 1];
		for (let i = start; i < end; i++) {
			const line = project(mesh.positions, mesh.cellVertices[i] * 2, mesh.cellVertices[i + 1 === end ? start : i + 1] * 2);
			if (line) draw(line, selected);
		}
	}
	return { drawnEdges, hiddenSubpixelEdges };
}

export function renderCfdMeshPixels(scene: CfdMeshScene, camera: CfdMeshCamera, width: number, height: number, options: CfdMeshDrawOptions = {}) {
	if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value <= 8192)
		|| width * height > 16 * 1024 ** 2) throw new TypeError("Mesh image exceeds the pixel budget");
	const buffer = new PixelBuffer(width, height); buffer.fill(10, 10, 26);
	const stats = drawCfdMeshSegments(scene, camera, width, height, options, (line, style) => {
		drawLineAA(buffer, ...line, ...style.rgb, style.width);
	});
	return { buffer, stats };
}

export interface MeshTextRun { readonly text: string; readonly color: string }
export function renderCfdMeshBraille(scene: CfdMeshScene, camera: CfdMeshCamera, cols: number, rows: number, options: CfdMeshDrawOptions = {}) {
	if (![cols, rows].every(value => Number.isSafeInteger(value) && value > 0 && value <= 1024)) throw new TypeError("Invalid mesh text dimensions");
	const bits = new Uint8Array(cols * rows), styles: (Stroke | undefined)[] = new Array(cols * rows);
	const masks = [[1, 8], [2, 16], [4, 32], [64, 128]];
	const stats = drawCfdMeshSegments(scene, camera, cols * 2, rows * 4, options, (line, style) => {
		let x = Math.round(line[0]), y = Math.round(line[1]);
		const x1 = Math.round(line[2]), y1 = Math.round(line[3]);
		const dx = Math.abs(x1 - x), dy = -Math.abs(y1 - y), sx = x < x1 ? 1 : -1, sy = y < y1 ? 1 : -1;
		let error = dx + dy;
		for (let guard = 0; guard < cols * 2 + rows * 4 + 4; guard++) {
			if (x >= 0 && x < cols * 2 && y >= 0 && y < rows * 4) {
				const cell = Math.floor(y / 4) * cols + Math.floor(x / 2);
				bits[cell] |= masks[y % 4][x % 2];
				if (!styles[cell] || style.rank >= styles[cell]!.rank) styles[cell] = style;
			}
			if (x === x1 && y === y1) break;
			const twice = 2 * error;
			if (twice >= dy) { error += dy; x += sx; }
			if (twice <= dx) { error += dx; y += sy; }
		}
	});
	const lines: MeshTextRun[][] = [];
	for (let row = 0; row < rows; row++) {
		const runs: { text: string; color: string }[] = [];
		for (let col = 0; col < cols; col++) {
			const index = row * cols + col, color = styles[index]?.hex ?? interior.hex, text = String.fromCharCode(0x2800 + bits[index]);
			if (runs.at(-1)?.color === color) runs[runs.length - 1].text += text; else runs.push({ text, color });
		}
		lines.push(runs);
	}
	return { lines, stats };
}
