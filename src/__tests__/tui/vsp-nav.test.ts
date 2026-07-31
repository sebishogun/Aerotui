import { describe, expect, it } from "bun:test";
import { VSP_VIEW_KEYS, resolveVspViewKey, sweepFromRange } from "../../tui/tabs/vsp-nav";

describe("sweepFromRange", () => {
	it("builds an inclusive ascending range", () => {
		expect(sweepFromRange(-4, 12, 2)).toEqual([-4, -2, 0, 2, 4, 6, 8, 10, 12]);
		expect(sweepFromRange(0, 10, 2.5)).toEqual([0, 2.5, 5, 7.5, 10]);
	});

	it("normalizes swapped bounds", () => {
		expect(sweepFromRange(12, -4, 2)).toEqual([-4, -2, 0, 2, 4, 6, 8, 10, 12]);
	});

	it("floors the step at 0.5° (no runaway tiny steps)", () => {
		expect(sweepFromRange(0, 2, 0.1)).toEqual([0, 0.5, 1, 1.5, 2]);
	});

	it("caps the point count so VSPAERO can't queue hundreds of solves", () => {
		expect(sweepFromRange(0, 1000, 1).length).toBeLessThanOrEqual(60);
	});

	it("degenerate range → a single point", () => {
		expect(sweepFromRange(5, 5, 2)).toEqual([5]);
	});
});

describe("resolveVspViewKey", () => {
	it("jumps to a view when NOT locked into one", () => {
		expect(resolveVspViewKey("a", false)).toBe("analyze");
		expect(resolveVspViewKey("m", false)).toBe("model");
		expect(resolveVspViewKey("w", false)).toBe("wireframe");
	});

	it("maps every switch letter to its view (when not locked)", () => {
		for (const [key, view] of Object.entries(VSP_VIEW_KEYS)) {
			expect(resolveVspViewKey(key, false)).toBe(view);
		}
	});

	it("does NOT switch while LOCKED into a view — its keys are its own", () => {
		// The lock protects the current view: rotating the wireframe, acting in
		// Structures, etc. A stray letter must not yank you out; Esc unlocks first.
		expect(resolveVspViewKey("s", true)).toBeNull();
		expect(resolveVspViewKey("a", true)).toBeNull();
		expect(resolveVspViewKey("w", true)).toBeNull();
		expect(resolveVspViewKey("f", true)).toBeNull();
	});

	it("returns null for non-switch keys / no key", () => {
		expect(resolveVspViewKey("z", false)).toBeNull();
		expect(resolveVspViewKey("j", false)).toBeNull();
		expect(resolveVspViewKey(undefined, false)).toBeNull();
		// `i` (install) is handled outside the map.
		expect(resolveVspViewKey("i", false)).toBeNull();
	});
});
