/**
 * Mission-Constrained Airfoil Screener
 *
 * Prunes the 1,500+ UIUC airfoil catalogue by geometry constraints BEFORE
 * evaluating aerodynamics, computes bounded polars in a single pass with exact
 * pre-stall target-CL interpolation, enforces structural/trim constraints
 * (thickness, camber, CL_max, |CM|), and ranks survivors by mission objective
 * (max L/D, min drag, max CL_max, max endurance CL^(3/2)/CD, or balanced).
 */

import { generatePolar } from "./router";
import type { AeroResult, Airfoil, EngineType } from "../core/types";
import {
	ensureDatabaseInitialized,
	getAirfoilDatabaseAsync,
	searchAirfoilsAsync,
	toAirfoil,
	type AirfoilEntry,
} from "../data/airfoil-database";

export type ScreeningObjective = "max-ld" | "min-cd" | "max-clmax" | "min-power" | "balanced";

export const SCREENING_OBJECTIVES: readonly ScreeningObjective[] = Object.freeze([
	"max-ld",
	"min-cd",
	"max-clmax",
	"min-power",
	"balanced",
]);

const ALLOWED_ENGINES = new Set<EngineType>(["auto", "neuralfoil", "xfoil", "analytical"]);
const MAX_CANDIDATES_CAP = 200;
const MAX_TOP_CAP = 50;
const MAX_SWEEP_POINTS = 121;

export interface AirfoilScreeningRequest {
	readonly Re: number;
	readonly Mach?: number;
	readonly Ncrit?: number;
	readonly engine?: "auto" | "neuralfoil" | "xfoil" | "analytical";
	readonly objective?: ScreeningObjective;
	readonly targetCl?: number;
	readonly minThicknessPct?: number;
	readonly maxThicknessPct?: number;
	readonly minCamberPct?: number;
	readonly maxCamberPct?: number;
	readonly minClMax?: number;
	readonly maxAbsCm?: number;
	readonly category?: string;
	readonly query?: string;
	readonly alphaStart?: number;
	readonly alphaEnd?: number;
	readonly alphaStep?: number;
	readonly maxCandidates?: number;
	readonly top?: number;
	readonly signal?: AbortSignal;
	/** Optional explicit candidate list (bypasses SQLite database lookup). */
	readonly candidates?: readonly Airfoil[];
}

export interface ScreenedDesignPoint {
	readonly targetCl: number;
	readonly alpha: number;
	readonly CD: number;
	readonly CM: number;
	readonly LD: number;
	readonly enduranceFactor: number;
}

export interface ScreenedAirfoilResult {
	readonly rank: number;
	readonly id: string;
	readonly name: string;
	readonly category?: string;
	readonly source: string;
	readonly score: number;
	readonly maxThicknessPct: number | null;
	readonly maxCamberPct: number | null;
	readonly CL_max: number;
	readonly alpha_CLmax: number;
	readonly LD_max: number;
	readonly alpha_LDmax: number;
	readonly CD_min: number;
	readonly enduranceMax: number;
	readonly alpha_endurance: number;
	readonly CM_eval: number;
	readonly designPoint: ScreenedDesignPoint | null;
}

export interface AirfoilScreeningStats {
	readonly totalInPool: number;
	readonly geometryPruned: number;
	readonly evaluated: number;
	readonly targetClUnreachable: number;
	readonly belowMinClMax: number;
	readonly exceedsMaxAbsCm: number;
	readonly evaluationFailed: number;
	readonly passedAllConstraints: number;
}

export interface AirfoilScreeningReport {
	readonly objective: ScreeningObjective;
	readonly conditions: {
		readonly Re: number;
		readonly Mach: number;
		readonly Ncrit: number;
		readonly engine: string;
		readonly alphaStart: number;
		readonly alphaEnd: number;
		readonly alphaStep: number;
		readonly targetCl: number | null;
	};
	readonly constraints: {
		readonly minThicknessPct: number | null;
		readonly maxThicknessPct: number | null;
		readonly minCamberPct: number | null;
		readonly maxCamberPct: number | null;
		readonly minClMax: number | null;
		readonly maxAbsCm: number | null;
		readonly category: string | null;
		readonly query: string | null;
	};
	readonly stats: AirfoilScreeningStats;
	readonly results: readonly ScreenedAirfoilResult[];
	readonly elapsedMs: number;
}

