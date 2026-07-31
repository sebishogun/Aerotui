/**
 * VSP tab view-navigation rule — pure, so it's unit-testable and can't silently
 * regress (the old tab was "unusable" because view-switch letters only worked when
 * the browser was focused; after engaging Main they no-oped).
 */

export type VSPView =
	| "status"
	| "install"
	| "deps"
	| "model"
	| "create"
	| "analyze"
	| "export"
	| "structures"
	| "wireframe";

/**
 * Alphas for a VSPAERO α-sweep from a min/max/step range: inclusive, ascending,
 * rounded, and capped (VSPAERO is seconds/point, so a runaway range can't queue
 * hundreds of solves). Step is floored at 0.5° and its sign ignored.
 */
export function sweepFromRange(min: number, max: number, step: number): number[] {
	const lo = Math.min(min, max);
	const hi = Math.max(min, max);
	const st = Math.max(0.5, Math.abs(step));
	const out: number[] = [];
	for (let a = lo; a <= hi + 1e-9 && out.length < 60; a += st) {
		out.push(Math.round(a * 100) / 100);
	}
	if (out.length === 0) out.push(Math.round(lo * 100) / 100);
	return out;
}

/** Letter → view. `i` (install) is handled separately (it's availability-gated). */
export const VSP_VIEW_KEYS: Record<string, VSPView> = {
	s: "status",
	d: "deps",
	m: "model",
	c: "create",
	a: "analyze",
	f: "structures",
	e: "export",
	w: "wireframe",
};

/**
 * The view a switch-letter should jump to, or `null` if it must not switch right
 * now. The rule: letters switch only while you are NOT locked into a view. Once
 * Main is ENGAGED (`selectedPanel === "main"`) you're *using* that view — its keys
 * are its own (rotate the wireframe, act in Structures, etc.), so a stray letter
 * must not yank you out. Esc unlocks (→ browser), then letters jump again. From
 * the browser (or any non-locked panel) a single letter jumps to the view.
 */
export function resolveVspViewKey(
	keyName: string | undefined,
	mainEngaged: boolean,
): VSPView | null {
	if (!keyName) return null;
	if (mainEngaged) return null; // locked into a view → letters belong to it, not to switching
	return VSP_VIEW_KEYS[keyName] ?? null;
}
