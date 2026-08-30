/**
 * OpenVSP FEA (finite-element structures) bridge.
 *
 * Wraps the OpenVSP FEA Python API — structures, parts (ribs / spars / poly-spars
 * / slices / fix-points / trims), mesh generation and export — so AeroTUI can build
 * a wing's internal structure, mesh it, and render/solve it in the terminal. Each
 * call runs a short Python script via {@link runVSPPythonScript} against the shared
 * session model ({@link VSP_TEMP_MODEL_PATH}), reading it in and writing it back so
 * state persists across the (stateless) Python subprocesses — the same pattern the
 * rest of the OpenVSP service uses.
 *
 * Mesh + CalculiX export are written to {@link getFeaOutputDir}; the STL is what the
 * in-terminal viewer renders (Phase 2), the `.inp` is what CalculiX solves (Phase 5).
 */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
	escapePythonString,
	type PythonScriptResult,
	runVSPPythonScript,
	VSP_TEMP_MODEL_PATH,
	getVSPTempDir,
} from "./service";

/** Where FEA mesh + solver files live (inside the owner-private VSP workspace). */
export function getFeaOutputDir(): string {
	return join(getVSPTempDir(), "fea");
}

/** Per-process monotonic counter so repeated/concurrent mesh calls get distinct paths. */
let feaMeshSeq = 0;

/** Sanitize an identifier for safe use inside a filename (geoms ids, …). */
function sanitizeFileNameId(id: string): string {
	const safe = id.replace(/[^A-Za-z0-9_-]/g, "_");
	return safe.length > 64 ? safe.slice(0, 64) : safe;
}

/**
 * Collision-safe mesh artifact paths for one computeMesh call. The old fixed
 * `struct_<index>.stl/.inp` let a second geometry's (or a repeated) mesh
 * silently overwrite the first — one returned path mutated into another
 * geom's data. geomId + structIndex + a per-call sequence make every call's
 * artifacts unique within a process; `processId` makes them unique ACROSS
 * concurrent AeroTUI processes sharing AEROTUI_HOME (each starts its seq at 0
 * — without the pid, two processes' first meshes collide and one returned
 * path silently becomes the other's mesh). `seq` comes from {@link feaMeshSeq}.
 */
export function feaMeshArtifactPaths(
	geomId: string,
	structIndex: number,
	seq: number,
	outDir: string,
	processId: number,
): { stlPath: string; calculixPath: string } {
	const base = join(outDir, `mesh_${processId}_${sanitizeFileNameId(geomId)}_s${structIndex}_${seq}`);
	return { stlPath: `${base}.stl`, calculixPath: `${base}.inp` };
}

/** FEA part kinds we expose, mapped to OpenVSP's FEA_* type enum values. */
export type FeaPartType =
	| "rib"
	| "spar"
	| "polyspar"
	| "slice"
	| "ribarray"
	| "fixpoint"
	| "dome"
	| "trim";

/** OpenVSP enum value for each part kind (vsp.FEA_RIB, …). */
export const FEA_PART_TYPE_NUM: Record<FeaPartType, number> = {
	slice: 0,
	rib: 1,
	spar: 2,
	fixpoint: 3,
	dome: 4,
	ribarray: 5,
	trim: 8,
	polyspar: 9,
};
const FEA_NUM_TO_TYPE: Record<number, FeaPartType> = {
	0: "slice",
	1: "rib",
	2: "spar",
	3: "fixpoint",
	4: "dome",
	5: "ribarray",
	7: "slice", // FEA_SKIN renders like a slice for our purposes
	8: "trim",
	9: "polyspar",
};

/** Human label for a part kind. */
export function feaPartTypeLabel(t: FeaPartType): string {
	return {
		rib: "Rib",
		spar: "Spar",
		polyspar: "Poly-spar",
		slice: "Slice",
		ribarray: "Rib array",
		fixpoint: "Fix point",
		dome: "Dome",
		trim: "Trim",
	}[t];
}

