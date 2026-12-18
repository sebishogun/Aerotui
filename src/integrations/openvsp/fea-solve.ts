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

/**
 * Where to clamp the cantilever root:
 *  - "auto"   — symmetric full-span wings clamp the centreline; tapered half-span
 *               wings clamp the thicker/wider root end automatically.
 *  - "center" — clamp around mid-span (full-span symmetric wing).
 *  - "min-y"  — clamp at y = minY (right half-span wing / cantilever starting at minY).
 *  - "max-y"  — clamp at y = maxY (left half-span wing / cantilever ending at maxY).
 */
export type RootLocation = "auto" | "center" | "min-y" | "max-y";

export type SpanTopology = "full-span" | "half-span-pos" | "half-span-neg";

export interface SolveOptions {
	/** total lift, Newtons (default 1000) */
	load?: number;
	/** how the lift is spread over the span (default "elliptical") */
	loadDistribution?: LoadDistribution;
	/** override the .inp material (SI); omit to keep OpenVSP's */
	material?: FeaMaterial;
	/** where to place the cantilever root constraint (default "auto") */
	rootLocation?: RootLocation;
	/** fraction of span (from each tip) loaded when distribution="tip" (default 0.1) */
	tipFraction?: number;
	/** fraction of span (around the root plane) clamped (default 0.03) */
	rootFraction?: number;
	/** number of spanwise load bands for distributed loads (default 24) */
	bands?: number;
}

/** One spanwise load group: a node set + the Z-force applied to EACH of its nodes. */
export interface LoadBand {
	nodeIds: number[];
	forcePerNode: number;
}

export interface RootSelection {
	topology: SpanTopology;
	rootLocation: Exclude<RootLocation, "auto">;
	rootY: number;
	semiSpan: number;
	rootNodeIds: number[];
	freeNodeIds: number[];
	detectionReason: string;
}

export interface LoadTransferSummary {
	spanTopology: SpanTopology;
	rootLocation: Exclude<RootLocation, "auto">;
	rootY: number;
	semiSpan: number;
	rootNodeCount: number;
	freeNodeCount: number;
	loadedFreeNodeCount: number;
	distribution: LoadDistribution;
	requestedLoadN: number;
	appliedFreeLoadN: number;
	clampedLoadN: number;
	/** Sum of |y_i - rootY| * F_z across loaded nodes (both semi-wings for full-span), N·m */
	totalBendingMomentNm: number;
	/** Per-semi-wing root bending moment (totalBendingMomentNm / 2 for full-span, else totalBendingMomentNm), N·m */
	rootBendingMomentNm: number;
	/** Analytical target root bending moment per semi-wing for the chosen distribution, N·m */
	theoreticalRootMomentNm: number;
	/** Relative difference |actual - theoretical| / |theoretical| */
	momentErrorFraction: number;
	unitSystem: "SI (m, N, Pa, kg)";
	materialSource: "library-override" | "mesh-inp";
	detectionReason: string;
}

export interface PlannedSolveDeck {
	deck: string;
	root: RootSelection;
	bands: LoadBand[];
	loadTransfer: LoadTransferSummary;
}

export interface DistributeLoadOptions {
	tipFraction?: number;
	bands?: number;
	/** Optional root placement so half-span wings integrate η = |y - rootY| / span. */
	rootLocation?: RootLocation;
	/** Optional constrained node ids excluded from *CLOAD application. */
	excludeNodeIds?: ReadonlySet<number>;
}

/** Exact antiderivative of sqrt(1 - s^2) on [-1, 1] for analytical elliptical lift integration. */
function ellipticalAntiderivative(s: number): number {
	const c = Math.max(-1, Math.min(1, s));
	return 0.5 * (c * Math.sqrt(Math.max(0, 1 - c * c)) + Math.asin(c));
}

function bandIntegral(s0: number, s1: number, distribution: "elliptical" | "uniform"): number {
	const a = Math.max(-1, Math.min(1, s0));
	const b = Math.max(-1, Math.min(1, s1));
	if (b <= a) return 0;
	if (distribution === "uniform") return b - a;
	return Math.max(0, ellipticalAntiderivative(b) - ellipticalAntiderivative(a));
}

/**
 * Geometry-aware cantilever root selection for full-span and half-span student models.
 * Never silently substitutes an arbitrary single node when the root band is empty.
 */