function round(val: number, digits: number): number {
	return Number.isFinite(val) ? Number(val.toFixed(digits)) : 0;
}

function isScreeningObjective(value: string): value is ScreeningObjective {
	return (SCREENING_OBJECTIVES as readonly string[]).includes(value);
}

/**
 * Single-pass extraction of polar metrics and pre-stall target-CL interpolation.
 * Allocates zero intermediate arrays.
 */
function scanPolarMetrics(
	points: readonly AeroResult[],
	targetCl: number | null,
): {
	validCount: number;
	CL_max: number;
	alpha_CLmax: number;
	LD_max: number;
	alpha_LDmax: number;
	CD_min: number;
	enduranceMax: number;
	alpha_endurance: number;
	CM_zeroLift: number;
	designPoint: ScreenedDesignPoint | null;
} {
	let validCount = 0;
	let CL_max = Number.NEGATIVE_INFINITY;
	let alpha_CLmax = 0;
	let LD_max = Number.NEGATIVE_INFINITY;
	let alpha_LDmax = 0;
	let CD_min = Number.POSITIVE_INFINITY;
	let enduranceMax = Number.NEGATIVE_INFINITY;
	let alpha_endurance = 0;
	let bestZeroClDist = Number.POSITIVE_INFINITY;
	let CM_zeroLift = 0;

	let prevValid: AeroResult | null = null;
	let designPoint: ScreenedDesignPoint | null = null;

	for (let i = 0; i < points.length; i++) {
		const p = points[i];
		if (!Number.isFinite(p.alpha) || !Number.isFinite(p.CL) || !Number.isFinite(p.CD)) {
			continue;
		}
		validCount++;
		const cm = Number.isFinite(p.CM) ? p.CM : 0;

		if (p.CL > CL_max) {
			CL_max = p.CL;
			alpha_CLmax = p.alpha;
		}
		if (p.CD > 1e-9) {
			if (p.CD < CD_min) CD_min = p.CD;
			const ld = p.CL / p.CD;
			if (ld > LD_max) {
				LD_max = ld;
				alpha_LDmax = p.alpha;
			}
			if (p.CL > 0) {
				const endur = (p.CL * Math.sqrt(p.CL)) / p.CD;
				if (endur > enduranceMax) {
					enduranceMax = endur;
					alpha_endurance = p.alpha;
				}
			}
		}

		const absCl = Math.abs(p.CL);
		if (absCl < bestZeroClDist) {
			bestZeroClDist = absCl;
			CM_zeroLift = cm;
		}

		// Interpolate exact pre-stall operating point at targetCl (first rising bracket).
		if (targetCl !== null && designPoint === null) {
			if (Math.abs(p.CL - targetCl) <= 1e-6 && p.CD > 1e-9) {
				const ld = targetCl / p.CD;
				const endur = targetCl > 0 ? (targetCl * Math.sqrt(targetCl)) / p.CD : 0;
				designPoint = {
					targetCl,
					alpha: p.alpha,
					CD: p.CD,
					CM: cm,
					LD: ld,
					enduranceFactor: endur,
				};
			} else if (prevValid !== null && prevValid.CL <= targetCl && p.CL >= targetCl && p.CL > prevValid.CL) {
				const t = (targetCl - prevValid.CL) / (p.CL - prevValid.CL);
				const alpha = prevValid.alpha + t * (p.alpha - prevValid.alpha);
				const cd = prevValid.CD + t * (p.CD - prevValid.CD);
				const prevCm = Number.isFinite(prevValid.CM) ? prevValid.CM : 0;
				const cmInterp = prevCm + t * (cm - prevCm);
				if (cd > 1e-9) {
					const ld = targetCl / cd;
					const endur = targetCl > 0 ? (targetCl * Math.sqrt(targetCl)) / cd : 0;
					designPoint = {
						targetCl,
						alpha,
						CD: cd,
						CM: cmInterp,
						LD: ld,
						enduranceFactor: endur,
					};
				}
			}
		}

		prevValid = p;
	}

	return {
		validCount,
		CL_max: Number.isFinite(CL_max) ? CL_max : 0,
		alpha_CLmax,
		LD_max: Number.isFinite(LD_max) ? LD_max : 0,
		alpha_LDmax,
		CD_min: Number.isFinite(CD_min) ? CD_min : 0,
		enduranceMax: Number.isFinite(enduranceMax) ? enduranceMax : 0,
		alpha_endurance,
		CM_zeroLift,
		designPoint,
	};
}

