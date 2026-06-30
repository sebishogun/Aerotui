/**
 * Load a bundled (openly-licensed) image asset and scale it to fit a target
 * buffer — so the Learn reader can show real pictures (PNG decoder → kitty/sixel).
 * Decoded images are memoised; scaling is bilinear, letter-boxed onto a dark
 * background so the aspect ratio is preserved.
 */

import { join } from "node:path";
import { decodePNG, type DecodedImage } from "../visualization/png-decoder";

export interface ImageBuffer {
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

const ASSETS_DIR = join(import.meta.dir, "assets");
const cache = new Map<string, DecodedImage | null>();

/** Decode a bundled asset to RGBA (memoised, async). Null if unreadable. */
export async function decodeAsset(asset: string): Promise<DecodedImage | null> {
	if (cache.has(asset)) return cache.get(asset) ?? null;
	try {
		const bytes = new Uint8Array(await Bun.file(join(ASSETS_DIR, asset)).arrayBuffer());
		const img = decodePNG(bytes);
		cache.set(asset, img);
		return img;
	} catch {
		cache.set(asset, null);
		return null;
	}
}

/** Bilinearly sample the source image at (sx, sy) in source pixels. */
function sample(img: DecodedImage, sx: number, sy: number, ch: 0 | 1 | 2 | 3): number {
	const x0 = Math.floor(sx);
	const y0 = Math.floor(sy);
	const x1 = Math.min(img.width - 1, x0 + 1);
	const y1 = Math.min(img.height - 1, y0 + 1);
	const fx = sx - x0;
	const fy = sy - y0;
	const at = (x: number, y: number): number => img.data[(y * img.width + x) * 4 + ch];
	const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
	const bot = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
	return top * (1 - fy) + bot * fy;
}

/**
 * Scale a decoded image to fit w×h, preserving aspect ratio, centred on a dark
 * background (synchronous — for KittyPlotImage's renderBuffer).
 */
export function scaleImage(img: DecodedImage, w: number, h: number): ImageBuffer {
	const out = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < out.length; i += 4) {
		out[i] = 10;
		out[i + 1] = 10;
		out[i + 2] = 26;
		out[i + 3] = 255;
	}
	const scale = Math.min(w / img.width, h / img.height);
	const dw = Math.max(1, Math.round(img.width * scale));
	const dh = Math.max(1, Math.round(img.height * scale));
	const ox = Math.floor((w - dw) / 2);
	const oy = Math.floor((h - dh) / 2);
	for (let y = 0; y < dh; y++) {
		const sy = (y / dh) * img.height;
		for (let x = 0; x < dw; x++) {
			const sx = (x / dw) * img.width;
			const a = sample(img, sx, sy, 3) / 255;
			const o = ((oy + y) * w + (ox + x)) * 4;
			// alpha-composite over the dark background
			out[o] = sample(img, sx, sy, 0) * a + out[o] * (1 - a);
			out[o + 1] = sample(img, sx, sy, 1) * a + out[o + 1] * (1 - a);
			out[o + 2] = sample(img, sx, sy, 2) * a + out[o + 2] * (1 - a);
			out[o + 3] = 255;
		}
	}
	return { data: out, width: w, height: h };
}
