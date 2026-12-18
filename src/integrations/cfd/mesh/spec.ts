/**
 * Canonical input of AeroTUI's owned airfoil mesh generator (./cgrid.ts).
 *
 * The rendered text is written beside every generated mesh and its SHA-256
 * is the mesh identity used by case setup, preview reuse and qualification
 * fixtures: same generator version + preset + chord + geometry digest ⇒ same
 * mesh bytes.
 */
import { createHash } from "node:crypto";
import type { CfdGeometrySnapshot, CfdMeshPresetId } from "../types";
import { CFD_MESH_PARAMETERS, getCfdMeshParameters, type MeshSpecRender } from "./types";

export const CGRID_GENERATOR = "aerotui-cgrid";
/** Bump whenever generated coordinates or topology can change. */
export const CGRID_GENERATOR_VERSION = "2";
export const CGRID_GENERATOR_LABEL = `AeroTUI C-grid ${CGRID_GENERATOR_VERSION}`;

export function renderAirfoilMeshSpec(
	geometry: CfdGeometrySnapshot,
	preset: CfdMeshPresetId,
	chord = 1,
): MeshSpecRender {
	const parameters = getCfdMeshParameters(preset, chord);
	const base = CFD_MESH_PARAMETERS[preset];
	const text = `${JSON.stringify({
		generator: CGRID_GENERATOR,
		version: CGRID_GENERATOR_VERSION,
		geometryDigest: geometry.digest,
		preset,
		chord,
		grid: {
			surfaceCellsPerSide: base.surfaceCellsPerSide,
			normalCells: base.normalCells,
			firstCellHeight: base.firstCellHeight,
			farfieldDistance: base.farfieldDistance,
			wakeLength: base.wakeLength,
			leadingEdgeSpacing: base.leadingEdgeSpacing,
			trailingEdgeSpacing: base.trailingEdgeSpacing,
			wakeGrowth: base.wakeGrowth,
		},
		span: parameters.span,
	}, null, 2)}\n`;
	return Object.freeze({ text, digest: createHash("sha256").update(text).digest("hex"), parameters });
}
