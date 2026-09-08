/**
 * CalculiX static solve for an OpenVSP FEA mesh, and the result → coloured mesh.
 *
 * OpenVSP exports a CalculiX `.inp` that already carries the mesh, a material
 * (Aluminium 6061-T6 by default) and shell sections — but no analysis step. This
 * module:
 *   - parses the `.inp` nodes + shell elements (parseInp),
 *   - appends a static step that cantilevers the wing (fix the centreline, lift
 *     the tips) with stress/displacement output (buildSolveDeck),
 *   - runs `ccx` (solveCalculix),
 *   - parses the `.frd` for nodal displacement + von Mises stress (parseFrd),
 *   - builds a viridis-colourable GpuMesh, optionally on the deformed shape
 *     (buildResultMesh) — the in-terminal equivalent of a CalculiX/ParaView
 *     stress plot.
 *
 * The parsing + deck building are pure and unit-tested; only solveCalculix spawns.
 */

import { constants } from "node:fs";
import { mkdtemp, open, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { GpuMesh } from "../../visualization/gpu-renderer";
import { findScientificExecutable, findScientificExecutableSync } from "../scientific-executable";
import { runCommandTreeArgv } from "../process-runner";
import { readCalculixResults } from "./calculix-results";

// =============================================================================
// .inp model
// =============================================================================

export interface InpModel {
	/** node id → [x, y, z] */
	nodes: Map<number, [number, number, number]>;
	/** shell elements as their 4 corner node ids (S8 → first 4) */
	quads: number[][];
	bounds: { minY: number; maxY: number };
}

/** Parse an OpenVSP CalculiX `.inp` into nodes + shell-corner quads. */
export function parseInp(inp: string): InpModel {
	const nodes = new Map<number, [number, number, number]>();
	const quads: number[][] = [];
	let section: "node" | "element" | null = null;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const raw of inp.split("\n")) {
		const line = raw.trim();
		if (line.startsWith("**")) continue; // comment
		if (line.startsWith("*")) {
			const u = line.toUpperCase();
			section = u.startsWith("*NODE")
				? "node"
				: u.startsWith("*ELEMENT")
					? "element"
					: null;
			continue;
		}
		if (!line || !section) continue;
		const parts = line.split(",");
		if (section === "node" && parts.length >= 4) {
			const id = Number.parseInt(parts[0], 10);
			const x = Number.parseFloat(parts[1]);
			const y = Number.parseFloat(parts[2]);
			const z = Number.parseFloat(parts[3]);
			if (Number.isFinite(id) && Number.isFinite(x)) {
				nodes.set(id, [x, y, z]);
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		} else if (section === "element" && parts.length >= 5) {
			// eid, n1..n8 — corner nodes are the first 4.
			const c = [1, 2, 3, 4].map((i) => Number.parseInt(parts[i], 10));
			if (c.every((n) => Number.isFinite(n))) quads.push(c);
		}
	}
	if (!Number.isFinite(minY)) {
		minY = 0;
		maxY = 0;
	}
	return { nodes, quads, bounds: { minY, maxY } };
}

// =============================================================================
// Materials
// =============================================================================

/** An isotropic structural material (SI units). */
export interface FeaMaterial {
	name: string;
	/** Young's modulus, Pa */
	E: number;
	/** Poisson's ratio */
	nu: number;
	/** density, kg/m³ */
	rho: number;
	/** yield strength, Pa (for a safety-factor readout) */
	yield: number;
}

/**
 * Material library. OpenVSP's exported `.inp` carries a default material whose
 * units come out oddly scaled (≈1.4 GPa "aluminium"); overriding with these SI
 * values makes the solve physically meaningful and gives the user real choice.
 */
export const FEA_MATERIALS: FeaMaterial[] = [
	{ name: "Aluminum 6061-T6", E: 68.9e9, nu: 0.33, rho: 2700, yield: 276e6 },
	{ name: "Aluminum 7075-T6", E: 71.7e9, nu: 0.33, rho: 2810, yield: 503e6 },
	{ name: "Steel 4130", E: 205e9, nu: 0.29, rho: 7850, yield: 460e6 },
	{ name: "Titanium Ti-6Al-4V", E: 113.8e9, nu: 0.342, rho: 4430, yield: 880e6 },
	{ name: "CFRP (quasi-iso)", E: 70e9, nu: 0.3, rho: 1600, yield: 600e6 },
	{ name: "GFRP (E-glass/epoxy)", E: 25e9, nu: 0.3, rho: 1900, yield: 250e6 },
	{ name: "Balsa (grain dir.)", E: 3.2e9, nu: 0.3, rho: 160, yield: 19e6 },
];

/**
 * Override the material data lines in an OpenVSP `.inp` with SI values. OpenVSP
 * writes one `*MATERIAL` with `*DENSITY` then `*ELASTIC, TYPE=ISO`; we replace the
 * single data line after each so every part (they all share the material) updates.
 */
export function applyMaterial(inp: string, mat: FeaMaterial): string {
	return inp
		.replace(/(\*DENSITY[^\n]*\n)[^\n]*/i, `$1${mat.rho}`)
		.replace(/(\*ELASTIC[^\n]*\n)[^\n]*/i, `$1${mat.E.toExponential(4)}, ${mat.nu}`);
}

// =============================================================================
// Solve deck
// =============================================================================

/**
 * Spanwise lift distribution:
 *  - "elliptical" — the real minimum-induced-drag lift shape (peak at the root,
 *    zero at the tip); gives the correct root bending moment. DEFAULT.
 *  - "uniform"    — constant lift/span (a simple, slightly conservative shape).
 *  - "tip"        — the whole load at the wingtips (the worst-case bending, ~2.4×
 *    the elliptical root moment — kept for a conservative check).
 */
export type LoadDistribution = "elliptical" | "uniform" | "tip";

export interface SolveOptions {
	/** total lift, Newtons (default 1000) */
	load?: number;
	/** how the lift is spread over the span (default "elliptical") */
	loadDistribution?: LoadDistribution;
	/** override the .inp material (SI); omit to keep OpenVSP's */
	material?: FeaMaterial;
	/** fraction of span (from each tip) loaded when distribution="tip" (default 0.1) */
	tipFraction?: number;
	/** fraction of span (around the centreline) clamped (default 0.03) */
	rootFraction?: number;
	/** number of spanwise load bands for distributed loads (default 24) */
	bands?: number;
}

/** One spanwise load group: a node set + the Z-force applied to EACH of its nodes. */
export interface LoadBand {
	nodeIds: number[];
	forcePerNode: number;
}

/**
 * Distribute a total spanwise lift over the mesh as CalculiX node-force groups that
 * sum to `total`. Weights each span station by the local lift w(y) (elliptical or
 * uniform) and buckets nodes into bands so the deck stays small; the per-node force
 * in a band is the band's share divided by its node count. "tip" loads only the
 * wingtip nodes (conservative worst case). The bending moment this produces matches
 * a real wing's — the whole point of getting the distribution right.
 */
export function distributeSpanLoad(
	model: InpModel,
	total: number,
	distribution: LoadDistribution = "elliptical",
	opts: { tipFraction?: number; bands?: number } = {},
): LoadBand[] {
	const { minY, maxY } = model.bounds;
	const span = maxY - minY || 1;
	const midY = (minY + maxY) / 2;
	const half = span / 2;
	const entries = [...model.nodes.entries()];
	if (entries.length === 0 || total === 0) return [];

	if (distribution === "tip") {
		const tipTol = span * (opts.tipFraction ?? 0.1);
		const tip = entries.filter(([, [, y]]) => Math.abs(y - midY) >= half - tipTol).map(([id]) => id);
		return tip.length ? [{ nodeIds: tip, forcePerNode: total / tip.length }] : [];
	}

	const N = Math.max(1, opts.bands ?? 24);
	const bandNodes: number[][] = Array.from({ length: N }, () => []);
	const bandWeight = new Array<number>(N).fill(0);
	for (const [id, [, y]] of entries) {
		const b = Math.min(N - 1, Math.max(0, Math.floor(((y - minY) / span) * N)));
		bandNodes[b].push(id);
		const t = Math.min(1, Math.abs(y - midY) / half);
		bandWeight[b] += distribution === "elliptical" ? Math.sqrt(Math.max(0, 1 - t * t)) : 1;
	}
	const wsum = bandWeight.reduce((a, b) => a + b, 0);
	if (wsum <= 0) return [];
	const out: LoadBand[] = [];
	for (let b = 0; b < N; b++) {
		if (bandNodes[b].length === 0 || bandWeight[b] <= 0) continue;
		const bandLoad = total * (bandWeight[b] / wsum);
		out.push({ nodeIds: bandNodes[b], forcePerNode: bandLoad / bandNodes[b].length });
	}
	return out;
}

function chunkIds(ids: number[]): string {
	const out: string[] = [];
	for (let i = 0; i < ids.length; i += 8) out.push(ids.slice(i, i + 8).join(","));
	return out.join("\n");
}

/**
 * Append a static step to the OpenVSP `.inp`: clamp the wing centreline and lift
 * the tips (a symmetric cantilever), requesting nodal U + S output. Returns the
 * full CalculiX deck.
 */
export function buildSolveDeck(
	inp: string,
	model: InpModel,
	opts: SolveOptions = {},
): string {
	const base = opts.material ? applyMaterial(inp, opts.material) : inp;
	const { minY, maxY } = model.bounds;
	const span = maxY - minY || 1;
	// Clamp the spanwise midpoint — the root/centreline plane of a full-span wing (its
	// two tips at ±b/2, structure symmetric about the middle). NOTE: a genuinely
	// half-span / mirror-off model has its root at an END, not the midpoint, and would be
	// left unconstrained here — but {minY,maxY} alone can't tell full-span from half-span
	// (both look like [a,b]), and assuming an end breaks the common full-span case, so we
	// keep the midpoint. A proper half-span fix needs geometry-aware root detection.
	const midY = (minY + maxY) / 2;
	const rootTol = span * (opts.rootFraction ?? 0.03);
	const root: number[] = [];
	for (const [id, [, y]] of model.nodes) {
		if (Math.abs(y - midY) <= rootTol) root.push(id);
	}
	// Fall back to a single fixed node so the deck is always valid (ccx needs ≥1
	// constraint); a real meshed wing always has centreline nodes.
	const rootSet = root.length ? root : [...model.nodes.keys()].slice(0, 1);

	// Distribute the lift over the span (elliptical by default → correct root moment),
	// one NSET + CLOAD per band so the +Z lift lands where a real wing carries it.
	const bands = distributeSpanLoad(model, opts.load ?? 1000, opts.loadDistribution ?? "elliptical", opts);
	const nsets = [`*NSET,NSET=AT_ROOT\n${chunkIds(rootSet)}`];
	const cloads: string[] = [];
	bands.forEach((band, i) => {
		nsets.push(`*NSET,NSET=LIFT${i}\n${chunkIds(band.nodeIds)}`);
		cloads.push(`LIFT${i},3,${band.forcePerNode.toFixed(6)}`);
	});
	return `${base.trimEnd()}
${nsets.join("\n")}
*STEP
*STATIC
*BOUNDARY
AT_ROOT,1,6
${cloads.length ? `*CLOAD\n${cloads.join("\n")}` : ""}
*NODE FILE
U
*EL FILE
S
*END STEP
`;
}

// =============================================================================
// .frd results
// =============================================================================

/**
 * Parse the `.frd`'s OWN geometry (2C nodes + 3C elements). CalculiX expands shell
 * elements into 3D bricks with renumbered nodes for the `.frd`, so the result node
 * ids don't match the `.inp` — we must colour the `.frd`'s mesh, not the `.inp`'s.
 * Each brick's first 4 nodes are one shell face → a quad → 2 triangles.
 */
export function parseFrdMesh(frd: string): InpModel {
	const nodes = new Map<number, [number, number, number]>();
	const quads: number[][] = [];
	let block: "node" | "elem" | null = null;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	let elemNodes: number[] = [];
	const flushElem = (): void => {
		if (elemNodes.length >= 4) quads.push(elemNodes.slice(0, 4));
		elemNodes = [];
	};
	for (const line of frd.split("\n")) {
		if (/^\s+2C/.test(line)) {
			block = "node";
			continue;
		}
		if (/^\s+3C/.test(line)) {
			flushElem();
			block = "elem";
			continue;
		}
		if (/^\s+(1C|100C|-4)/.test(line)) {
			if (block === "elem") flushElem();
			block = null;
			continue;
		}
		if (block === "node" && /^\s*-1/.test(line)) {
			const id = Number.parseInt(line.substr(3, 10), 10);
			const x = Number.parseFloat(line.substr(13, 12));
			const y = Number.parseFloat(line.substr(25, 12));
			const z = Number.parseFloat(line.substr(37, 12));
			if (Number.isFinite(id) && Number.isFinite(x)) {
				nodes.set(id, [x, y, z]);
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		} else if (block === "elem") {
			if (/^\s*-1/.test(line)) {
				flushElem(); // new element header → finalise the previous one
			} else if (/^\s*-2/.test(line)) {
				for (const tok of line.trim().slice(2).trim().split(/\s+/)) {
					const n = Number.parseInt(tok, 10);
					if (Number.isFinite(n)) elemNodes.push(n);
				}
			}
		}
	}
	if (block === "elem") flushElem();
	if (!Number.isFinite(minY)) {
		minY = 0;
		maxY = 0;
	}
	return { nodes, quads, bounds: { minY, maxY } };
}

export interface NodeResult {
	disp: [number, number, number];
	dispMag: number;
	vonMises: number;
}

function fixedFloat(line: string, field: number): number {
	// CalculiX FRD result record: cols 1-3 flag, 4-13 node, then 12-wide e-fields.
	return Number.parseFloat(line.substr(13 + field * 12, 12));
}

/** Parse partial FRD fields; absent values remain NaN. Solves use strict validation. */
export function parseFrd(frd: string): Map<number, NodeResult> {
	const out = new Map<number, NodeResult>();
	let block: "disp" | "stress" | null = null;
	for (const line of frd.split("\n")) {
		if (/^\s*-4\s+DISP/.test(line)) {
			block = "disp";
			continue;
		}
		if (/^\s*-4\s+STRESS/.test(line)) {
			block = "stress";
			continue;
		}
		if (/^\s*-4\s/.test(line)) {
			block = null;
			continue;
		}
		if (!block || !/^\s*-1/.test(line)) continue;
		const id = Number.parseInt(line.substr(3, 10), 10);
		if (!Number.isFinite(id)) continue;
		const r = out.get(id) ?? { disp: [NaN, NaN, NaN], dispMag: NaN, vonMises: NaN };
		if (block === "disp") {
			const d: [number, number, number] = [
				fixedFloat(line, 0),
				fixedFloat(line, 1),
				fixedFloat(line, 2),
			];
			r.disp = d;
			r.dispMag = Math.hypot(d[0], d[1], d[2]);
		} else {
			// CalculiX .frd STRESS order: SXX SYY SZZ SXY SYZ SZX. The two off-diagonal
			// shear labels (syz/szx) only feed the symmetric term 3·(sxy²+syz²+szx²)
			// below and are never surfaced individually, so von Mises is invariant to
			// their ordering — a mislabel here has no observable effect.
			const sxx = fixedFloat(line, 0);
			const syy = fixedFloat(line, 1);
			const szz = fixedFloat(line, 2);
			const sxy = fixedFloat(line, 3);
			const syz = fixedFloat(line, 4);
			const szx = fixedFloat(line, 5);
			r.vonMises = Math.sqrt(
				0.5 *
					((sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2) +
					3 * (sxy ** 2 + syz ** 2 + szx ** 2),
			);
		}
		out.set(id, r);
	}
	return out;
}

// =============================================================================
// Result → coloured mesh
// =============================================================================

export type ResultField = "vonMises" | "displacement";

export interface ResultMesh {
	mesh: GpuMesh;
	range: [number, number];
	field: ResultField;
}

/**
 * Build a viridis-colourable GpuMesh from the solved model: each shell quad → 2
 * triangles, per-vertex scalar = the chosen field, optionally on the deformed
 * shape (positions displaced by U × deformScale).
 */
export function buildResultMesh(
	model: InpModel,
	results: Map<number, NodeResult>,
	field: ResultField,
	opts: { deformScale?: number } = {},
): ResultMesh {
	const scale = opts.deformScale ?? 0;
	const tris = model.quads.length * 2;
	const positions = new Float32Array(tris * 9);
	const scalars = new Float32Array(tris * 3);
	let min = Number.POSITIVE_INFINITY;
	let max = Number.NEGATIVE_INFINITY;
	let po = 0;
	let so = 0;
	const emit = (id: number): void => {
		const n = model.nodes.get(id) ?? [0, 0, 0];
		const r = results.get(id);
		const d = r?.disp ?? [0, 0, 0];
		positions[po++] = n[0] + d[0] * scale;
		positions[po++] = n[1] + d[1] * scale;
		positions[po++] = n[2] + d[2] * scale;
		const s = r ? (field === "vonMises" ? r.vonMises : r.dispMag) : 0;
		scalars[so++] = s;
		if (s < min) min = s;
		if (s > max) max = s;
	};
	for (const q of model.quads) {
		emit(q[0]);
		emit(q[1]);
		emit(q[2]);
		emit(q[0]);
		emit(q[2]);
		emit(q[3]);
	}
	if (!Number.isFinite(min)) {
		min = 0;
		max = 1;
	}
	return { mesh: { positions, scalars }, range: [min, max], field };
}

// =============================================================================
// Solve (spawns ccx)
// =============================================================================

export interface SolveResult {
	success: boolean;
	cancelled?: boolean;
	error?: string;
	frdPath?: string;
	nodes?: number;
	elements?: number;
	maxVonMises?: number;
	maxDisp?: number;
	results?: Map<number, NodeResult>;
	model?: InpModel;
	/** material used (echoed back for a safety-factor readout) */
	material?: FeaMaterial;
}

/** Yield safety factor for a solved result, or null if unknown. */
export function safetyFactor(r: SolveResult): number | null {
	if (!r.material || !r.maxVonMises || r.maxVonMises <= 0) return null;
	return r.material.yield / r.maxVonMises;
}

/** Path to the `ccx` binary — a known location, else bare "ccx" (resolved on PATH). */
export function findCalculix(): string {
	return findScientificExecutableSync("calculix") ?? "ccx";
}

async function readSolveFile(path: string, limit: number, owned: boolean): Promise<string> {
	const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (owned ? constants.O_NOFOLLOW ?? 0 : 0));
	try {
		const before = await file.stat({ bigint: true });
		if (!before.isFile() || before.size > BigInt(limit)) throw new Error("Expected a regular file within the solve size limit");
		const buffer = Buffer.alloc(Number(before.size) + 1);
		let used = 0;
		while (used < buffer.length) {
			const { bytesRead } = await file.read(buffer, used, buffer.length - used, used);
			if (!bytesRead) break;
			used += bytesRead;
		}
		const after = await file.stat({ bigint: true });
		if (BigInt(used) !== before.size || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) throw new Error("Solve file changed while it was read");
		return buffer.subarray(0, used).toString("utf8");
	} finally { await file.close(); }
}

/** Expand includes before changing cwd, preserving the source deck's lookup root. */
async function readSolveInput(path: string, signal?: AbortSignal): Promise<string> {
	let remaining = 64 * 1024 * 1024;
	let files = 0;
	const root = dirname(path);
	const read = async (selected: string, parents: string[]): Promise<string> => {
		if (signal?.aborted) throw new Error("CalculiX solve cancelled");
		if (++files > 128 || parents.length > 16 || parents.includes(selected)) throw new Error("Mesh includes are cyclic or exceed the solve input limit");
		const text = await readSolveFile(selected, remaining, false);
		remaining -= Buffer.byteLength(text);
		const lines: string[] = [];
		for (const line of text.split(/\r?\n/)) {
			if (!/^\s*\*INCLUDE\b/i.test(line)) { lines.push(line); continue; }
			const match = line.match(/^\s*\*INCLUDE\s*,\s*INPUT\s*=\s*(?:"([^"]+)"|'([^']+)'|(.+?))\s*$/i);
			if (!match) throw new Error("Unsupported mesh INCLUDE; expected INPUT=filename");
			lines.push(await read(resolve(root, (match[1] ?? match[2] ?? match[3]).trim()), [...parents, selected]));
		}
		return lines.join("\n");
	};
	return read(path, []);
}

/** Solve into a private run directory; preserve previous accepted artifacts. */
export async function solveCalculix(
	inpPath: string,
	opts: SolveOptions = {},
	timeout = 180000,
	signal?: AbortSignal,
): Promise<SolveResult> {
	let directory: string | undefined;
	const checkCancelled = (): void => { if (signal?.aborted) throw new Error("CalculiX solve cancelled"); };
	const execute = async (): Promise<SolveResult> => {
		checkCancelled();
		if (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2147483647) throw new Error("Invalid CalculiX timeout");
		const settings = { ...opts, material: opts.material ? { ...opts.material } : undefined };
		if (settings.load !== undefined && !Number.isFinite(settings.load)) throw new Error("Invalid structural load: expected finite Newtons");
		if (settings.loadDistribution !== undefined && !["elliptical", "uniform", "tip"].includes(settings.loadDistribution)) throw new Error("Invalid structural load distribution");
		for (const fraction of [settings.rootFraction, settings.tipFraction]) {
			if (fraction !== undefined && (!Number.isFinite(fraction) || fraction < 0 || fraction > 0.5)) throw new Error("Invalid root or tip fraction: expected 0 to 0.5");
		}
		if (settings.bands !== undefined && (!Number.isSafeInteger(settings.bands) || settings.bands < 1 || settings.bands > 10000)) throw new Error("Invalid load bands: expected an integer from 1 to 10000");
		if (settings.material) {
			const m = settings.material;
			if (![m.E, m.nu, m.rho, m.yield].every(Number.isFinite) || m.E <= 0 || m.rho <= 0 || m.yield <= 0 || m.nu <= -1 || m.nu >= 0.5) throw new Error("Invalid isotropic material properties");
		}
		const path = resolve(inpPath);
		const inp = await readSolveInput(path, signal);
		const model = parseInp(inp);
		if (!model.nodes.size || !model.quads.length || [...model.nodes.values()].some(n => !n.every(Number.isFinite)) || model.quads.some(q => q.some(id => !model.nodes.has(id)))) throw new Error("Mesh .inp has missing or invalid nodes/elements");
		if (/^\s*\*STEP\b/im.test(inp)) throw new Error("Expected a mesh .inp without existing analysis steps");
		const selected = await findScientificExecutable("calculix", signal);
		if (selected.state !== "found") throw new Error(`CalculiX: ${selected.reason}`);
		checkCancelled();
		directory = await mkdtemp(join(dirname(path), ".aerotui-calculix-"));
		await writeFile(join(directory, "solve.inp"), buildSolveDeck(inp, model, settings), { flag: "wx", mode: 0o600 });
		const run = await runCommandTreeArgv({ args: [selected.path, "-i", "solve"], cwd: directory, timeout, signal, stdin: "ignore", maxOutputBytes: 1024 * 1024, killGraceMs: 150 });
		checkCancelled();
		if (run.cancelled) throw new Error("CalculiX solve cancelled");
		if (run.timedOut) throw new Error("CalculiX solve timed out");
		if (run.outputLimitExceeded) throw new Error("CalculiX solver log exceeded its size limit");
		if (run.spawnFailed) throw new Error("CalculiX could not start; check its installation and executable permissions");
		const log = `${run.stdout}\n${run.stderr}`;
		if (!run.success || /fatal error|\*ERROR|did not converge|divergence/i.test(log)) {
			const detail = /singular|GPart/i.test(log) ? " Check mesh connections and root constraints." : /divergence|did not converge/i.test(log) ? " Check constraints, loads and mesh quality." : "";
			throw new Error(`CalculiX solve failed (exit ${run.code ?? run.signal ?? "unknown"}).${detail}`);
		}
		let frd: string;
		try { frd = await readSolveFile(join(directory, "solve.frd"), 128 * 1024 * 1024, true); }
		catch { throw new Error("CalculiX produced no readable, regular result within the 128 MiB limit"); }
		const { model: frdMesh, results } = readCalculixResults(frd);
		checkCancelled();
		const frdPath = join(directory, "result.frd");
		await writeFile(frdPath, frd, { flag: "wx", mode: 0o600 });
		await writeFile(join(directory, "solve.log"), log, { flag: "wx", mode: 0o600 });
		for (const name of await readdir(directory)) {
			if (!["result.frd", "solve.inp", "solve.log"].includes(name)) await rm(join(directory, name), { recursive: true, force: true });
		}
		checkCancelled();
		let maxVonMises = 0, maxDisp = 0;
		for (const result of results.values()) { maxVonMises = Math.max(maxVonMises, result.vonMises); maxDisp = Math.max(maxDisp, result.dispMag); }
		return { success: true, frdPath, nodes: frdMesh.nodes.size, elements: frdMesh.quads.length, maxVonMises, maxDisp, results, model: frdMesh, material: settings.material };
	};
	const result = await execute().catch((error: unknown): SolveResult => ({ success: false, ...(signal?.aborted ? { cancelled: true } : {}), error: error instanceof Error ? error.message : "CalculiX solve failed" }));
	if (!result.success && directory) {
		try { await rm(directory, { recursive: true, force: true }); }
		catch { result.error += "; temporary solve files could not be removed"; }
	}
	return result;
}

// =============================================================================
// Aero-structural wizard
// =============================================================================

const G = 9.81; // m/s²

/** Inputs to size a wing structure for a flight load. */
export interface AeroStructuralInput {
	/** aircraft weight in Newtons (takes precedence over weightKg) */
	weightN?: number;
	/** aircraft weight in kg (→ weightN = kg·g) */
	weightKg?: number;
	/** limit load factor n (default 2.5) — the design manoeuvre/gust factor */
	loadFactor?: number;
	/** structural material (default Aluminium) */
	material?: FeaMaterial;
	/** required safety factor for a PASS (default 1.5) */
	targetSF?: number;
	/** spanwise lift shape (default "elliptical" — the correct root moment) */
	loadDistribution?: LoadDistribution;
}

/** Result of the aero-structural sizing: the solve plus the design verdict. */
export interface AeroStructuralResult extends SolveResult {
	/** total design lift applied, N (= n · W) */
	designLoad?: number;
	loadFactor?: number;
	targetSF?: number;
	/** true when the yield safety factor meets the target */
	pass?: boolean;
}

/**
 * Aero-structural sizing: convert a flight condition (weight × limit load factor)
 * into the wing's design lift, solve the structure, and report the margin. The
 * integrated lift n·W is exactly the load the root carries in the manoeuvre, so it
 * drives the bending stress regardless of the spanwise distribution — the standard
 * limit-load wing-sizing approach, and reliable without a VSPAERO run.
 */
/** Design lift load (N) for a flight condition: n · W. */
export function designLoadN(input: AeroStructuralInput): number {
	const weightN = input.weightN ?? (input.weightKg ?? 100) * G;
	return weightN * (input.loadFactor ?? 2.5);
}

export async function aeroStructuralSolve(
	inpPath: string,
	input: AeroStructuralInput = {},
): Promise<AeroStructuralResult> {
	const n = input.loadFactor ?? 2.5;
	const designLoad = designLoadN(input);
	const targetSF = input.targetSF ?? 1.5;
	const r = await solveCalculix(inpPath, {
		load: designLoad,
		material: input.material,
		loadDistribution: input.loadDistribution ?? "elliptical",
	});
	if (!r.success) return { ...r, designLoad, loadFactor: n, targetSF };
	const sf = safetyFactor(r);
	return {
		...r,
		designLoad,
		loadFactor: n,
		targetSF,
		pass: sf != null && sf >= targetSF,
	};
}
