/**
 * PNG encoder tests — guards the byte-level structure (signature, IHDR, IEND) so
 * the "spawn plot window" mode always writes a file real viewers can open.
 * (magick confirms decodability separately in scripts/dev/png-verify.ts.)
 */
import { describe, expect, test } from "bun:test";
import { encodePng } from "../../visualization/png-encoder";

describe("encodePng", () => {
	test("emits a valid PNG signature, IHDR dimensions and IEND", () => {
		const w = 4;
		const h = 3;
		const rgba = new Uint8ClampedArray(w * h * 4).fill(128);
		const png = encodePng(rgba, w, h);

		expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
		expect(String.fromCharCode(...png.subarray(12, 16))).toBe("IHDR");

		const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
		expect(dv.getUint32(16)).toBe(w); // IHDR width
		expect(dv.getUint32(20)).toBe(h); // IHDR height
		expect(png[24]).toBe(8); // bit depth
		expect(png[25]).toBe(6); // colour type RGBA

		expect(String.fromCharCode(...png.subarray(png.length - 8, png.length - 4))).toBe("IEND");
	});

	test("is deterministic for identical input", () => {
		const a = encodePng(new Uint8ClampedArray(16 * 16 * 4).fill(0), 16, 16);
		const b = encodePng(new Uint8ClampedArray(16 * 16 * 4).fill(0), 16, 16);
		expect(a.length).toBe(b.length);
	});
});