/** A single FEA part (rib, spar, …) on a structure. */
export interface FeaPart {
	id: string;
	name: string;
	type: FeaPartType;
	typeNum: number;
	isSkin: boolean;
	/** relative spanwise/chordwise centre location (0–1) when applicable */
	relLocation?: number;
}

/** A FEA structure on a parent geometry, with its parts. */
export interface FeaStructure {
	index: number;
	id: string;
	name: string;
	geomId: string;
	geomName: string;
	parts: FeaPart[];
}

/** Result of meshing a structure. */
export interface FeaMeshResult {
	geomId: string;
	structIndex: number;
	nodes: number;
	elements: number;
	stlPath: string;
	calculixPath: string;
	stlBytes: number;
}

/** Parameters for a new part. */
export interface FeaPartParams {
	/** relative centre location 0–1 (rib spanwise, spar chordwise) */
	location?: number;
	/** in-plane angle in degrees (ribs/spars) */
	theta?: number;
}

/** Options for meshing — a coarser base length keeps the terminal render fast. */
export interface FeaMeshOptions {
	/**
	 * Absolute base element edge length (model units). Larger = coarser/faster.
	 * Omit to keep OpenVSP's own default — overriding it too coarse can crash the
	 * mesher ("Can't find point in LookupPnt") on thin trailing edges.
	 */
	baseLen?: number;
	/** generate quad elements (true, default) or tris (false) */
	quads?: boolean;
}

// =============================================================================
// Python preamble shared by every op: read the session model in.
// =============================================================================
function readModel(modelPath: string): string {
	const p = escapePythonString(modelPath);
	return `import os\nvsp.ClearVSPModel()\nif os.path.exists("${p}"):\n    vsp.ReadVSPFile("${p}")\n`;
}
function writeModel(modelPath: string): string {
	return `vsp.WriteVSPFile("${escapePythonString(modelPath)}", vsp.SET_ALL)\n`;
}

// Python that serialises one structure's parts into a list of dicts. `sid` must be
// the struct id, `gid`/`gname`/`idx` the parent geom + struct index.
const PART_SERIALISER = `
def _serialise_parts(gid, idx):
    sid = vsp.GetFeaStructID(gid, idx)
    out = []
    for pid in vsp.GetFeaPartIDVec(sid):
        t = vsp.GetFeaPartType(pid)
        rel = None
        try:
            pp = vsp.FindParm(pid, "RelCenterLocation", "FeaPart")
            if pp:
                rel = vsp.GetParmVal(pp)
        except Exception:
            pass
        out.append({"id": pid, "name": vsp.GetFeaPartName(pid), "typeNum": t,
                    "isSkin": t == 7, "relLocation": rel})
    return out
`;

// =============================================================================
// Operations
// =============================================================================

/** A geometry in the session model — the parent a structure attaches to. */
export interface FeaGeom {
	id: string;
	name: string;
}

/** List the geometries in the session model (FEA structures attach to one). */
export async function listGeoms(
	modelPath = VSP_TEMP_MODEL_PATH,
): Promise<PythonScriptResult<FeaGeom[]>> {
	const script = `
${readModel(modelPath)}
geoms = [{"id": gid, "name": vsp.GetGeomName(gid)} for gid in vsp.FindGeoms()]
result["data"] = geoms
`;
	return runVSPPythonScript<FeaGeom[]>(script, {}, 30000);
}

/** List every FEA structure (and its parts) across all geometries in the model. */
export async function listStructures(
	modelPath = VSP_TEMP_MODEL_PATH,
): Promise<PythonScriptResult<FeaStructure[]>> {
	const script = `
${readModel(modelPath)}
${PART_SERIALISER}
# NumFeaStructures() is global, so walk each geom's structures by index until the
# id lookup comes back empty (or errors) — robust to the per-geom count.
structures = []
for gid in vsp.FindGeoms():
    gname = vsp.GetGeomName(gid)
    i = 0
    while i < 256:
        try:
            sid = vsp.GetFeaStructID(gid, i)
        except Exception:
            break
        if not sid:
            break
        structures.append({
            "index": i, "id": sid, "name": vsp.GetFeaStructName(gid, i),
            "geomId": gid, "geomName": gname, "parts": _serialise_parts(gid, i),
        })
        i += 1
result["data"] = structures
`;
	const res = await runVSPPythonScript<RawStructure[]>(script);
	return mapStructuresResult(res);
}

