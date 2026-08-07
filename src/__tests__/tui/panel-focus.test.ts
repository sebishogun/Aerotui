/**
 * The three-state panel focus model: free → focused → selected (locked).
 * h/l navigate between panels only while free; Enter locks a panel (controls
 * take over, nav is disabled); Esc / focus-change / tab-change release the lock.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import {
	cycleFocusLeft,
	cycleFocusRight,
	deselectPanel,
	engagePanelFromMouse,
	isPanelEngaged,
	selectFocusedPanel,
	setActiveTab,
	setFocusedPanel,
	setInputMode,
	state,
} from "../../tui/stores/appStore";

describe("panel three-state focus model", () => {
	beforeEach(() => {
		setInputMode(false);
		setActiveTab("airfoils");
		setFocusedPanel("browser"); // also clears any selection
	});

	test("starts free — no panel engaged", () => {
		expect(state.selectedPanel).toBeNull();
		expect(isPanelEngaged("browser")).toBe(false);
	});

	test("Enter locks the focused panel; isPanelEngaged reflects exactly it", () => {
		setFocusedPanel("main");
		selectFocusedPanel();
		expect(state.selectedPanel).toBe("main");
		expect(isPanelEngaged("main")).toBe(true);
		expect(isPanelEngaged("browser")).toBe(false);
		expect(isPanelEngaged("results")).toBe(false);
	});

	test("h/l navigates between panels while free", () => {
		expect(state.focusedPanel).toBe("browser");
		cycleFocusRight();
		expect(state.focusedPanel).toBe("main");
		cycleFocusRight();
		expect(state.focusedPanel).toBe("results");
		cycleFocusLeft();
		expect(state.focusedPanel).toBe("main");
	});

	test("h/l is LOCKED while a panel is selected", () => {
		setFocusedPanel("main");
		selectFocusedPanel();
		cycleFocusRight();
		cycleFocusLeft();
		expect(state.focusedPanel).toBe("main"); // unchanged — navigation locked
		expect(state.selectedPanel).toBe("main");
	});

	test("deselect (Esc) returns to free nav", () => {
		setFocusedPanel("results");
		selectFocusedPanel();
		deselectPanel();
		expect(state.selectedPanel).toBeNull();
		cycleFocusLeft();
		expect(state.focusedPanel).toBe("main"); // nav works again
	});

	test("moving focus clears any selection", () => {
		setFocusedPanel("main");
		selectFocusedPanel();
		setFocusedPanel("browser");
		expect(state.selectedPanel).toBeNull();
	});

	test("changing tab clears the selection", () => {
		setFocusedPanel("main");
		selectFocusedPanel();
		setActiveTab("vsp");
		expect(state.selectedPanel).toBeNull();
	});

	test("cannot lock a panel while typing (input mode)", () => {
		setFocusedPanel("main");
		setInputMode(true);
		selectFocusedPanel();
		expect(state.selectedPanel).toBeNull();
		setInputMode(false);
	});

	test("mouse click engages a panel even while typing (input mode)", () => {
		// The Layout panels call engagePanelFromMouse on mousedown: clicking a
		// different panel while the chat input is engaged moves the lock there
		// (the chat's engagement effect then flips inputMode off).
		setFocusedPanel("main");
		setInputMode(true);
		engagePanelFromMouse("results");
		expect(state.selectedPanel).toBe("results");
		expect(state.focusedPanel).toBe("results");
		expect(isPanelEngaged("results")).toBe(true);
		expect(isPanelEngaged("main")).toBe(false);
		// and the next keyboard Enter goes to the panel, not the input
		selectFocusedPanel();
		expect(state.selectedPanel).toBe("results");
	});
});
