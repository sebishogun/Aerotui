/**
 * NeuralFoil bridge import side effects — the conflicting-signal-path fix.
 *
 * python-bridge.ts used to register module-level SIGINT/SIGTERM handlers that
 * called `process.exit()`: once the analysis router imported it, a real Ctrl-C
 * preempted the TUI's graceful shutdown with a raw exit. The bridge must now
 * register NO terminal-signal handlers (listener counts unchanged on import)
 * and contain no raw process.exit — the exit hook is the only process
 * registration it is allowed, and it must not own terminal signals.
 */

import { describe, expect, test } from "bun:test";
import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const BRIDGE_PATH = resolve(import.meta.dir, "../../analysis/neuralfoil/python-bridge.ts");
const TUI_ENTRY_PATH = resolve(import.meta.dir, "../../index.tsx");

describe("NeuralFoil bridge import side effects", () => {
	test("importing the bridge changes SIGINT/SIGTERM/SIGHUP listener counts by zero", async () => {
		// Count FIRST, then import: this file is the only one that runs before
		// the bridge has loaded (bun runs each file in a worker), so a module-
		// level handler registration would show up as a +1 delta here.
		const sigintBefore = getEventListeners(process, "SIGINT").length;
		const sigtermBefore = getEventListeners(process, "SIGTERM").length;
		const sighupBefore = getEventListeners(process, "SIGHUP").length;

		await import("../../analysis/neuralfoil/python-bridge");

		expect(getEventListeners(process, "SIGINT").length).toBe(sigintBefore);
		expect(getEventListeners(process, "SIGTERM").length).toBe(sigtermBefore);
		expect(getEventListeners(process, "SIGHUP").length).toBe(sighupBefore);
	});

	test("source guard: no raw process.exit in the bridge or the TUI entry/shutdown path", () => {
		for (const path of [BRIDGE_PATH, TUI_ENTRY_PATH]) {
			const source = readFileSync(path, "utf8");
			// Code lines only — comments may mention the banned call.
			expect(source).not.toMatch(/^(?!\s*(?:\/\/|\*)).*process\.exit\s*\(/m);
		}
	});
});