/**
 * SQLite Database Schema
 * Table definitions, indexes, and migration system
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
	CURRENT_SCHEMA_VERSION,
	getDatabase,
	getSchemaVersion,
	setSchemaVersion,
	withTransaction,
} from "./connection";

// =============================================================================
// Schema SQL
// =============================================================================

/**
 * Core airfoils table - stores metadata
 */
const CREATE_AIRFOILS_TABLE = `
CREATE TABLE IF NOT EXISTS airfoils (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT,
    
    -- Design conditions
    design_re REAL,
    design_cl REAL,
    design_mach REAL,
    
    -- Computed geometry metadata (for fast filtering)
    max_thickness REAL,
    max_thickness_location REAL,
    max_camber REAL,
    max_camber_location REAL,
    
    -- Flags for optional data
    has_coordinates INTEGER DEFAULT 0,
    has_kulfan INTEGER DEFAULT 0,
    
    -- Searchable text (for FTS)
    search_text TEXT,
    
    -- Timestamps
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
)
`;

/**
 * Coordinates table - stores coordinate arrays as BLOBs
 * Separated for efficiency (large data, often not needed)
 */
const CREATE_COORDINATES_TABLE = `
CREATE TABLE IF NOT EXISTS airfoil_coordinates (
    airfoil_id TEXT PRIMARY KEY,
    x_coords BLOB NOT NULL,
    y_coords BLOB NOT NULL,
    point_count INTEGER NOT NULL,
    format TEXT DEFAULT 'selig',
    FOREIGN KEY (airfoil_id) REFERENCES airfoils(id) ON DELETE CASCADE
)
`;

/**
 * Kulfan parameters table - stores CST parameters
 * Separated because not all airfoils have fitted Kulfan
 */
const CREATE_KULFAN_TABLE = `
CREATE TABLE IF NOT EXISTS airfoil_kulfan (
    airfoil_id TEXT PRIMARY KEY,
    upper_weights BLOB NOT NULL,
    lower_weights BLOB NOT NULL,
    leading_edge_weight REAL NOT NULL,
    te_thickness REAL NOT NULL,
    FOREIGN KEY (airfoil_id) REFERENCES airfoils(id) ON DELETE CASCADE
)
`;

/**
 * Tags table for flexible categorization
 */
const CREATE_TAGS_TABLE = `
CREATE TABLE IF NOT EXISTS airfoil_tags (
    airfoil_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (airfoil_id, tag),
    FOREIGN KEY (airfoil_id) REFERENCES airfoils(id) ON DELETE CASCADE
)
`;

/**
 * Full-text search virtual table
 */
const CREATE_FTS_TABLE = `
CREATE VIRTUAL TABLE IF NOT EXISTS airfoils_fts USING fts5(
    name,
    description,
    source,
    category,
    content='airfoils',
    content_rowid='rowid'
)
`;

/**
 * Triggers to keep FTS in sync
 */
const CREATE_FTS_INSERT_TRIGGER = `
CREATE TRIGGER IF NOT EXISTS airfoils_ai AFTER INSERT ON airfoils BEGIN
    INSERT INTO airfoils_fts(rowid, name, description, source, category)
    VALUES (NEW.rowid, NEW.name, NEW.description, NEW.source, NEW.category);
END
`;

const CREATE_FTS_DELETE_TRIGGER = `
CREATE TRIGGER IF NOT EXISTS airfoils_ad AFTER DELETE ON airfoils BEGIN
    INSERT INTO airfoils_fts(airfoils_fts, rowid, name, description, source, category)
    VALUES ('delete', OLD.rowid, OLD.name, OLD.description, OLD.source, OLD.category);
END
`;

const CREATE_FTS_UPDATE_TRIGGER = `
CREATE TRIGGER IF NOT EXISTS airfoils_au AFTER UPDATE ON airfoils BEGIN
    INSERT INTO airfoils_fts(airfoils_fts, rowid, name, description, source, category)
    VALUES ('delete', OLD.rowid, OLD.name, OLD.description, OLD.source, OLD.category);
    INSERT INTO airfoils_fts(rowid, name, description, source, category)
    VALUES (NEW.rowid, NEW.name, NEW.description, NEW.source, NEW.category);
END
`;

