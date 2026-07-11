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

describe("kitty RGBA encoding", () => {
	// NOTE: images are sent as RAW RGBA (f=32), NOT zlib (o=z). o=z was tried for
	// smaller writes but this kitty build did not render the compressed payload
	// (blanked every graphic), so it was reverted. Keep this raw.
	it("emits raw RGBA (f=32, no o=z) that decodes back to the exact pixels", () => {
		const img = makeImage(40, 24);
		const esc = rgbaToPositionedKitty(img, 1, 1, { cols: 10, rows: 6, imageId: 1234 });

		expect(esc).toContain("f=32");
		expect(esc).not.toContain("o=z");

		const bytes = new Uint8Array(Buffer.from(kittyPayloads(esc), "base64"));
		expect(bytes.length).toBe(img.data.length);
		expect(Array.from(bytes)).toEqual(Array.from(img.data));
	});
});
