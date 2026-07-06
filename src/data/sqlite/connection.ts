/**
 * SQLite Database Connection Manager
 * Handles database lifecycle, WAL mode, and connection pooling
 */

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { getDataDir } from "../../core/paths";

// =============================================================================
// Configuration
// =============================================================================

const DB_FILE_NAME = "airfoils.db";

// Schema version for migrations
// v2: fix Eppler airfoils seeded with a thickness annotation as their name.
export const CURRENT_SCHEMA_VERSION = 2;

// =============================================================================
// Connection State
// =============================================================================

let _db: Database | null = null;
let _dbPath: string | null = null;

// =============================================================================
// Connection Management
// =============================================================================

/**
 * Get the database directory path
 */
export function getDatabaseDir(): string {
	// Precedence: AEROTUI_DB_DIR (explicit db override) > getDataDir()
	// (AEROTUI_HOME-aware). The old homedir() default ignored AEROTUI_HOME, so
	// "isolated" e2e runs shared the user's REAL airfoil database — the same
	// isolation-bypass family as the session/log/snapshot fixes.
	return process.env.AEROTUI_DB_DIR ?? getDataDir();
}

/**
 * Get the database file path
 */
export function getDatabasePath(): string {
	return join(getDatabaseDir(), DB_FILE_NAME);
}

/**
 * Ensure the database directory exists
 */
function ensureDatabaseDir(): void {
	const dir = getDatabaseDir();
	if (!existsSync(dir)) {
		mkdirSync(dir, { recursive: true });
	}
}

/**
 * Get or create the database connection
 * Uses lazy initialization and singleton pattern
 */
export function getDatabase(): Database {
	if (_db !== null) {
		return _db;
	}

	ensureDatabaseDir();
	_dbPath = getDatabasePath();

	// Create database with optimized settings
	_db = new Database(_dbPath, { create: true });

	// Configure for performance
	configurePragmas(_db);

	return _db;
}

/**
 * Configure database pragmas for optimal performance
 */
function configurePragmas(db: Database): void {
	// WAL mode for better concurrency and crash recovery
	db.run("PRAGMA journal_mode = WAL");

	// Synchronous NORMAL is a good balance of safety and speed
	db.run("PRAGMA synchronous = NORMAL");

	// Enable foreign keys
	db.run("PRAGMA foreign_keys = ON");

	// Use memory for temp storage (faster)
	db.run("PRAGMA temp_store = MEMORY");

	// Increase cache size (negative = KB, positive = pages)
	db.run("PRAGMA cache_size = -64000"); // 64MB cache

	// Memory-mapped I/O for faster reads
	db.run("PRAGMA mmap_size = 268435456"); // 256MB
}

/**
 * Close the database connection
 * Should be called on application shutdown
 */
export function closeDatabase(): void {
	if (_db !== null) {
		// Checkpoint WAL before closing
		try {
			_db.run("PRAGMA wal_checkpoint(TRUNCATE)");
		} catch {
			/* WAL checkpoint on shutdown is best-effort — database remains consistent without it */
		}
		_db.close();
		_db = null;
		_dbPath = null;
	}
}

/**
 * Get the current schema version
 */
export function getSchemaVersion(): number {
	const db = getDatabase();
	const result = db.query<{ user_version: number }, []>(
		"PRAGMA user_version"
	).get();
	return result?.user_version ?? 0;
}

/**
 * Set the schema version
 */
export function setSchemaVersion(version: number): void {
	const db = getDatabase();
	db.run(`PRAGMA user_version = ${version}`);
}

/**
 * Check if database is initialized (has schema)
 */
export function isDatabaseInitialized(): boolean {
	const db = getDatabase();
	const result = db.query<{ name: string }, []>(
		"SELECT name FROM sqlite_master WHERE type='table' AND name='airfoils'"
	).get();
	return result !== null;
}

/**
 * Run a function within a transaction
 * Automatically commits on success, rolls back on error
 */
export function withTransaction<T>(fn: () => T): T {
	const db = getDatabase();
	return db.transaction(fn)();
}

/**
 * Run multiple statements in a batch (faster than individual calls)
 */
export function runBatch(statements: string[]): void {
	const db = getDatabase();
	db.transaction(() => {
		for (const stmt of statements) {
			db.run(stmt);
		}
	})();
}

/**
 * Get database statistics
 */
export function getDatabaseInfo(): {
	path: string;
	sizeBytes: number;
	schemaVersion: number;
	walMode: boolean;
} {
	const db = getDatabase();
	const path = _dbPath ?? getDatabasePath();

	// Get file size
	let sizeBytes = 0;
	try {
		const file = Bun.file(path);
		sizeBytes = file.size;
	} catch {
		/* database file may not exist yet on first run — sizeBytes stays 0 */
	}

	// Get WAL mode
	const journalMode = db.query<{ journal_mode: string }, []>(
		"PRAGMA journal_mode"
	).get();

	return {
		path,
		sizeBytes,
		schemaVersion: getSchemaVersion(),
		walMode: journalMode?.journal_mode === "wal",
	};
}

/**
 * Vacuum the database to reclaim space
 */
export function vacuumDatabase(): void {
	const db = getDatabase();
	db.run("VACUUM");
}

/**
 * Analyze the database for query optimization
 */
export function analyzeDatabase(): void {
	const db = getDatabase();
	db.run("ANALYZE");
}