export function selectRootConstraints(
	model: InpModel,
	opts: { rootLocation?: RootLocation; rootFraction?: number } = {},
): RootSelection {
	if (model.nodes.size === 0) {
		throw new Error("Mesh has no nodes; cannot establish cantilever root constraints");
	}
	const { minY, maxY } = model.bounds;
	const span = maxY - minY;
	if (!Number.isFinite(span) || span <= 1e-12) {
		throw new Error(
			"Mesh has zero span along Y; cannot establish cantilever root constraints or spanwise load transfer",
		);
	}
	const midY = 0.5 * (minY + maxY);
	const requested = opts.rootLocation ?? "auto";
	if (!["auto", "center", "min-y", "max-y"].includes(requested)) {
		throw new Error(`Invalid root location: ${String(requested)}`);
	}

	let resolvedLocation: Exclude<RootLocation, "auto">;
	let topology: SpanTopology;
	let rootY: number;
	let semiSpan: number;
	let detectionReason: string;

	if (requested === "center") {
		resolvedLocation = "center";
		topology = "full-span";
		rootY = midY;
		semiSpan = span / 2;
		detectionReason = "Explicit center-span root constraint";
	} else if (requested === "min-y") {
		resolvedLocation = "min-y";
		topology = "half-span-pos";
		rootY = minY;
		semiSpan = span;
		detectionReason = "Explicit min-y root constraint (half-span)";
	} else if (requested === "max-y") {
		resolvedLocation = "max-y";
		topology = "half-span-neg";
		rootY = maxY;
		semiSpan = span;
		detectionReason = "Explicit max-y root constraint (half-span)";
	} else {
		// Single-pass cross-section bounds at min-y, mid-span, and max-y zones.
		const zone = span * 0.1;
		let minX0 = Infinity;
		let maxX0 = -Infinity;
		let minZ0 = Infinity;
		let maxZ0 = -Infinity;
		let minXm = Infinity;
		let maxXm = -Infinity;
		let minZm = Infinity;
		let maxZm = -Infinity;
		let minX1 = Infinity;
		let maxX1 = -Infinity;
		let minZ1 = Infinity;
		let maxZ1 = -Infinity;
		for (const [, [x, y, z]] of model.nodes) {
			if (y <= minY + zone) {
				if (x < minX0) minX0 = x;
				if (x > maxX0) maxX0 = x;
				if (z < minZ0) minZ0 = z;
				if (z > maxZ0) maxZ0 = z;
			}
			if (Math.abs(y - midY) <= zone) {
				if (x < minXm) minXm = x;
				if (x > maxXm) maxXm = x;
				if (z < minZm) minZm = z;
				if (z > maxZm) maxZm = z;
			}
			if (y >= maxY - zone) {
				if (x < minX1) minX1 = x;
				if (x > maxX1) maxX1 = x;
				if (z < minZ1) minZ1 = z;
				if (z > maxZ1) maxZ1 = z;
			}
		}
		const c0 = Number.isFinite(minX0) ? maxX0 - minX0 : 0;
		const cm = Number.isFinite(minXm) ? maxXm - minXm : 0;
		const c1 = Number.isFinite(minX1) ? maxX1 - minX1 : 0;
		const t0 = Number.isFinite(minZ0) ? maxZ0 - minZ0 : 0;
		const tm = Number.isFinite(minZm) ? maxZm - minZm : 0;
		const t1 = Number.isFinite(minZ1) ? maxZ1 - minZ1 : 0;

		const symmetricAboutZero =
			minY < -0.05 * span && maxY > 0.05 * span && Math.abs(minY + maxY) <= 0.1 * span;
		const tapersMinToMax =
			(c0 > 1e-9 && c0 > c1 * 1.05 && (cm === 0 || c0 >= cm * 0.99)) ||
			(t0 > 1e-9 && t0 > t1 * 1.05 && (tm === 0 || t0 >= tm * 0.99));
		const tapersMaxToMin =
			(c1 > 1e-9 && c1 > c0 * 1.05 && (cm === 0 || c1 >= cm * 0.99)) ||
			(t1 > 1e-9 && t1 > t0 * 1.05 && (tm === 0 || t1 >= tm * 0.99));

		if (symmetricAboutZero) {
			resolvedLocation = "center";
			topology = "full-span";
			rootY = midY;
			semiSpan = span / 2;
			detectionReason = "Symmetric full-span geometry straddling y = 0";
		} else if (tapersMinToMax) {
			resolvedLocation = "min-y";
			topology = "half-span-pos";
			rootY = minY;
			semiSpan = span;
			detectionReason = "Geometry-detected half-span wing tapering from min-y root to max-y tip";
		} else if (tapersMaxToMin) {
			resolvedLocation = "max-y";
			topology = "half-span-neg";
			rootY = maxY;
			semiSpan = span;
			detectionReason = "Geometry-detected half-span wing tapering from max-y root to min-y tip";
		} else {
			resolvedLocation = "center";
			topology = "full-span";
			rootY = midY;
			semiSpan = span / 2;
			detectionReason = "Center-span root constraint (symmetric/untapered span bounds)";
		}
	}

	const rootFraction = opts.rootFraction ?? 0.03;
	const rootTol = span * rootFraction;
	const rootNodeIds: number[] = [];
	const freeNodeIds: number[] = [];
	for (const [id, [, y]] of model.nodes) {
		if (Math.abs(y - rootY) <= rootTol) rootNodeIds.push(id);
		else freeNodeIds.push(id);
	}
	if (rootNodeIds.length === 0) {
		throw new Error(
			`No mesh nodes found within the ${resolvedLocation} root constraint band (y = ${rootY.toFixed(4)} ± ${rootTol.toFixed(4)} m); refusing to substitute an arbitrary fixed node. Adjust rootFraction or rootLocation.`,
		);
	}
	if (freeNodeIds.length === 0) {
		throw new Error(
			`All ${rootNodeIds.length} mesh nodes fall within the AT_ROOT constraint band (y = ${rootY.toFixed(4)} ± ${rootTol.toFixed(4)} m); no free degrees of freedom remain to carry load.`,
		);
	}
	return {
		topology,
		rootLocation: resolvedLocation,
		rootY,
		semiSpan,
		rootNodeIds,
		freeNodeIds,
		detectionReason,
	};
}

