/**
 * rgbaToPositionedSixel — transports a raw RGBA image (e.g. a GPU render) as a
 * positioned sixel graphic for non-kitty terminals. Verifies it emits a cursor
 * move, the sixel DCS introducer, and the string terminator.
 */
import { describe, expect, it } from "bun:test";
import { renderComparisonToBuffer } from "../../visualization/kitty-airfoil-renderer";
import {
	rgbaToPositionedGraphics,
	rgbaToPositionedSixel,
} from "../../visualization/sixel-airfoil-renderer";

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

describe("rgbaToPositionedGraphics (kitty/sixel dispatch)", () => {
	// The same opaque buffer must render on BOTH protocols so every in-terminal
	// view is identical on Windows/sixel terminals and kitty.
	const img = { data: new Uint8Array(8 * 8 * 4).fill(140), width: 8, height: 8 };

	it("emits a sixel DCS payload for protocol 'sixel'", () => {
		const s = rgbaToPositionedGraphics(img, "sixel", 3, 4);
		expect(s).toContain("\x1bP"); // sixel device control string
		expect(s).toContain("\x1b[3;4H"); // positioned at row;col
		expect(s).not.toContain("\x1b_G"); // NOT kitty
	});

	it("emits a kitty APC payload for protocol 'kitty'", () => {
		const s = rgbaToPositionedGraphics(img, "kitty", 3, 4, {
			cols: 2,
			rows: 2,
			imageId: 77,
		});
		expect(s).toContain("\x1b_G"); // kitty graphics APC introducer
		expect(s).not.toContain("\x1bP"); // NOT sixel
	});

	it("is byte-identical to the dedicated sixel path", () => {
		expect(rgbaToPositionedGraphics(img, "sixel", 1, 1, { maxColors: 16 })).toBe(
			rgbaToPositionedSixel(img, 1, 1, { maxColors: 16 }),
		);
	});
});

describe("renderComparisonToBuffer", () => {
	// Extracted so the compare/modify preview shares one buffer across kitty+sixel.
	const a = { x: [1, 0.5, 0, 0.5, 1], y: [0, 0.08, 0, -0.08, 0] };
	const b = { x: [1, 0.5, 0, 0.5, 1], y: [0, 0.12, 0, -0.12, 0] };

	it("draws both airfoils into an opaque RGBA buffer", () => {
		const buf = renderComparisonToBuffer(a, b, { width: 64, height: 48 });
		expect(buf.width).toBe(64);
		expect(buf.height).toBe(48);
		expect(buf.data.length).toBe(64 * 48 * 4);
		// Some pixels must differ from the background fill (the airfoil lines).
		const bg = buf.data[0];
		const drewSomething = buf.data.some((v, i) => i % 4 !== 3 && v !== bg);
		expect(drewSomething).toBe(true);
	});

	it("feeds the graphics dispatcher on both protocols", () => {
		const buf = renderComparisonToBuffer(a, b, { width: 32, height: 24 });
		expect(rgbaToPositionedGraphics(buf, "sixel", 1, 1)).toContain("\x1bP");
		expect(rgbaToPositionedGraphics(buf, "kitty", 1, 1)).toContain("\x1b_G");
	});
});
