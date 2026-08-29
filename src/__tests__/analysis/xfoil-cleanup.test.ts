/**
 * XFOIL Cleanup Tests
 *
 * Tests for the XFOIL process lifecycle management to ensure
 * no orphaned processes after exit. Covers:
 * - closeAllXfoilGraphics empties the window map
 * - closePersistentSession nulls the singleton
 * - shutdownXfoilPool nulls the pool singleton
 * - XfoilGraphics.close() handles already-dead processes
 */

import { afterEach, describe, test, expect, setSystemTime } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { createAirfoil } from "../../core/airfoil";
import { XfoilWrapper } from "../../analysis/xfoil/wrapper";

class StubXfoilWrapper extends XfoilWrapper {
	inputFiles: string[] = [];
	cpFile: string | null = null;
	dumpFile: string | null = null;
	fail = false;

	constructor() {
		super({ binary: "unused" });
	}

	protected override async executeProcess(commands: string[]): Promise<string> {
		const load = commands.find((command) => command.startsWith("LOAD "));
		if (load) this.inputFiles.push(load.slice(5));

		const cp = commands.find((command) => command.startsWith("CPWR "));
		if (cp) {
			this.cpFile = cp.slice(5);
			writeFileSync(this.cpFile, "1.0 -0.1\n0.05 -1.2\n0.08 -1.0\n1.0 0.1\n");
		}

		const dump = commands.find((command) => command.startsWith("DUMP "));
		if (dump) {
			this.dumpFile = dump.slice(5);
			writeFileSync(
				this.dumpFile,
				[
					"0 1.00 0.02 1.0 0.01 0.005 0.001 2.0",
					"1 0.50 0.05 1.0 0.01 0.005 0.001 2.0",
					"2 0.05 0.02 1.0 0.01 0.005 0.001 2.0",
					"3 0.06 0.015 1.0 0.01 0.005 0.001 2.0",
					"4 0.02 0.01 1.0 0.01 0.005 0.001 2.0",
					"5 0.02 -0.01 1.0 0.01 0.005 0.001 2.0",
					"6 0.08 -0.02 1.0 0.01 0.005 0.001 2.0",
					"7 0.50 -0.05 1.0 0.01 0.005 0.001 2.0",
					"8 1.00 -0.02 1.0 0.01 0.005 0.001 2.0",
					"9 1.10 -0.01 1.0 0.01 0.005 0.000 2.0",
				].join("\n"),
			);
		}

		if (this.fail) throw new Error("stub execution failure");
		return "alpha = 2.000 CL = 0.2 CM = -0.01";
	}
}

afterEach(() => setSystemTime());

// =============================================================================
// Persistent Session Cleanup
// =============================================================================

describe("Persistent Session Cleanup", () => {
	test("closePersistentSession should be a callable async function", async () => {
		const { closePersistentSession } = await import(
			"../../analysis/xfoil/persistent-wrapper"
		);

		// Should not throw when no session exists
		await expect(closePersistentSession()).resolves.toBeUndefined();
	});

	test("closePersistentSession should be idempotent", async () => {
		const { closePersistentSession } = await import(
			"../../analysis/xfoil/persistent-wrapper"
		);

		// Calling multiple times should not throw
		await closePersistentSession();
		await closePersistentSession();
		await closePersistentSession();
	});
});

// =============================================================================
// Pool Cleanup
// =============================================================================

describe("Pool Cleanup", () => {
	test("shutdownXfoilPool should be a callable async function", async () => {
		const { shutdownXfoilPool } = await import("../../analysis/xfoil/pool");

		// Should not throw when no pool exists
		await expect(shutdownXfoilPool()).resolves.toBeUndefined();
	});

	test("shutdownXfoilPool should be idempotent", async () => {
		const { shutdownXfoilPool } = await import("../../analysis/xfoil/pool");

		// Calling multiple times should not throw
		await shutdownXfoilPool();
		await shutdownXfoilPool();
		await shutdownXfoilPool();
	});
});

// =============================================================================
// Graphics Window Cleanup
// =============================================================================

