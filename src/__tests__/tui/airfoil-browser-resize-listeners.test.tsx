import { afterEach, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { AirfoilBrowser } from "../../tui/components/AirfoilBrowser";
import { resetChatStore } from "../../../tests/golden/renderFrame";
import { useAirfoilBrowserDatabase } from "./airfoil-browser-fixture";

useAirfoilBrowserDatabase();

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy?.();
	setup = undefined;
	resetChatStore();
});

test("shares one resize subscription across visible airfoil rows", async () => {
	resetChatStore();
	setup = await testRender(() => <AirfoilBrowser />, { width: 120, height: 40 });
	await setup.flush();

	expect(setup.renderer.listenerCount("resize")).toBe(1);
});
