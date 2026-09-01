/**
 * Vault Module Tests
 *
 * Tests for polar storage, retrieval, and workspace management
 */

import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VaultManager } from "../../core/vault";
import { createStoredPolar } from "../../core/workspace";
import { generateMockAirfoil, generateMockPolar, isValidPolar } from "../utils/test-helpers";

// =============================================================================
// Test Setup
// =============================================================================

const TEST_WORKSPACE_PATH = "/tmp/aerotui-vault-test";

function cleanupTestWorkspace() {
	if (existsSync(TEST_WORKSPACE_PATH)) {
		rmSync(TEST_WORKSPACE_PATH, { recursive: true, force: true });
	}
}

// =============================================================================
// Workspace Management Tests
// =============================================================================

describe("Workspace Management", () => {
	let vault: VaultManager;

	beforeEach(() => {
		cleanupTestWorkspace();
		vault = new VaultManager(TEST_WORKSPACE_PATH);
	});

	afterEach(() => {
		cleanupTestWorkspace();
	});

	test("initializeWorkspace creates directory structure", async () => {
		await vault.initializeWorkspace("Test Workspace");

		expect(existsSync(TEST_WORKSPACE_PATH)).toBe(true);
		expect(existsSync(join(TEST_WORKSPACE_PATH, "airfoils"))).toBe(true);
		expect(existsSync(join(TEST_WORKSPACE_PATH, "polars"))).toBe(true);
		expect(existsSync(join(TEST_WORKSPACE_PATH, "history"))).toBe(true);
		expect(existsSync(join(TEST_WORKSPACE_PATH, "exports"))).toBe(true);
	});

	test("initializeWorkspace creates config file", async () => {
		await vault.initializeWorkspace("Test Workspace");

		const configPath = join(TEST_WORKSPACE_PATH, "aerotui.json");
		expect(existsSync(configPath)).toBe(true);
	});

	test("loadWorkspace returns null for non-existent workspace", async () => {
		const result = await vault.loadWorkspace();
		expect(result).toBeNull();
	});

	test("loadWorkspace loads existing workspace", async () => {
		await vault.initializeWorkspace("Test Workspace");

		// Create new vault instance and load
		const newVault = new VaultManager(TEST_WORKSPACE_PATH);
		const workspace = await newVault.loadWorkspace();

		expect(workspace).not.toBeNull();
		expect(workspace?.name).toBe("Test Workspace");
	});

	test("getWorkspace returns current workspace", async () => {
		await vault.initializeWorkspace("Test Workspace");

		const workspace = vault.getWorkspace();
		expect(workspace).not.toBeNull();
		expect(workspace?.name).toBe("Test Workspace");
	});
});

// =============================================================================
// Airfoil Storage Tests
// =============================================================================

describe("Airfoil Storage", () => {
	let vault: VaultManager;

	beforeEach(async () => {
		cleanupTestWorkspace();
		vault = new VaultManager(TEST_WORKSPACE_PATH);
		await vault.initializeWorkspace("Test Workspace");
	});

	afterEach(() => {
		cleanupTestWorkspace();
	});

	test("importAirfoil stores airfoil", async () => {
		const airfoil = generateMockAirfoil("Test Airfoil");

		const history = await vault.importAirfoil(airfoil);

		expect(history).toBeDefined();
		expect(history.name).toBe("Test Airfoil");
		expect(history.rootId).toBe(airfoil.id);
	});

	test("listAirfoils returns imported airfoils", async () => {
		const airfoil1 = generateMockAirfoil("Airfoil 1");
		const airfoil2 = generateMockAirfoil("Airfoil 2");

		await vault.importAirfoil(airfoil1);
		await vault.importAirfoil(airfoil2);

		const list = vault.listAirfoils();

		expect(list.length).toBe(2);
		expect(list.some((a) => a.name === "Airfoil 1")).toBe(true);
		expect(list.some((a) => a.name === "Airfoil 2")).toBe(true);
	});

	test("airfoils persist across vault instances", async () => {
		const airfoil = generateMockAirfoil("Persistent Airfoil");
		await vault.importAirfoil(airfoil);

		// Create new vault and load
		const newVault = new VaultManager(TEST_WORKSPACE_PATH);
		await newVault.loadWorkspace();

		const list = newVault.listAirfoils();
		expect(list.some((a) => a.name === "Persistent Airfoil")).toBe(true);
	});
});

// =============================================================================
// Polar Storage Tests
// =============================================================================

