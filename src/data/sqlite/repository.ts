/**
 * Airfoil Repository
 * Database access layer with prepared statements for optimal performance
 */

import type { Statement } from "bun:sqlite";
import type { Airfoil, AirfoilCoordinates, KulfanParameters } from "../../core/types";
import { getDatabase, withTransaction } from "./connection";
import type { SeedAirfoil } from "./seed";
import { seedAirfoilToInsertParams } from "./seed";
import type {
	AirfoilFilter,
	AirfoilRow,
	CoordinatesRow,
	DatabaseStats,
	InsertAirfoilParams,
	KulfanRow,
	SearchOptions,
} from "./types";
import {
	buffersToCoordinates,
	buffersToKulfan,
	coordinatesToBuffers,
	kulfanToBuffers,
} from "./types";

/**
 * Coerce a LIMIT/OFFSET value to a safe non-negative integer, or null if it isn't
 * one. LIMIT/OFFSET can't be bound as parameters in these query builders, so they
 * were interpolated directly — a non-numeric value (a string that slipped through
 * from JSON/MCP, or NaN) would break the query or be an injection vector. Passing
 * it through this yields an integer literal or drops the clause entirely.
 */
function safeSqlInt(v: unknown): number | null {
	const n = Math.floor(Number(v));
	return Number.isFinite(n) && n >= 0 ? n : null;
}

// =============================================================================
// Repository Class
// =============================================================================

export class AirfoilRepository {
	// Prepared statements (lazily initialized)
	private _insertAirfoil: Statement | null = null;
	private _insertCoordinates: Statement | null = null;
	private _insertKulfan: Statement | null = null;
	private _insertTag: Statement | null = null;
	private _getById: Statement<AirfoilRow, [{ $id: string }]> | null = null;
	private _getCoordinates: Statement<CoordinatesRow, [{ $id: string }]> | null = null;
	private _getKulfan: Statement<KulfanRow, [{ $id: string }]> | null = null;
	private _getTags: Statement<{ tag: string }, [{ $id: string }]> | null = null;
	private _deleteAirfoil: Statement | null = null;
	private _countAll: Statement<{ count: number }, []> | null = null;

	// ==========================================================================
	// Prepared Statement Getters
	// ==========================================================================

	private get insertAirfoilStmt(): Statement {
		if (!this._insertAirfoil) {
			this._insertAirfoil = getDatabase().query(`
				INSERT OR REPLACE INTO airfoils (
					id, name, source, category, description,
					design_re, design_cl, design_mach,
					max_thickness, max_thickness_location,
					max_camber, max_camber_location,
					has_coordinates, has_kulfan, search_text
				) VALUES (
					$id, $name, $source, $category, $description,
					$design_re, $design_cl, $design_mach,
					$max_thickness, $max_thickness_location,
					$max_camber, $max_camber_location,
					$has_coordinates, $has_kulfan, $search_text
				)
			`);
		}
		return this._insertAirfoil;
	}

	private get insertCoordinatesStmt(): Statement {
		if (!this._insertCoordinates) {
			this._insertCoordinates = getDatabase().query(`
				INSERT OR REPLACE INTO airfoil_coordinates (
					airfoil_id, x_coords, y_coords, point_count, format
				) VALUES ($airfoil_id, $x_coords, $y_coords, $point_count, $format)
			`);
		}
		return this._insertCoordinates;
	}

	private get insertKulfanStmt(): Statement {
		if (!this._insertKulfan) {
			this._insertKulfan = getDatabase().query(`
				INSERT OR REPLACE INTO airfoil_kulfan (
					airfoil_id, upper_weights, lower_weights,
					leading_edge_weight, te_thickness
				) VALUES (
					$airfoil_id, $upper_weights, $lower_weights,
					$leading_edge_weight, $te_thickness
				)
			`);
		}
		return this._insertKulfan;
	}

	private get insertTagStmt(): Statement {
		if (!this._insertTag) {
			this._insertTag = getDatabase().query(`
				INSERT OR IGNORE INTO airfoil_tags (airfoil_id, tag)
				VALUES ($airfoil_id, $tag)
			`);
		}
		return this._insertTag;
	}

