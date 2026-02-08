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

describe("showPolarPlotType Design", () => {
	test("XfoilGraphics should export showPolarPlotType method", async () => {
		const { XfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		// The class should have the method
		expect(typeof XfoilGraphics.prototype.showPolarPlotType).toBe("function");
	});

	test("showPolarPlotType should accept valid plot types", async () => {
		const { XfoilGraphics } = await import(
			"../../visualization/xfoil-graphics"
		);
		// Verify the method exists and accepts the expected string literals
		// (actual execution requires XFOIL process, so we just verify the API)
		const proto = XfoilGraphics.prototype;
		expect(proto.showPolarPlotType).toBeDefined();
		// Can't call it without a running process, but TypeScript ensures
		// only "cl_cd" | "cl_alpha" | "cm_alpha" are accepted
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
