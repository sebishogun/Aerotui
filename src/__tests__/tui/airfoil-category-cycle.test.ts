/**
 * Category-cycling helpers for the airfoil browser — the F4 fix.
 *
 * The old `c` handler computed the status name with `categoryIndex() + 1`
 * AFTER `setCategoryIndex(...)`, so the status named the category that would
 * be applied on the NEXT press, not the one just applied. These helpers make
 * the applied index the single source of truth; the browser test proves the
 * status names the applied category.
 */

import { describe, expect, test } from "bun:test";
import {
	BROWSER_CATEGORIES,
	categoryName,
	nextCategoryIndex,
	prevCategoryIndex,
} from "../../tui/utils/airfoil-category-cycle";

describe("nextCategoryIndex", () => {
	test("advances through the browser order", () => {
		expect(nextCategoryIndex(0)).toBe(1);
		expect(nextCategoryIndex(1)).toBe(2);
		expect(BROWSER_CATEGORIES[nextCategoryIndex(0)]).toBe("symmetric");
	});

	test("wraps around from the last category back to 'all'", () => {
		expect(nextCategoryIndex(BROWSER_CATEGORIES.length - 1)).toBe(0);
	});
});

describe("prevCategoryIndex", () => {
	test("steps backwards and wraps from 'all' to the last category", () => {
		expect(prevCategoryIndex(0)).toBe(BROWSER_CATEGORIES.length - 1);
		expect(prevCategoryIndex(1)).toBe(0);
	});
});

describe("categoryName", () => {
	test("maps 'all' and every catalogue category to its display name", () => {
		expect(categoryName("all")).toBe("All");
		expect(categoryName("symmetric")).toBe("Symmetric");
		expect(categoryName("general-aviation")).toBe("General Aviation");
		expect(categoryName("rc-aircraft")).toBe("RC Aircraft");
	});

	test("falls back to the raw id for an unknown category", () => {
		expect(categoryName("unknown-thing" as Parameters<typeof categoryName>[0])).toBe("unknown-thing");
	});
});