describe("Polar Storage", () => {
	let vault: VaultManager;

	beforeEach(async () => {
		cleanupTestWorkspace();
		vault = new VaultManager(TEST_WORKSPACE_PATH);
		await vault.initializeWorkspace("Test Workspace");
	});

	afterEach(() => {
		cleanupTestWorkspace();
	});

	test("storePolar saves polar data", async () => {
		const polar = generateMockPolar();

		const stored = await vault.storePolar(polar, polar.airfoil.id, "Test notes");

		expect(stored).toBeDefined();
		expect(stored.id).toBeDefined();
		expect(stored.polar).toBeDefined();
		expect(stored.notes).toBe("Test notes");
	});

	test("storePolar saves polar with points", async () => {
		const polar = generateMockPolar();

		const stored = await vault.storePolar(polar, polar.airfoil.id);

		// Critical: verify points are stored
		expect(stored.polar.points).toBeDefined();
		expect(stored.polar.points.length).toBeGreaterThan(0);
		expect(stored.polar.points[0].alpha).toBeDefined();
		expect(stored.polar.points[0].CL).toBeDefined();
	});

	test("getPolar retrieves stored polar", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id);

		const retrieved = vault.getPolar(stored.id);

		expect(retrieved).not.toBeNull();
		expect(retrieved?.id).toBe(stored.id);
		expect(isValidPolar(retrieved!.polar)).toBe(true);
	});

	test("listPolars returns stored polars", async () => {
		const polar1 = generateMockPolar(undefined, 500000);
		const polar2 = generateMockPolar(undefined, 1000000);

		await vault.storePolar(polar1, polar1.airfoil.id);
		await vault.storePolar(polar2, polar2.airfoil.id);

		const list = vault.listPolars();

		expect(list.length).toBe(2);
	});

	test("re-storing the SAME polar dedups (update in place, no bloat)", async () => {
		const af = generateMockAirfoil();
		const polar = generateMockPolar(af, 1e6);

		const s1 = await vault.storePolar(polar, af.id, "first");
		await vault.storePolar(polar, af.id, "second"); // identical → dedup
		await vault.storePolar(polar, af.id, "third"); // identical → dedup

		expect(vault.listPolars().length).toBe(1); // was 3 before the fix
		// The entry keeps its original id; a re-store with a non-empty note UPDATES the
		// note (pass-9 #6 — the old behavior silently dropped a note typed in a later
		// save). A genuinely different polar stays separate.
		const kept = vault.listPolars()[0];
		expect(kept.id).toBe(s1.id);
		expect(kept.notes).toBe("third");
		// An empty re-store (auto-save) must NOT wipe the note.
		await vault.storePolar(polar, af.id, "");
		expect(vault.listPolars()[0].notes).toBe("third");

		await vault.storePolar(generateMockPolar(af, 2e6), af.id); // different Re
		expect(vault.listPolars().length).toBe(2);
	});

	test("listPolars returns sorted by date (newest first)", async () => {
		const polar1 = generateMockPolar();
		const polar2 = generateMockPolar();

		const stored1 = await vault.storePolar(polar1, polar1.airfoil.id);
		await new Promise((r) => setTimeout(r, 10)); // Small delay
		const stored2 = await vault.storePolar(polar2, polar2.airfoil.id);

		const list = vault.listPolars();

		expect(list[0].id).toBe(stored2.id); // Newer first
	});

	test("deletePolar removes polar", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id);

		const deleted = await vault.deletePolar(stored.id);

		expect(deleted).toBe(true);
		expect(vault.getPolar(stored.id)).toBeNull();
	});

	test("deletePolar removes files from disk", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id);

		const jsonPath = join(TEST_WORKSPACE_PATH, "polars", `${stored.id}.json`);
		const csvPath = join(TEST_WORKSPACE_PATH, "polars", `${stored.id}.csv`);

		// Files should exist before deletion
		expect(existsSync(jsonPath)).toBe(true);

		await vault.deletePolar(stored.id);

		// Files should be removed
		expect(existsSync(jsonPath)).toBe(false);
		expect(existsSync(csvPath)).toBe(false);
	});

	test("deletePolar returns false for non-existent polar", async () => {
		const deleted = await vault.deletePolar("non-existent-id");
		expect(deleted).toBe(false);
	});

	test("updatePolarMeta updates notes", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id, "Original notes");

		const updated = await vault.updatePolarMeta(stored.id, { notes: "Updated notes" });

		expect(updated?.notes).toBe("Updated notes");
	});

	test("a failed metadata write leaves memory and disk unchanged", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id, "Original notes");
		const polarsDir = join(TEST_WORKSPACE_PATH, "polars");
		const backupDir = join(TEST_WORKSPACE_PATH, "polars-backup");

		// Make the metadata target unwritable without mocking the persistence path:
		// replacing its parent directory with a file forces atomicWrite to reject.
		renameSync(polarsDir, backupDir);
		writeFileSync(polarsDir, "not a directory");
		try {
			await expect(
				vault.updatePolarMeta(stored.id, {
					notes: "Failed notes",
					tags: ["failed"],
					pinned: true,
				}),
			).rejects.toThrow();

			const inMemory = vault.getPolar(stored.id);
			expect(inMemory?.notes).toBe("Original notes");
			expect(inMemory?.tags).toEqual([]);
			expect(inMemory?.pinned).toBe(false);
		} finally {
			rmSync(polarsDir, { force: true });
			renameSync(backupDir, polarsDir);
		}

		const reloaded = new VaultManager(TEST_WORKSPACE_PATH);
		await reloaded.loadWorkspace();
		expect(reloaded.getPolar(stored.id)?.notes).toBe("Original notes");
	});

	test("updatePolarMeta updates pinned status", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id);

		const updated = await vault.updatePolarMeta(stored.id, { pinned: true });

		expect(updated?.pinned).toBe(true);
	});

	test("updated notes persist across vault instances", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id, "Original notes");

		await vault.updatePolarMeta(stored.id, { notes: "Updated notes" });

		// Create new vault and load
		const newVault = new VaultManager(TEST_WORKSPACE_PATH);
		await newVault.loadWorkspace();

		expect(newVault.getPolar(stored.id)?.notes).toBe("Updated notes");
	});

	test("a cleared note persists as an empty string across reload", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id, "Notes to clear");

		await vault.updatePolarMeta(stored.id, { notes: "" });

		const newVault = new VaultManager(TEST_WORKSPACE_PATH);
		await newVault.loadWorkspace();

		expect(newVault.getPolar(stored.id)?.notes).toBe("");
	});

	test("updatePolarMeta updates tags", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id);

		const updated = await vault.updatePolarMeta(stored.id, { tags: ["test", "validation"] });

		expect(updated?.tags).toContain("test");
		expect(updated?.tags).toContain("validation");
	});

	test("polars persist across vault instances", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id);

		// Create new vault and load
		const newVault = new VaultManager(TEST_WORKSPACE_PATH);
		await newVault.loadWorkspace();

		const retrieved = newVault.getPolar(stored.id);

		expect(retrieved).not.toBeNull();
		expect(retrieved?.polar.points.length).toBe(polar.points.length);
	});

	test("stored polar has computed characteristics", async () => {
		const polar = generateMockPolar();
		const stored = await vault.storePolar(polar, polar.airfoil.id);

		expect(stored.characteristics).toBeDefined();
		expect(typeof stored.characteristics?.CL_max).toBe("number");
		expect(typeof stored.characteristics?.LD_max).toBe("number");
	});

	test("listPolarsForAirfoil filters by airfoil", async () => {
		const airfoil1 = generateMockAirfoil("Airfoil 1");
		const airfoil2 = generateMockAirfoil("Airfoil 2");

		const polar1 = generateMockPolar(airfoil1, 500000);
		const polar2 = generateMockPolar(airfoil2, 500000);
		const polar3 = generateMockPolar(airfoil1, 1000000);

		await vault.storePolar(polar1, airfoil1.id);
		await vault.storePolar(polar2, airfoil2.id);
		await vault.storePolar(polar3, airfoil1.id);

		const list = vault.listPolarsForAirfoil(airfoil1.id);

		expect(list.length).toBe(2);
		expect(list.every((p) => p.polar.airfoil.id === airfoil1.id)).toBe(true);
	});
});