	private get getByIdStmt(): Statement<AirfoilRow, [{ $id: string }]> {
		if (!this._getById) {
			this._getById = getDatabase().query<AirfoilRow, [{ $id: string }]>(
				"SELECT * FROM airfoils WHERE id = $id"
			);
		}
		return this._getById;
	}

	private get getCoordinatesStmt(): Statement<CoordinatesRow, [{ $id: string }]> {
		if (!this._getCoordinates) {
			this._getCoordinates = getDatabase().query<CoordinatesRow, [{ $id: string }]>(
				"SELECT * FROM airfoil_coordinates WHERE airfoil_id = $id"
			);
		}
		return this._getCoordinates;
	}

	private get getKulfanStmt(): Statement<KulfanRow, [{ $id: string }]> {
		if (!this._getKulfan) {
			this._getKulfan = getDatabase().query<KulfanRow, [{ $id: string }]>(
				"SELECT * FROM airfoil_kulfan WHERE airfoil_id = $id"
			);
		}
		return this._getKulfan;
	}

	private get getTagsStmt(): Statement<{ tag: string }, [{ $id: string }]> {
		if (!this._getTags) {
			this._getTags = getDatabase().query<{ tag: string }, [{ $id: string }]>(
				"SELECT tag FROM airfoil_tags WHERE airfoil_id = $id"
			);
		}
		return this._getTags;
	}

	private get deleteAirfoilStmt(): Statement {
		if (!this._deleteAirfoil) {
			this._deleteAirfoil = getDatabase().query(
				"DELETE FROM airfoils WHERE id = $id"
			);
		}
		return this._deleteAirfoil;
	}

	private get countAllStmt(): Statement<{ count: number }, []> {
		if (!this._countAll) {
			this._countAll = getDatabase().query<{ count: number }, []>(
				"SELECT COUNT(*) as count FROM airfoils"
			);
		}
		return this._countAll;
	}

	// ==========================================================================
	// Basic CRUD Operations
	// ==========================================================================

	/**
	 * Get airfoil by ID (metadata only, no coordinates/kulfan)
	 */
	getById(id: string): AirfoilRow | null {
		return this.getByIdStmt.get({ $id: id }) ?? null;
	}

	/**
	 * Get full airfoil with coordinates and kulfan params
	 */
	getFullAirfoil(id: string): Airfoil | null {
		const row = this.getById(id);
		if (!row) return null;
		return this.rowToAirfoil(row);
	}

	/**
	 * Get coordinates for an airfoil
	 */
	getCoordinates(airfoilId: string): AirfoilCoordinates | null {
		const row = this.getCoordinatesStmt.get({ $id: airfoilId });
		if (!row) return null;
		return buffersToCoordinates(row.x_coords, row.y_coords);
	}

	/**
	 * Get Kulfan parameters for an airfoil
	 */
	getKulfan(airfoilId: string): KulfanParameters | null {
		const row = this.getKulfanStmt.get({ $id: airfoilId });
		if (!row) return null;
		return buffersToKulfan(
			row.upper_weights,
			row.lower_weights,
			row.leading_edge_weight,
			row.te_thickness
		);
	}

	/**
	 * Get tags for an airfoil
	 */
	getTags(airfoilId: string): string[] {
		const rows = this.getTagsStmt.all({ $id: airfoilId });
		return rows.map((r) => r.tag);
	}