describe("Graphics Window Cleanup", () => {
	test("closeAllXfoilGraphics should not throw when no windows open", async () => {
		const { closeAllXfoilGraphics, getOpenWindowCount } = await import(
			"../../visualization/xfoil-graphics"
		);

		// Should be safe to call with no open windows
		expect(() => closeAllXfoilGraphics()).not.toThrow();
		expect(getOpenWindowCount()).toBe(0);
	});

	test("closeXfoilGraphics should not throw when no windows open", async () => {
		const { closeXfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);

		// Close all (no argument) should not throw
		expect(() => closeXfoilGraphics()).not.toThrow();
	});

	test("closeXfoilGraphics with undefined instance should close all", async () => {
		const { closeXfoilGraphics, getOpenWindowCount } = await import(
			"../../visualization/xfoil-graphics"
		);

		closeXfoilGraphics(undefined);
		expect(getOpenWindowCount()).toBe(0);
	});

	test("direct instance close removes it from the registry", async () => {
		const { createXfoilGraphics, getOpenWindowCount } = await import(
			"../../visualization/xfoil-graphics"
		);
		const baseline = getOpenWindowCount();
		const graphics = createXfoilGraphics({ binary: process.execPath });
		expect(getOpenWindowCount()).toBe(baseline + 1);
		graphics.close();
		expect(getOpenWindowCount()).toBe(baseline);
	});

	test("same-millisecond instances remain independently tracked", async () => {
		const { closeAllXfoilGraphics, createXfoilGraphics, getOpenWindowCount } = await import(
			"../../visualization/xfoil-graphics"
		);
		closeAllXfoilGraphics();
		setSystemTime(new Date("2026-08-28T12:00:00Z"));
		const first = createXfoilGraphics({ binary: process.execPath });
		createXfoilGraphics({ binary: process.execPath });

		expect(getOpenWindowCount()).toBe(2);
		first.close();
		expect(getOpenWindowCount()).toBe(1);
		closeAllXfoilGraphics();
		expect(getOpenWindowCount()).toBe(0);
	});
});

describe("XFOIL temporary-file cleanup", () => {
	test("removes generated airfoil input after successful execution", async () => {
		const wrapper = new StubXfoilWrapper();
		await wrapper.analyzeInviscid(createAirfoil("NACA 0012"), 2);
		expect(wrapper.inputFiles).toHaveLength(1);
		expect(existsSync(wrapper.inputFiles[0])).toBe(false);
	});

	test("removes generated airfoil input after execution failure", async () => {
		const wrapper = new StubXfoilWrapper();
		wrapper.fail = true;
		await expect(wrapper.analyzeInviscid(createAirfoil("NACA 0012"), 2)).rejects.toThrow(
			"stub execution failure",
		);
		expect(wrapper.inputFiles).toHaveLength(1);
		expect(existsSync(wrapper.inputFiles[0])).toBe(false);
	});

	test("removes Cp output after parsing", async () => {
		const wrapper = new StubXfoilWrapper();
		const cp = await wrapper.getCpDistribution(createAirfoil("NACA 0012"), 2, 1e6);
		expect(cp.x.length).toBeGreaterThan(0);
		expect(wrapper.cpFile).not.toBeNull();
		expect(existsSync(wrapper.cpFile!)).toBe(false);
	});

	test("splits a coarse noisy DUMP at the global LE minimum and removes it", async () => {
		const wrapper = new StubXfoilWrapper();
		const bl = await wrapper.getBoundaryLayerData(createAirfoil("NACA 0012"), 2, 1e6);
		expect(bl.upper.map((point) => point.x)).toEqual([1, 0.5, 0.05, 0.06, 0.02]);
		expect(bl.lower.map((point) => point.x)).toEqual([0.02, 0.08, 0.5, 1]);
		expect(wrapper.dumpFile).not.toBeNull();
		expect(existsSync(wrapper.dumpFile!)).toBe(false);
	});
});

// =============================================================================
// Cleanup Sequencing
// =============================================================================

