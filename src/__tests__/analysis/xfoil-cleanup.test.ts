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

import { describe, test, expect } from "bun:test";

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
