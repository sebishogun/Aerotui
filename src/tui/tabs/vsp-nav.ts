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
 * now. View-switch letters fire from ANY panel focus (like 1-8 switch tabs) —
 * EXCEPT while the Structures sub-mode is active on Main, which claims
 * c/s/w/m/b/p/d as its own actions; there you switch away only from the browser.
 */
export function resolveVspViewKey(
	keyName: string | undefined,
	currentView: VSPView,
	focusedPanel: string | null,
): VSPView | null {
	if (!keyName) return null;
	const target = VSP_VIEW_KEYS[keyName];
	if (!target) return null;
	const canSwitch = focusedPanel === "browser" || currentView !== "structures";
	return canSwitch ? target : null;
}
