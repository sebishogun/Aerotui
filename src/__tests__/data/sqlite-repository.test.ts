/**
 * SQLite airfoil store tests (gaps audit #5) — the previously-untested
 * persistence layer, run against a throwaway database in a temp directory
 * (AEROTUI_DB_DIR override; the user's real ~/.aerotui store is never
 * touched). Schema-only init via createSchema — no embedded/UIUC seeding —
 * so the tests are fast and the counts deterministic.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dbDir = mkdtempSync(join(tmpdir(), "aerotui-db-test-"));
process.env.AEROTUI_DB_DIR = dbDir;

// Import AFTER the env override so the lazy singleton opens the temp store.
import {
	CURRENT_SCHEMA_VERSION,
	closeDatabase,
	getDatabasePath,
	getSchemaVersion,
	isDatabaseInitialized,
	setSchemaVersion,
} from "../../data/sqlite/connection";
import { createSchema, getTableCounts } from "../../data/sqlite/schema";
import {
	AirfoilRepository,
	resetRepositoryForTests,
} from "../../data/sqlite/repository";
import type { InsertAirfoilParams } from "../../data/sqlite/types";

function params(id: string, name: string, category = "symmetric"): InsertAirfoilParams {
	return {
		id,
		name,
		source: "test",
		category,
		description: `${name} test entry`,
		design_re: null,
		design_cl: null,
		design_mach: null,
		max_thickness: 0.12,
		max_thickness_location: 0.3,
		max_camber: 0,
		max_camber_location: null,
		has_coordinates: 0,
		has_kulfan: 0,
		search_text: `${name} ${category}`.toLowerCase(),
	};
}

const repo = new AirfoilRepository();

beforeAll(() => {
	// bun test reuses worker processes across files: a previous file may have
	// opened the SQLite singleton before this module's AEROTUI_DB_DIR override
	// took effect, binding it to the host store. Drop that ambient connection
	// first so createSchema() and every insert land in THIS temp store, never
	// the host — and rebuild the cached getRepository() singleton on the live
	// connection (see repository.ts:resetRepositoryForTests).
	closeDatabase();
	createSchema();
	setSchemaVersion(CURRENT_SCHEMA_VERSION);
	resetRepositoryForTests();
});

afterAll(() => {
	closeDatabase();
	rmSync(dbDir, { recursive: true, force: true });
});

describe("connection + schema (temp AEROTUI_DB_DIR)", () => {
	test("store lives in the overridden directory, never ~/.aerotui", () => {
		expect(getDatabasePath().startsWith(dbDir)).toBe(true);
	});

	test("schema initialized at the current version with all tables", () => {
		expect(isDatabaseInitialized()).toBe(true);
		expect(getSchemaVersion()).toBe(CURRENT_SCHEMA_VERSION);
		const counts = getTableCounts();
		expect(Object.keys(counts)).toContain("airfoils");
	});
});

describe("AirfoilRepository CRUD", () => {
	test("insert → getById/getFullAirfoil round-trip with coordinates, kulfan and tags", () => {
		repo.insert(
			params("naca0012", "NACA 0012"),
			{ x: [1, 0.5, 0, 0.5, 1], y: [0.001, 0.05, 0, -0.05, -0.001] },
			{ upper_weights: [0.1, 0.2], lower_weights: [-0.1, -0.2], leading_edge_weight: 0, TE_thickness: 0 },
			["symmetric", "classic"],
		);
		const row = repo.getById("naca0012");
		expect(row?.name).toBe("NACA 0012");

		const full = repo.getFullAirfoil("naca0012");
		expect(full?.coordinates?.x).toHaveLength(5);
		expect(full?.kulfan?.upper_weights).toEqual([0.1, 0.2]);
		expect(repo.getTags("naca0012").sort()).toEqual(["classic", "symmetric"]);
	});

	test("count reflects inserts; delete removes and reports", () => {
		const before = repo.count();
		repo.insert(params("tmp-foil", "Temp Foil"));
		expect(repo.count()).toBe(before + 1);
		expect(repo.delete("tmp-foil")).toBe(true);
		expect(repo.count()).toBe(before);
		expect(repo.getById("tmp-foil")).toBeNull();
		expect(repo.delete("tmp-foil")).toBe(false); // already gone
	});

	test("insert is upsert — same id replaces, not duplicates", () => {
		repo.insert(params("clark-y", "Clark Y", "cambered"));
		const before = repo.count();
		repo.insert(params("clark-y", "Clark Y (rev)", "cambered"));
		expect(repo.count()).toBe(before);
		expect(repo.getById("clark-y")?.name).toBe("Clark Y (rev)");
	});

	test("filter by category and search find the inserted entries", () => {
		repo.insert(params("e423", "Eppler 423", "high-lift"));
		const filtered = repo.filter({ categories: ["high-lift"] });
		expect(filtered.map((r) => r.id)).toContain("e423");
		const hits = repo.search({ query: "naca" });
		expect(hits.map((r) => r.id)).toContain("naca0012");
	});
});
