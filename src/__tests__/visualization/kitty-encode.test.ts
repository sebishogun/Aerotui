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

// Build a small RGBA image with a non-trivial pattern (so a bug that dropped or
// reordered bytes would show up in the roundtrip).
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
	it("emits a zlib-compressed RGBA image that inflates back to the exact pixels", () => {
		const img = makeImage(40, 24);
		const esc = rgbaToPositionedKitty(img, 1, 1, { cols: 10, rows: 6, imageId: 1234 });

		expect(esc).toContain("f=32");
		expect(esc).toContain("o=z");

		// Concatenate every kitty chunk payload and inflate → must equal the RGBA.
		const b64 = kittyPayloads(esc);
		expect(b64.length).toBeGreaterThan(0);
		const compressed = Buffer.from(b64, "base64");
		const inflated = new Uint8Array(Bun.inflateSync(compressed));
		expect(inflated.length).toBe(img.data.length);
		expect(Array.from(inflated)).toEqual(Array.from(img.data));
	});

	it("compresses a mostly-flat buffer far below the raw size", () => {
		// Flat dark background like the airfoil scene → should compress hard.
		const w = 300;
		const h = 300;
		const data = new Uint8ClampedArray(w * h * 4).fill(0);
		for (let i = 0; i < data.length; i += 4) {
			data[i] = 10;
			data[i + 1] = 10;
			data[i + 2] = 26;
			data[i + 3] = 255;
		}
		const esc = rgbaToPositionedKitty({ data, width: w, height: h }, 1, 1, {});
		const compressedBytes = Buffer.from(kittyPayloads(esc), "base64").length;
		// raw is 300*300*4 = 360000 bytes; flat fill must shrink at least 20×.
		expect(compressedBytes).toBeLessThan((w * h * 4) / 20);
	});
});
