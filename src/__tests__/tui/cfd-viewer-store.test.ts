import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { generateNACA4 } from "../../core/airfoil";
import { selectAirfoil, setReynolds } from "../../tui/stores/appStore";
import { cfdControls } from "../../tui/stores/cfdControlsStore";
import { cancelCfdRun, invalidateCfdResult, loadedFoamCase, setLoadedFoamCase } from "../../tui/stores/cfdViewerStore";
afterEach(() => { mock.restore(); setLoadedFoamCase(null); });
test("external cases remain independent of neutral solver results", () => {
	const external = { dir: "/tmp/external case", fields: ["p", "U"], label: "Imported case" };
	setLoadedFoamCase(external); invalidateCfdResult(); expect(loadedFoamCase()).toEqual(external);
	setLoadedFoamCase(null); expect(loadedFoamCase()).toBeNull();
});
test("global geometry and Reynolds edits invalidate the neutral owner", () => {
	const invalidate = spyOn(cfdControls, "invalidate"), cancel = spyOn(cfdControls, "cancel");
	selectAirfoil(generateNACA4("2412")); expect(invalidate).toHaveBeenCalled(); expect(cancel).toHaveBeenCalled();
	invalidate.mockClear(); setReynolds(1.234e6); expect(invalidate).toHaveBeenCalled();
});
test("compatibility cancellation routes to the one neutral controller, including cleanup", () => {
	const cancel = spyOn(cfdControls, "cancel").mockReturnValue(true);
	expect(cancelCfdRun()).toBe(true); expect(cancelCfdRun()).toBe(true); expect(cancel).toHaveBeenCalledTimes(2);
	cancel.mockReturnValue(false); expect(cancelCfdRun()).toBe(false);
});
