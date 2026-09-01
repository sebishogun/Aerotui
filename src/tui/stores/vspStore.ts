/**
 * Shared VSP-tab state — persists across tab switches.
 *
 * getTabContent recreates the VSPTab component every time you switch tabs, so its
 * local signals reset. That threw away the whole session the moment you left the
 * tab: the created model, its parametric wireframe geometry, the VSPAERO results
 * and the current view. Keeping them at module level (exactly like cfdViewerStore)
 * makes them survive — leave the tab and come back and your work is still there.
 *
 * Status stays LOCAL in the component (re-checked on mount — it's the live source
 * of truth for availability); only the user's WORK lives here.
 */
import { batch, createSignal, type Setter } from "solid-js";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FeaMeshResult, FeaStructure } from "../../integrations/openvsp/fea";
import type { SolveResult } from "../../integrations/openvsp/fea-solve";
import type {
	VSPAeroResult,
	VSPGeomInfo,
	VSPModel,
	WingGeomParams,
} from "../../integrations/openvsp/types";
import { getDataDir } from "../../core/paths";
import { wingToTriangles } from "../../integrations/openvsp/param-geometry";
import type { GpuMesh } from "../../visualization/gpu-renderer";
import type { Triangle } from "../../visualization/stl-wireframe";
import type { VSPView } from "../tabs/vsp-nav";

/** The current OpenVSP model (null = none created/loaded yet). */
export const [vspModel, setVspModelSignal] = createSignal<VSPModel | null>(null);
/** The model's geometries (wing/fuselage/…). */
export const [vspGeoms, setVspGeomsSignal] = createSignal<VSPGeomInfo[]>([]);
/** VSPAERO polar/point results. */
export const [vspResults, setVspResultsSignal] = createSignal<VSPAeroResult[]>([]);
/** Which VSP view is showing (status/model/create/analyze/structures/wireframe/…). */
export const [vspView, setVspView] = createSignal<VSPView>("status");
/** Parametric wireframe triangles for the 3D view (built when the model is made). */
export const [vspModelTris, setVspModelTrisSignal] = createSignal<Triangle[]>([]);

export const [vspModelRevision, setVspModelRevision] = createSignal(0);

function invalidateVspGeometry(): void {
	setVspModelRevision((revision) => revision + 1);
	setVspResultsSignal([]);
	invalidateFeaMesh();
}

export function setVspModel(model: VSPModel | null): void {
	batch(() => {
		setVspModelSignal(model);
		invalidateVspGeometry();
	});
}

export function setVspGeoms(geometries: VSPGeomInfo[]): void {
	batch(() => {
		setVspGeomsSignal(geometries);
		invalidateVspGeometry();
	});
}

export function setVspModelTris(triangles: Triangle[]): void {
	batch(() => {
		setVspModelTrisSignal(triangles);
		invalidateVspGeometry();
	});
}

export function setVspResults(results: VSPAeroResult[]): void {
	setVspResultsSignal([...results]);
}

export function captureVspModelRevision(): number {
	return vspModelRevision();
}

export function publishVspResultsIfCurrent(
	revision: number,
	results: VSPAeroResult[],
): boolean {
	if (revision !== vspModelRevision()) return false;
	setVspResults(results);
	return true;
}

// FEA work also outlives the Structures component. Camera/layout controls remain
// local, but expensive meshes and solves stay here and follow dependency changes.
export const [feaStructures, setFeaStructuresSignal] = createSignal<FeaStructure[]>([]);
export const [feaGeomIds, setFeaGeomIds] = createSignal<{ id: string; name: string }[]>([]);
export const [feaSelectedStructure, setFeaSelectedStructureSignal] = createSignal(0);
export const [feaSelectedPart, setFeaSelectedPart] = createSignal(0);
export const [feaMesh, setFeaMeshSignal] = createSignal<FeaMeshResult | null>(null);
export const [feaGpuMesh, setFeaGpuMesh] = createSignal<GpuMesh | null>(null);
export const [feaSolve, setFeaSolve] = createSignal<SolveResult | null>(null);

export function invalidateFeaSolve(): void {
	setFeaSolve(null);
}

export function invalidateFeaMesh(): void {
	batch(() => {
		setFeaMeshSignal(null);
		setFeaGpuMesh(null);
		invalidateFeaSolve();
	});
}

export function setFeaMesh(mesh: FeaMeshResult | null): void {
	batch(() => {
		setFeaMeshSignal(mesh);
		invalidateFeaSolve();
	});
}

type SignalUpdate<T> = T | ((previous: T) => T);

