/**
 * DesignCompare stale-load guard — a list load that resolves AFTER the
 * overlay was closed and reopened must not overwrite the new session's
 * selection. `loadSnapshots` is injected as a prop so the race is
 * deterministic without process-global module monkeypatching: the first call
 * is gated on a manually-released promise, later calls read the live dir.
 *
 * Filesystem is isolated via AEROTUI_SNAPSHOT_DIR; the real save/list
 * functions run for the seeds and live reads.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TestRendererSetup } from "@opentui/core/testing";
import { testRender } from "@opentui/solid";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DesignCompare } from "../../tui/components/design/DesignCompare";
import { TUI_RENDER_OPTIONS } from "../../tui/renderer-options";
import {
	closeDesignCompare,
	openDesignCompare,
} from "../../tui/stores/appStore";
import {
	type DesignSnapshot,
	listSnapshots,
	saveSnapshot,
} from "../../tui/design-snapshots";
import { generateNACA4 } from "../../core/airfoil";

let setup: TestRendererSetup | undefined;
let snapDir: string;

// Controlled listSnapshots: the FIRST call is gated (released by the test);
// every later call reads the live store.
let listCalls = 0;
let releaseFirst: ((list: DesignSnapshot[]) => void) | null = null;

function controlledLoadSnapshots(): Promise<DesignSnapshot[]> {
	listCalls++;
	if (listCalls === 1) {
		return new Promise((resolve) => {
			releaseFirst = resolve;
		});
	}
	return listSnapshots();
}

beforeEach(async () => {
	listCalls = 0;
	releaseFirst = null;
	snapDir = await mkdtemp(join(tmpdir(), "aerotui-snap-stale-"));
	process.env.AEROTUI_SNAPSHOT_DIR = snapDir;
});

afterEach(async () => {
	setup?.renderer.destroy?.();
	setup = undefined;
	closeDesignCompare();
	delete process.env.AEROTUI_SNAPSHOT_DIR;
	await rm(snapDir, { recursive: true, force: true });
});

async function mount(): Promise<void> {
	setup = await testRender(
		() => (
			<box width={120} height={40} flexDirection="column">
				<DesignCompare loadSnapshots={controlledLoadSnapshots} />
			</box>
		),
		{ ...TUI_RENDER_OPTIONS, width: 120, height: 40 },
	);
	await settle();
}

async function settle(): Promise<void> {
	await setup?.flush();
	await new Promise((resolve) => setTimeout(resolve, 10));
	await setup?.flush();
}

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() <= deadline) {
		await setup?.flush();
		if (predicate()) return;
		await Bun.sleep(25);
	}
	throw new Error(
		`timed out waiting for DesignCompare state after ${timeoutMs}ms; last frame:\n${setup?.captureCharFrame() ?? "<renderer unavailable>"}`,
	);
}

describe("DesignCompare stale list completion", () => {
	test("a load from a closed session never overwrites the reopened selection", async () => {
		// Session 1's store: two snapshots.
		await saveSnapshot(generateNACA4("0012"), { now: 1000 });
		await saveSnapshot(generateNACA4("2412"), { now: 900 });
		// The list session 1 was loading — captured BEFORE the third snapshot exists.
		const staleList = await listSnapshots();
		expect(staleList.length).toBe(2);

		await mount();
		openDesignCompare(); // session 1 load starts — gated, not resolved
		await waitFor(() => releaseFirst !== null);
		closeDesignCompare();
		await setup?.flush();

		// A third snapshot lands while closed and becomes the NEWEST.
		await saveSnapshot(generateNACA4("4412"), { now: 2000 });
		openDesignCompare(); // session 2 load resolves immediately
		await waitFor(() => {
			const frame = setup?.captureCharFrame() ?? "";
			return frame.includes("B · NACA 4412") && frame.includes("A · NACA 0012");
		});
		expect(setup?.captureCharFrame()).toContain("B · NACA 4412");
		expect(setup?.captureCharFrame()).toContain("A · NACA 0012");

		// NOW the stale session-1 list completes — it must be discarded, not
		// re-selected (old defaults would be B=0012 / A=2412).
		releaseFirst!(staleList);
		await Promise.resolve();
		await setup?.flush();
		const frame = setup!.captureCharFrame();
		expect(frame).toContain("B · NACA 4412");
		expect(frame).toContain("A · NACA 0012");
		// The reopened list still shows the newly-added snapshot in the header.
		expect(frame).toContain("B · NACA 4412 ·");
	});
});
