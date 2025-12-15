/**
 * SQLite Database Types
 * TypeScript interfaces for database rows and query parameters
 */

import type { AirfoilCoordinates, KulfanParameters } from "../../core/types";

// =============================================================================
// Database Row Types (what SQLite returns)
// =============================================================================

/**
 * Raw row from airfoils table
 */
export interface AirfoilRow {
	id: string;
	name: string;
	source: string;
	category: string;
	description: string | null;
	design_re: number | null;
	design_cl: number | null;
	design_mach: number | null;
	max_thickness: number | null;
	max_thickness_location: number | null;
	max_camber: number | null;
	max_camber_location: number | null;
	has_coordinates: number; // 0 or 1
	has_kulfan: number; // 0 or 1
	search_text: string | null;
	created_at: string;
	updated_at: string;
}

/**
 * Raw row from airfoil_coordinates table
 */
export interface CoordinatesRow {
	airfoil_id: string;
	x_coords: Buffer; // Float64Array as binary
	y_coords: Buffer; // Float64Array as binary
	point_count: number;
	format: string;
}

/**
 * Raw row from airfoil_kulfan table
 */
export interface KulfanRow {
	airfoil_id: string;
	upper_weights: Buffer; // Float64Array as binary
	lower_weights: Buffer; // Float64Array as binary
	leading_edge_weight: number;
	te_thickness: number;
}

/**
 * Raw row from airfoil_tags table
 */
export interface TagRow {
	airfoil_id: string;
	tag: string;
}

// =============================================================================
// Insert Parameter Types
// =============================================================================

export interface InsertAirfoilParams {
	id: string;
	name: string;
	source: string;
	category: string;
	description: string | null;
	design_re: number | null;
	design_cl: number | null;
	design_mach: number | null;
	max_thickness: number | null;
	max_thickness_location: number | null;
	max_camber: number | null;
	max_camber_location: number | null;
	has_coordinates: number;
	has_kulfan: number;
	search_text: string | null;
}

export interface InsertCoordinatesParams {
	airfoil_id: string;
	x_coords: Buffer;
	y_coords: Buffer;
	point_count: number;
	format: string;
}

export interface InsertKulfanParams {
	airfoil_id: string;
	upper_weights: Buffer;
	lower_weights: Buffer;
	leading_edge_weight: number;
	te_thickness: number;
}

// =============================================================================
// Query Filter Types
// =============================================================================

export interface AirfoilFilter {
	/** Filter by source(s) */
	sources?: string[];
	/** Filter by category(ies) */
	categories?: string[];
	/** Filter by thickness range [min, max] */
	thicknessRange?: [number, number];
	/** Filter by camber range [min, max] */
	camberRange?: [number, number];
	/** Filter by design Re range [min, max] */
	designReRange?: [number, number];
	/** Only airfoils with Kulfan params */
	hasKulfan?: boolean;
	/** Only airfoils with coordinates */
	hasCoordinates?: boolean;
	/** Maximum results */
	limit?: number;
	/** Offset for pagination */
	offset?: number;
}

export interface SearchOptions {
	/** Search query string */
	query: string;
	/** Maximum results */
	limit?: number;
	/** Include filters */
	filters?: AirfoilFilter;
}

// =============================================================================
// Statistics Types
// =============================================================================

export interface DatabaseStats {
	totalAirfoils: number;
	bySource: Record<string, number>;
	byCategory: Record<string, number>;
	withKulfan: number;
	withCoordinates: number;
}

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Convert Float64Array to Buffer for storage
 */
export function arrayToBuffer(arr: number[]): Buffer {
	const float64 = new Float64Array(arr);
	return Buffer.from(float64.buffer);
}

/**
 * Convert Buffer back to number array
 */
export function bufferToArray(buf: Buffer): number[] {
	const float64 = new Float64Array(
		buf.buffer,
		buf.byteOffset,
		buf.byteLength / 8
	);
	return Array.from(float64);
}

/**
 * Convert coordinates to storage format
 */
export function coordinatesToBuffers(
	coords: AirfoilCoordinates
): { x: Buffer; y: Buffer } {
	return {
		x: arrayToBuffer(coords.x),
		y: arrayToBuffer(coords.y),
	};
}

/**
 * Convert storage format back to coordinates
 */
export function buffersToCoordinates(
	x: Buffer,
	y: Buffer
): AirfoilCoordinates {
	return {
		x: bufferToArray(x),
		y: bufferToArray(y),
	};
}

/**
 * Convert Kulfan params to storage format
 */
export function kulfanToBuffers(
	kulfan: KulfanParameters
): { upper: Buffer; lower: Buffer } {
	return {
		upper: arrayToBuffer(kulfan.upper_weights),
		lower: arrayToBuffer(kulfan.lower_weights),
	};
}

/**
 * Convert storage format back to Kulfan params
 */
export function buffersToKulfan(
	upper: Buffer,
	lower: Buffer,
	le_weight: number,
	te_thickness: number
): KulfanParameters {
	return {
		upper_weights: bufferToArray(upper),
		lower_weights: bufferToArray(lower),
		leading_edge_weight: le_weight,
		TE_thickness: te_thickness,
	};
}
