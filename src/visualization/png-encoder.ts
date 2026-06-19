/**
 * Minimal PNG encoder (8-bit RGBA) — no native deps beyond node:zlib, so it
 * works the same on every platform. Used to dump a rendered PixelBuffer to a
 * real image file that the OS image viewer can open (the "spawn plot window"
 * display mode). Files are small (deflate-compressed) and universally readable.
 */
import { deflateSync } from "node:zlib";

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

function crc32(buf: Uint8Array): number {
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/** Build a PNG chunk: length + type + data + CRC(type+data). */
function chunk(type: string, data: Uint8Array): Uint8Array {
	const typeBytes = new Uint8Array([
		type.charCodeAt(0),
		type.charCodeAt(1),
		type.charCodeAt(2),
		type.charCodeAt(3),
	]);
	const out = new Uint8Array(12 + data.length);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, data.length);
	out.set(typeBytes, 4);
	out.set(data, 8);
	const crcInput = new Uint8Array(4 + data.length);
	crcInput.set(typeBytes, 0);
	crcInput.set(data, 4);
	dv.setUint32(8 + data.length, crc32(crcInput));
	return out;
}

/**
 * Encode row-major RGBA pixels (4 bytes/px) to a PNG byte array.
 * @param rgba pixel data, length must be width*height*4
 */
export function encodePng(
	rgba: Uint8Array | Uint8ClampedArray,
	width: number,
	height: number,
): Uint8Array {
	const stride = width * 4;
	// Prefix each scanline with filter byte 0 (no filtering).
	const raw = new Uint8Array((stride + 1) * height);
	for (let y = 0; y < height; y++) {
		raw[y * (stride + 1)] = 0;
		raw.set(rgba.subarray(y * stride, y * stride + stride), y * (stride + 1) + 1);
	}
	const idat = new Uint8Array(deflateSync(raw));

	const ihdr = new Uint8Array(13);
	const dv = new DataView(ihdr.buffer);
	dv.setUint32(0, width);
	dv.setUint32(4, height);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // colour type: RGBA
	ihdr[10] = 0; // compression
	ihdr[11] = 0; // filter
	ihdr[12] = 0; // interlace

	const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
	const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
	const total = parts.reduce((n, p) => n + p.length, 0);
	const out = new Uint8Array(total);
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}
