/**
 * Persist user-created / edited / refined airfoils into the library database so
 * they show up in the Airfoils browser (alongside the seeded NACA + UIUC foils).
 * Pure DB glue — no UI; the store bumps a reactive epoch after calling these so
 * the browser re-queries.
 */

import { getRepository } from "../data/sqlite/repository";
import type { Airfoil } from "./types";

/** A deterministic, query-safe library id for a user airfoil (re-save replaces). */
export function airfoilLibraryId(name: string): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/(^-|-$)/g, "");
	return `custom-${slug || "airfoil"}`;
}

/**
 * Save an airfoil into the library (INSERT OR REPLACE by id). Returns the stored
 * airfoil with its new id/name/source so callers can select it immediately.
 */
export function saveAirfoilToLibrary(
	airfoil: Airfoil,
	name: string,
	description = "",
): Airfoil {
	const repo = getRepository();
	const id = airfoilLibraryId(name);
	// Slug collision guard: a different display name that slugs to the same id
	// must not silently replace the stored airfoil (INSERT OR REPLACE would).
	// Same display name → stable re-save/update of the same logical airfoil.
	// Same stored id on the passed airfoil → an in-place rename of the record
	// the caller already holds, which preserves the existing stored id.
	const existing = repo.getById(id);
	if (existing && existing.name !== name && airfoil.id !== id) {
		throw new Error(
			`Cannot save "${name}": library id "${id}" is already used by "${existing.name}". Choose a different name.`,
		);
	}
	const m = airfoil.metadata ?? {};
	repo.insert(
		{
			id,
			name,
			source: "custom",
			category: m.category ?? "custom",
			description: description || null,
			design_re: null,
			design_cl: null,
			design_mach: null,
			max_thickness: m.maxThickness ?? null,
			max_thickness_location: m.maxThicknessLocation ?? null,
			max_camber: m.maxCamber ?? null,
			max_camber_location: m.maxCamberLocation ?? null,
			has_coordinates: airfoil.coordinates ? 1 : 0,
			has_kulfan: airfoil.kulfan ? 1 : 0,
			search_text: `${name} custom user`.toLowerCase(),
		},
		airfoil.coordinates,
		airfoil.kulfan,
		["custom", "user"],
	);
	return { ...airfoil, id, name, source: "custom", metadata: { ...m } };
}
