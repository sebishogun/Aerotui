import { afterEach, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createAirfoil } from "../../core/airfoil";
import { findCommand } from "../../tui/components/CommandMode";
import { ScreenerOverlay } from "../../tui/components/ScreenerOverlay";
import { WingLltOverlay } from "../../tui/components/WingLltOverlay";
import {
	anyBlockingOverlayOpen,
	closeScreener,
	closeWingLlt,
	openScreener,
	openWingLlt,
	selectAirfoil,
	state,
	topOverlayScope,
} from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	closeScreener();
	closeWingLlt();
});

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`Cannot parse key: ${sequence}`);
	setup!.renderer.keyInput.processParsedKey(key);
}

async function waitForFrame(
	predicate: (frame: string) => boolean,
	timeoutMs = 5_000,
): Promise<string> {
	const deadline = Date.now() + timeoutMs;
	let frame = "";
	while (Date.now() < deadline) {
		await setup!.flush();
		frame = setup!.captureCharFrame();
		if (predicate(frame)) return frame;
		await new Promise((r) => setTimeout(r, 25));
	}
	return frame;
}

test("CommandMode registers :screen/:screener and :wing/:llt", () => {
	expect(findCommand("screen")?.name).toBe("screen");
	expect(findCommand("screener")?.name).toBe("screen");
	expect(findCommand("wing")?.name).toBe("wing");
	expect(findCommand("llt")?.name).toBe("wing");
});

test("ScreenerOverlay runs mission screening, displays ranked candidates, and loads winner on Enter", async () => {
	const candidates = [
		createAirfoil("NACA 0009"), // pruned by default min t/c 10%
		createAirfoil("NACA 0012"),
		createAirfoil("NACA 2412"),
		createAirfoil("NACA 4412"),
	];
	selectAirfoil(null);
	openScreener();
	expect(topOverlayScope()).toBe("screener");
	expect(anyBlockingOverlayOpen()).toBe(true);

	setup = await testRender(() => <ScreenerOverlay candidates={candidates} />, {
		width: 112,
		height: 32,
	});
	await setup.flush();

	const initial = setup.captureCharFrame();
	expect(initial).toContain("Mission Airfoil Screener");
	expect(initial).toContain("Mission Constraints");

	// Adjust objective from max-ld -> min-cd -> max-clmax -> min-power, then run with 'r'
	press("l");
	press("l");
	press("l");
	press("r");

	const screened = await waitForFrame((f) => f.includes("Objective: min-power") && f.includes("Pool 4"));
	expect(screened).toContain("Objective: min-power");
	expect(screened).toContain("Pool 4 · Pruned 1 · Eval 3");
	expect(screened).toContain("NACA");

	// Results pane auto-focuses after screening; Enter loads #1 winner into appStore and closes overlay
	press("\r");
	const closedDeadline = Date.now() + 2_000;
	while (state.screenerOpen && Date.now() < closedDeadline) {
		await new Promise((r) => setTimeout(r, 20));
	}
	expect(state.screenerOpen).toBe(false);
	expect(state.selectedAirfoil).not.toBeNull();
	expect(state.selectedAirfoil!.name).toContain("NACA");
});

test("WingLltOverlay solves 3D wing live, switches to elliptic preset, toggles 3D polar, and closes on Esc", async () => {
	selectAirfoil(createAirfoil("NACA 2412"));
	openWingLlt();
	expect(topOverlayScope()).toBe("wing-llt");
	expect(anyBlockingOverlayOpen()).toBe(true);

	setup = await testRender(() => <WingLltOverlay engine="analytical" />, {
		width: 116,
		height: 36,
	});

	const solved = await waitForFrame(
		(f) => f.includes("Oswald e=") && f.includes("Spanwise c_l"),
	);
	expect(solved).toContain("3D Wing Prandtl Lifting-Line");
	expect(solved).toContain("NACA 2412");
	expect(solved).toContain("ISA h=1500m");
	expect(solved).toContain("Loads: L=");
	expect(solved).toContain("Stall: cl=");
	expect(solved).toContain("Spanwise c_l");

	// Switch to preset 4 (Elliptic Ref) -> analytical Oswald efficiency e = 1.0000 and η_CP = 0.4244
	press("4");
	const elliptic = await waitForFrame(
		(f) => f.includes("Oswald e=1.0000") && f.includes("η_CP=0.4244"),
	);
	expect(elliptic).toContain("Oswald e=1.0000");
	expect(elliptic).toContain("η_CP=0.4244");

	// Toggle 3D polar sweep with 'p'
	press("p");
	const withPolar = await waitForFrame((f) => f.includes("3D Polar: CL_α="));
	expect(withPolar).toContain("3D Polar: CL_α=");
	expect(withPolar).toContain("(L/D)max=");

	// Esc closes overlay cleanly
	press("\x1b");
	await setup.flush();
	expect(state.wingLltOpen).toBe(false);
	expect(topOverlayScope()).toBeNull();
});
