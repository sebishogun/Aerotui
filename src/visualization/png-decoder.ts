/**
 * Minimal PNG decoder → RGBA. The TUI can render any RGBA buffer (kitty/sixel),
 * but had no way to READ an image file; this fills that gap so bundled pictures
 * (openly-licensed diagrams/photos) can be shown in the Learn manuals.
 *
 * Supports 8-bit PNGs, colour types 0 (grey), 2 (RGB), 3 (palette), 4 (grey+α),
 * 6 (RGBA), with filter types 0–4 and tRNS palette transparency. Non-8-bit or
 * interlaced PNGs throw (callers fall back to the alt text). Pure + unit-tested.
 */

import { inflateSync } from "node:zlib";

export interface DecodedImage {
	data: Uint8ClampedArray; // RGBA, width*height*4
	width: number;
	height: number;
}

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

function paeth(a: number, b: number, c: number): number {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	if (pa <= pb && pa <= pc) return a;
	return pb <= pc ? b : c;
}

/** Decode an 8-bit PNG (Uint8Array bytes) to an RGBA image. Throws on unsupported. */
export function decodePNG(bytes: Uint8Array): DecodedImage {
	for (let i = 0; i < 8; i++) if (bytes[i] !== SIG[i]) throw new Error("not a PNG");

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let pos = 8;
	let width = 0;
	let height = 0;
	let bitDepth = 0;
	let colorType = 0;
	let interlace = 0;
	const idat: Uint8Array[] = [];
	let palette: Uint8Array | null = null;
	let trns: Uint8Array | null = null;

	while (pos < bytes.length) {
		const len = view.getUint32(pos);
		const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
		const data = bytes.subarray(pos + 8, pos + 8 + len);
		if (type === "IHDR") {
			width = view.getUint32(pos + 8);
			height = view.getUint32(pos + 8 + 4);
			bitDepth = bytes[pos + 8 + 8];
			colorType = bytes[pos + 8 + 9];
			interlace = bytes[pos + 8 + 12];
		} else if (type === "PLTE") {
			palette = data.slice();
		} else if (type === "tRNS") {
			trns = data.slice();
		} else if (type === "IDAT") {
			idat.push(data.slice());
		} else if (type === "IEND") {
			break;
		}
		pos += 12 + len; // length + type + data + CRC
	}

	if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth}`);
	if (interlace !== 0) throw new Error("interlaced PNG unsupported");

	const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 4 ? 2 : 1;
	const raw = new Uint8Array(inflateSync(Buffer.concat(idat.map((c) => Buffer.from(c)))));
	const stride = width * channels;
	const out = new Uint8ClampedArray(width * height * 4);
	const prev = new Uint8Array(stride);
	const cur = new Uint8Array(stride);

	let rp = 0;
	for (let y = 0; y < height; y++) {
		const filter = raw[rp++];
		for (let x = 0; x < stride; x++) {
			const v = raw[rp++];
			const a = x >= channels ? cur[x - channels] : 0; // left
			const b = prev[x]; // up
			const c = x >= channels ? prev[x - channels] : 0; // up-left
			let recon = v;
			if (filter === 1) recon = v + a;
			else if (filter === 2) recon = v + b;
			else if (filter === 3) recon = v + ((a + b) >> 1);
			else if (filter === 4) recon = v + paeth(a, b, c);
			cur[x] = recon & 0xff;
		}
		// expand scanline → RGBA
		for (let x = 0; x < width; x++) {
			const o = (y * width + x) * 4;
			if (colorType === 6) {
				out[o] = cur[x * 4];
				out[o + 1] = cur[x * 4 + 1];
				out[o + 2] = cur[x * 4 + 2];
				out[o + 3] = cur[x * 4 + 3];
			} else if (colorType === 2) {
				out[o] = cur[x * 3];
				out[o + 1] = cur[x * 3 + 1];
				out[o + 2] = cur[x * 3 + 2];
				out[o + 3] = 255;
			} else if (colorType === 0) {
				const g = cur[x];
				out[o] = g;
				out[o + 1] = g;
				out[o + 2] = g;
				out[o + 3] = 255;
			} else if (colorType === 4) {
				const g = cur[x * 2];
				out[o] = g;
				out[o + 1] = g;
				out[o + 2] = g;
				out[o + 3] = cur[x * 2 + 1];
			} else if (colorType === 3 && palette) {
				const idx = cur[x];
				out[o] = palette[idx * 3];
				out[o + 1] = palette[idx * 3 + 1];
				out[o + 2] = palette[idx * 3 + 2];
				out[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
			}
		}
		prev.set(cur);
	}
	return { data: out, width, height };
}