/** Create a new FEA structure on a geometry (skin included by default). */
export async function addStructure(
	geomId: string,
	opts: { name?: string; modelPath?: string } = {},
): Promise<PythonScriptResult<FeaStructure>> {
	const modelPath = opts.modelPath ?? VSP_TEMP_MODEL_PATH;
	const gid = escapePythonString(geomId);
	const rename = opts.name
		? `vsp.SetFeaStructName("${gid}", si, "${escapePythonString(opts.name)}")`
		: "";
	const script = `
${readModel(modelPath)}
${PART_SERIALISER}
si = vsp.AddFeaStruct("${gid}")
${rename}
vsp.Update()
${writeModel(modelPath)}
result["data"] = {
    "index": si, "id": vsp.GetFeaStructID("${gid}", si),
    "name": vsp.GetFeaStructName("${gid}", si),
    "geomId": "${gid}", "geomName": vsp.GetGeomName("${gid}"),
    "parts": _serialise_parts("${gid}", si),
}
`;
	const res = await runVSPPythonScript<RawStructure>(script);
	return mapStructureResult(res);
}

/** Add a part (rib/spar/poly-spar/…) to a structure, positioned by `params`. */
export async function addPart(
	geomId: string,
	structIndex: number,
	type: FeaPartType,
	params: FeaPartParams = {},
	modelPath = VSP_TEMP_MODEL_PATH,
): Promise<PythonScriptResult<FeaStructure>> {
	const gid = escapePythonString(geomId);
	const typeNum = FEA_PART_TYPE_NUM[type];
	const setLoc =
		params.location !== undefined
			? `_p = vsp.FindParm(pid, "RelCenterLocation", "FeaPart")\nif _p: vsp.SetParmValUpdate(_p, ${safePartLocation(type, params.location)})\n_a = vsp.FindParm(pid, "AbsRelParmFlag", "FeaPart")\nif _a: vsp.SetParmValUpdate(_a, 1)`
			: "";
	const setTheta =
		params.theta !== undefined
			? `for _grp in ("FeaRib", "FeaSpar"):\n    _t = vsp.FindParm(pid, "Theta", _grp)\n    if _t: vsp.SetParmValUpdate(_t, ${Number(params.theta)})`
			: "";
	const script = `
${readModel(modelPath)}
${PART_SERIALISER}
pid = vsp.AddFeaPart("${gid}", ${structIndex}, ${typeNum})
${setLoc}
${setTheta}
vsp.Update()
${writeModel(modelPath)}
result["data"] = {
    "index": ${structIndex}, "id": vsp.GetFeaStructID("${gid}", ${structIndex}),
    "name": vsp.GetFeaStructName("${gid}", ${structIndex}),
    "geomId": "${gid}", "geomName": vsp.GetGeomName("${gid}"),
    "parts": _serialise_parts("${gid}", ${structIndex}),
}
`;
	const res = await runVSPPythonScript<RawStructure>(script);
	return mapStructureResult(res);
}

/** Delete a part by id. */
export async function deletePart(
	geomId: string,
	structIndex: number,
	partId: string,
	modelPath = VSP_TEMP_MODEL_PATH,
): Promise<PythonScriptResult<FeaStructure>> {
	const gid = escapePythonString(geomId);
	const script = `
${readModel(modelPath)}
${PART_SERIALISER}
vsp.DeleteFeaPart("${gid}", ${structIndex}, "${escapePythonString(partId)}")
vsp.Update()
${writeModel(modelPath)}
result["data"] = {
    "index": ${structIndex}, "id": vsp.GetFeaStructID("${gid}", ${structIndex}),
    "name": vsp.GetFeaStructName("${gid}", ${structIndex}),
    "geomId": "${gid}", "geomName": vsp.GetGeomName("${gid}"),
    "parts": _serialise_parts("${gid}", ${structIndex}),
}
`;
	const res = await runVSPPythonScript<RawStructure>(script);
	return mapStructureResult(res);
}

