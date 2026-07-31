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
	it("switches views from ANY panel focus (the core fix)", () => {
		// The old bug: letters only worked from the browser. Now from Main too.
		expect(resolveVspViewKey("a", "create", "main")).toBe("analyze");
		expect(resolveVspViewKey("m", "analyze", "main")).toBe("model");
		expect(resolveVspViewKey("w", "model", "results")).toBe("wireframe");
		expect(resolveVspViewKey("c", "wireframe", "browser")).toBe("create");
	});

	it("maps every switch letter to its view", () => {
		for (const [key, view] of Object.entries(VSP_VIEW_KEYS)) {
			expect(resolveVspViewKey(key, "status", "browser")).toBe(view);
		}
	});

	it("does NOT switch while Structures owns Main (its keys are actions there)", () => {
		expect(resolveVspViewKey("a", "structures", "main")).toBeNull();
		expect(resolveVspViewKey("c", "structures", "main")).toBeNull();
		expect(resolveVspViewKey("s", "structures", "main")).toBeNull();
		expect(resolveVspViewKey("w", "structures", "results")).toBeNull();
	});

	it("CAN switch away from Structures once the browser is focused (Esc/h → letter)", () => {
		expect(resolveVspViewKey("a", "structures", "browser")).toBe("analyze");
		expect(resolveVspViewKey("m", "structures", "browser")).toBe("model");
	});

	it("returns null for non-switch keys / no key", () => {
		expect(resolveVspViewKey("z", "create", "main")).toBeNull();
		expect(resolveVspViewKey("j", "create", "main")).toBeNull();
		expect(resolveVspViewKey(undefined, "create", "main")).toBeNull();
		// `i` (install) is handled outside the map.
		expect(resolveVspViewKey("i", "status", "browser")).toBeNull();
	});
});