	/**
	 * Insert a single airfoil with all data
	 */
	insert(
		params: InsertAirfoilParams,
		coordinates?: AirfoilCoordinates,
		kulfan?: KulfanParameters,
		tags?: string[]
	): void {
		withTransaction(() => {
			// Insert main record
			this.insertAirfoilStmt.run({
				$id: params.id,
				$name: params.name,
				$source: params.source,
				$category: params.category,
				$description: params.description,
				$design_re: params.design_re,
				$design_cl: params.design_cl,
				$design_mach: params.design_mach,
				$max_thickness: params.max_thickness,
				$max_thickness_location: params.max_thickness_location,
				$max_camber: params.max_camber,
				$max_camber_location: params.max_camber_location,
				$has_coordinates: coordinates ? 1 : params.has_coordinates,
				$has_kulfan: kulfan ? 1 : params.has_kulfan,
				$search_text: params.search_text,
			});

			// Insert coordinates if provided
			if (coordinates) {
				const buffers = coordinatesToBuffers(coordinates);
				this.insertCoordinatesStmt.run({
					$airfoil_id: params.id,
					$x_coords: buffers.x,
					$y_coords: buffers.y,
					$point_count: coordinates.x.length,
					$format: "selig",
				});
			}

			// Insert kulfan if provided
			if (kulfan) {
				const buffers = kulfanToBuffers(kulfan);
				this.insertKulfanStmt.run({
					$airfoil_id: params.id,
					$upper_weights: buffers.upper,
					$lower_weights: buffers.lower,
					$leading_edge_weight: kulfan.leading_edge_weight,
					$te_thickness: kulfan.TE_thickness,
				});
			}

			// Insert tags if provided
			if (tags) {
				for (const tag of tags) {
					this.insertTagStmt.run({
						$airfoil_id: params.id,
						$tag: tag,
					});
				}
			}
		});
	}

	/**
	 * Bulk insert airfoils (from seeding)
	 */
	bulkInsert(airfoils: SeedAirfoil[]): void {
		withTransaction(() => {
			for (const airfoil of airfoils) {
				const params = seedAirfoilToInsertParams(airfoil);
				this.insert(
					params,
					airfoil.coordinates ?? undefined,
					airfoil.kulfan ?? undefined
				);
			}
		});
	}

	/**
	 * Delete an airfoil by ID
	 */
	delete(id: string): boolean {
		const result = this.deleteAirfoilStmt.run({ $id: id });
		return (result.changes ?? 0) > 0;
	}

	/**
	 * Get total airfoil count
	 */
	count(): number {
		return this.countAllStmt.get()?.count ?? 0;
	}

	// ==========================================================================
	// Query Operations
	// ==========================================================================

	/**
	 * Get all airfoils (metadata only)
	 */
	getAll(limit?: number, offset?: number): AirfoilRow[] {
		const db = getDatabase();
		let sql = "SELECT * FROM airfoils ORDER BY name";
		if (limit !== undefined) {
			sql += ` LIMIT ${limit}`;
			if (offset !== undefined) {
				sql += ` OFFSET ${offset}`;
			}
		}
		return db.query<AirfoilRow, []>(sql).all();
	}

	/**
	 * Filter airfoils by criteria
	 */
	filter(options: AirfoilFilter): AirfoilRow[] {
		const db = getDatabase();
		const conditions: string[] = [];
		const params: Record<string, unknown> = {};

		if (options.sources?.length) {
			const placeholders = options.sources.map((_, i) => `$source${i}`).join(", ");
			conditions.push(`source IN (${placeholders})`);
			options.sources.forEach((s, i) => {
				params[`$source${i}`] = s;
			});
		}

		if (options.categories?.length) {
			const placeholders = options.categories.map((_, i) => `$cat${i}`).join(", ");
			conditions.push(`category IN (${placeholders})`);
			options.categories.forEach((c, i) => {
				params[`$cat${i}`] = c;
			});
		}

		if (options.thicknessRange) {
			conditions.push("max_thickness >= $thickMin AND max_thickness <= $thickMax");
			params.$thickMin = options.thicknessRange[0];
			params.$thickMax = options.thicknessRange[1];
		}

		if (options.camberRange) {
			conditions.push("max_camber >= $camberMin AND max_camber <= $camberMax");
			params.$camberMin = options.camberRange[0];
			params.$camberMax = options.camberRange[1];
		}

		if (options.designReRange) {
			conditions.push("design_re >= $reMin AND design_re <= $reMax");
			params.$reMin = options.designReRange[0];
			params.$reMax = options.designReRange[1];
		}

		if (options.hasKulfan !== undefined) {
			conditions.push(`has_kulfan = ${options.hasKulfan ? 1 : 0}`);
		}

		if (options.hasCoordinates !== undefined) {
			conditions.push(`has_coordinates = ${options.hasCoordinates ? 1 : 0}`);
		}

		let sql = "SELECT * FROM airfoils";
		if (conditions.length > 0) {
			sql += ` WHERE ${conditions.join(" AND ")}`;
		}
		sql += " ORDER BY name";

		const lim = safeSqlInt(options.limit);
		if (lim !== null) {
			sql += ` LIMIT ${lim}`;
			const off = safeSqlInt(options.offset);
			if (off !== null) sql += ` OFFSET ${off}`;
		}

		return db.query<AirfoilRow, any>(sql).all(params);
	}