function scoreCandidate(
	objective: ScreeningObjective,
	metrics: ReturnType<typeof scanPolarMetrics>,
	targetCl: number | null,
): number {
	const dp = metrics.designPoint;
	switch (objective) {
		case "max-ld":
			return dp ? dp.LD : metrics.LD_max;
		case "min-cd": {
			const cd = dp ? dp.CD : metrics.CD_min;
			return cd > 1e-9 ? 1 / cd : 0;
		}
		case "max-clmax":
			return metrics.CL_max;
		case "min-power":
			return dp ? dp.enduranceFactor : metrics.enduranceMax;
		case "balanced": {
			const effLd = dp ? dp.LD : metrics.LD_max;
			const effCm = Math.abs(dp ? dp.CM : metrics.CM_zeroLift);
			const stallMargin = targetCl !== null ? Math.max(0, metrics.CL_max - targetCl) : metrics.CL_max;
			const cmPenalty = 1 / (1 + 4 * effCm);
			// Weighted blend: cruise L/D + endurance + stall margin, penalized by strong nose-down CM.
			return (effLd * 0.5 + metrics.enduranceMax * 0.25 + stallMargin * 25) * cmPenalty;
		}
	}
}

function passesGeometryFilter(
	maxThickness: number | undefined,
	maxCamber: number | undefined,
	req: {
		minThicknessFrac: number | null;
		maxThicknessFrac: number | null;
		minCamberFrac: number | null;
		maxCamberFrac: number | null;
	},
): boolean {
	if (req.minThicknessFrac !== null) {
		if (maxThickness === undefined || !Number.isFinite(maxThickness) || maxThickness < req.minThicknessFrac) {
			return false;
		}
	}
	if (req.maxThicknessFrac !== null) {
		if (maxThickness === undefined || !Number.isFinite(maxThickness) || maxThickness > req.maxThicknessFrac) {
			return false;
		}
	}
	if (req.minCamberFrac !== null) {
		if (maxCamber === undefined || !Number.isFinite(maxCamber) || maxCamber < req.minCamberFrac) {
			return false;
		}
	}
	if (req.maxCamberFrac !== null) {
		if (maxCamber === undefined || !Number.isFinite(maxCamber) || maxCamber > req.maxCamberFrac) {
			return false;
		}
	}
	return true;
}

/**
 * Screen candidate airfoils against mission conditions and geometric/aerodynamic
 * constraints, returning ranked results and full filtering statistics.
 */
