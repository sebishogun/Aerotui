import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { inspectGmshMesh } from "../../../integrations/cfd/mesh/inspect";
import { readGmshPlanarMesh } from "../../../integrations/cfd/mesh/planar";
import type { CfdGeometrySnapshot } from "../../../integrations/cfd/types";
import { createCfdMeshScene, drawCfdMeshSegments, fitCfdMeshCamera, renderCfdMeshBraille, renderCfdMeshPixels, zoomCfdMeshCamera } from "../../../visualization/cfd-mesh";

// A unit square and a triangle of area 1.5 share one edge. This contains one
// actual diagonal (the triangle boundary), and no diagonal within the square.
function mixedMesh(scale = 1, shift = 0): string {
	const points = [[0, 0], [1, 0], [1, 1], [0, 1], [4, 0]];
	const nodes = [0, 1].flatMap(layer => points.map(([x, z], index) =>
		`${index + 1 + layer * 5} ${shift + x * scale} ${layer * 0.1 * scale} ${shift + z * scale}`));
	return `$MeshFormat
2.2 0 8
$EndMeshFormat
$PhysicalNames
5
2 1 "farfield"
2 2 "airfoil-wall"
2 3 "front"
2 4 "back"
3 5 "fluid"
$EndPhysicalNames
$Nodes
10
${nodes.join("\n")}
$EndNodes
$Elements
11
1 3 2 3 1 1 2 3 4
2 2 2 3 1 2 5 3
3 3 2 4 2 6 7 8 9
4 2 2 4 2 7 10 8
5 3 2 1 3 1 2 7 6
6 3 2 1 3 2 5 10 7
7 3 2 1 3 5 3 8 10
8 3 2 2 4 3 4 9 8
9 3 2 2 4 4 1 6 9
10 5 2 5 1 1 2 3 4 6 7 8 9
11 6 2 5 1 2 5 3 7 10 8
$EndElements
`;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

// A separate closed model outline verifies physical registration independently
// of the computational cell topology in the mixed prism/hex fixture.
const model: CfdGeometrySnapshot = { name: "square", id: "square", digest: "a".repeat(64),
	x: new Float64Array([0, 1, 1, 0, 0]), y: new Float64Array([0, 0, 1, 1, 0]) };
const meshScene = (scale = 1) => createCfdMeshScene(readGmshPlanarMesh(bytes(mixedMesh(scale))), model, scale);

describe("computational mesh drawing", () => {
	test("keeps real quad edges and overlays the selected model at its physical chord", () => {
		const scene = meshScene(2), edges: number[][] = [], outline: number[][] = [];
		const stats = drawCfdMeshSegments(scene, { x: 4, z: 1, width: 10 }, 200, 100, {}, (line, style) => {
			(style.rank === 100 ? outline : edges).push([...line]);
		});
		expect(stats.drawnEdges).toBe(6); expect(edges).toHaveLength(6); expect(outline).toHaveLength(4);
		expect(edges.filter(([x0, y0, x1, y1]) => x0 !== x1 && y0 !== y1)).toHaveLength(1);
		// Two metres is forty pixels in both directions, and the model shares
		// the actual wall coordinates (no normalization to fit the viewport).
		expect(outline[0]).toEqual([20, 70, 60, 70]);
		expect(outline[1]).toEqual([60, 70, 60, 30]);
		expect(edges).toContainEqual(outline[2]);
	});
	test("fits tall and wide viewports and jumps to real grading and edge regions", () => {
		const scene = meshScene(2);
		const wide = fitCfdMeshCamera(scene, "model", 0.25), tall = fitCfdMeshCamera(scene, "model", 2);
		expect(wide.width).toBeCloseTo(9.2); expect(tall.width).toBeCloseTo(2.3);
		expect(fitCfdMeshCamera(scene, "leading").x).toBe(0);
		expect(fitCfdMeshCamera(scene, "trailing").x).toBe(2);
		expect(scene.greatestGradingCell).toBe(0);
		expect(fitCfdMeshCamera(scene, "grading").x).toBe(1);
		expect(zoomCfdMeshCamera(scene, wide, 1e-100).width).toBe(2e-9);
		expect(zoomCfdMeshCamera(scene, wide, 1e100).width).toBe(32);
	});
	test("clips extreme zoom and pan to finite viewport coordinates", () => {
		const scene = meshScene(); let count = 0;
		drawCfdMeshSegments(scene, { x: 0, z: 0, width: 1e-9 }, 100, 80, {}, line => {
			count++; for (let i = 0; i < 4; i++) { expect(Number.isFinite(line[i])).toBe(true); expect(line[i]).toBeGreaterThanOrEqual(0); expect(line[i]).toBeLessThanOrEqual(i % 2 ? 79 : 99); }
		});
		expect(count).toBeGreaterThan(0);
		expect(drawCfdMeshSegments(scene, { x: 1000, z: 1000, width: 1 }, 100, 80, {}, () => { throw new Error("Offscreen edge"); }).drawnEdges).toBe(0);
	});
	test("subpixel culling preserves boundary and selected-cell edges", () => {
		const scene = meshScene(), camera = { x: 0.5, z: 0.5, width: 1000 };
		const ordinary = drawCfdMeshSegments(scene, camera, 100, 80, {}, () => {});
		expect(ordinary).toEqual({ drawnEdges: 5, hiddenSubpixelEdges: 1 });
		expect(drawCfdMeshSegments(scene, camera, 100, 80, { selectedCell: 0 }, () => {}).drawnEdges).toBe(6);
	});
	test("pixels and braille use the same projection and expose relative grading", () => {
		// Hide the separately-tested white outline so it cannot cover the only
		// interior edge in this tiny fixture's colour assertion.
		const scene = { ...meshScene(), model: new Float64Array() }, camera = fitCfdMeshCamera(scene, "domain", 1);
		const pixels = renderCfdMeshPixels(scene, camera, 80, 80, { grading: true });
		const text = renderCfdMeshBraille(scene, camera, 40, 20, { grading: true });
		expect(pixels.stats).toEqual(text.stats); expect(pixels.stats.drawnEdges).toBe(6);
		expect(text.lines).toHaveLength(20); expect(text.lines.every(line => line.map(run => run.text).join("").length === 40)).toBe(true);
		expect(text.lines.flat().some(run => run.color === "#ed4648")).toBe(true);
		expect(pixels.buffer.data.some((value, i) => i % 4 === 0 && value > 100)).toBe(true);
	});
	test("rejects invalid dimensions and non-finite model coordinates before drawing", () => {
		const scene = meshScene(), camera = fitCfdMeshCamera(scene, "model");
		for (const [width, height] of [[0, 10], [100.5, 2], [Infinity, 1], [5000, 5000]]) expect(() => renderCfdMeshPixels(scene, camera, width, height)).toThrow();
		expect(() => renderCfdMeshBraille(scene, camera, 1025, 24)).toThrow();
		expect(() => createCfdMeshScene(scene.mesh, { ...model, y: new Float64Array([0, NaN, 1, 1, 0]) }, 1)).toThrow("finite");
	});
});

describe("computational mesh preview data", () => {
	test("preserves actual mixed-cell edges, coordinates, centres and neighbouring volumes", () => {
		const mesh = readGmshPlanarMesh(bytes(mixedMesh()));
		expect(mesh.inspection.cellCount).toBe(2);
		expect(mesh.cellOffsets).toEqual(new Uint32Array([0, 4, 7]));
		expect(mesh.positions.length).toBe(10);
		expect(mesh.edges.length / 2).toBe(6);
		expect(Array.from(mesh.edgeMarkers).sort()).toEqual([0, 1, 1, 1, 2, 2]);
		expect(mesh.cellCentres[0]).toBeCloseTo(0.5, 12);
		expect(mesh.cellCentres[1]).toBeCloseTo(0.5, 12);
		expect(mesh.cellCentres[2]).toBeCloseTo(2, 12);
		expect(mesh.cellCentres[3]).toBeCloseTo(1 / 3, 12);
		expect(mesh.cellVolumes[0]).toBeCloseTo(0.1, 12);
		expect(mesh.cellVolumes[1]).toBeCloseTo(0.15, 12);
		expect(mesh.maximumAdjacentVolumeRatio).toBeCloseTo(1.5, 12);
		for (const ratio of mesh.adjacentVolumeRatios) expect(ratio).toBeCloseTo(1.5, 12);
		const segments = Array.from({ length: 6 }, (_, i) => {
			const a = mesh.edges[i * 2] * 2, b = mesh.edges[i * 2 + 1] * 2;
			return [[mesh.positions[a], mesh.positions[a + 1]], [mesh.positions[b], mesh.positions[b + 1]]];
		});
		expect(segments.filter(([a, b]) => a[0] !== b[0] && a[1] !== b[1])).toEqual([[[4, 0], [1, 1]]]);
		expect(mesh.qualityFailure).toBeNull();
	});

	test("uses physical coordinates and retains small cell geometry after translation", () => {
		const mesh = readGmshPlanarMesh(bytes(mixedMesh(2, 1e6)));
		expect(mesh.positions[0]).toBe(1e6);
		expect(mesh.cellCentres[0]).toBeCloseTo(1e6 + 1, 8);
		expect(mesh.cellVolumes[0]).toBeCloseTo(0.8, 10);
		expect(mesh.maximumAdjacentVolumeRatio).toBeCloseTo(1.5, 10);
	});

	test("retains failed quality evidence for inspection without weakening solver mesh acceptance", () => {
		const input = bytes(`${mixedMesh()}$AeroTUIQuality\n1\nmaximumNonOrthogonality 90\n$EndAeroTUIQuality\n`);
		expect(() => inspectGmshMesh(input)).toThrow("non-orthogonality 90 exceeds 70");
		const mesh = readGmshPlanarMesh(input);
		expect(mesh.qualityFailure).toContain("non-orthogonality 90 exceeds 70");
		expect(mesh.inspection.maximumNonOrthogonality).toBe(90);
		expect(mesh.edges.length / 2).toBe(6);
	});

	test("reads the existing prism fixture and owns independent data", async () => {
		const input = await readFile(new URL("../../fixtures/cfd/gmsh/valid.msh", import.meta.url));
		const a = readGmshPlanarMesh(input), b = readGmshPlanarMesh(input);
		expect(a.inspection).toEqual(inspectGmshMesh(input));
		expect(a.edges.length / 2).toBe(3);
		expect(a.maximumAdjacentVolumeRatio).toBe(1);
		a.positions.fill(999);
		expect(b.positions[0]).toBe(0);
	});

	test("rejects node/cell counts before exceeding the viewer budgets", () => {
		expect(() => readGmshPlanarMesh(bytes(mixedMesh().replace("$Nodes\n10", "$Nodes\n100000000"))))
			.toThrow("node count 100000000 exceeds 2000000");
		expect(() => readGmshPlanarMesh(bytes(mixedMesh()), { maximumCells: 1 })).toThrow("cell count exceeds 1");
		expect(() => readGmshPlanarMesh(bytes(mixedMesh()), { maximumNodes: 9 })).toThrow("node count 10 exceeds 9");
		expect(() => readGmshPlanarMesh(bytes(mixedMesh()), { maximumBytes: 10 })).toThrow("outside the allowed range");
		expect(() => readGmshPlanarMesh(bytes(mixedMesh()), { maximumCells: Infinity })).toThrow("maximumCells");
	});

	test("rejects unreadable topology instead of drawing a plausible mesh", () => {
		const cases = [
			[mixedMesh().replace("5 3 2 1 3 1 2 7 6", "5 3 2 1 3 999 2 7 6"), "invalid boundary node"],
			[mixedMesh().replace("9 3 2 2 4 4 1 6 9", "9 3 2 2 4 3 4 9 8"), "duplicate side boundary"],
			[mixedMesh().replace("6 0 0.1 0", "6 0.2 0.1 0"), "not a straight"],
			[mixedMesh().replace("5 3 2 1 3 1 2 7 6", "5 3 2 1 3 1 2 8 9"), "side boundary is not a straight extrusion"],
			[mixedMesh().replace("1 3 2 3 1 1 2 3 4", "1 3 2 3 1 1 2 3 9"), "front/back face crosses the span"],
			[mixedMesh().replace("10 5 2 5 1 1 2 3 4 6 7 8 9", "10 4 2 5 1 1 2 3 6"), "only linear prism"],
			[mixedMesh().replace("$Elements\n11", "$Elements\n12")
				.replace("$EndElements", "12 6 2 5 1 2 5 3 7 10 8\n$EndElements"), "more than two cells"],
		];
		for (const [input, message] of cases) expect(() => readGmshPlanarMesh(bytes(input))).toThrow(message);
	});

	test("rejects overflowing centroid arithmetic even when cell volume remains finite", () => {
		const input = mixedMesh().replace(/(\$Nodes\n10\n)([\s\S]*?)(\$EndNodes)/, (_, start, nodes: string, end) =>
			start + nodes.trim().split("\n").map(line => {
				const [id, x, y, z] = line.split(" ").map(Number);
				return `${id} ${x * 1e110} ${y} ${z * 1e110}`;
			}).join("\n") + "\n" + end);
		expect(() => readGmshPlanarMesh(bytes(input))).toThrow("non-finite cell centre");
	});
});