	/**
	 * Full-text search using FTS5
	 */
	search(options: SearchOptions): AirfoilRow[] {
		const db = getDatabase();
		const query = options.query.trim();

		if (!query) {
			return options.filters ? this.filter(options.filters) : this.getAll(options.limit);
		}

		// Escape special FTS5 characters and prepare query
		const ftsQuery = query
			.replace(/[*"]/g, "") // Remove wildcards and quotes
			.split(/\s+/)
			.filter((t) => t.length > 0)
			.map((t) => `"${t}"*`) // Prefix matching
			.join(" ");

		if (!ftsQuery) {
			return options.filters ? this.filter(options.filters) : this.getAll(options.limit);
		}

		// Use FTS5 for fast search
		let sql = `
			SELECT a.* FROM airfoils a
			INNER JOIN airfoils_fts fts ON a.rowid = fts.rowid
			WHERE airfoils_fts MATCH $query
		`;

		const params: Record<string, unknown> = { $query: ftsQuery };

		// Add additional filters
		if (options.filters) {
			if (options.filters.sources?.length) {
				const placeholders = options.filters.sources.map((_, i) => `$source${i}`).join(", ");
				sql += ` AND a.source IN (${placeholders})`;
				options.filters.sources.forEach((s, i) => {
					params[`$source${i}`] = s;
				});
			}

			if (options.filters.categories?.length) {
				const placeholders = options.filters.categories.map((_, i) => `$cat${i}`).join(", ");
				sql += ` AND a.category IN (${placeholders})`;
				options.filters.categories.forEach((c, i) => {
					params[`$cat${i}`] = c;
				});
			}

			if (options.filters.thicknessRange) {
				sql += " AND a.max_thickness >= $thickMin AND a.max_thickness <= $thickMax";
				params.$thickMin = options.filters.thicknessRange[0];
				params.$thickMax = options.filters.thicknessRange[1];
			}

			if (options.filters.camberRange) {
				sql += " AND a.max_camber >= $camberMin AND a.max_camber <= $camberMax";
				params.$camberMin = options.filters.camberRange[0];
				params.$camberMax = options.filters.camberRange[1];
			}

			// These three were applied by the plain filter() path but silently dropped
			// here, so a text search + "has Kulfan"/"has coordinates"/Re-range filter
			// returned unfiltered results.
			if (options.filters.designReRange) {
				sql += " AND a.design_re >= $reMin AND a.design_re <= $reMax";
				params.$reMin = options.filters.designReRange[0];
				params.$reMax = options.filters.designReRange[1];
			}

			if (options.filters.hasKulfan !== undefined) {
				sql += ` AND a.has_kulfan = ${options.filters.hasKulfan ? 1 : 0}`;
			}

			if (options.filters.hasCoordinates !== undefined) {
				sql += ` AND a.has_coordinates = ${options.filters.hasCoordinates ? 1 : 0}`;
			}
		}

		sql += " ORDER BY bm25(airfoils_fts)"; // Relevance ranking

		const lim = safeSqlInt(options.limit);
		if (lim !== null) sql += ` LIMIT ${lim}`;

		return db.query<AirfoilRow, any>(sql).all(params);
	}

	/**
	 * Simple text search (fallback when FTS fails or for simple queries)
	 */
	simpleSearch(query: string, limit?: number): AirfoilRow[] {
		const db = getDatabase();
		const pattern = `%${query}%`;

		let sql = `
			SELECT * FROM airfoils
			WHERE name LIKE $pattern
			   OR description LIKE $pattern
			   OR source LIKE $pattern
			   OR category LIKE $pattern
			ORDER BY 
				CASE WHEN name LIKE $exactPattern THEN 0 ELSE 1 END,
				name
		`;

		if (limit !== undefined) {
			sql += ` LIMIT ${limit}`;
		}

		return db
			.query<AirfoilRow, { $pattern: string; $exactPattern: string }>(sql)
			.all({ $pattern: pattern, $exactPattern: `${query}%` });
	}

	// ==========================================================================
	// Statistics
	// ==========================================================================

	/**
	 * Get database statistics
	 */
	getStats(): DatabaseStats {
		const db = getDatabase();

		const total = this.count();

		// Count by source
		const bySourceRows = db
			.query<{ source: string; count: number }, []>(
				"SELECT source, COUNT(*) as count FROM airfoils GROUP BY source"
			)
			.all();
		const bySource: Record<string, number> = {};
		for (const row of bySourceRows) {
			bySource[row.source] = row.count;
		}

		// Count by category
		const byCategoryRows = db
			.query<{ category: string; count: number }, []>(
				"SELECT category, COUNT(*) as count FROM airfoils GROUP BY category"
			)
			.all();
		const byCategory: Record<string, number> = {};
		for (const row of byCategoryRows) {
			byCategory[row.category] = row.count;
		}

		// Count with kulfan/coordinates
		const withKulfan = db
			.query<{ count: number }, []>(
				"SELECT COUNT(*) as count FROM airfoils WHERE has_kulfan = 1"
			)
			.get()?.count ?? 0;

		const withCoordinates = db
			.query<{ count: number }, []>(
				"SELECT COUNT(*) as count FROM airfoils WHERE has_coordinates = 1"
			)
			.get()?.count ?? 0;

		return {
			totalAirfoils: total,
			bySource,
			byCategory,
			withKulfan,
			withCoordinates,
		};
	}

	/**
	 * Get distinct sources
	 */
	getSources(): string[] {
		const db = getDatabase();
		const rows = db
			.query<{ source: string }, []>("SELECT DISTINCT source FROM airfoils ORDER BY source")
			.all();
		return rows.map((r) => r.source);
	}

	/**
	 * Get distinct categories
	 */
	getCategories(): string[] {
		const db = getDatabase();
		const rows = db
			.query<{ category: string }, []>("SELECT DISTINCT category FROM airfoils ORDER BY category")
			.all();
		return rows.map((r) => r.category);
	}

	// ==========================================================================
	// Conversion Helpers
	// ==========================================================================

	/**
	 * Convert database row to Airfoil object
	 */
	rowToAirfoil(row: AirfoilRow): Airfoil {
		const coordinates = row.has_coordinates ? this.getCoordinates(row.id) : undefined;
		const kulfan = row.has_kulfan ? this.getKulfan(row.id) : undefined;

		return {
			id: row.id,
			name: row.name,
			source: row.source as Airfoil["source"],
			coordinates: coordinates ?? undefined,
			kulfan: kulfan ?? undefined,
			metadata: {
				description: row.description ?? undefined,
				category: row.category,
				maxThickness: row.max_thickness ?? undefined,
				maxThicknessLocation: row.max_thickness_location ?? undefined,
				maxCamber: row.max_camber ?? undefined,
				maxCamberLocation: row.max_camber_location ?? undefined,
			},
		};
	}

	/**
	 * Convert multiple rows to Airfoil objects (without loading coords/kulfan)
	 */
	rowsToAirfoilsLazy(rows: AirfoilRow[]): Airfoil[] {
		return rows.map((row) => ({
			id: row.id,
			name: row.name,
			source: row.source as Airfoil["source"],
			metadata: {
				description: row.description ?? undefined,
				category: row.category,
				maxThickness: row.max_thickness ?? undefined,
				maxThicknessLocation: row.max_thickness_location ?? undefined,
				maxCamber: row.max_camber ?? undefined,
				maxCamberLocation: row.max_camber_location ?? undefined,
			},
		}));
	}
}

// =============================================================================
// Singleton instance
// =============================================================================

let _repository: AirfoilRepository | null = null;

/**
 * Get the singleton repository instance
 */
export function getRepository(): AirfoilRepository {
	if (!_repository) {
		_repository = new AirfoilRepository();
	}
	return _repository;
}

/**
 * Drop the cached singleton (test support). `bun test` reuses worker processes
 * across files, so a previous file may have closed the shared SQLite connection
 * while this singleton's statements were cached — the golden-frame tests call
 * this (after closeDatabase) to rebuild everything on a fresh connection.
 */
export function resetRepositoryForTests(): void {
	_repository = null;
}
