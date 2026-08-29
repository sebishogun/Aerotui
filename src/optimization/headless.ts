/**
 * Headless optimization driver — the CLI (`aerotui optimize`) and the MCP
 * (`optimize_airfoil`) both call this so they behave identically to the TUI's
 * OptimizationPanel (which drives the same `runOptimization`). It resolves a target
 * + constraints + active design variables (from a named preset OR explicit fields),
 * runs the GA, and returns a plain structured result — no callbacks, no UI.
 */

import type { Airfoil } from "../core/types";
import { runOptimization } from "./optimizer";
import {
	type DesignSpace,
	type OptimizationCandidate,
	type OptimizationConstraints,
	type OptimizationObjective,
	type OptimizationTarget,
	OPTIMIZATION_PRESETS,
	createDefaultDesignSpace,
} from "./types";

export interface HeadlessOptOptions {
	/** Named preset id (cruise-efficiency | low-speed-climb | min-drag | glider). */
	preset?: string;
	/** Explicit objective (ignored when `preset` is set unless overriding). */
	objective?: OptimizationObjective;
	targetCL?: number;
	Re?: number;
	Mach?: number;
	alphaMin?: number;
	alphaMax?: number;
	/** Which DesignSpace keys to vary (defaults to the preset's, or a sensible set). */
	activeVariables?: string[];
	constraints?: OptimizationConstraints;
	populationSize?: number;
	maxGenerations?: number;
}

export interface HeadlessOptResult {
	target: OptimizationTarget;
	activeVariables: string[];
	best: {
		variables: Record<string, number>;
		fitness: number;
		CL: number | null;
		CD: number | null;
		CM: number | null;
		LD: number | null;
	};
	/** Modified airfoil for the best candidate (has coordinates/kulfan). */
	bestAirfoil: Airfoil;
	/** Best fitness per generation. */
	history: number[];
	/** finalBest / generation-0 best — the "N× improvement" the TUI reports. */
	improvementRatio: number;
}

export const DEFAULT_ACTIVE_VARIABLES: (keyof DesignSpace)[] = [
	"thicknessScale",
	"camberScale",
];

/** Resolve the target/constraints/active-vars from a preset and/or explicit fields. */
function resolvePlan(opts: HeadlessOptOptions): {
	target: OptimizationTarget;
	constraints: OptimizationConstraints;
	activeVariables: string[];
} {
	const preset = opts.preset
		? OPTIMIZATION_PRESETS.find((p) => p.id === opts.preset)
		: undefined;
	if (opts.preset && !preset) {
		const valid = OPTIMIZATION_PRESETS.map((p) => p.id).join(", ");
		throw new Error(`Unknown optimization preset "${opts.preset}" (valid: ${valid})`);
	}

	const base: OptimizationTarget = preset
		? { ...preset.target }
		: { objective: "maximize_ld", targetCL: 0.4, Re: 1e6, Mach: 0 };

	// Explicit fields override the preset's.
	const target: OptimizationTarget = {
		objective: opts.objective ?? base.objective,
		targetCL: opts.targetCL ?? base.targetCL,
		Re: opts.Re ?? base.Re,
		Mach: opts.Mach ?? base.Mach,
		alphaRange:
			opts.alphaMin != null && opts.alphaMax != null
				? { min: opts.alphaMin, max: opts.alphaMax }
				: base.alphaRange,
	};

	const constraints: OptimizationConstraints =
		opts.constraints ?? preset?.constraints ?? { minThickness: 0.08, maxThickness: 0.18 };

	const activeVariables =
		opts.activeVariables ?? preset?.activeVariables ?? DEFAULT_ACTIVE_VARIABLES;

	return { target, constraints, activeVariables };
}

/** Build a design space with only the requested variables enabled. */
function buildDesignSpace(activeVariables: string[]): DesignSpace {
	const space = createDefaultDesignSpace();
	const active = new Set(activeVariables);
	for (const key of Object.keys(space) as (keyof DesignSpace)[]) {
		space[key].enabled = active.has(key);
	}
	return space;
}

export async function runOptimizationHeadless(
	base: Airfoil,
	opts: HeadlessOptOptions = {},
): Promise<HeadlessOptResult> {
	const { target, constraints, activeVariables } = resolvePlan(opts);
	if (!activeVariables.some((v) => v in createDefaultDesignSpace())) {
		throw new Error(
			`No valid design variables to optimize (got: ${activeVariables.join(", ")})`,
		);
	}
	const designSpace = buildDesignSpace(activeVariables);

	let best: OptimizationCandidate | null = null;
	let history: number[] = [];
	let err: Error | null = null;

	// runOptimization is callback-based and never rejects — it calls onError and
	// resolves void — so capture the outcome from the callbacks, then rethrow.
	await runOptimization(
		base,
		target,
		constraints,
		designSpace,
		{
			onProgress: (state) => {
				history = state.history;
				if (state.best) best = state.best;
			},
			onComplete: (b) => {
				best = b;
			},
			onError: (e) => {
				err = e;
			},
		},
		{
			populationSize: opts.populationSize,
			maxGenerations: opts.maxGenerations,
		},
	);

	if (err) throw err;
	if (!best) throw new Error("Optimization produced no result");
	const winner: OptimizationCandidate = best;

	const gen0 = history.length > 0 ? history[0] : winner.fitness;
	const improvementRatio = gen0 > 0 ? winner.fitness / gen0 : 1;
	const r = winner.result;
	const ld = r && Number.isFinite(r.CD) && r.CD > 0 ? r.CL / r.CD : null;

	return {
		target,
		activeVariables: activeVariables.filter((v) => v in designSpace),
		best: {
			variables: winner.variables,
			fitness: winner.fitness,
			CL: r ? r.CL : null,
			CD: r ? r.CD : null,
			CM: r ? r.CM : null,
			LD: ld,
		},
		bestAirfoil: winner.airfoil,
		history,
		improvementRatio,
	};
}