/**
 * Distribute a total spanwise lift over the mesh as CalculiX node-force groups that
 * sum to `total`. Each occupied span band receives the exact analytical integral
 * ∫ w(η) dη over its geometric span interval — independent of local mesh/rib node
 * clustering — divided evenly across the free nodes inside that band. "tip" loads
 * only the wingtip free nodes (conservative worst case).
 */
export function distributeSpanLoad(
	model: InpModel,
	total: number,
	distribution: LoadDistribution = "elliptical",
	opts: DistributeLoadOptions = {},
): LoadBand[] {
	const { minY, maxY } = model.bounds;
	const span = maxY - minY;
	if (model.nodes.size === 0 || total === 0 || !Number.isFinite(span) || span <= 1e-12) return [];

	const exclude = opts.excludeNodeIds;
	let rootY = (minY + maxY) / 2;
	let semiSpan = span / 2;
	let topology: SpanTopology = "full-span";
	if (opts.rootLocation === "min-y") {
		rootY = minY;
		semiSpan = span;
		topology = "half-span-pos";
	} else if (opts.rootLocation === "max-y") {
		rootY = maxY;
		semiSpan = span;
		topology = "half-span-neg";
	} else if (opts.rootLocation === "auto") {
		const detected = selectRootConstraints(model, { rootLocation: "auto" });
		rootY = detected.rootY;
		semiSpan = detected.semiSpan;
		topology = detected.topology;
	}

	if (distribution === "tip") {
		const tipFrac = opts.tipFraction ?? 0.1;
		const tipThreshold = topology === "full-span" ? semiSpan - span * tipFrac : semiSpan * (1 - tipFrac);
		const tip: number[] = [];
		for (const [id, [, y]] of model.nodes) {
			if (exclude?.has(id)) continue;
			if (Math.abs(y - rootY) >= tipThreshold - 1e-12) tip.push(id);
		}
		return tip.length ? [{ nodeIds: tip, forcePerNode: total / tip.length }] : [];
	}

	const N = Math.max(1, opts.bands ?? 24);
	const bandNodes: number[][] = Array.from({ length: N }, () => []);
	for (const [id, [, y]] of model.nodes) {
		if (exclude?.has(id)) continue;
		const b = Math.min(N - 1, Math.max(0, Math.floor(((y - minY) / span) * N)));
		bandNodes[b].push(id);
	}

	// Geometric analytical integral per occupied band: independent of node count in each band.
	const bandWeight = new Float64Array(N);
	let wsum = 0;
	for (let b = 0; b < N; b++) {
		if (bandNodes[b].length === 0) continue;
		const y0 = minY + (b / N) * span;
		const y1 = minY + ((b + 1) / N) * span;
		const weight = bandIntegral((y0 - rootY) / semiSpan, (y1 - rootY) / semiSpan, distribution);
		bandWeight[b] = weight;
		wsum += weight;
	}
	if (wsum <= 0) return [];
	const out: LoadBand[] = [];
	for (let b = 0; b < N; b++) {
		if (bandNodes[b].length === 0 || bandWeight[b] <= 0) continue;
		const bandLoad = total * (bandWeight[b] / wsum);
		out.push({ nodeIds: bandNodes[b], forcePerNode: bandLoad / bandNodes[b].length });
	}
	return out;
}

