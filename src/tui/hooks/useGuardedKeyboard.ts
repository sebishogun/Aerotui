/**
 * Keyboard scoping for overlays — the fix for the copy-pasted guard blob.
 *
 * Every `useKeyboard` in the app receives every key event, so handlers used to
 * open with a hand-maintained 8-boolean guard ("is any overlay open?") that had
 * to be edited in ~8 files whenever an overlay was added. This hook centralizes
 * that: appStore owns the single list of blocking overlays, and a handler
 * declares the scope it belongs to.
 *
 *   useGuardedKeyboard("base", (key) => { ... })   // tabs & global: runs only
 *                                                  // when NO overlay is open
 *   useGuardedKeyboard("learn", (key) => { ... })  // an overlay: runs only when
 *                                                  // it is the top open overlay
 *
 * Adding a new overlay now means one entry in appStore's BLOCKING_OVERLAYS —
 * no per-component guard edits.
 */

import { useKeyboard } from "@opentui/solid";
import { anyBlockingOverlayOpen, topOverlayScope } from "../stores/appStore";

type KeyHandler = Parameters<typeof useKeyboard>[0];
type KeyEventOf = Parameters<KeyHandler>[0];

export function useGuardedKeyboard(scope: "base" | (string & {}), handler: (key: KeyEventOf) => void): void {
	useKeyboard((key) => {
		if (scope === "base") {
			if (anyBlockingOverlayOpen()) return;
		} else if (topOverlayScope() !== scope) {
			return;
		}
		handler(key);
	});
}
