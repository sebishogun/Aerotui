/**
 * Closed-Loop Conceptual Sizing → OpenVSP 3D Wing Handoff
 *
 * Bridges conceptual sizing studios (3D Wing LLT, Mission Performance, Airfoil
 * Screener) directly into the OpenVSP 3D workspace:
 *
 * 1. Computes exact trapezoidal wing chords (`rootChord`, `tipChord`) from
 *    span `b`, aspect ratio `AR`, and taper ratio `λ`, exporting the active
 *    airfoil coordinates to a Selig `.dat` section file when available.
 * 2. When the OpenVSP Python API is available: creates a real `.vsp3` session
 *    model, adds the 3D wing with exact section/twist/sweep/dihedral, populates
 *    `vspStore` (`vspModel`, `vspGeoms`, `vspModelTris`), and opens the VSP tab.
 * 3. When only `vspscript` is available: delegates through `createWingViaVspscript`
 *    and opens the VSP tab.
 * 4. When OpenVSP is not installed: honestly does NOT fabricate a `.vsp3` model,
 *    loads the exact parametric 3D wireframe preview into `vspModelTris` so the
 *    user can inspect the 3D planform immediately in the VSP tab, and surfaces
 *    an explicit `:setup openvsp` hint.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Airfoil } from "../core/types";
import { exportAirfoilDat } from "../core/airfoil";
import { getDataDir } from "../core/paths";
import { sanitizeFilename } from "../visualization/figure-export";
import { wingToTriangles } from "../integrations/openvsp/param-geometry";
import type {
	VSPGeomInfo,
	VSPModel,
	VSPServiceStatus,
	WingGeomParams,
} from "../integrations/openvsp/types";
import {
	createWingViaVspscript,
	setVspGeoms,
	setVspModel,
	setVspModelTris,
	setVspView,
	type VspscriptWingCreateDependencies,
} from "./stores/vspStore";
import { setActiveTab, setStatusMessage } from "./stores/appStore";

// =============================================================================
// Types
// =============================================================================

export interface ConceptualWingSpec {
	name: string;
	span: number;
	aspectRatio: number;
	taperRatio: number;
	sweepDeg?: number;
	dihedralDeg?: number;
	twistDeg?: number;
	airfoil?: Airfoil | null;
	sourceLabel: string;
}

export type WingHandoffMode = "python-api" | "vspscript" | "wireframe-preview";

export interface WingHandoffResult {
	ok: boolean;
	mode: WingHandoffMode;
	wingParams: WingGeomParams;
	message: string;
}

export interface WingHandoffDeps {
	checkAvailability?: () => Promise<VSPServiceStatus>;
	checkVspscriptAvailable?: () => Promise<boolean>;
	createModelPython?: (
		name: string,
		wingParams: WingGeomParams,
	) => Promise<{ model: VSPModel; geoms: VSPGeomInfo[] }>;
	vspscriptDeps?: VspscriptWingCreateDependencies;
	writeAirfoilDat?: (airfoil: Airfoil) => string | undefined;
}

// =============================================================================
// Geometry Derivation (Pure)
// =============================================================================

/**
 * Convert conceptual sizing parameters (`b`, `AR`, `λ`, twist/sweep/dihedral)
 * into exact `WingGeomParams` for OpenVSP and parametric 3D wireframe rendering.
 */
export function buildWingGeomParams(
	spec: ConceptualWingSpec,
	airfoilFile?: string,
): WingGeomParams {
	const span = Math.max(0.2, Number.isFinite(spec.span) ? spec.span : 10);
	const ar = Math.max(1.5, Number.isFinite(spec.aspectRatio) ? spec.aspectRatio : 8);
	const taper = Math.max(0.15, Math.min(1.0, Number.isFinite(spec.taperRatio) ? spec.taperRatio : 0.5));
	const meanChord = span / ar;
	const rootChord = (2 * meanChord) / (1 + taper);
	const tipChord = rootChord * taper;

	return {
		name: spec.name.trim() || "Sized Wing",
		span: Math.round(span * 1000) / 1000,
		rootChord: Math.round(rootChord * 1000) / 1000,
		tipChord: Math.round(tipChord * 1000) / 1000,
		sweep: spec.sweepDeg ?? 0,
		dihedral: spec.dihedralDeg ?? 2,
		twist: spec.twistDeg ?? 0,
		...(airfoilFile ? { airfoilFile } : {}),
	};
}

function defaultWriteAirfoilDat(airfoil: Airfoil): string | undefined {
	if (!airfoil.coordinates || airfoil.coordinates.x.length < 3) return undefined;
	try {
		const dir = join(getDataDir(), "models");
		mkdirSync(dir, { recursive: true });
		const filePath = join(dir, `${sanitizeFilename(airfoil.name)}_section.dat`);
		writeFileSync(filePath, exportAirfoilDat(airfoil), "utf-8");
		return filePath;
	} catch {
		return undefined;
	}
}