/**
 * Performance indexes
 */
const CREATE_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_airfoils_source ON airfoils(source);
CREATE INDEX IF NOT EXISTS idx_airfoils_category ON airfoils(category);
CREATE INDEX IF NOT EXISTS idx_airfoils_thickness ON airfoils(max_thickness);
CREATE INDEX IF NOT EXISTS idx_airfoils_camber ON airfoils(max_camber);
CREATE INDEX IF NOT EXISTS idx_airfoils_design_re ON airfoils(design_re);
CREATE INDEX IF NOT EXISTS idx_airfoils_name ON airfoils(name);
CREATE INDEX IF NOT EXISTS idx_tags_tag ON airfoil_tags(tag);
`;

// =============================================================================
// Schema Management
// =============================================================================

/**
 * Create all tables and indexes
 */
// Exported for the repository tests: schema-only init into a temp
// AEROTUI_DB_DIR, without the embedded/UIUC seeding initializeDatabase does.
export function createSchema(): void {
	const db = getDatabase();

	// Create tables
	db.run(CREATE_AIRFOILS_TABLE);
	db.run(CREATE_COORDINATES_TABLE);
	db.run(CREATE_KULFAN_TABLE);
	db.run(CREATE_TAGS_TABLE);

	// Create FTS table (cannot be in transaction)
	db.run(CREATE_FTS_TABLE);

	// Create FTS sync triggers
	db.run(CREATE_FTS_INSERT_TRIGGER);
	db.run(CREATE_FTS_DELETE_TRIGGER);
	db.run(CREATE_FTS_UPDATE_TRIGGER);

	// Create indexes
	const indexes = CREATE_INDEXES.split(";")
		.map((i) => i.trim())
		.filter((i) => i.length > 0);
	for (const index of indexes) {
		db.run(`${index};`);
	}
}

/**
 * Drop all tables (for testing/reset)
 */
export function dropSchema(): void {
	const db = getDatabase();

	withTransaction(() => {
		// Drop triggers first
		db.run("DROP TRIGGER IF EXISTS airfoils_ai");
		db.run("DROP TRIGGER IF EXISTS airfoils_ad");
		db.run("DROP TRIGGER IF EXISTS airfoils_au");

		// Drop FTS table
		db.run("DROP TABLE IF EXISTS airfoils_fts");

		// Drop tables (order matters due to foreign keys)
		db.run("DROP TABLE IF EXISTS airfoil_tags");
		db.run("DROP TABLE IF EXISTS airfoil_kulfan");
		db.run("DROP TABLE IF EXISTS airfoil_coordinates");
		db.run("DROP TABLE IF EXISTS airfoils");
		db.run("DROP TABLE IF EXISTS runtime_catalog_state");
	});

	setSchemaVersion(0);
}

/**
 * Initialize the database schema
 * Handles first-time setup and migrations
 */
export async function initializeDatabase(): Promise<void> {
	const version = getSchemaVersion();

	if (version === 0) {
		// Fresh install — or a previous run whose seeding failed. createSchema uses
		// CREATE TABLE IF NOT EXISTS, so re-entry is safe.
		createSchema();

		// Seed BEFORE committing the schema version. If seeding throws (e.g. SQLITE_BUSY
		// on the large UIUC batch), leaving the version at 0 lets the next run retry;
		// committing the version first permanently locked in an EMPTY catalogue (the
		// version gate then skipped seeding forever).
		await seedEmbeddedAirfoils();
	} else if (version < CURRENT_SCHEMA_VERSION) {
		// Run migrations
		await runMigrations(version);
	}
	// Catalogue content has its own revision, independent of SQL schema changes.
	// This also repairs older standalone v2 databases that never had UIUC files.
	await ensureUIUCCatalog();
	if (version === 0) setSchemaVersion(CURRENT_SCHEMA_VERSION);
}

async function ensureUIUCCatalog(): Promise<void> {
	const { listRuntimeAssets } = await import("../../core/runtime-assets");
	const revision = createHash("sha256").update(JSON.stringify(
		listRuntimeAssets("uiuc").map(({ key, sha256 }) => [key, sha256]),
	)).digest("hex");
	const db = getDatabase();
	db.run("CREATE TABLE IF NOT EXISTS runtime_catalog_state (name TEXT PRIMARY KEY, revision TEXT NOT NULL)");
	const previous = db.query<{ revision: string }, [string]>("SELECT revision FROM runtime_catalog_state WHERE name = ?").get("uiuc");
	if (previous?.revision === revision) return;
	// The seeder inserts missing IDs only, preserving student edits and imports.
	// Publish the marker only after all batches succeed; failures are retryable.
	await seedUIUCAirfoils();
	db.run("INSERT OR REPLACE INTO runtime_catalog_state (name, revision) VALUES (?, ?)", ["uiuc", revision]);
}

/**
 * Run database migrations from current version to latest
 */
async function runMigrations(fromVersion: number): Promise<void> {
	let currentVersion = fromVersion;

	// Migration 1: Initial schema (handled by createSchema)
	if (currentVersion < 1) {
		createSchema();
		currentVersion = 1;
		setSchemaVersion(currentVersion);
	}

	// Migration 2: Eppler airfoils were seeded with their German thickness
	// annotation as the name (e171 → "(Dicke 12.28%)", e174 → "E174 (Dicke 8.92%)").
	// Strip it in place so they read as E171, E174, … on existing databases.
	if (currentVersion < 2) {
		fixEpplerAirfoilNames();
		currentVersion = 2;
		setSchemaVersion(currentVersion);
	}
}

/**
 * Repair airfoils whose name is (or ends in) a thickness annotation like
 * "(Dicke 12.28%)" / "(12.45%)" — strip the annotation, and when nothing's left
 * derive the designation from the `uiuc-eNNN` id (→ "ENNN").
 */
function fixEpplerAirfoilNames(): void {
	const db = getDatabase();
	const rows = db
		.query(
			`SELECT id, name FROM airfoils
			 WHERE name LIKE '%Dicke%' OR name GLOB '*([0-9]*%)'`,
		)
		.all() as Array<{ id: string; name: string }>;
	const update = db.query(`UPDATE airfoils SET name = ? WHERE id = ?`);
	for (const { id, name } of rows) {
		let cleaned = name
			.replace(/\s*\([^)]*(?:dicke|%)[^)]*\)\s*/gi, " ")
			.replace(/\s+/g, " ")
			.trim();
		if (!cleaned) cleaned = id.replace(/^uiuc-/i, "").toUpperCase();
		if (cleaned && cleaned !== name) update.run(cleaned, id);
	}
}

/**
 * Seed the database with embedded NACA and classic airfoils
 */
async function seedEmbeddedAirfoils(): Promise<void> {
	// Import repository dynamically to avoid circular deps
	const { AirfoilRepository } = await import("./repository");
	const repo = new AirfoilRepository();

	// Import embedded airfoils
	const { generateNACAFamily, getClassicAirfoils } = await import("./seed");

	const nacaAirfoils = generateNACAFamily();
	const classicAirfoils = getClassicAirfoils();

	// Bulk insert
	repo.bulkInsert([...nacaAirfoils, ...classicAirfoils]);
}

/**
 * Resolve the UIUC coordinate data directory path.
 * Checks multiple possible locations relative to the project root.
 */
export function resolveUIUCDataDir(): string | null {
	// Possible locations depending on how AeroTUI is run
	const candidates = [
		// Running from project root (bun run dev, bun test)
		join(process.cwd(), "data", "uiuc", "coord_seligFmt"),
		// Relative to this file: src/data/sqlite/schema.ts -> ../../.. -> data/
		join(import.meta.dir, "..", "..", "..", "data", "uiuc", "coord_seligFmt"),
	];

	for (const dir of candidates) {
		if (existsSync(dir)) {
			return dir;
		}
	}

	return null;
}

/**
 * Auto-import UIUC airfoil .dat files into the database.
 * Reads the bundled UIUC .dat catalogue, parses it,
 * and inserts in batches. Skips files already in the database.
 *
 * Called automatically on first DB init after embedded airfoils are seeded.
 */
async function seedUIUCAirfoils(): Promise<{ imported: number; skipped: number; errors: number }> {
	const { listRuntimeAssets, readRuntimeAsset } = await import("../../core/runtime-assets");

	// Dynamic imports to avoid circular deps
	const { AirfoilRepository } = await import("./repository");
	const { parseDatFileToSeedAirfoil } = await import("../uiuc/parser");
	const { seedAirfoilToInsertParams } = await import("./seed");

	const repo = new AirfoilRepository();

	// Identical owned catalogue in development and standalone installations.
	const datFiles = listRuntimeAssets("uiuc").map(asset => asset.key);

	if (datFiles.length === 0) {
		return { imported: 0, skipped: 0, errors: 0 };
	}

	const BATCH_SIZE = 100;
	let imported = 0;
	let skipped = 0;
	let errors = 0;

	for (let i = 0; i < datFiles.length; i += BATCH_SIZE) {
		const batch = datFiles.slice(i, i + BATCH_SIZE);
		const batchAirfoils: Array<{
			params: ReturnType<typeof seedAirfoilToInsertParams>;
			coordinates: import("../../core/types").AirfoilCoordinates | undefined;
			kulfan: import("../../core/types").KulfanParameters | undefined;
		}> = [];

		for (const assetKey of batch) {
			const fileName = assetKey.split("/").at(-1)!;
			// Asset integrity and database errors must abort, leaving the revision
			// unmarked for retry. Only malformed individual airfoil data is skipped.
			const id = `uiuc-${fileName
				.replace(/\.dat$/i, "")
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-")
				.replace(/^-|-$/g, "")}`;
			if (repo.getById(id)) {
				skipped++;
				continue;
			}
			const content = new TextDecoder().decode(await readRuntimeAsset(assetKey));

			try {
				const airfoil = parseDatFileToSeedAirfoil(content, fileName);
				const params = seedAirfoilToInsertParams(airfoil);

				batchAirfoils.push({
					params,
					coordinates: airfoil.coordinates ?? undefined,
					kulfan: airfoil.kulfan ?? undefined,
				});
			} catch {
				/* individual airfoil parse failure — count error and continue batch */
				errors++;
			}
		}

		// Insert batch in a single transaction
		if (batchAirfoils.length > 0) {
			withTransaction(() => {
				for (const { params, coordinates, kulfan } of batchAirfoils) {
					// Reads above await asset bytes. Recheck under this synchronous
					// transaction so another instance's intervening edit is preserved.
					if (repo.getById(params.id)) { skipped++; continue; }
					repo.insert(params, coordinates, kulfan);
					imported++;
				}
			});
		}
	}

	return { imported, skipped, errors };
}

/**
 * Rebuild the FTS index
 * Useful after bulk modifications
 */
export function rebuildFtsIndex(): void {
	const db = getDatabase();
	db.run("INSERT INTO airfoils_fts(airfoils_fts) VALUES('rebuild')");
}

/**
 * Optimize the FTS index
 * Should be run periodically for best performance
 */
export function optimizeFtsIndex(): void {
	const db = getDatabase();
	db.run("INSERT INTO airfoils_fts(airfoils_fts) VALUES('optimize')");
}

/**
 * Get table row counts
 */
export function getTableCounts(): Record<string, number> {
	const db = getDatabase();
	const tables = ["airfoils", "airfoil_coordinates", "airfoil_kulfan", "airfoil_tags"];
	const counts: Record<string, number> = {};

	for (const table of tables) {
		const result = db.query<{ count: number }, []>(
			`SELECT COUNT(*) as count FROM ${table}`
		).get();
		counts[table] = result?.count ?? 0;
	}

	return counts;
}
