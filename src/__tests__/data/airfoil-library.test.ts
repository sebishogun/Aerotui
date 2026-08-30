/**
 * Airfoil library slug-collision tests (audit round-1 finding 3): two
 * different display names that slugify to the same library id must not
 * silently replace one another via INSERT OR REPLACE. Run against a throwaway
 * database in a temp directory (AEROTUI_DB_DIR override; the user's real
 * ~/.aerotui store is never touched).
 *
 * Isolation: bun test reuses worker processes across files, and the SQLite
 * singleton binds to whatever directory the env had at FIRST open. A previous
 * file in the same worker may have opened the store (possibly the host)
 * before this module's override takes effect — an env override alone cannot
 * rebind. beforeAll simulates that ambient binding, then resets the ambient
 * connection and cached statements before the temp override is used.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ambientDir = mkdtempSync(join(tmpdir(), "aerotui-library-ambient-"));
const dbDir = mkdtempSync(join(tmpdir(), "aerotui-library-test-"));
process.env.AEROTUI_DB_DIR = ambientDir;

// Import AFTER the first env override. The singleton opens lazily, so no
// connection exists yet; the ambient simulation in beforeAll controls exactly
// when and where it binds.
import { generateNACA4 } from "../../core/airfoil";
import {
	airfoilLibraryId,
	saveAirfoilToLibrary,
} from "../../core/airfoil-library";
import {
	closeDatabase,
	getDatabase,
	getDatabaseInfo,
} from "../../data/sqlite/connection";
import { createSchema } from "../../data/sqlite/schema";
import {
	AirfoilRepository,
	resetRepositoryForTests,
} from "../../data/sqlite/repository";

const repo = new AirfoilRepository();

beforeAll(() => {
	// A previous file in this worker may have left the singleton bound to a
	// stale store (possibly the host). Drop that connection first so the
	// ambient simulation below is deterministic and never touches host data.
	closeDatabase();
	// Simulate a previous file that opened the store while AEROTUI_DB_DIR
	// pointed at the ambient dir: the singleton binds there, and a later env
	// override alone cannot rebind it.
	getDatabase();
	process.env.AEROTUI_DB_DIR = dbDir;
	// Reset the ambient connection and cached statements BEFORE the temp
	// override is used, so no schema or insert can reach the ambient/host store.
	closeDatabase();
	createSchema();
	resetRepositoryForTests();
});

afterAll(() => {
	closeDatabase();
	rmSync(ambientDir, { recursive: true, force: true });
	rmSync(dbDir, { recursive: true, force: true });
});

describe("airfoil library slug collisions", () => {
	test("same display name re-saves to the same id without error", () => {
		const first = saveAirfoilToLibrary(generateNACA4("2412"), "Foo Bar");
		expect(first.id).toBe("custom-foo-bar");

		// Stable re-save path: same logical name → same id, row updated in place.
		const second = saveAirfoilToLibrary(generateNACA4("2415"), "Foo Bar");
		expect(second.id).toBe("custom-foo-bar");
		expect(repo.getById("custom-foo-bar")?.name).toBe("Foo Bar");
	});

	test("colliding display names cannot silently replace the stored airfoil", () => {
		saveAirfoilToLibrary(generateNACA4("2412"), "Foo Bar");
		expect(airfoilLibraryId("Foo_Bar!")).toBe("custom-foo-bar");

		// A DIFFERENT airfoil (different id) saved under the colliding name must
		// be rejected — not silently replace the original.
		expect(() =>
			saveAirfoilToLibrary(generateNACA4("0012"), "Foo_Bar!"),
		).toThrow();

		// The original survives untouched.
		expect(repo.getById("custom-foo-bar")?.name).toBe("Foo Bar");
	});

	test("renaming the same logical airfoil updates in place, preserving its id", () => {
		const saved = saveAirfoilToLibrary(generateNACA4("2412"), "Foo Bar");
		expect(saved.id).toBe("custom-foo-bar");

		// The caller still holds the stored record (same id) — renaming it to a
		// slug-colliding display name is the same logical airfoil, allowed.
		const renamed = saveAirfoilToLibrary(
			{ ...saved, name: "Foo_Bar!" },
			"Foo_Bar!",
		);
		expect(renamed.id).toBe("custom-foo-bar");
		expect(repo.getById("custom-foo-bar")?.name).toBe("Foo_Bar!");
	});
});

describe("isolation from ambient connections (worker reuse)", () => {
	test("store is bound to the override dir after the ambient reset", () => {
		// Without the closeDatabase() reset this shows the ambient dir — the
		// env override alone cannot rebind the singleton.
		expect(getDatabaseInfo().path.startsWith(dbDir)).toBe(true);
	});

	test("ambient store never receives library writes", () => {
		const db = new Database(join(ambientDir, "airfoils.db"), { readonly: true });
		try {
			// The ambient store was opened (simulating a prior worker file) but
			// must have stayed untouched: no schema, hence no library rows.
			const table = db
				.query<{ name: string }, []>(
					"SELECT name FROM sqlite_master WHERE type='table' AND name='airfoils'",
				)
				.get();
			expect(table).toBeNull();
		} finally {
			db.close();
		}
	});
});