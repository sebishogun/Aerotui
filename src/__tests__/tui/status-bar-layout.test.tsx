import { afterEach, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { StatusBar } from "../../tui/components/StatusBar";
import { deselectPanel, selectFocusedPanel, setActiveTab, setError, setFocusedPanel, setStatusMessage } from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	deselectPanel();
	setStatusMessage(null);
	setError(null);
});

for (const width of [80, 100, 120, 160]) {
	test(`${width} columns: mode, location and essential hints remain separate`, async () => {
		setActiveTab("airfoils");
		setFocusedPanel("browser");
		setStatusMessage(null);
		setError(null);
		setup = await testRender(() => <StatusBar />, { width, height: 1 });
		await setup.flush();
		let frame = setup.captureCharFrame();
		expect(frame).toContain("NORMAL");
		expect(frame).toContain("[airfoils] › browser");
		expect(frame).toContain("Enter panel");
		expect(frame).toContain("? help");
		selectFocusedPanel();
		await setup.flush();
		frame = setup.captureCharFrame();
		expect(frame).toContain("LOCKED");
		expect(frame).toContain("[airfoils] ● browser");
		expect(frame).toContain("Esc release");
	});
}

test("long messages and errors cannot overwrite the active tab or mode", async () => {
	setActiveTab("airfoils");
	setFocusedPanel("browser");
	setStatusMessage("Saved ".repeat(80), false);
	setError("Solver failed ".repeat(80));
	setup = await testRender(() => <StatusBar />, { width: 80, height: 1 });
	await setup.flush();
	const frame = setup.captureCharFrame();
	expect(frame).toContain("NORMAL");
	expect(frame).toContain("[airfoils] › browser");
	expect(frame).toContain("ERR: Solver failed");
});
