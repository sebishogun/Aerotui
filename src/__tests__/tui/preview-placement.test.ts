import { describe, expect, it } from "bun:test";
import {
	type BoxRect,
	computePreviewPlacement,
	eraseTerminalCellRect,
	placementBounds,
	samePlacement,
} from "../../tui/utils/preview-placement";

// A spread of realistic preview-box geometries (small, large, offset, square).
const BOXES: BoxRect[] = [
	{ x: 0, y: 0, width: 20, height: 12 },
	{ x: 5, y: 3, width: 74, height: 28 },
	{ x: 10, y: 2, width: 56, height: 12 },
	{ x: 1, y: 1, width: 40, height: 40 },
	{ x: 0, y: 0, width: 10, height: 6 },
	{ x: 33, y: 7, width: 91, height: 19 },
];

describe("preview image placement vs box border", () => {
	for (const box of BOXES) {
		const label = `box ${box.width}x${box.height} @ (${box.x},${box.y})`;
		const bounds = placementBounds(computePreviewPlacement(box));
		const leftBorder = box.x;
		const rightBorder = box.x + box.width - 1;
		const topBorder = box.y;
		const bottomBorder = box.y + box.height - 1;

		it(`${label}: image does NOT touch or cross any border line`, () => {
			expect(bounds.left).toBeGreaterThan(leftBorder); // left edge clears the left border
			expect(bounds.right).toBeLessThan(rightBorder); // right edge clears the right border
			expect(bounds.top).toBeGreaterThan(topBorder); // top edge clears the top border
			expect(bounds.bottom).toBeLessThan(bottomBorder); // bottom edge clears the bottom border
		});

		it(`${label}: image stays within the box bounds`, () => {
			expect(bounds.left).toBeGreaterThanOrEqual(box.x);
			expect(bounds.top).toBeGreaterThanOrEqual(box.y);
			expect(bounds.right).toBeLessThanOrEqual(box.x + box.width - 1);
			expect(bounds.bottom).toBeLessThanOrEqual(box.y + box.height - 1);
		});

		it(`${label}: image is centred (equal margin to opposite borders)`, () => {
			const marginLeft = bounds.left - leftBorder;
			const marginRight = rightBorder - bounds.right;
			const marginTop = bounds.top - topBorder;
			const marginBottom = bottomBorder - bounds.bottom;
			expect(marginLeft).toBe(marginRight);
			expect(marginTop).toBe(marginBottom);
		});
	}

	it("regression: a +1 (on-border) anchor would be rejected by these tests", () => {
		// The previous bug placed the image at col = x+1 (0-indexed x) — i.e. ON
		// the left/top border. Model that and assert our guard would catch it.
		const box: BoxRect = { x: 4, y: 2, width: 30, height: 14 };
		const buggy = { col: box.x + 1, row: box.y + 1, cols: box.width - 2, rows: box.height - 2 };
		const b = placementBounds(buggy);
		// left edge lands exactly on the left border → the guard above would fail.
		expect(b.left).toBe(box.x);
		expect(b.left > box.x).toBe(false);
	});

	it("eraseTerminalCellRect overwrites every row inside the placement and restores cursor", () => {
		const p = { row: 5, col: 10, cols: 4, rows: 3 };
		const seq = eraseTerminalCellRect(p);
		expect(seq.startsWith("\x1b[s\x1b[0m")).toBe(true);
		expect(seq).toContain("\x1b[5;10H    ");
		expect(seq).toContain("\x1b[6;10H    ");
		expect(seq).toContain("\x1b[7;10H    ");
		expect(seq.endsWith("\x1b[u")).toBe(true);
		expect(samePlacement(p, { ...p })).toBe(true);
		expect(samePlacement(p, { ...p, rows: 4 })).toBe(false);
	});
});