export async function screenAirfoils(request: AirfoilScreeningRequest): Promise<AirfoilScreeningReport> {
	const startedAt = performance.now();
	request.signal?.throwIfAborted();

	if (!Number.isFinite(request.Re) || request.Re < 1e3 || request.Re > 1e9) {
		throw new Error("Re must be a finite number between 1e3 and 1e9");
	}
	const Mach = request.Mach ?? 0;
	if (!Number.isFinite(Mach) || Mach < 0 || Mach > 0.95) {
		throw new Error("Mach must be a finite number in [0, 0.95]");
	}
	const Ncrit = request.Ncrit ?? 9;
	if (!Number.isFinite(Ncrit) || Ncrit <= 0 || Ncrit > 20) {
		throw new Error("Ncrit must be a finite number in (0, 20]");
	}
	const objective: ScreeningObjective = request.objective ?? "max-ld";
	if (!isScreeningObjective(objective)) {
		throw new Error(`Invalid screening objective: ${String(objective)}`);
	}
	const engine: EngineType =
		request.engine && ALLOWED_ENGINES.has(request.engine) ? request.engine : "auto";
	const alphaStart = request.alphaStart ?? -2;
	const alphaEnd = request.alphaEnd ?? 14;
	const alphaStep = request.alphaStep ?? 1;
	if (!Number.isFinite(alphaStart) || !Number.isFinite(alphaEnd) || !Number.isFinite(alphaStep)) {
		throw new Error("alphaStart, alphaEnd, and alphaStep must be finite numbers");
	}
	if (alphaStart < -30 || alphaEnd > 30 || alphaStep <= 0 || alphaEnd < alphaStart) {
		throw new Error("Invalid alpha sweep range (must satisfy -30 <= start <= end <= 30 and step > 0)");
	}
	const sweepPoints = Math.floor((alphaEnd - alphaStart) / alphaStep + 1e-9) + 1;
	if (sweepPoints > MAX_SWEEP_POINTS) {
		throw new Error(`Alpha sweep requests ${sweepPoints} points; maximum allowed is ${MAX_SWEEP_POINTS}`);
	}

	const targetCl =
		request.targetCl !== undefined && Number.isFinite(request.targetCl) ? request.targetCl : null;
	const minThicknessPct =
		request.minThicknessPct !== undefined && Number.isFinite(request.minThicknessPct)
			? request.minThicknessPct
			: null;
	const maxThicknessPct =
		request.maxThicknessPct !== undefined && Number.isFinite(request.maxThicknessPct)
			? request.maxThicknessPct
			: null;
	const minCamberPct =
		request.minCamberPct !== undefined && Number.isFinite(request.minCamberPct)
			? request.minCamberPct
			: null;
	const maxCamberPct =
		request.maxCamberPct !== undefined && Number.isFinite(request.maxCamberPct)
			? request.maxCamberPct
			: null;
	const minClMax =
		request.minClMax !== undefined && Number.isFinite(request.minClMax) ? request.minClMax : null;
	const maxAbsCm =
		request.maxAbsCm !== undefined && Number.isFinite(request.maxAbsCm) ? request.maxAbsCm : null;
	const category = request.category?.trim().toLowerCase() || null;
	const query = request.query?.trim() || null;

	const maxCandidates = Math.max(
		1,
		Math.min(Math.floor(request.maxCandidates ?? 40), MAX_CANDIDATES_CAP),
	);
	const top = Math.max(1, Math.min(Math.floor(request.top ?? 10), MAX_TOP_CAP));

	const geomFilter = {
		minThicknessFrac: minThicknessPct !== null ? minThicknessPct / 100 : null,
		maxThicknessFrac: maxThicknessPct !== null ? maxThicknessPct / 100 : null,
		minCamberFrac: minCamberPct !== null ? minCamberPct / 100 : null,
		maxCamberFrac: maxCamberPct !== null ? maxCamberPct / 100 : null,
	};

	// Stage 1: Build candidate pool and prune purely on geometry metadata BEFORE any aero solve.
	let totalInPool = 0;
	let geometryPruned = 0;
	const toEvaluate: Array<{ airfoil?: Airfoil; entry?: AirfoilEntry; category?: string }> = [];

	if (request.candidates) {
		totalInPool = request.candidates.length;
		for (const af of request.candidates) {
			if (!passesGeometryFilter(af.metadata?.maxThickness, af.metadata?.maxCamber, geomFilter)) {
				geometryPruned++;
				continue;
			}
			if (toEvaluate.length < maxCandidates) {
				toEvaluate.push({ airfoil: af });
			}
		}
	} else {
		await ensureDatabaseInitialized();
		request.signal?.throwIfAborted();
		const entries = query
			? await searchAirfoilsAsync(query, { limit: 500 })
			: await getAirfoilDatabaseAsync();
		totalInPool = entries.length;
		const eligible: AirfoilEntry[] = [];
		for (const entry of entries) {
			if (category && entry.category.toLowerCase() !== category) {
				geometryPruned++;
				continue;
			}
			if (
				!passesGeometryFilter(
					entry.metadata?.maxThickness,
					entry.metadata?.maxCamber,
					geomFilter,
				)
			) {
				geometryPruned++;
				continue;
			}
			eligible.push(entry);
		}

		if (eligible.length <= maxCandidates || query !== null) {
			// Preserve search relevance order when a query is active, or evaluate all eligible.
			const limit = Math.min(eligible.length, maxCandidates);
			for (let i = 0; i < limit; i++) {
				const entry = eligible[i];
				toEvaluate.push({ entry, category: entry.category });
			}
		} else {
			// Deterministic uniform stride across the full catalogue so small maxCandidates
			// budgets sample across families (Eppler, FX, MH, NACA, SD, SG, ...) instead of only A*.
			for (let i = 0; i < maxCandidates; i++) {
				const idx = Math.floor((i * eligible.length) / maxCandidates);
				const entry = eligible[idx];
				toEvaluate.push({ entry, category: entry.category });
			}
		}
	}

	// Stage 2: Evaluate surviving candidates sequentially (abort-aware, zero wasted allocations).
	let evaluated = 0;
	let targetClUnreachable = 0;
	let belowMinClMax = 0;
	let exceedsMaxAbsCm = 0;
	let evaluationFailed = 0;
	const survivors: Array<Omit<ScreenedAirfoilResult, "rank">> = [];

	for (const item of toEvaluate) {
		request.signal?.throwIfAborted();
		let airfoil: Airfoil;
		try {
			airfoil = item.airfoil ?? toAirfoil(item.entry!);
		} catch {
			evaluationFailed++;
			continue;
		}
		if (!airfoil.coordinates && !airfoil.kulfan) {
			evaluationFailed++;
			continue;
		}

		evaluated++;
		try {
			const polar = await generatePolar(
				airfoil,
				{ start: alphaStart, end: alphaEnd, step: alphaStep },
				request.Re,
				{ engine, Mach, Ncrit, signal: request.signal },
			);
			const metrics = scanPolarMetrics(polar.points, targetCl);
			if (metrics.validCount === 0) {
				evaluationFailed++;
				continue;
			}
			if (targetCl !== null && metrics.designPoint === null) {
				targetClUnreachable++;
				continue;
			}
			if (minClMax !== null && metrics.CL_max < minClMax) {
				belowMinClMax++;
				continue;
			}
			const cmEval = metrics.designPoint ? metrics.designPoint.CM : metrics.CM_zeroLift;
			if (maxAbsCm !== null && Math.abs(cmEval) > maxAbsCm) {
				exceedsMaxAbsCm++;
				continue;
			}

			const score = scoreCandidate(objective, metrics, targetCl);
			if (!Number.isFinite(score)) {
				evaluationFailed++;
				continue;
			}

			survivors.push({
				id: airfoil.id,
				name: airfoil.name,
				category: item.category,
				source: polar.source,
				score: round(score, 4),
				maxThicknessPct:
					airfoil.metadata?.maxThickness !== undefined && Number.isFinite(airfoil.metadata.maxThickness)
						? round(airfoil.metadata.maxThickness * 100, 1)
						: null,
				maxCamberPct:
					airfoil.metadata?.maxCamber !== undefined && Number.isFinite(airfoil.metadata.maxCamber)
						? round(airfoil.metadata.maxCamber * 100, 1)
						: null,
				CL_max: round(metrics.CL_max, 4),
				alpha_CLmax: round(metrics.alpha_CLmax, 2),
				LD_max: round(metrics.LD_max, 1),
				alpha_LDmax: round(metrics.alpha_LDmax, 2),
				CD_min: round(metrics.CD_min, 5),
				enduranceMax: round(metrics.enduranceMax, 1),
				alpha_endurance: round(metrics.alpha_endurance, 2),
				CM_eval: round(cmEval, 4),
				designPoint: metrics.designPoint
					? {
							targetCl: round(metrics.designPoint.targetCl, 3),
							alpha: round(metrics.designPoint.alpha, 2),
							CD: round(metrics.designPoint.CD, 5),
							CM: round(metrics.designPoint.CM, 4),
							LD: round(metrics.designPoint.LD, 1),
							enduranceFactor: round(metrics.designPoint.enduranceFactor, 1),
						}
					: null,
			});
		} catch (error) {
			if (request.signal?.aborted) throw error;
			evaluationFailed++;
		}
	}

	// Stage 3: Rank descending by objective score with deterministic tie-breaking by name.
	survivors.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.name.localeCompare(b.name)));
	const ranked: ScreenedAirfoilResult[] = survivors.slice(0, top).map((entry, idx) => ({
		rank: idx + 1,
		...entry,
	}));

	return {
		objective,
		conditions: {
			Re: request.Re,
			Mach,
			Ncrit,
			engine,
			alphaStart,
			alphaEnd,
			alphaStep,
			targetCl,
		},
		constraints: {
			minThicknessPct,
			maxThicknessPct,
			minCamberPct,
			maxCamberPct,
			minClMax,
			maxAbsCm,
			category,
			query,
		},
		stats: {
			totalInPool,
			geometryPruned,
			evaluated,
			targetClUnreachable,
			belowMinClMax,
			exceedsMaxAbsCm,
			evaluationFailed,
			passedAllConstraints: survivors.length,
		},
		results: ranked,
		elapsedMs: Math.round(performance.now() - startedAt),
	};
}

