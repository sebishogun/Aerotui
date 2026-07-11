import { inflateSync } from "node:zlib";
import { describe, expect, it } from "bun:test";
import { rgbaToPositionedKitty } from "../../visualization/kitty-airfoil-renderer";

const ESC = "\x1b";
/** Concatenate every kitty-chunk base64 payload (between `;` and the ESC\ terminator). */
function kittyPayloads(esc: string): string {
	return esc
		.split(`${ESC}_G`)
		.slice(1)
		.map((part) => {
			const semi = part.indexOf(";");
			const end = part.indexOf(`${ESC}\\`);
			return part.slice(semi + 1, end);
		})
		.join("");
}

function makeImage(w: number, h: number) {
	const data = new Uint8ClampedArray(w * h * 4);
	for (let i = 0; i < w * h; i++) {
		data[i * 4] = (i * 7) & 0xff;
		data[i * 4 + 1] = (i * 13) & 0xff;
		data[i * 4 + 2] = (i * 29) & 0xff;
		data[i * 4 + 3] = 255;
	}
	return { data, width: w, height: h };
}

describe("kitty o=z encoding", () => {
	it("emits a REAL-zlib (0x78 header) o=z image kitty can inflate to the exact pixels", () => {
		const img = makeImage(40, 24);
		const esc = rgbaToPositionedKitty(img, 1, 1, { cols: 10, rows: 6, imageId: 1234 });

		expect(esc).toContain("f=32");
		expect(esc).toContain("o=z");

		const compressed = Buffer.from(kittyPayloads(esc), "base64");
		// Kitty's o=z is strict zlib (RFC1950): the stream MUST start 0x78. Raw
		// deflate (Bun.deflateSync) starts otherwise and kitty rejects it (Z_DATA_ERROR).
		expect(compressed[0]).toBe(0x78);
		// And it must inflate (with a real zlib inflater) back to the exact RGBA.
		const inflated = new Uint8Array(inflateSync(compressed));
		expect(inflated.length).toBe(img.data.length);
		expect(Array.from(inflated)).toEqual(Array.from(img.data));
	});

	it("compresses a mostly-flat buffer far below the raw size", () => {
		const w = 300;
		const h = 300;
		const data = new Uint8ClampedArray(w * h * 4);
		for (let i = 0; i < data.length; i += 4) {
			data[i] = 10;
			data[i + 1] = 10;
			data[i + 2] = 26;
			data[i + 3] = 255;
		}
		const esc = rgbaToPositionedKitty({ data, width: w, height: h }, 1, 1, {});
		const compressedBytes = Buffer.from(kittyPayloads(esc), "base64").length;
		expect(compressedBytes).toBeLessThan((w * h * 4) / 20);
	});
});
