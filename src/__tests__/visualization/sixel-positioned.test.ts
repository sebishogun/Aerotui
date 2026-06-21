/**
 * rgbaToPositionedSixel — transports a raw RGBA image (e.g. a GPU render) as a
 * positioned sixel graphic for non-kitty terminals. Verifies it emits a cursor
 * move, the sixel DCS introducer, and the string terminator.
 */
import { describe, expect, it } from "bun:test";
import { rgbaToPositionedSixel } from "../../visualization/sixel-airfoil-renderer";

describe("rgbaToPositionedSixel", () => {
	const img = { data: new Uint8Array(8 * 8 * 4).fill(120), width: 8, height: 8 };

	it("wraps the sixel in cursor positioning", () => {
		const s = rgbaToPositionedSixel(img, 5, 10, { maxColors: 16 });
		expect(s).toContain("\x1b[5;10H"); // move to row;col
		expect(s).toContain("\x1b[s"); // save cursor
		expect(s).toContain("\x1b[u"); // restore cursor
	});

	it("emits a valid sixel payload (DCS … ST)", () => {
		const s = rgbaToPositionedSixel(img, 1, 1);
		expect(s).toContain("\x1bP"); // device control string introducer
		expect(s).toContain("\x1b\\"); // string terminator
		expect(s.length).toBeGreaterThan(8);
	});

	it("accepts a Uint8ClampedArray buffer", () => {
		const clamped = {
			data: new Uint8ClampedArray(4 * 4 * 4).fill(200),
			width: 4,
			height: 4,
		};
		expect(() => rgbaToPositionedSixel(clamped, 2, 2)).not.toThrow();
	});
});