// =============================================================================
// Closed-Loop Handoff Runner
// =============================================================================

export async function pushConceptualWingToVsp(
	spec: ConceptualWingSpec,
	deps: WingHandoffDeps = {},
): Promise<WingHandoffResult> {
	const writeDat = deps.writeAirfoilDat ?? defaultWriteAirfoilDat;
	const airfoilFile = spec.airfoil ? writeDat(spec.airfoil) : undefined;
	const wingParams = buildWingGeomParams(spec, airfoilFile);
	const tris = wingToTriangles(wingParams);

	const checkAvailability =
		deps.checkAvailability ??
		(async () => {
			const { checkVSPAvailability } = await import("../integrations/openvsp/service");
			return checkVSPAvailability();
		});

	let status: VSPServiceStatus | null = null;
	try {
		status = await checkAvailability();
	} catch {
		status = null;
	}

	// Path A: Native OpenVSP Python API
	if (status?.pythonApiAvailable) {
		try {
			const runPython =
				deps.createModelPython ??
				(async (modelName, params) => {
					const { VSPService } = await import("../integrations/openvsp/service");
					const service = new VSPService();
					const created = await service.createModel(modelName);
					const geomId = await service.addWing(params);
					const geoms: VSPGeomInfo[] =
						created.geometries.length > 0
							? created.geometries
							: [{ id: geomId, name: params.name, type: "WING", children: [] }];
					const model: VSPModel = {
						...created,
						name: modelName,
						geometries: geoms,
						modified: true,
					};
					return { model, geoms };
				});

			const { model, geoms } = await runPython(wingParams.name, wingParams);
			setVspModel(model);
			setVspGeoms(geoms);
			setVspModelTris(tris);
			setVspView("wireframe");
			setActiveTab("vsp");
			const message = `Built 3D wing "${wingParams.name}" in OpenVSP (b=${wingParams.span.toFixed(1)}m, c_r=${wingParams.rootChord.toFixed(2)}m, c_t=${(wingParams.tipChord ?? wingParams.rootChord).toFixed(2)}m) from ${spec.sourceLabel}`;
			setStatusMessage(message);
			return { ok: true, mode: "python-api", wingParams, message };
		} catch (err) {
			setVspModelTris(tris);
			setVspView("wireframe");
			setActiveTab("vsp");
			const message = `OpenVSP build failed (${err instanceof Error ? err.message : String(err)}); loaded 3D wireframe preview from ${spec.sourceLabel}`;
			setStatusMessage(message);
			return { ok: false, mode: "wireframe-preview", wingParams, message };
		}
	}

	// Path B: vspscript CLI fallback
	const checkScript =
		deps.checkVspscriptAvailable ??
		(async () => {
			const { VSPScriptBridge } = await import("../integrations/openvsp/script-bridge");
			const bridge = new VSPScriptBridge();
			return (await bridge.resolveVspscript()) !== null;
		});
	const hasVspscript = await checkScript().catch(() => false);
	if (hasVspscript) {
		try {
			const vspscriptDeps: VspscriptWingCreateDependencies = deps.vspscriptDeps ?? {
				createWing: async (params, outPath) => {
					const { VSPScriptBridge } = await import("../integrations/openvsp/script-bridge");
					const bridge = new VSPScriptBridge();
					return bridge.createWingWithModel(params, outPath);
				},
				publishModel: (path) => {
					void import("../integrations/openvsp/service").then(({ publishModelToSession }) => {
						publishModelToSession(path);
					});
				},
			};
			const res = await createWingViaVspscript(wingParams, vspscriptDeps);
			if (res.ok) {
				setVspView("wireframe");
				setActiveTab("vsp");
				const message = `Built 3D wing "${wingParams.name}" via vspscript (b=${wingParams.span.toFixed(1)}m, AR=${spec.aspectRatio.toFixed(1)}) from ${spec.sourceLabel}`;
				setStatusMessage(message);
				return { ok: true, mode: "vspscript", wingParams, message };
			}
		} catch {
			/* fall through to wireframe preview */
		}
	}

	// Path C: OpenVSP not installed — honest 3D wireframe preview without fabricating a .vsp3
	setVspModel(null);
	setVspGeoms([]);
	setVspModelTris(tris);
	setVspView("wireframe");
	setActiveTab("vsp");
	const message = `Loaded 3D wing wireframe preview (b=${wingParams.span.toFixed(1)}m, AR=${spec.aspectRatio.toFixed(1)}, c_r=${wingParams.rootChord.toFixed(2)}m) from ${spec.sourceLabel} — run :setup openvsp for native .vsp3 / VSPAERO`;
	setStatusMessage(message);
	return { ok: true, mode: "wireframe-preview", wingParams, message };
}
