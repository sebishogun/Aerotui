/**
 * Category-cycling helpers for the airfoil browser.
 *
 * The browser's `c`/`C` handlers used to compute the NEXT index inline and
 * then read the (already-updated) signal to name the status — off by one, so
 * the status announced the category that would be applied on the next press.
 * The helpers below make the applied index the single source of truth: the
 * handler computes `next` once, applies it, and names it.
 */

import type { AirfoilCategory } from "../../data/airfoil-database";
import { CATEGORY_NAMES } from "../../data/airfoil-database";

export type BrowserCategory = AirfoilCategory | "all";

/** The browser's cycle order — "all" first, then the catalogue categories. */
export const BROWSER_CATEGORIES: readonly BrowserCategory[] = [
	"all",
	"symmetric",
	"general-aviation",
	"high-lift",
	"low-reynolds",
	"laminar",
	"glider",
	"rc-aircraft",
	"wind-turbine",
	"propeller",
	"transonic",
	"historic",
];

/** The index the NEXT `c` press applies (wraps from the last back to "all"). */
export function nextCategoryIndex(
	current: number,
	categories: readonly BrowserCategory[] = BROWSER_CATEGORIES,
): number {
	return (current + 1) % categories.length;
}

/** The index the next `C` press applies (wraps backwards from "all"). */
export function prevCategoryIndex(
	current: number,
	categories: readonly BrowserCategory[] = BROWSER_CATEGORIES,
): number {
	return (current - 1 + categories.length) % categories.length;
}

/** Display name for a category as shown in the browser's status message. */
export function categoryName(category: BrowserCategory): string {
	return category === "all" ? "All" : (CATEGORY_NAMES[category] ?? category);
}