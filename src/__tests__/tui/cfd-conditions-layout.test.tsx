import { afterEach, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { Layout } from "../../tui/components/Layout";
import { CfdTab } from "../../tui/tabs/CfdTab";
import { deselectPanel, focusAndEngagePanel, setActiveTab } from "../../tui/stores/appStore";
import { createCfdControlsStore, type CfdControlsStore } from "../../tui/stores/cfdControlsStore";

let setup: TestRendererSetup | undefined;
let store: CfdControlsStore;

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	deselectPanel();
	void store?.dispose();
});

async function settle(): Promise<void> {
	await setup!.flush();
	await new Promise((resolve) => setTimeout(resolve, 10));
	await setup!.flush();
}

function press(sequence: string): void {
	const key = parseKeypress(sequence, { useKittyKeyboard: true });
	if (!key) throw new Error(`Cannot parse ${sequence}`);
	setup!.renderer.keyInput.processParsedKey(key);
}

for (const [width, height] of [[80, 24], [100, 30], [120, 40], [160, 40]]) {
	test(`${width}x${height}: editing and wraparound navigation keep complete CFD controls visible`, async () => {
		setActiveTab("cfd");
		focusAndEngagePanel("browser");
		store = createCfdControlsStore({ detect: async () => { throw new Error("No tools in layout fixture"); } });
		setup = await testRender(() => {
			const cfd = CfdTab(store);
			return <Layout leftPanel={cfd.browser} centerPanel={<text>Preview</text>} rightPanel={<text>Results</text>} tabBar={<text>Tabs</text>} statusBar={<text>Status</text>} />;
		}, { width, height });
		await settle();
		expect(setup.captureCharFrame()).toContain("Backend: Auto");
		press("j"); press("j"); press("j");
		press("l");
		await settle();
		expect(store.settings().alpha).toBe(5.5);
		let frame = setup.captureCharFrame();
		expect(frame).toContain("› alpha");
		expect(frame).toContain("5.5°");
		press("k"); press("k"); press("k");
		press("k"); // wrap from the first condition to the final one
		await settle();
		frame = setup.captureCharFrame();
		expect(frame).toContain("› reference case");
		expect(frame).toContain("published case");
		expect(frame).toContain("Status");
	});
}