/**
 * Validate that a planned nodal load transfer actually exercises free degrees of freedom,
 * preserves total applied force, and compute exact vs theoretical root bending moments.
 */
export function validateLoadTransfer(
	model: InpModel,
	root: RootSelection,
	bands: readonly LoadBand[],
	requestedLoadN: number,
	distribution: LoadDistribution,
	materialSource: "library-override" | "mesh-inp" = "library-override",
): LoadTransferSummary {
	const rootSet = new Set(root.rootNodeIds);
	const loadedFree = new Set<number>();
	let appliedFreeLoadN = 0;
	let clampedLoadN = 0;
	let totalBendingMomentNm = 0;

	for (const band of bands) {
		for (const id of band.nodeIds) {
			const node = model.nodes.get(id);
			if (!node) throw new Error(`Load band references unknown node ${id}`);
			if (rootSet.has(id)) {
				clampedLoadN += band.forcePerNode;
			} else {
				appliedFreeLoadN += band.forcePerNode;
				loadedFree.add(id);
				totalBendingMomentNm += Math.abs(node[1] - root.rootY) * band.forcePerNode;
			}
		}
	}

	const absReq = Math.abs(requestedLoadN);
	if (absReq > 0) {
		if (loadedFree.size === 0 || Math.abs(appliedFreeLoadN) <= 1e-9 * absReq) {
			throw new Error(
				`Structural load transfer invalid: requested ${requestedLoadN} N leaves zero load on free degrees of freedom (${clampedLoadN.toFixed(3)} N landed on constrained AT_ROOT nodes). Refine the mesh or adjust root constraints.`,
			);
		}
		if (Math.abs(clampedLoadN) > 1e-6 * absReq) {
			throw new Error(
				`Structural load transfer invalid: ${clampedLoadN.toFixed(3)} N of ${requestedLoadN} N landed on constrained AT_ROOT nodes instead of free degrees of freedom.`,
			);
		}
		if (Math.abs(appliedFreeLoadN - requestedLoadN) > 1e-4 * absReq) {
			throw new Error(
				`Structural load transfer imbalance: applied free load ${appliedFreeLoadN.toFixed(3)} N differs from requested ${requestedLoadN} N.`,
			);
		}
	}

	const semiLoad = root.topology === "full-span" ? requestedLoadN / 2 : requestedLoadN;
	const momentFactor =
		distribution === "elliptical" ? 4 / (3 * Math.PI) : distribution === "uniform" ? 0.5 : 1;
	const theoreticalRootMomentNm = semiLoad * root.semiSpan * momentFactor;
	const rootBendingMomentNm =
		root.topology === "full-span" ? totalBendingMomentNm / 2 : totalBendingMomentNm;
	const momentErrorFraction =
		Math.abs(theoreticalRootMomentNm) > 1e-12
			? Math.abs(rootBendingMomentNm - theoreticalRootMomentNm) / Math.abs(theoreticalRootMomentNm)
			: 0;

	return {
		spanTopology: root.topology,
		rootLocation: root.rootLocation,
		rootY: root.rootY,
		semiSpan: root.semiSpan,
		rootNodeCount: root.rootNodeIds.length,
		freeNodeCount: root.freeNodeIds.length,
		loadedFreeNodeCount: loadedFree.size,
		distribution,
		requestedLoadN,
		appliedFreeLoadN,
		clampedLoadN,
		totalBendingMomentNm,
		rootBendingMomentNm,
		theoreticalRootMomentNm,
		momentErrorFraction,
		unitSystem: "SI (m, N, Pa, kg)",
		materialSource,
		detectionReason: root.detectionReason,
	};
}

function chunkIds(ids: number[]): string {
	const out: string[] = [];
	for (let i = 0; i < ids.length; i += 8) out.push(ids.slice(i, i + 8).join(","));
	return out.join("\n");
}