/**
 * Move a part along its span/chord (relative centre location). The location is
 * clamped to a meshable range for the part kind — spars are capped at
 * {@link MAX_SPAR_CHORD} so a move toward the trailing edge can't crash the mesher.
 */
export async function setPartLocation(
	geomId: string,
	structIndex: number,
	partId: string,
	location: number,
	type: FeaPartType,
	modelPath = VSP_TEMP_MODEL_PATH,
): Promise<PythonScriptResult<FeaStructure>> {
	const gid = escapePythonString(geomId);
	const pid = escapePythonString(partId);
	const script = `
${readModel(modelPath)}
${PART_SERIALISER}
_p = vsp.FindParm("${pid}", "RelCenterLocation", "FeaPart")
if _p:
    vsp.SetParmValUpdate(_p, ${safePartLocation(type, location)})
    _a = vsp.FindParm("${pid}", "AbsRelParmFlag", "FeaPart")
    if _a: vsp.SetParmValUpdate(_a, 1)
vsp.Update()
${writeModel(modelPath)}
result["data"] = {
    "index": ${structIndex}, "id": vsp.GetFeaStructID("${gid}", ${structIndex}),
    "name": vsp.GetFeaStructName("${gid}", ${structIndex}),
    "geomId": "${gid}", "geomName": vsp.GetGeomName("${gid}"),
    "parts": _serialise_parts("${gid}", ${structIndex}),
}
`;
	const res = await runVSPPythonScript<RawStructure>(script);
	return mapStructureResult(res);
}

/**
 * Mesh a structure and export STL (for the in-terminal viewer) + CalculiX `.inp`
 * (for solving) + a mass file. A coarse `baseLen` keeps the render responsive.
 */
export async function computeMesh(
	geomId: string,
	structIndex: number,
	opts: FeaMeshOptions = {},
	modelPath = VSP_TEMP_MODEL_PATH,
): Promise<PythonScriptResult<FeaMeshResult>> {
	if (!existsSync(getFeaOutputDir())) mkdirSync(getFeaOutputDir(), { recursive: true, mode: 0o700 });
	const gid = escapePythonString(geomId);
	// Unique per call AND per process — concurrent AeroTUI processes share
	// AEROTUI_HOME, so the returned paths must never alias another process's
	// (or another geom's) mesh.
	const { stlPath, calculixPath } = feaMeshArtifactPaths(
		geomId,
		structIndex,
		feaMeshSeq++,
		getFeaOutputDir(),
		process.pid,
	);
	const stl = escapePythonString(stlPath);
	const inp = escapePythonString(calculixPath);
	// Only override the grid density when the caller asks — OpenVSP's own default
	// is the most mesher-stable. Quads default on (FEM solvers prefer them).
	const quads = opts.quads === false ? 0 : 1;
	const densityLines =
		opts.baseLen != null
			? `for (grp, nm, val) in (("FEAGridDensity","BaseAbsRel",0), ("FEAGridDensity","BaseLen",${Number(opts.baseLen)})):\n    _p = vsp.FindParm(sid, nm, grp)\n    if _p: vsp.SetParmValUpdate(_p, val)\n`
			: "";
	const script = `
${readModel(modelPath)}
import os
gid = "${gid}"; si = ${structIndex}
sid = vsp.GetFeaStructID(gid, si)
if not sid:
    raise RuntimeError("no FEA structure at index %d on geom %s" % (si, gid))
${densityLines}_q = vsp.FindParm(sid, "ConvertToQuadsFlag", "Global")
if _q: vsp.SetParmValUpdate(_q, ${quads})
vsp.Update()
# Two passes: each ComputeFeaMesh writes one file_type from the same deterministic
# mesh. STL drives the in-terminal view; the CalculiX .inp drives counts + solving.
vsp.SetFeaMeshFileName(gid, si, vsp.FEA_STL_FILE_NAME, "${stl}")
vsp.SetFeaMeshFileName(gid, si, vsp.FEA_CALCULIX_FILE_NAME, "${inp}")
vsp.ComputeFeaMesh(gid, si, vsp.FEA_STL_FILE_NAME)
vsp.ComputeFeaMesh(gid, si, vsp.FEA_CALCULIX_FILE_NAME)
# Count nodes/elements from the CalculiX .inp (sections start with *NODE / *ELEMENT).
nodes = 0; elements = 0
sect = None
with open("${inp}") as f:
    for line in f:
        s = line.strip()
        if s.startswith("*"):
            u = s.upper()
            sect = "N" if u.startswith("*NODE") else ("E" if u.startswith("*ELEMENT") else None)
            continue
        if not s:
            continue
        if sect == "N": nodes += 1
        elif sect == "E": elements += 1
result["data"] = {
    "geomId": gid, "structIndex": si, "nodes": nodes, "elements": elements,
    "stlPath": "${stl}", "calculixPath": "${inp}",
    "stlBytes": os.path.getsize("${stl}") if os.path.exists("${stl}") else 0,
}
`;
	const res = await runVSPPythonScript<FeaMeshResult>(script, {}, 180000);
	// A null-exit crash during meshing is almost always OpenVSP's mesher choking on
	// a degenerate part intersection (it segfaults with empty stdio, so we can't read
	// the "LookupPnt" line). Enrich the generic crash message with the real fix.
	if (!res.success && /crash|segfault/i.test(res.error ?? "")) {
		res.error =
			"OpenVSP FEA mesher crashed on this structure — usually a degenerate part " +
			"placement (a spar at/aft of mid-chord crossing the thin trailing edge, or " +
			"coincident parts). Move spars forward (≲0.45 chord), avoid parts on the same " +
			"line, or omit one part and retry.";
	}
	return res;
}