// =============================================================================
// Zero-Lift Interpolation Edge Cases
// =============================================================================

describe("Zero-lift interpolation (workspace characteristics)", () => {
	test("all-zero CL polar prefers the first exact zero-lift alpha", () => {
		const polar = generateMockPolar();
		polar.points = polar.points.map((p, i) => ({
			...p,
			alpha: -2 + i,
			CL: 0,
		}));
		const stored = createStoredPolar(polar, "v1");
		expect(Number.isFinite(stored.characteristics?.alpha_0)).toBe(true);
		// Every point is zero-lift; the first exact zero-lift alpha wins.
		expect(stored.characteristics?.alpha_0).toBe(-2);
	});

	test("duplicate-zero CL segment prefers the first exact zero-lift alpha", () => {
		const polar = generateMockPolar();
		polar.points = polar.points.slice(0, 3).map((p, i) => ({
			...p,
			alpha: [0, 1, 4][i],
			CL: [0, 0, 0.08][i],
		}));
		const stored = createStoredPolar(polar, "v1");
		// The first point has CL = 0 exactly — that alpha is the zero-lift alpha,
		// not the end of the flat run.
		expect(stored.characteristics?.alpha_0).toBe(0);
	});
});

// =============================================================================
// Polar Comparison Tests
// =============================================================================

