import { describe, expect, it } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import { buildPointDistScene } from "../../visualization/point-dist-scene";

const coords = generateNACA4("2412").coordinates!;

describe("buildPointDistScene — chord", () => {
	const segs = [
		{ start: 0, end: 0.15, count: 16 },
		{ start: 0.15, end: 1, count: 8 },
	];

	it("draws the airfoil outline + a dot per station on both surfaces", () => {
		const scene = buildPointDistScene(coords, "chord", segs, 0);
		expect(scene.polylines.length).toBe(1); // just the outline
		expect(scene.polylines[0].x.length).toBe(coords.x.length);
		// 16 + 8 stations, each on upper AND lower surface
		expect(scene.dots.length).toBe((16 + 8) * 2);
	});

	it("highlights the selected interval's x/c band", () => {
		const scene = buildPointDistScene(coords, "chord", segs, 0);
		expect(scene.bands.length).toBe(1);
		expect(scene.bands[0].x0).toBeCloseTo(0, 6);
		expect(scene.bands[0].x1).toBeCloseTo(0.15, 6);
	});

	it("marks the selected interval's stations big; others small", () => {
		const scene = buildPointDistScene(coords, "chord", segs, 0);
		// first segment (selected) = 16 stations → first 32 dots are big
		expect(scene.dots.slice(0, 32).every((d) => d.big)).toBe(true);
		expect(scene.dots.slice(32).every((d) => !d.big)).toBe(true);
	});

	it("moves the highlight when a different interval is selected", () => {
		const scene = buildPointDistScene(coords, "chord", segs, 1);
		expect(scene.bands[0].x0).toBeCloseTo(0.15, 6);
		expect(scene.bands[0].x1).toBeCloseTo(1, 6);
	});
});

describe("buildPointDistScene — alpha", () => {
	const segs = [
		{ start: -4, end: 8, count: 4 },
		{ start: 10, end: 16, count: 7 },
	];

	it("draws reference + fan + start/end outlines, TE dots per sample, no band", () => {
		const scene = buildPointDistScene(coords, "alpha", segs, 1);
		// ref(0) + 7 fan lines + start outline + end outline
		expect(scene.polylines.length).toBe(1 + 7 + 2);
		expect(scene.dots.length).toBe(7); // one TE marker per sampled angle
		expect(scene.bands.length).toBe(0); // bands are chord-only
	});

	it("skips the dense fan above 24 samples (keeps the two outlines)", () => {
		const dense = [{ start: 0, end: 20, count: 40 }];
		const scene = buildPointDistScene(coords, "alpha", dense, 0);
		// ref + start + end only (no 40-line fan), but 40 TE dots
		expect(scene.polylines.length).toBe(1 + 2);
		expect(scene.dots.length).toBe(40);
	});
});