// =============================================================================
// Result mapping (raw Python dicts → typed structures)
// =============================================================================
interface RawPart {
	id: string;
	name: string;
	typeNum: number;
	isSkin: boolean;
	relLocation: number | null;
}
interface RawStructure {
	index: number;
	id: string;
	name: string;
	geomId: string;
	geomName: string;
	parts: RawPart[];
}

function mapPart(p: RawPart): FeaPart {
	return {
		id: p.id,
		name: p.name,
		typeNum: p.typeNum,
		type: FEA_NUM_TO_TYPE[p.typeNum] ?? "slice",
		isSkin: p.isSkin,
		relLocation: p.relLocation ?? undefined,
	};
}
function mapStructure(s: RawStructure): FeaStructure {
	return {
		index: s.index,
		id: s.id,
		name: s.name,
		geomId: s.geomId,
		geomName: s.geomName,
		parts: (s.parts ?? []).map(mapPart),
	};
}
function mapStructureResult(
	res: PythonScriptResult<RawStructure>,
): PythonScriptResult<FeaStructure> {
	if (!res.success || !res.data) return res as PythonScriptResult<FeaStructure>;
	return { ...res, data: mapStructure(res.data) };
}
function mapStructuresResult(
	res: PythonScriptResult<RawStructure[]>,
): PythonScriptResult<FeaStructure[]> {
	if (!res.success || !res.data) return res as PythonScriptResult<FeaStructure[]>;
	return { ...res, data: res.data.map(mapStructure) };
}

function clampNum(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}

/**
 * Chordwise centre cap for spars. A spar placed at/aft of mid-chord runs into the
 * thin trailing edge and crashes OpenVSP's mesher ("Can't find point in
 * LookupPnt"). Capping the location turns that hard crash into a clamp.
 */
export const MAX_SPAR_CHORD = 0.45;

/** Spars / poly-spars run chordwise and are subject to the trailing-edge cap. */
export function isChordwisePart(type: FeaPartType): boolean {
	return type === "spar" || type === "polyspar";
}

/**
 * Clamp a part's relative centre location to a *meshable* range: [0,1] for ribs
 * etc., but [0, MAX_SPAR_CHORD] for spars so an aft spar can't crash the mesher.
 */
export function safePartLocation(type: FeaPartType, location: number): number {
	return clampNum(location, 0, isChordwisePart(type) ? MAX_SPAR_CHORD : 1);
}
