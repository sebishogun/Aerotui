/**
 * CPU mesh rasteriser tests — the in-terminal field renderer that runs without a
 * GPU. Verifies it fills the background, rasterises triangles (scalar → viridis and
 * solid colour), and respects an explicit camera framing.
 */
import { describe, expect, it } from "bun:test";
import { type RasterLayer, rasterizeScene } from "../../visualization/mesh-raster";

// One large triangle in the x-y plane (faces the camera at yaw=pitch=0).
const tri = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]);

function countNonBackground(rgba: Uint8Array, bg: [number, number, number]): number {
	const r = Math.round(bg[0] * 255);
	const g = Math.round(bg[1] * 255);
	const b = Math.round(bg[2] * 255);
	let n = 0;
	for (let i = 0; i < rgba.length; i += 4) {
		if (rgba[i] !== r || rgba[i + 1] !== g || rgba[i + 2] !== b) n++;
	}
	return n;
}

describe("rasterizeScene", () => {
	const opts = { width: 80, height: 60, yaw: 0, pitch: 0, background: [0, 0, 0] as [number, number, number] };

	it("returns a tight opaque RGBA buffer filled with the background", () => {
		const out = rasterizeScene([], opts);
		expect(out.length).toBe(80 * 60 * 4);
		expect(out[0]).toBe(0); // bg
		expect(out[3]).toBe(255); // opaque
	});

	it("rasterises a scalar-coloured triangle (viridis, many pixels)", () => {
		const layers: RasterLayer[] = [{ positions: tri, scalars: new Float32Array([0, 0.5, 1]) }];
		const out = rasterizeScene(layers, opts);
		// The triangle covers a big chunk of the view.
		expect(countNonBackground(out, [0, 0, 0])).toBeGreaterThan(200);
		expect(out[out.length - 1]).toBe(255); // stays opaque
	});

	it("rasterises a solid-colour layer with its colour", () => {
		const layers: RasterLayer[] = [{ positions: tri, color: [1, 0, 0] }];
		const out = rasterizeScene(layers, opts);
		// Find a painted pixel — it must be pure red, not viridis.
		let foundRed = false;
		for (let i = 0; i < out.length; i += 4) {
			if (out[i] === 255 && out[i + 1] === 0 && out[i + 2] === 0) {
				foundRed = true;
				break;
			}
		}
		expect(foundRed).toBe(true);
	});

	it("supersamples then downsamples to the requested size (anti-aliasing)", () => {
		const layers: RasterLayer[] = [{ positions: tri, scalars: new Float32Array([0, 0.5, 1]) }];
		const out = rasterizeScene(layers, { ...opts, supersample: 2 });
		// Output is still width*height (the 2× render is downsampled back).
		expect(out.length).toBe(80 * 60 * 4);
		expect(countNonBackground(out, [0, 0, 0])).toBeGreaterThan(200);
	});

	it("shade dims a solid face by its normal (vs unshaded full brightness)", () => {
		const maxRed = (out: Uint8Array): number => {
			let m = 0;
			for (let i = 0; i < out.length; i += 4) {
				if (out[i] > m && out[i + 1] === 0 && out[i + 2] === 0) m = out[i];
			}
			return m;
		};
		const unshaded = rasterizeScene([{ positions: tri, color: [1, 0, 0] }], opts);
		const shaded = rasterizeScene([{ positions: tri, color: [1, 0, 0], shade: true }], opts);
		expect(maxRed(unshaded)).toBe(255); // solid stays full brightness
		// Lit but not edge-on: dimmed below full, still well above black.
		expect(maxRed(shaded)).toBeLessThan(255);
		expect(maxRed(shaded)).toBeGreaterThan(100);
	});

	it("shade is a no-op on scalar (viridis) layers", () => {
		const scalars = new Float32Array([0, 0.5, 1]);
		const plain = rasterizeScene([{ positions: tri, scalars }], opts);
		const flagged = rasterizeScene([{ positions: tri, scalars, shade: true }], opts);
		expect(Array.from(flagged)).toEqual(Array.from(plain));
	});

	it("draws overlay layers on top of the base", () => {
		const base: RasterLayer = { positions: tri, color: [0, 0, 1] }; // blue
		const over: RasterLayer = { positions: tri, color: [1, 1, 1], overlay: true }; // white on top
		const out = rasterizeScene([base, over], opts);
		// The overlapping region should be white (overlay), not blue.
		let white = 0;
		for (let i = 0; i < out.length; i += 4) {
			if (out[i] === 255 && out[i + 1] === 255 && out[i + 2] === 255) white++;
		}
		expect(white).toBeGreaterThan(200);
	});
});