/** Render a concise, readable CLI/MCP table for an AirfoilScreeningReport. */
export function formatScreeningTable(report: AirfoilScreeningReport): string {
	const c = report.conditions;
	const lines: string[] = [
		`Mission Airfoil Screening — objective: ${report.objective} · Re=${c.Re.toExponential(2)}, Mach=${c.Mach}${c.targetCl !== null ? `, target CL=${c.targetCl}` : ""}`,
		`Pool: ${report.stats.totalInPool} · Geometry-pruned: ${report.stats.geometryPruned} · Evaluated: ${report.stats.evaluated} · Passed constraints: ${report.stats.passedAllConstraints} (${report.elapsedMs} ms)`,
	];

	if (report.results.length === 0) {
		lines.push("", "No airfoils satisfied all requested mission constraints.");
		return lines.join("\n");
	}

	lines.push("");
	if (c.targetCl !== null) {
		lines.push("Rank  Airfoil                 t/c    α@CL    CD@CL    L/D@CL  CL³/²/CD  CLmax    CM      Engine");
		lines.push("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
		for (const r of report.results) {
			const dp = r.designPoint!;
			const tc = r.maxThicknessPct !== null ? `${r.maxThicknessPct.toFixed(1)}%` : "  - ";
			lines.push(
				`${String(r.rank).padStart(4)}  ${r.name.slice(0, 22).padEnd(22)}  ${tc.padStart(5)}  ${dp.alpha.toFixed(2).padStart(5)}°  ${dp.CD.toFixed(5).padStart(7)}  ${dp.LD.toFixed(1).padStart(7)}  ${dp.enduranceFactor.toFixed(1).padStart(8)}  ${r.CL_max.toFixed(3).padStart(6)}  ${dp.CM.toFixed(3).padStart(7)}  ${r.source}`,
			);
		}
	} else {
		lines.push("Rank  Airfoil                 t/c    L/Dmax  α@LD   CL³/²/CD  CLmax    CDmin    CM0     Engine");
		lines.push("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
		for (const r of report.results) {
			const tc = r.maxThicknessPct !== null ? `${r.maxThicknessPct.toFixed(1)}%` : "  - ";
			lines.push(
				`${String(r.rank).padStart(4)}  ${r.name.slice(0, 22).padEnd(22)}  ${tc.padStart(5)}  ${r.LD_max.toFixed(1).padStart(6)}  ${r.alpha_LDmax.toFixed(1).padStart(4)}°  ${r.enduranceMax.toFixed(1).padStart(8)}  ${r.CL_max.toFixed(3).padStart(6)}  ${r.CD_min.toFixed(5).padStart(7)}  ${r.CM_eval.toFixed(3).padStart(7)}  ${r.source}`,
			);
		}
	}

	return lines.join("\n");
}
