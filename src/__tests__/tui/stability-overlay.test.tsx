import { afterEach, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createAirfoil } from "../../core/airfoil";
import { findCommand } from "../../tui/components/CommandMode";
import { StabilityOverlay } from "../../tui/components/StabilityOverlay";
import {
	anyBlockingOverlayOpen,
	closeStability,
	openStability,
	selectAirfoil,
	state,
	topOverlayScope,
} from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	closeStability();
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

test("CommandMode registers :stability and :trim", () => {
	expect(findCommand("stability")?.name).toBe("stability");
	expect(findCommand("trim")?.name).toBe("stability");
});

test("StabilityOverlay solves conventional GA Trainer, switches to Canard preset, and closes on Esc", async () => {
	selectAirfoil(createAirfoil("NACA 2412"));
	openStability();
	expect(topOverlayScope()).toBe("stability");
	expect(anyBlockingOverlayOpen()).toBe(true);

	setup = await testRender(() => <StabilityOverlay engine="analytical" />, {
		width: 116,
		height: 34,
	});

	const convFrame = await waitForFrame(
		(f) => f.includes("conventional-tail") && f.includes("CG Envelope:") && f.includes("Trim @ CL="),
	);
	expect(convFrame).toContain("Longitudinal Static Stability & Trim");
	expect(convFrame).toContain("conventional-tail");
	expect(convFrame).toContain("x_np=");
	expect(convFrame).toContain("CG Envelope:");
	expect(convFrame).toContain("Trim @ CL=0.5");

	// Switch to preset 4 (Canard)
	press("4");
	const canardFrame = await waitForFrame((f) => f.includes("canard") && f.includes("dε/dα=0.000"));
	expect(canardFrame).toContain("canard");
	expect(canardFrame).toContain("dε/dα=0.000");

	press("\x1b");
	await setup.flush();
	expect(state.stabilityOpen).toBe(false);
	expect(topOverlayScope()).toBeNull();
});
