import { describe, expect, it } from "bun:test";
import type { Triangle } from "../../visualization/stl-wireframe";
import {
	buildStructurePreview,
	orientSpanHorizontal,
	trianglesToPositions,
} from "../../visualization/fea-preview";

describe("orientSpanHorizontal", () => {
	it("permutes (x,y,z) → (y,z,x) so span (Y) becomes horizontal", () => {
		const out = orientSpanHorizontal(new Float32Array([1, 2, 3, 4, 5, 6]));
		expect(Array.from(out)).toEqual([2, 3, 1, 5, 6, 4]);
	});
});

describe("trianglesToPositions", () => {
	it("flattens 9 floats per triangle in order", () => {
		const tris: Triangle[] = [
			[
				[0, 0, 0],
				[1, 0, 0],
				[0, 1, 0],
			],
		];
		expect(Array.from(trianglesToPositions(tris))).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	});
});

describe("buildStructurePreview", () => {
	// A unit wing box: chord x∈[0,2], span y∈[0,10], thickness z∈[0,0.3].
	const wing: Triangle[] = [
		[
			[0, 0, 0],
			[2, 0, 0],
			[2, 10, 0.3],
		],
		[
			[0, 0, 0],
			[2, 10, 0.3],
			[0, 10, 0.3],
		],
	];

	it("emits the wing surface (remapped) and nothing else when only the skin exists", () => {
		const pv = buildStructurePreview(wing, [{ type: "slice", isSkin: true }]);
		expect(pv.wing.length).toBe(wing.length * 9);
		expect(pv.ribs.length).toBe(0);
		expect(pv.spars.length).toBe(0);
	});

	it("adds a quad (2 tris = 18 floats) per rib and per spar", () => {
		const pv = buildStructurePreview(wing, [
			{ type: "slice", isSkin: true },
			{ type: "rib", relLocation: 0.2 },
			{ type: "rib", relLocation: 0.5 },
			{ type: "spar", relLocation: 0.3 },
		]);
		expect(pv.ribs.length).toBe(2 * 18); // two ribs
		expect(pv.spars.length).toBe(1 * 18); // one spar
	});

	it("places a rib at its span fraction (after remap, span is on X)", () => {
		const pv = buildStructurePreview(wing, [{ type: "rib", relLocation: 0.5 }]);
		// span y ranges 0..10 → 0.5 ⇒ y=5; remap puts span (Y) on X. Every rib vertex
		// therefore has X === 5.
		for (let i = 0; i < pv.ribs.length; i += 3) {
			expect(pv.ribs[i]).toBeCloseTo(5, 6);
		}
	});

	it("ignores parts without a location", () => {
		const pv = buildStructurePreview(wing, [{ type: "rib", relLocation: null }]);
		expect(pv.ribs.length).toBe(0);
	});
});