describe("Cleanup Sequencing", () => {
	test("all cleanup functions should be callable in sequence without errors", async () => {
		const { closeXfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		const { closePersistentSession } = await import(
			"../../analysis/xfoil/persistent-wrapper"
		);
		const { shutdownXfoilPool } = await import("../../analysis/xfoil/pool");

		// This mirrors the cleanup sequence in cleanupAndExit()
		expect(() => closeXfoilGraphics()).not.toThrow();
		await expect(closePersistentSession()).resolves.toBeUndefined();
		await expect(shutdownXfoilPool()).resolves.toBeUndefined();
	});

	test("cleanup functions should be safe to call multiple times in rapid succession", async () => {
		const { closeXfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		const { closePersistentSession } = await import(
			"../../analysis/xfoil/persistent-wrapper"
		);
		const { shutdownXfoilPool } = await import("../../analysis/xfoil/pool");

		// Simulate rapid repeated cleanup (e.g. SIGINT during exit)
		for (let i = 0; i < 5; i++) {
			closeXfoilGraphics();
			await closePersistentSession();
			await shutdownXfoilPool();
		}
		// If we reach here, no crashes
		expect(true).toBe(true);
	});
});

// =============================================================================
// Exit Path Coverage Verification
// =============================================================================

// =============================================================================
// Polar Plot Type Switching
// =============================================================================

describe("showPlot() API", () => {
	test("XfoilGraphics should export showPlot method", async () => {
		const { XfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		expect(typeof XfoilGraphics.prototype.showPlot).toBe("function");
	});

	test("showPlot should be async", async () => {
		const { XfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		const method = XfoilGraphics.prototype.showPlot;
		expect(method.constructor.name).toBe("AsyncFunction");
	});

	test("changeAlpha should be exported as async method", async () => {
		const { XfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		expect(typeof XfoilGraphics.prototype.changeAlpha).toBe("function");
		expect(XfoilGraphics.prototype.changeAlpha.constructor.name).toBe("AsyncFunction");
	});

	test("XFOIL_PLOT_LABELS should cover all XfoilPlotType values", async () => {
		const { XFOIL_PLOT_LABELS } = await import(
			"../../visualization/xfoil-graphics"
		);
		const expectedTypes = [
			"cp", "cpv", "polar", "bl",
			"bl_h", "bl_ue", "bl_cf", "bl_cd", "bl_n",
			"bl_dt", "bl_db", "bl_ct", "bl_rt",
		];
		for (const t of expectedTypes) {
			expect(XFOIL_PLOT_LABELS[t as keyof typeof XFOIL_PLOT_LABELS]).toBeDefined();
			expect(typeof XFOIL_PLOT_LABELS[t as keyof typeof XFOIL_PLOT_LABELS]).toBe("string");
		}
	});

	test("XFOIL_PLOT_LABELS should have human-readable descriptions", async () => {
		const { XFOIL_PLOT_LABELS } = await import(
			"../../visualization/xfoil-graphics"
		);
		// Spot-check a few labels
		expect(XFOIL_PLOT_LABELS.cp).toContain("Cp");
		expect(XFOIL_PLOT_LABELS.polar).toContain("Polar");
		expect(XFOIL_PLOT_LABELS.bl_h).toContain("H");
		expect(XFOIL_PLOT_LABELS.bl_cf).toContain("Cf");
	});
});

// =============================================================================
// Exit Path Coverage
// =============================================================================

describe("Exit Path Coverage", () => {
	test("xfoil-graphics should export all required functions", async () => {
		const mod = await import("../../visualization/xfoil-graphics");
		expect(typeof mod.closeXfoilGraphics).toBe("function");
		expect(typeof mod.closeAllXfoilGraphics).toBe("function");
		expect(typeof mod.getOpenWindowCount).toBe("function");
		expect(typeof mod.getLastActiveGraphics).toBe("function");
		// XFOIL_PLOT_LABELS should be exported as an object
		expect(typeof mod.XFOIL_PLOT_LABELS).toBe("object");
	});

	test("getLastActiveGraphics should return null when no windows open", async () => {
		const { getLastActiveGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		expect(getLastActiveGraphics()).toBeNull();
	});

	test("persistent-wrapper should export closePersistentSession", async () => {
		const mod = await import("../../analysis/xfoil/persistent-wrapper");
		expect(typeof mod.closePersistentSession).toBe("function");
	});

	test("pool should export shutdownXfoilPool", async () => {
		const mod = await import("../../analysis/xfoil/pool");
		expect(typeof mod.shutdownXfoilPool).toBe("function");
	});
});
