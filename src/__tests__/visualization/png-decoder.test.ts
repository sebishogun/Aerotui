/**
 * PNG decoder tests — round-trip against the encoder + a real magick-encoded file.
 */

import { describe, test, expect } from "bun:test";
import { decodePNG } from "../../visualization/png-decoder";
import { encodePng } from "../../visualization/png-encoder";

function makeRGBA(w: number, h: number): Uint8ClampedArray {
	const d = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const o = (y * w + x) * 4;
			d[o] = (x * 7) & 0xff;
			d[o + 1] = (y * 11) & 0xff;
			d[o + 2] = (x + y) & 0xff;
			d[o + 3] = 255;
		}
	}
	return d;
}

describe("decodePNG", () => {
	test("round-trips encodePng → decodePNG losslessly (RGBA, filter 0)", () => {
		const w = 23;
		const h = 17;
		const rgba = makeRGBA(w, h);
		const png = encodePng(rgba, w, h);
		const out = decodePNG(png);
		expect(out.width).toBe(w);
		expect(out.height).toBe(h);
		expect(out.data.length).toBe(w * h * 4);
		for (let i = 0; i < rgba.length; i++) expect(out.data[i]).toBe(rgba[i]);
	});

	test("rejects a non-PNG", () => {
		expect(() => decodePNG(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow();
	});

	test("decodes a magick-produced PNG with adaptive filters (if available)", async () => {
		// Encode → write → re-encode through ImageMagick (which uses filters 1–4),
		// then decode. Skips cleanly if `magick` isn't installed.
		const w = 40;
		const h = 30;
		const png = encodePng(makeRGBA(w, h), w, h);
		const src = "/tmp/aerotui-pngdec-src.png";
		const dst = "/tmp/aerotui-pngdec-mg.png";
		await Bun.write(src, png);
		// magick may be absent (e.g. CI) — spawnSync throws ENOENT there; skip.
		let ok = false;
		try {
			ok = Bun.spawnSync(["magick", src, "-define", "png:compression-filter=5", dst]).exitCode === 0;
		} catch {
			ok = false;
		}
		if (!ok) return; // magick unavailable — skip
		const out = decodePNG(new Uint8Array(await Bun.file(dst).arrayBuffer()));
		expect(out.width).toBe(w);
		expect(out.height).toBe(h);
		// Filtered round-trip should still match the original pixels.
		const ref = makeRGBA(w, h);
		let maxDiff = 0;
		for (let i = 0; i < ref.length; i++) maxDiff = Math.max(maxDiff, Math.abs(out.data[i] - ref[i]));
		expect(maxDiff).toBeLessThanOrEqual(1);
	});
});
