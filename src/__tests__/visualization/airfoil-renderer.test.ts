import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { renderLine } from "../../visualization/airfoil-renderer";
import { renderAirfoilWithCp } from "../../visualization/ascii-charts";
import {
	renderSixel,
	renderSixelComparison,
} from "../../visualization/sixel-airfoil-renderer";

describe("degenerate airfoil rendering", () => {
	test("flat and non-finite coordinates terminate in every raster mode", () => {
		const moduleUrl = new URL(
			"../../visualization/airfoil-renderer.ts",
			import.meta.url,
		).href;
		const designModuleUrl = new URL(
			"../../tui/tabs/design-helpers.ts",
			import.meta.url,
		).href;
		const script = `
const renderer = await import(${JSON.stringify(moduleUrl)});
const design = await import(${JSON.stringify(designModuleUrl)});
const flat = { x: [1, 0.5, 0, 0.5, 1], y: [0, 0, 0, 0, 0] };
for (const mode of ["braille", "halfblock", "line", "points"]) {
  const rows = renderer.renderAirfoil(flat, { mode, width: 30, height: 9, showChord: false });
  if (rows.length !== 9 || rows.some((row) => row.length !== 30)) {
    throw new Error("invalid " + mode + " dimensions");
  }
  if (rows.every((row) => [...row].every((char) => char === " " || char === "\\u2800"))) {
    throw new Error("blank " + mode + " contour");
  }
}
renderer.renderComparison(flat, flat, { width: 30, height: 9, showChord: false });
renderer.renderComparisonLayers(flat, flat, { width: 30, height: 9, showChord: false });

const nonFinite = { x: [1, 0.5, 0], y: [0, Number.NaN, 0] };
for (const mode of ["braille", "halfblock", "line", "points"]) {
  renderer.renderAirfoil(nonFinite, { mode, width: 30, height: 9 });
}
renderer.renderComparison(nonFinite, flat, { width: 30, height: 9 });
renderer.renderComparisonLayers(nonFinite, flat, { width: 30, height: 9 });

const designLayers = design.renderComparisonBrailleLayers(flat, flat, 30, 9);
if (designLayers.modified.every((row) => [...row].every((char) => char === "\\u2800"))) {
  throw new Error("blank Design comparison contour");
}
if (!design.renderAirfoilASCII(flat, 30, 9, "points").join("").includes(String.fromCodePoint(0x2588))) {
  throw new Error("blank Design points contour");
}
if (!design.renderAirfoilGraph(flat, 30, 9).join("").includes(String.fromCodePoint(0x2500))) {
  throw new Error("blank Design graph contour");
}
if (!design.renderComparisonASCII(flat, flat, 30, 9, "points").join("").includes(String.fromCodePoint(0x25cf))) {
  throw new Error("blank Design comparison points");
}
`;

		const result = spawnSync(process.execPath, ["-e", script], {
			encoding: "utf8",
			timeout: 3000,
			killSignal: "SIGKILL",
		});

		expect(result.error).toBeUndefined();
		expect(result.status).toBe(0);
		expect(result.stderr).toBe("");
	});

	test("line-mode chord uses the actual center row at odd heights", () => {
		const rows = renderLine({ x: [0], y: [0] }, { width: 11, height: 9 });
		expect(rows.findIndex((row) => row.trim().length > 0)).toBe(4);
	});

	test("chord follows the projected y=0 axis for vertically offset coordinates", () => {
		const rows = renderLine({ x: [0], y: [0.1] }, { width: 11, height: 9 });
		expect(rows.findIndex((row) => row.trim().length > 0)).toBe(7);
	});

	test("sixel keeps a flat zero-thickness contour visible", () => {
		const options = {
			width: 32,
			height: 16,
			showChord: false,
			maxColors: 16,
		};
		const flat = renderSixel(
			{ x: [1, 0.5, 0, 0.5, 1], y: [0, 0, 0, 0, 0] },
			options,
		);
		const blank = renderSixel({ x: [], y: [] }, options);

		expect(flat).not.toBe(blank);
		expect(renderSixelComparison(
			{ x: [1, 0.5, 0, 0.5, 1], y: [0, 0, 0, 0, 0] },
			{ x: [1, 0.5, 0, 0.5, 1], y: [0, 0, 0, 0, 0] },
			options,
		)).not.toBe(renderSixelComparison({ x: [], y: [] }, { x: [], y: [] }, options));
	});

	test("ASCII Cp view keeps a flat airfoil visible", () => {
		const rows = renderAirfoilWithCp(
			{ x: [1, 0.5, 0, 0.5, 1], y: [0, 0, 0, 0, 0] },
			undefined,
			20,
			5,
		);

		expect(rows.some((row) => row.includes("*"))).toBe(true);
	});

	test("Kitty and Sixel label vertical emphasis and support true 1:1 scale", async () => {
		const {
			formatAirfoilScaleLabel,
			renderAirfoilToBuffer,
		} = await import("../../visualization/kitty-airfoil-renderer");
		expect(formatAirfoilScaleLabel(100, 100)).toBe("1:1");
		expect(formatAirfoilScaleLabel(100, 300)).toBe("Y X3.0");
		expect(formatAirfoilScaleLabel(100, 200)).toBe("Y X2.0");

		const airfoil = {
			x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
			y: [0, 0.03, 0.06, 0.05, 0, -0.05, -0.06, -0.03, 0],
		};
		const emphasized = renderAirfoilToBuffer(airfoil, {
			width: 300,
			height: 150,
			showChord: false,
		});
		const unlabeled = renderAirfoilToBuffer(airfoil, {
			width: 300,
			height: 150,
			showChord: false,
			showScaleLabel: false,
		});
		const trueScale = renderAirfoilToBuffer(airfoil, {
			width: 300,
			height: 150,
			showChord: false,
			trueScale: true,
			showScaleLabel: false,
		});
		// Scale label paints subtle pixels in the bottom-right corner
		expect(Buffer.compare(Buffer.from(emphasized.data), Buffer.from(unlabeled.data))).not.toBe(0);
		// True 1:1 scale produces a vertically thinner silhouette than 3x emphasized
		const verticalSpan = (buf: { data: Uint8Array | Uint8ClampedArray; width: number; height: number }) => {
			let minRow = buf.height;
			let maxRow = -1;
			const bgR = buf.data[0];
			const bgG = buf.data[1];
			const bgB = buf.data[2];
			for (let row = 0; row < buf.height; row++) {
				for (let col = 0; col < buf.width; col++) {
					const idx = (row * buf.width + col) * 4;
					if (buf.data[idx] !== bgR || buf.data[idx + 1] !== bgG || buf.data[idx + 2] !== bgB) {
						if (row < minRow) minRow = row;
						if (row > maxRow) maxRow = row;
					}
				}
			}
			return maxRow - minRow;
		};
		expect(verticalSpan(trueScale)).toBeLessThan(verticalSpan(unlabeled));

		const sixelEmphasized = renderSixel(airfoil, { width: 240, height: 120, showChord: false });
		const sixelTrue = renderSixel(airfoil, { width: 240, height: 120, showChord: false, trueScale: true });
		expect(sixelEmphasized).not.toBe(sixelTrue);
	});
});
