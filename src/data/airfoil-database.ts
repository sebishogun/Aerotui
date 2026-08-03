/**
 * Airfoil Database Facade
 * 
 * Provides a unified API for accessing airfoils from the SQLite database.
 * Maintains backward compatibility with the previous in-memory implementation.
 */

import type { Airfoil } from "../core/types";
import {
	type AirfoilFilter,
	type AirfoilRow,
	type DatabaseStats,
	getRepository,
	initializeDatabase,
} from "./sqlite";
import type { AirfoilCategory } from "./sqlite/seed";

// =============================================================================
// Re-export Types
// =============================================================================

export type { AirfoilCategory } from "./sqlite/seed";

/**
 * Airfoil entry type (backward compatible with old API)
 */
export interface AirfoilEntry {
	id: string;
	name: string;
	source: string;
	category: AirfoilCategory;
	description?: string;
	designRe?: number;
	designCl?: number;
	coordinates?: { x: number[]; y: number[] };
	kulfan?: {
		upper_weights: number[];
		lower_weights: number[];
		leading_edge_weight: number;
		TE_thickness: number;
	};
	metadata?: {
		maxThickness?: number;
		maxThicknessLocation?: number;
		maxCamber?: number;
		maxCamberLocation?: number;
	};
}

// =============================================================================
// Database State
// =============================================================================

let _initialized = false;
let _initPromise: Promise<void> | null = null;

/**
 * Ensure database is initialized
 * Safe to call multiple times - only initializes once
 */
export async function ensureDatabaseInitialized(): Promise<void> {
	if (_initialized) return;
	
	if (!_initPromise) {
		_initPromise = initializeDatabase().then(() => {
			_initialized = true;
		});
		// If init REJECTS, clear the cached promise so the next call retries —
		// otherwise one transient failure (locked db, file missing mid-setup)
		// wedges every one of the 11 callers on the same stale rejection forever.
		_initPromise.catch(() => {
			_initPromise = null;
		});
	}

	await _initPromise;
}

/**
 * Initialize the database (alias for ensureDatabaseInitialized)
 */
export async function initAirfoilDatabase(): Promise<void> {
	return ensureDatabaseInitialized();
}

/**
 * Forget the "already initialized" state. Call after closeDatabase()/dropSchema()
 * (test teardown) — otherwise `_initialized` stays true against a closed/empty DB,
 * so a re-open silently skips seeding and every query hits a dead handle.
 */
export function resetDatabaseInitState(): void {
	_initialized = false;
	_initPromise = null;
}

// =============================================================================
// Sync API (Backward Compatible)
// These functions assume the database is already initialized.
// For new code, prefer the async versions.
// =============================================================================

/**
 * Drop entries whose display name repeats. The seed merges a curated NACA set with
 * the bulk UIUC .dat dump, and ~26 names (NACA 2412, NACA 2415, …) exist in both —
 * so list_airfoils/search returned "NACA 2412" two (and "NACA 2415" three) times.
 * Keep the first occurrence (curated source is seeded first). Case-insensitive.
 */
function dedupeByName(entries: AirfoilEntry[]): AirfoilEntry[] {
	const seen = new Set<string>();
	const out: AirfoilEntry[] = [];
	for (const e of entries) {
		const key = e.name.trim().toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(e);
	}
	return out;
}

/**
 * Convert AirfoilRow to AirfoilEntry
 */
function rowToEntry(row: AirfoilRow): AirfoilEntry {
	return {
		id: row.id,
		name: row.name,
		source: row.source,
		category: row.category as AirfoilCategory,
		description: row.description ?? undefined,
		designRe: row.design_re ?? undefined,
		designCl: row.design_cl ?? undefined,
		metadata: {
			maxThickness: row.max_thickness ?? undefined,
			maxThicknessLocation: row.max_thickness_location ?? undefined,
			maxCamber: row.max_camber ?? undefined,
			maxCamberLocation: row.max_camber_location ?? undefined,
		},
	};
}

/**
 * Get the complete airfoil database (sync, metadata only)
 * @deprecated Use getAirfoilDatabaseAsync for full data
 */
export function getAirfoilDatabase(): AirfoilEntry[] {
	const repo = getRepository();
	return dedupeByName(repo.getAll().map(rowToEntry));
}

/**
 * Search airfoils by query (sync)
 */
export function searchAirfoils(query: string): AirfoilEntry[] {
	const repo = getRepository();
	return dedupeByName(repo.search({ query, limit: 100 }).map(rowToEntry));
}

