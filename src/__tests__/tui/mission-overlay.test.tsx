import { afterEach, expect, test } from "bun:test";
import { parseKeypress } from "@opentui/core";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { createAirfoil } from "../../core/airfoil";
import { findCommand } from "../../tui/components/CommandMode";
import { MissionOverlay } from "../../tui/components/MissionOverlay";
import {
	anyBlockingOverlayOpen,
	closeMission,
	openMission,
	selectAirfoil,
	state,
	topOverlayScope,
} from "../../tui/stores/appStore";

let setup: TestRendererSetup | undefined;

afterEach(() => {
	setup?.renderer.destroy();
	setup = undefined;
	closeMission();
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

test("CommandMode registers :mission and :breguet", () => {
	expect(findCommand("mission")?.name).toBe("mission");
	expect(findCommand("breguet")?.name).toBe("mission");
});

test("MissionOverlay computes live electric UAV mission, switches to Light Jet preset, and closes on Esc", async () => {
	selectAirfoil(createAirfoil("NACA 2412"));
	openMission();
	expect(topOverlayScope()).toBe("mission");
	expect(anyBlockingOverlayOpen()).toBe(true);

	setup = await testRender(() => <MissionOverlay engine="analytical" />, {
		width: 116,
		height: 34,
	});

	const electricFrame = await waitForFrame(
		(f) => f.includes("Best Range:") && f.includes("Best Endurance:") && f.includes("Power (█ req"),
	);
	expect(electricFrame).toContain("Mission Performance & Breguet");
	expect(electricFrame).toContain("electric");
	expect(electricFrame).toContain("Best Range:");
	expect(electricFrame).toContain("Best Endurance:");
	expect(electricFrame).toContain("Climb: RC=");

	// Switch to preset 4 (Light Jet)
	press("4");
	const jetFrame = await waitForFrame(
		(f) => f.includes("jet") && f.includes("ISA h=10000m"),
	);
	expect(jetFrame).toContain("jet");
	expect(jetFrame).toContain("ISA h=10000m");
	expect(jetFrame).toContain("16.0 kN");

	press("\x1b");
	await setup.flush();
	expect(state.missionOpen).toBe(false);
	expect(topOverlayScope()).toBeNull();
});