function resolveUpdate<T>(previous: T, next: SignalUpdate<T>): T {
	return typeof next === "function" ? (next as (value: T) => T)(previous) : next;
}

export function updateFeaStructures(next: SignalUpdate<FeaStructure[]>): void {
	batch(() => {
		setFeaStructuresSignal((previous) => resolveUpdate(previous, next));
		invalidateFeaMesh();
	});
}

export function replaceFeaStructures(structures: FeaStructure[]): boolean {
	if (JSON.stringify(feaStructures()) === JSON.stringify(structures)) return false;
	updateFeaStructures(structures);
	return true;
}

export const setFeaSelectedStructure: Setter<number> = ((next: SignalUpdate<number>) => {
	const previous = feaSelectedStructure();
	const resolved = resolveUpdate(previous, next);
	if (resolved !== previous) invalidateFeaMesh();
	return setFeaSelectedStructureSignal(resolved);
}) as Setter<number>;

function createSolveInvalidatingSignal<T>(initial: T): [() => T, Setter<T>] {
	const [value, setValue] = createSignal(initial);
	const setAndInvalidate: Setter<T> = ((next: SignalUpdate<T>) => {
		const previous = value();
		const resolved = resolveUpdate(previous, next);
		if (!Object.is(previous, resolved)) invalidateFeaSolve();
		return setValue(() => resolved);
	}) as Setter<T>;
	return [value, setAndInvalidate];
}

export const [feaMaterialIndex, setFeaMaterialIndex] = createSolveInvalidatingSignal(0);
export const [feaWeightKg, setFeaWeightKg] = createSolveInvalidatingSignal(100);
export const [feaLoadFactor, setFeaLoadFactor] = createSolveInvalidatingSignal(2.5);
export const [feaTargetSafetyFactor, setFeaTargetSafetyFactor] =
	createSolveInvalidatingSignal(1.5);
export const [feaDistributionIndex, setFeaDistributionIndex] =
	createSolveInvalidatingSignal(0);

export interface VspModelLoadDependencies {
	loadModel(path: string): Promise<VSPModel>;
	publishModel(path: string): void | Promise<void>;
}

export interface VspscriptWingCreateDependencies {
	createWing(
		params: WingGeomParams,
		outputPath: string,
	): Promise<{ success: boolean; output?: string; error?: string; model?: VSPModel }>;
	publishModel(path: string): void;
}

export async function loadVspModelIntoStore(
	path: string,
	dependencies?: VspModelLoadDependencies,
): Promise<VSPModel> {
	let loadModel = dependencies?.loadModel;
	let publishModel = dependencies?.publishModel;
	if (!loadModel || !publishModel) {
		const { VSPService, publishModelToSession } = await import(
			"../../integrations/openvsp/service"
		);
		const service = new VSPService();
		loadModel ??= (modelPath) => service.loadModel(modelPath);
		publishModel ??= publishModelToSession;
	}

	const model = await loadModel(path);
	publishModel(path);
	setVspModel(model);
	setVspGeoms(model.geometries);
	setVspModelTris([]);
	setVspView("wireframe");
	return model;
}

/**
 * vspscript-only wing creation (no Python API): run the script, publish the
 * written .vsp3 as THE session model, and put the REAL model — reconstructed by
 * the bridge from the metadata record the operation itself returned (actual
 * geom id/name/type) — into the store before the caller switches to the Model
 * view. This never touches the Python service loader. The store is only touched
 * on success: a failed script/write or missing/malformed metadata reports the
 * error and leaves prior store state/view intact.
 */
export async function createWingViaVspscript(
	params: WingGeomParams,
	dependencies: VspscriptWingCreateDependencies,
): Promise<{ ok: boolean; error?: string }> {
	const outputPath = join(getDataDir(), "models", `wing_${Date.now()}.vsp3`);
	// vspscript's WriteVSPFile does not create parent directories.
	mkdirSync(dirname(outputPath), { recursive: true });
	const result = await dependencies.createWing(params, outputPath);
	if (!result.success) {
		return { ok: false, error: result.error || "vspscript wing creation failed" };
	}
	if (!result.model) {
		return {
			ok: false,
			error:
				"vspscript created the wing but returned no model metadata — cannot populate the store",
		};
	}
	try {
		await dependencies.publishModel(outputPath);
	} catch (error) {
		return {
			ok: false,
			error: `Could not publish the session model: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
	setVspModel(result.model);
	setVspGeoms(result.model.geometries);
	setVspModelTris(wingToTriangles(params));
	setVspView("model");
	return { ok: true };
}