/**
 * Get airfoils by category (sync)
 */
export function getAirfoilsByCategory(category: AirfoilCategory): AirfoilEntry[] {
	const repo = getRepository();
	return repo.filter({ categories: [category] }).map(rowToEntry);
}

/**
 * Get airfoil by ID (sync, metadata only)
 */
export function getAirfoilById(id: string): AirfoilEntry | undefined {
	const repo = getRepository();
	const row = repo.getById(id);
	return row ? rowToEntry(row) : undefined;
}

/**
 * Convert database entry to Airfoil type (sync, loads full data)
 */
export function toAirfoil(entry: AirfoilEntry): Airfoil {
	const repo = getRepository();
	const fullAirfoil = repo.getFullAirfoil(entry.id);
	
	if (fullAirfoil) {
		return fullAirfoil;
	}
	
	// Fallback if not in DB
	return {
		id: entry.id,
		name: entry.name,
		source: entry.source as Airfoil["source"],
		coordinates: entry.coordinates,
		kulfan: entry.kulfan,
		metadata: entry.metadata,
	};
}

/**
 * Get all categories with counts (sync)
 */
export function getCategoryCounts(): Record<AirfoilCategory, number> {
	const repo = getRepository();
	const stats = repo.getStats();
	return stats.byCategory as Record<AirfoilCategory, number>;
}

// =============================================================================
// Async API (Preferred)
// =============================================================================

/**
 * Get the complete airfoil database (async)
 */
export async function getAirfoilDatabaseAsync(): Promise<AirfoilEntry[]> {
	await ensureDatabaseInitialized();
	return getAirfoilDatabase();
}

/**
 * Search airfoils by query (async)
 */
export async function searchAirfoilsAsync(
	query: string,
	options?: { limit?: number; filters?: AirfoilFilter }
): Promise<AirfoilEntry[]> {
	await ensureDatabaseInitialized();
	const repo = getRepository();
	return dedupeByName(repo.search({
		query,
		limit: options?.limit ?? 100,
		filters: options?.filters
	}).map(rowToEntry));
}

/**
 * Filter airfoils by criteria (async)
 */
export async function filterAirfoilsAsync(
	filter: AirfoilFilter
): Promise<AirfoilEntry[]> {
	await ensureDatabaseInitialized();
	const repo = getRepository();
	return repo.filter(filter).map(rowToEntry);
}

/**
 * Get airfoil by ID with full data (async)
 */
export async function getAirfoilByIdAsync(id: string): Promise<Airfoil | null> {
	await ensureDatabaseInitialized();
	const repo = getRepository();
	return repo.getFullAirfoil(id);
}

/**
 * Get airfoils by category (async)
 */
export async function getAirfoilsByCategoryAsync(
	category: AirfoilCategory
): Promise<AirfoilEntry[]> {
	await ensureDatabaseInitialized();
	return getAirfoilsByCategory(category);
}

/**
 * Get database statistics (async)
 */
export async function getDatabaseStatsAsync(): Promise<DatabaseStats> {
	await ensureDatabaseInitialized();
	const repo = getRepository();
	return repo.getStats();
}

/**
 * Get total airfoil count (async)
 */
export async function getAirfoilCountAsync(): Promise<number> {
	await ensureDatabaseInitialized();
	const repo = getRepository();
	return repo.count();
}

/**
 * Get available sources (async)
 */
export async function getSourcesAsync(): Promise<string[]> {
	await ensureDatabaseInitialized();
	const repo = getRepository();
	return repo.getSources();
}

/**
 * Get available categories (async)
 */
export async function getCategoriesAsync(): Promise<string[]> {
	await ensureDatabaseInitialized();
	const repo = getRepository();
	return repo.getCategories();
}

// =============================================================================
// Category Display Names
// =============================================================================

export const CATEGORY_NAMES: Record<AirfoilCategory, string> = {
	symmetric: "Symmetric",
	"general-aviation": "General Aviation",
	"high-lift": "High Lift",
	"low-reynolds": "Low Reynolds",
	laminar: "Laminar Flow",
	glider: "Glider / Sailplane",
	"rc-aircraft": "RC Aircraft",
	"wind-turbine": "Wind Turbine",
	propeller: "Propeller",
	transonic: "Transonic",
	supercritical: "Supercritical",
	historic: "Historic",
	custom: "Custom / User",
};
