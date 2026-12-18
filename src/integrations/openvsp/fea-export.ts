/**
 * FEA export — turn a solved result into shareable artefacts (CSV of the per-node
 * field data, a JSON summary). Pure so it's unit-testable; the caller writes the
 * files + the PNG render.
 */

import type { InpModel, NodeResult, SolveResult } from "./fea-solve";
import { safetyFactor } from "./fea-solve";

/** Round to 6 significant figures for a compact, stable CSV. */
function sig(v: number): string {
	return Number.isFinite(v) ? v.toPrecision(6) : "0";
}

/**
 * Per-node solved results as CSV: node id, position (m), displacement (mm) and its
 * magnitude, and von Mises stress (MPa) — the data behind the coloured render, for
 * a spreadsheet or a plot.
 */
export function feaResultsCsv(model: InpModel, results: Map<number, NodeResult>): string {
	const rows = ["node,x_m,y_m,z_m,ux_mm,uy_mm,uz_mm,disp_mm,vonMises_MPa"];
	for (const [id, n] of model.nodes) {
		const r = results.get(id);
		const d = r?.disp ?? [0, 0, 0];
		rows.push(
			[
				id,
				sig(n[0]),
				sig(n[1]),
				sig(n[2]),
				sig(d[0] * 1000),
				sig(d[1] * 1000),
				sig(d[2] * 1000),
				sig((r?.dispMag ?? 0) * 1000),
				sig((r?.vonMises ?? 0) / 1e6),
			].join(","),
		);
	}
	return `${rows.join("\n")}\n`;
}

/** Extra run context (design load) to record alongside the solve summary. */
export interface FeaRunContext {
	material: string;
	weightKg?: number;
	loadFactor?: number;
	loadDistribution?: string;
	designLoadN?: number;
	parts?: { type: string; relLocation?: number | null; isSkin?: boolean }[];
}

/**
 * A compact JSON-able summary of a solved run: mesh size, peak stress + deflection,
 * safety factor + verdict, and the design context that produced it.
 */
export function feaSummary(r: SolveResult, ctx: FeaRunContext): Record<string, unknown> {
	const sf = safetyFactor(r);
	return {
		material: ctx.material,
		weight_kg: ctx.weightKg,
		load_factor: ctx.loadFactor,
		load_distribution: ctx.loadDistribution,
		design_load_N: ctx.designLoadN,
		nodes: r.nodes,
		elements: r.elements,
		max_vonMises_MPa: r.maxVonMises != null ? r.maxVonMises / 1e6 : null,
		max_deflection_mm: r.maxDisp != null ? r.maxDisp * 1000 : null,
		safety_factor: sf,
		yield_MPa: r.material ? r.material.yield / 1e6 : null,
		load_transfer: r.loadTransfer ?? null,
		parts: ctx.parts?.map((p) => ({
			type: p.type,
			location: p.relLocation ?? null,
			skin: !!p.isSkin,
		})),
	};
}
