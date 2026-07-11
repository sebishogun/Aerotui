/** CFD polar piecewise point distribution — pure logic. */
import { describe, expect, test } from "bun:test";
import {
	distributeAlphas,
	segmentAlphas,
	totalPoints,
	uniformSegment,
	type AlphaSegment,
} from "../../core/alpha-distribution";

describe("segmentAlphas", () => {
	test("equally spaces count points inclusive of both ends", () => {
		expect(segmentAlphas({ start: 0, end: 10, count: 3 })).toEqual([0, 5, 10]);
		expect(segmentAlphas({ start: -4, end: 4, count: 5 })).toEqual([-4, -2, 0, 2, 4]);
	});
	test("count=1 yields just the start; order-independent bounds", () => {
		expect(segmentAlphas({ start: 7, end: 12, count: 1 })).toEqual([7]);
		expect(segmentAlphas({ start: 10, end: 0, count: 3 })).toEqual([0, 5, 10]);
	});
});

describe("distributeAlphas", () => {
	test("concentrates points where asked: coarse linear + fine stall", () => {
		const segs: AlphaSegment[] = [
			{ start: -4, end: 8, count: 4 }, // coarse linear region
			{ start: 10, end: 16, count: 13 }, // fine stall bucket (0.5° spacing)
		];
		const a = distributeAlphas(segs);
		// linear part every 4°, stall part every 0.5°
		expect(a).toContain(-4);
		expect(a).toContain(16);
		const stall = a.filter((x) => x >= 10);
		expect(stall.length).toBe(13);
		expect(stall[1] - stall[0]).toBeCloseTo(0.5, 5);
	});
	test("de-dupes a shared boundary so no angle solves twice", () => {
		const a = distributeAlphas([
			{ start: 0, end: 8, count: 5 }, // 0,2,4,6,8
			{ start: 8, end: 16, count: 5 }, // 8,10,12,14,16 — 8 shared
		]);
		expect(a.filter((x) => x === 8).length).toBe(1);
		expect(a).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
	});
	test("totalPoints reflects the de-duped count", () => {
		expect(totalPoints([{ start: 0, end: 8, count: 5 }, { start: 8, end: 16, count: 5 }])).toBe(9);
	});
});

describe("uniformSegment", () => {
	test("the back-compat default: one segment over the range, ≥2 points", () => {
		expect(uniformSegment(-5, 15, 9)).toEqual({ start: -5, end: 15, count: 9 });
		expect(uniformSegment(-5, 15, 1).count).toBe(2);
		expect(distributeAlphas([uniformSegment(0, 10, 3)])).toEqual([0, 5, 10]);
	});
});
