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
