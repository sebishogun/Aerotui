import { afterEach, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { TABS, TabBar } from "../../tui/components/TabBar";
import { setActiveTab } from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	setActiveTab("airfoils");
});

test("the active arrow follows every tab without remounting the bar", async () => {
	setActiveTab("airfoils");
	setup = await testRender(() => <TabBar />, { width: 160, height: 3 });
	for (const tab of TABS) {
		setActiveTab(tab.id);
		await setup.flush();
		const row = setup.captureCharFrame().split("\n")[0]!;
		expect(row.match(/>/g)?.length).toBe(1);
		expect(row.slice(row.indexOf(">"))).toStartWith(`> [${tab.shortcut}] ${tab.label}`);
	}
});

for (const width of [80, 100, 120]) {
	test(`${width} columns: all eight tab names and shortcuts remain visible`, async () => {
		setup = await testRender(() => <TabBar />, { width, height: 3 });
		for (const tab of TABS) {
			setActiveTab(tab.id);
			await setup.flush();
			const row = setup.captureCharFrame().split("\n")[0]!;
			for (const destination of TABS) {
				expect(row).toContain(destination.label);
				expect(row).toContain(destination.shortcut);
			}
			expect(row.match(/>/g)?.length).toBe(1);
			expect(row.slice(row.indexOf(">"))).toMatch(new RegExp(`^> ?\\[?${tab.shortcut}\\]? ${tab.label}`));
		}
	});
}