describe("Polar Comparisons", () => {
	let vault: VaultManager;

	beforeEach(async () => {
		cleanupTestWorkspace();
		vault = new VaultManager(TEST_WORKSPACE_PATH);
		await vault.initializeWorkspace("Test Workspace");
	});

	afterEach(() => {
		cleanupTestWorkspace();
	});

	test("createComparison stores comparison set", async () => {
		const polar1 = generateMockPolar();
		const polar2 = generateMockPolar();

		const stored1 = await vault.storePolar(polar1, polar1.airfoil.id);
		const stored2 = await vault.storePolar(polar2, polar2.airfoil.id);

		const comparison = await vault.createComparison("Test Comparison", [stored1.id, stored2.id]);

		expect(comparison).toBeDefined();
		expect(comparison.name).toBe("Test Comparison");
		expect(comparison.polarIds.length).toBe(2);
	});

	test("listComparisons returns stored comparisons", async () => {
		const polar1 = generateMockPolar();
		const stored = await vault.storePolar(polar1, polar1.airfoil.id);

		await vault.createComparison("Comparison 1", [stored.id]);
		await vault.createComparison("Comparison 2", [stored.id]);

		const list = vault.listComparisons();

		expect(list.length).toBe(2);
	});
});

// =============================================================================
// Export Tests
// =============================================================================

describe("Export Functions", () => {
	let vault: VaultManager;

	beforeEach(async () => {
		cleanupTestWorkspace();
		vault = new VaultManager(TEST_WORKSPACE_PATH);
		await vault.initializeWorkspace("Test Workspace");
	});

	afterEach(() => {
		cleanupTestWorkspace();
	});

	test("exportAirfoil creates DAT file", async () => {
		const airfoil = generateMockAirfoil("Export Test");

		const filePath = await vault.exportAirfoil(airfoil, "test.dat", "dat");

		expect(existsSync(filePath)).toBe(true);
		expect(filePath.endsWith(".dat")).toBe(true);
	});

	test("exportAirfoil creates CSV file", async () => {
		const airfoil = generateMockAirfoil("Export Test");

		const filePath = await vault.exportAirfoil(airfoil, "test.csv", "csv");

		expect(existsSync(filePath)).toBe(true);
	});

	test("exportAirfoil creates JSON file", async () => {
		const airfoil = generateMockAirfoil("Export Test");

		const filePath = await vault.exportAirfoil(airfoil, "test.json", "json");

		expect(existsSync(filePath)).toBe(true);
	});

	test("exportPolar creates CSV file", async () => {
		const polar = generateMockPolar();

		const filePath = await vault.exportPolar(polar, "polar.csv", "csv");

		expect(existsSync(filePath)).toBe(true);
	});

	test("exportPolar creates XFOIL format file", async () => {
		const polar = generateMockPolar();

		const filePath = await vault.exportPolar(polar, "polar.txt", "xfoil");

		expect(existsSync(filePath)).toBe(true);

		// Read file and verify format
		const content = await Bun.file(filePath).text();
		expect(content.includes("XFOIL")).toBe(true);
	});
});

// =============================================================================
// Edge Cases
// =============================================================================

describe("Edge Cases", () => {
	let vault: VaultManager;

	beforeEach(async () => {
		cleanupTestWorkspace();
		vault = new VaultManager(TEST_WORKSPACE_PATH);
		await vault.initializeWorkspace("Test Workspace");
	});

	afterEach(() => {
		cleanupTestWorkspace();
	});

	test("handles empty workspace gracefully", async () => {
		const polars = vault.listPolars();
		const airfoils = vault.listAirfoils();

		expect(polars).toEqual([]);
		expect(airfoils).toEqual([]);
	});

	test("handles special characters in names", async () => {
		const airfoil = generateMockAirfoil("Test & Airfoil <Special>");

		const history = await vault.importAirfoil(airfoil);

		expect(history.name).toBe("Test & Airfoil <Special>");
	});

	test("handles very long notes", async () => {
		const polar = generateMockPolar();
		const longNotes = "A".repeat(10000);

		const stored = await vault.storePolar(polar, polar.airfoil.id, longNotes);

		expect(stored.notes.length).toBe(10000);
	});
});