/**
 * Plan and validate the cantilever static step (geometry-aware root constraint +
 * free-node analytical spanwise lift transfer) and build the CalculiX deck.
 */
export function planSolveDeck(
	inp: string,
	model: InpModel,
	opts: SolveOptions = {},
): PlannedSolveDeck {
	const base = opts.material ? applyMaterial(inp, opts.material) : inp;
	const root = selectRootConstraints(model, {
		rootLocation: opts.rootLocation,
		rootFraction: opts.rootFraction,
	});
	const requestedLoad = opts.load ?? 1000;
	const distribution = opts.loadDistribution ?? "elliptical";
	const excludeNodeIds = new Set(root.rootNodeIds);
	const bands = distributeSpanLoad(model, requestedLoad, distribution, {
		tipFraction: opts.tipFraction,
		bands: opts.bands,
		rootLocation: root.rootLocation,
		excludeNodeIds,
	});
	const loadTransfer = validateLoadTransfer(
		model,
		root,
		bands,
		requestedLoad,
		distribution,
		opts.material ? "library-override" : "mesh-inp",
	);

	const nsets = [`*NSET,NSET=AT_ROOT\n${chunkIds(root.rootNodeIds)}`];
	const cloads: string[] = [];
	bands.forEach((band, i) => {
		nsets.push(`*NSET,NSET=LIFT${i}\n${chunkIds(band.nodeIds)}`);
		cloads.push(`LIFT${i},3,${band.forcePerNode.toFixed(6)}`);
	});
	const deck = `${base.trimEnd()}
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
	return { deck, root, bands, loadTransfer };
}

/**
 * Append a validated static step to the OpenVSP `.inp`: clamp the detected/selected
 * root plane and transfer the spanwise lift onto free nodes, requesting nodal U + S
 * output. Returns the full CalculiX deck.
 */
export function buildSolveDeck(
	inp: string,
	model: InpModel,
	opts: SolveOptions = {},
): string {
	return planSolveDeck(inp, model, opts).deck;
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
	/** validated boundary constraints, free-node load transfer, and bending moments */
	loadTransfer?: LoadTransferSummary;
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
		if (settings.rootLocation !== undefined && !["auto", "center", "min-y", "max-y"].includes(settings.rootLocation)) throw new Error("Invalid root location: expected auto, center, min-y, or max-y");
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
		const plan = planSolveDeck(inp, model, settings);
		const selected = await findScientificExecutable("calculix", signal);
		if (selected.state !== "found") throw new Error(`CalculiX: ${selected.reason}`);
		checkCancelled();
		directory = await mkdtemp(join(dirname(path), ".aerotui-calculix-"));
		await writeFile(join(directory, "solve.inp"), plan.deck, { flag: "wx", mode: 0o600 });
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
		let maxVonMises = 0, maxDisp = 0;
		for (const result of results.values()) { maxVonMises = Math.max(maxVonMises, result.vonMises); maxDisp = Math.max(maxDisp, result.dispMag); }
		if (Math.abs(plan.loadTransfer.requestedLoadN) > 0 && (maxDisp <= 0 || maxVonMises <= 0)) {
			throw new Error(
				`CalculiX returned zero structural response (maxDisp=${maxDisp}, maxVonMises=${maxVonMises}) under nonzero free load (${plan.loadTransfer.appliedFreeLoadN.toFixed(2)} N on ${plan.loadTransfer.loadedFreeNodeCount} free nodes); verify mesh connectivity, shell thickness, material modulus, and boundary constraints.`,
			);
		}
		const frdPath = join(directory, "result.frd");
		await writeFile(frdPath, frd, { flag: "wx", mode: 0o600 });
		await writeFile(join(directory, "solve.log"), log, { flag: "wx", mode: 0o600 });
		for (const name of await readdir(directory)) {
			if (!["result.frd", "solve.inp", "solve.log"].includes(name)) await rm(join(directory, name), { recursive: true, force: true });
		}
		checkCancelled();
		return {
			success: true,
			frdPath,
			nodes: frdMesh.nodes.size,
			elements: frdMesh.quads.length,
			maxVonMises,
			maxDisp,
			results,
			model: frdMesh,
			material: settings.material,
			loadTransfer: plan.loadTransfer,
		};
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
	/** cantilever root placement (default "auto") */
	rootLocation?: RootLocation;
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
		rootLocation: input.rootLocation,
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
