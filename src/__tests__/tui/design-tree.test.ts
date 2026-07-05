/**
 * Design history DAG — forest building (forks, legacy chains) and the
 * box-drawing layout the tree view prints.
 */

import { describe, expect, test } from "bun:test";
import type { DesignSnapshot } from "../../tui/design-snapshots";
import {
	buildDesignForest,
	designTreeLines,
	filterFamily,
	layoutForest,
} from "../../tui/design-tree";

const snap = (
	id: string,
	savedAt: number,
	parentId?: string,
): DesignSnapshot => ({ id, name: id, savedAt, parentId });

describe("buildDesignForest", () => {
	test("legacy snapshots (no parentId) chain linearly in save order", () => {
		const roots = buildDesignForest([snap("c", 3), snap("a", 1), snap("b", 2)]);
		expect(roots).toHaveLength(1);
		expect(roots[0].snap.id).toBe("a");
		expect(roots[0].children[0].snap.id).toBe("b");
		expect(roots[0].children[0].children[0].snap.id).toBe("c");
	});

	test("restore + modify forks: two children under one parent", () => {
		const roots = buildDesignForest([
			snap("base", 1),
			snap("thick", 2, "base"),
			snap("cambered", 3, "base"),
		]);
		expect(roots).toHaveLength(1);
		expect(roots[0].children.map((c) => c.snap.id)).toEqual([
			"thick",
			"cambered",
		]);
		expect(roots[0].children[0].depth).toBe(1);
	});

	test("unknown parent falls back to a new root (no crash, nothing lost)", () => {
		const roots = buildDesignForest([snap("orphan", 5, "deleted-id")]);
		expect(roots).toHaveLength(1);
		expect(roots[0].snap.id).toBe("orphan");
	});
});

describe("layoutForest", () => {
	test("fork renders ├─ for early children and └─ for the last", () => {
		const lines = designTreeLines([
			snap("base", 1),
			snap("thick", 2, "base"),
			snap("cambered", 3, "base"),
		]);
		expect(lines.map((l) => l.prefix + l.id)).toEqual([
			"base",
			"├─ thick",
			"└─ cambered",
		]);
		expect(lines[0].fork).toBe(true);
	});

	test("grandchildren under a non-last child carry the │ rail", () => {
		const lines = designTreeLines([
			snap("base", 1),
			snap("thick", 2, "base"),
			snap("thick2", 3, "thick"),
			snap("cambered", 4, "base"),
		]);
		const thick2 = lines.find((l) => l.id === "thick2");
		expect(thick2?.prefix).toBe("│  └─ ");
	});

	test("mixed legacy + fork history stays one forest walk", () => {
		const lines = designTreeLines([
			snap("old1", 1),
			snap("old2", 2),
			snap("kid", 3, "old1"),
		]);
		// old1 has old2 (legacy chain) AND kid (explicit) as children
		expect(lines).toHaveLength(3);
		expect(lines[0].fork).toBe(true);
	});
});

describe("filterFamily (per-airfoil history)", () => {
	const named = (id: string, name: string, savedAt: number, parentId?: string): DesignSnapshot =>
		({ id, name, savedAt, parentId });

	test("keeps the whole linked component, drops other families", () => {
		const out = filterFamily(
			[
				named("a", "NACA 2412", 1),
				named("a2", "NACA 2412 mod", 2, "a"),
				named("z", "ag19", 3),
			],
			"NACA 2412",
		);
		expect(out.map((s) => s.id).sort()).toEqual(["a", "a2"]);
	});

	test("legacy parent-less snapshots group by exact name only", () => {
		const out = filterFamily(
			[named("a", "NACA 2412", 1), named("z", "2032c", 2), named("b", "NACA 2412", 3)],
			"NACA 2412",
		);
		expect(out.map((s) => s.id).sort()).toEqual(["a", "b"]);
	});

	test("no selected name → everything", () => {
		expect(filterFamily([named("a", "x", 1)], undefined)).toHaveLength(1);
	});
});
