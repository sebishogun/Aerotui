/**
 * Airfoil Optimizer
 * Uses genetic algorithm with NeuralFoil for fast evaluation
 */

import type { Airfoil, AeroResult, Polar } from "../core/types";
import { analyzeAirfoil, generateAirfoilPolar } from "../analysis";
import { computeGeometryProperties, setLERadius, setTEGap } from "../core/geometry";
import { coordinatesToKulfan } from "../core/airfoil";
import {
	type DesignSpace,
	type DesignVariable,
	type OptimizationCandidate,
	type OptimizationConstraints,
	type OptimizationState,
	type OptimizationTarget,
	createDefaultDesignSpace,
} from "./types";

// =============================================================================
// Airfoil Modification
// =============================================================================

/**
 * Apply design variables to create a modified airfoil
 */
function applyDesignVariables(
	baseAirfoil: Airfoil,
	variables: Record<string, number>,
): Airfoil {
	if (!baseAirfoil.coordinates) {
		return baseAirfoil;
	}

	const { x, y } = baseAirfoil.coordinates;
	const n = x.length;

	// Deep clone the base airfoil
	const modified: Airfoil = {
		...baseAirfoil,
		name: `${baseAirfoil.name}_opt`,
		coordinates: {
			x: [...x],
			y: [...y],
		},
	};

	const thicknessScale = variables.thicknessScale ?? 1.0;
	const camberScale = variables.camberScale ?? 1.0;

	// Find leading edge (minimum x coordinate)
	let leIdx = 0;
	let minX = x[0];
	for (let i = 1; i < n; i++) {
		if (x[i] < minX) {
			minX = x[i];
			leIdx = i;
		}
	}

	// Standard airfoil format: TE upper -> LE -> TE lower
	// Upper surface: indices 0 to leIdx (high y values)
	// Lower surface: indices leIdx to n-1 (low y values)

	// For each upper surface point (excluding LE), find matching lower surface point
	const processedLower = new Set<number>();

	for (let ui = 0; ui < leIdx; ui++) {
		// Find lower surface point with closest x-coordinate
		let bestLi = -1;
		let bestDiff = Infinity;

		for (let li = leIdx + 1; li < n; li++) {
			if (processedLower.has(li)) continue;

			const diff = Math.abs(x[ui] - x[li]);
			if (diff < bestDiff) {
				bestDiff = diff;
				bestLi = li;
			}
		}

		// Only pair if x-coordinates are close enough (within 2% chord)
		if (bestLi >= 0 && bestDiff < 0.02 && modified.coordinates) {
			processedLower.add(bestLi);

			const yUpper = y[ui];
			const yLower = y[bestLi];

			// Verify upper is actually above lower (skip if inverted)
			if (yUpper < yLower) continue;

			// Camber = (upper + lower) / 2
			// Thickness = upper - lower
			const camber = (yUpper + yLower) / 2;
			const thickness = yUpper - yLower;

			// Apply scaling
			const newCamber = camber * camberScale;
			const newThickness = thickness * thicknessScale;

			// Reconstruct
			modified.coordinates.y[ui] = newCamber + newThickness / 2;
			modified.coordinates.y[bestLi] = newCamber - newThickness / 2;
		}
	}

	// Leading-edge radius (a SCALE of the current radius) and trailing-edge gap —
	// both were SAMPLED by the GA but never applied. They have real geometry ops,
	// so apply them here (camber/thickness LOCATION are not applied — they have no
	// transform, and are removed from the presets' active variables).
	if (modified.coordinates) {
		let coords = modified.coordinates;
		const leScale = variables.leRadius;
		if (leScale !== undefined && Number.isFinite(leScale) && leScale > 0 && leScale !== 1.0) {
			const currentR = computeGeometryProperties(coords).leRadius;
			if (currentR > 0) coords = setLERadius(coords, currentR * leScale);
		}
		const teGap = variables.teThickness;
		if (teGap !== undefined && Number.isFinite(teGap) && teGap > 0) {
			coords = setTEGap(coords, teGap);
		}
		modified.coordinates = coords;
	}

	// CRITICAL for the GA to actually explore. Without this every candidate keeps the
	// baseline's id + Kulfan + metadata, so (a) the analysis cache — keyed on airfoil
	// id — returns the baseline result for EVERY candidate (the no-op), and (b) the
	// analytical/NeuralFoil engines analyze airfoil.kulfan, NOT the coordinates we just
	// mutated. Give each genome a unique deterministic id, refit the Kulfan to the
	// mutated coordinates, and recompute the thickness/camber metadata.
	if (modified.coordinates) {
		const varKey = Object.keys(variables)
			.sort()
			.map((k) => `${k}=${(variables[k] ?? 0).toFixed(5)}`)
			.join(",");
		modified.id = `${baseAirfoil.id ?? baseAirfoil.name ?? "af"}#opt#${varKey}`;
		const gp = computeGeometryProperties(modified.coordinates);
		// Reject a genuinely degenerate candidate. coordinatesToKulfan never throws
		// (it returns default 0.15 weights for a bad/short contour), so the old
		// try/catch was dead code and a broken candidate would get a plausible
		// default-weight Kulfan + a finite fitness. Gate on the geometry instead: a
		// non-finite or ~zero max thickness → drop the Kulfan so the engine errors and
		// evaluateFitness scores it -1000 (pass-10 #4). Normal GA bounds never hit this.
		if (Number.isFinite(gp.maxThickness) && gp.maxThickness > 1e-4) {
			modified.kulfan = coordinatesToKulfan(modified.coordinates);
		} else {
			modified.kulfan = undefined;
		}
		modified.metadata = {
			...baseAirfoil.metadata,
			maxThickness: gp.maxThickness,
			maxThicknessLocation: gp.maxThicknessLocation,
			maxCamber: gp.maxCamber,
			maxCamberLocation: gp.maxCamberLocation,
		};
	}

	return modified;
}

// =============================================================================
// Fitness Evaluation
// =============================================================================

/**
 * Evaluate fitness of a candidate
 */
async function evaluateFitness(
	candidate: OptimizationCandidate,
	target: OptimizationTarget,
	constraints: OptimizationConstraints,
): Promise<number> {
	const { airfoil } = candidate;

	try {
		switch (target.objective) {
			case "maximize_ld": {
				// Analyze at estimated alpha for target CL
				const alpha = estimateAlphaForCL(target.targetCL ?? 0.4);
				const result = await analyzeAirfoil(airfoil, alpha, target.Re, target.Mach);
				candidate.result = result;

				// A NaN CD/CL passes `<= 0` (NaN comparisons are false) and then poisons
				// the whole GA — NaN sorts arbitrarily and blocks every best-update.
				if (!result || !Number.isFinite(result.CD) || result.CD <= 0 || !Number.isFinite(result.CL))
					return -1000;

				// Check constraints
				const penalty = calculateConstraintPenalty(airfoil, result, constraints);

				return (result.CL / result.CD) - penalty;
			}

			case "minimize_drag": {
				const alpha = estimateAlphaForCL(target.targetCL ?? 0.3);
				const result = await analyzeAirfoil(airfoil, alpha, target.Re, target.Mach);
				candidate.result = result;

				if (!result || !Number.isFinite(result.CD) || result.CD <= 0 || !Number.isFinite(result.CL))
					return -1000;

				const penalty = calculateConstraintPenalty(airfoil, result, constraints);

				// Invert CD so lower drag = higher fitness
				return (1 / result.CD) - penalty;
			}

			case "maximize_cl": {
				// Generate polar to find CL max
				const polar = await generateAirfoilPolar(
					airfoil,
					target.Re,
					0,
					18,
					2,
					target.Mach,
				);

				if (!polar || polar.points.length === 0) return -1000;

				// Only finite CLs — a NaN point makes Math.max NaN and find() miss.
				const finiteCL = polar.points.filter((p) => Number.isFinite(p.CL));
				if (finiteCL.length === 0) return -1000;
				const CLmax = Math.max(...finiteCL.map((p) => p.CL));
				candidate.result = polar.points.find((p) => p.CL === CLmax) ?? null;

				const penalty = calculateConstraintPenalty(
					airfoil,
					candidate.result,
					constraints,
				);

				return CLmax - penalty;
			}

			case "maximize_ld_range": {
				const range = target.alphaRange ?? { min: 2, max: 8 };
				const polar = await generateAirfoilPolar(
					airfoil,
					target.Re,
					range.min,
					range.max,
					1,
					target.Mach,
				);

				if (!polar || polar.points.length === 0) return -1000;

				// Average L/D over range (guard against division by zero)
				const avgLD =
					polar.points.reduce((sum, p) => sum + (p.CD !== 0 ? p.CL / p.CD : 0), 0) /
					polar.points.length;
				candidate.result = polar.points[Math.floor(polar.points.length / 2)];

				const penalty = calculateConstraintPenalty(
					airfoil,
					candidate.result,
					constraints,
				);

				return avgLD - penalty;
			}

			default:
				return -1000;
		}
	} catch (error) {
		return -1000;
	}
}

/**
 * Estimate alpha for a target CL (rough approximation)
 */
function estimateAlphaForCL(targetCL: number): number {
	// Typical lift curve slope: ~0.11 per degree
	// Zero-lift alpha: ~-2 degrees for cambered airfoils
	return (targetCL / 0.11) - 2;
}

/**
 * Calculate penalty for constraint violations
 */
function calculateConstraintPenalty(
	airfoil: Airfoil,
	result: AeroResult | null,
	constraints: OptimizationConstraints,
): number {
	let penalty = 0;

	// Thickness constraints
	const thickness = calculateThickness(airfoil);
	if (constraints.minThickness && thickness < constraints.minThickness) {
		penalty += (constraints.minThickness - thickness) * 100;
	}
	if (constraints.maxThickness && thickness > constraints.maxThickness) {
		penalty += (thickness - constraints.maxThickness) * 100;
	}

	// CL constraint (`!= null` — a minCL/maxCM of exactly 0 is a valid bound, not "unset").
	if (constraints.minCL != null && result && result.CL < constraints.minCL) {
		penalty += (constraints.minCL - result.CL) * 50;
	}

	// CM constraint
	if (constraints.maxCM != null && result && result.CM > constraints.maxCM) {
		penalty += (result.CM - constraints.maxCM) * 50;
	}

	return penalty;
}

/**
 * Calculate max thickness ratio of airfoil
 */
function calculateThickness(airfoil: Airfoil): number {
	if (!airfoil.coordinates) return 0.12; // default

	const { x, y } = airfoil.coordinates;
	const n = x.length;
	let maxThickness = 0;

	// Find leading edge (minimum x coordinate)
	let leIdx = 0;
	let minX = x[0];
	for (let i = 1; i < n; i++) {
		if (x[i] < minX) {
			minX = x[i];
			leIdx = i;
		}
	}

	// For each upper surface point, find matching lower surface point
	for (let ui = 0; ui < leIdx; ui++) {
		// Find lower surface point with closest x-coordinate
		let bestLi = -1;
		let bestDiff = Infinity;

		for (let li = leIdx + 1; li < n; li++) {
			const diff = Math.abs(x[ui] - x[li]);
			if (diff < bestDiff) {
				bestDiff = diff;
				bestLi = li;
			}
		}

		// Only pair if x-coordinates are close enough
		if (bestLi >= 0 && bestDiff < 0.02) {
			const thickness = Math.abs(y[ui] - y[bestLi]);
			if (thickness > maxThickness) {
				maxThickness = thickness;
			}
		}
	}

	return maxThickness;
}

// =============================================================================
// Genetic Algorithm
// =============================================================================

/**
 * Create initial population
 */
function createInitialPopulation(
	baseAirfoil: Airfoil,
	designSpace: DesignSpace,
	populationSize: number,
): OptimizationCandidate[] {
	const population: OptimizationCandidate[] = [];

	// Get active variables
	const activeVars = Object.entries(designSpace).filter(
		([_, v]) => v.enabled,
	) as [string, DesignVariable][];

	for (let i = 0; i < populationSize; i++) {
		const variables: Record<string, number> = {};

		for (const [name, variable] of activeVars) {
			// Random value within bounds
			const range = variable.max - variable.min;
			variables[name] = variable.min + Math.random() * range;
		}

		const airfoil = applyDesignVariables(baseAirfoil, variables);

		population.push({
			variables,
			airfoil,
			result: null,
			fitness: 0,
			generation: 0,
		});
	}

	return population;
}

/**
 * Select parents using tournament selection
 */
function selectParent(population: OptimizationCandidate[]): OptimizationCandidate {
	const tournamentSize = 3;
	let best: OptimizationCandidate | null = null;

	for (let i = 0; i < tournamentSize; i++) {
		const idx = Math.floor(Math.random() * population.length);
		const candidate = population[idx];
		if (!best || candidate.fitness > best.fitness) {
			best = candidate;
		}
	}

	return best ?? population[0];
}

/**
 * Create offspring through crossover and mutation
 */
function createOffspring(
	parent1: OptimizationCandidate,
	parent2: OptimizationCandidate,
	designSpace: DesignSpace,
	generation: number,
	baseAirfoil: Airfoil,
	mutationRate: number = 0.2,
): OptimizationCandidate {
	const variables: Record<string, number> = {};

	// Get active variables
	const activeVars = Object.entries(designSpace).filter(
		([_, v]) => v.enabled,
	) as [string, DesignVariable][];

	for (const [name, variable] of activeVars) {
		// Crossover: blend parent values
		const blend = Math.random();
		let value =
			blend * (parent1.variables[name] ?? variable.value) +
			(1 - blend) * (parent2.variables[name] ?? variable.value);

		// Mutation
		if (Math.random() < mutationRate) {
			const mutationStrength = (variable.max - variable.min) * 0.1;
			value += (Math.random() - 0.5) * 2 * mutationStrength;
		}

		// Clamp to bounds
		variables[name] = Math.max(variable.min, Math.min(variable.max, value));
	}

	const airfoil = applyDesignVariables(baseAirfoil, variables);

	return {
		variables,
		airfoil,
		result: null,
		fitness: 0,
		generation,
	};
}

// =============================================================================
// Main Optimizer
// =============================================================================

export interface OptimizerCallbacks {
	onProgress: (state: OptimizationState) => void;
	onComplete: (best: OptimizationCandidate) => void;
	onError: (error: Error) => void;
}

export async function runOptimization(
	baseAirfoil: Airfoil,
	target: OptimizationTarget,
	constraints: OptimizationConstraints,
	designSpace: DesignSpace,
	callbacks: OptimizerCallbacks,
	options: {
		populationSize?: number;
		maxGenerations?: number;
		eliteCount?: number;
		mutationRate?: number;
	} = {},
): Promise<void> {
	const populationSize = options.populationSize ?? 20;
	const maxGenerations = options.maxGenerations ?? 15;
	const eliteCount = options.eliteCount ?? 2;
	const mutationRate = options.mutationRate ?? 0.2;

	const state: OptimizationState = {
		running: true,
		generation: 0,
		maxGenerations,
		populationSize,
		population: [],
		best: null,
		history: [],
		progress: 0,
		statusMessage: "Initializing population...",
	};

	try {
		// Create initial population
		state.population = createInitialPopulation(
			baseAirfoil,
			designSpace,
			populationSize,
		);

		// Evolution loop
		for (let gen = 0; gen < maxGenerations; gen++) {
			state.generation = gen;
			state.statusMessage = `Generation ${gen + 1}/${maxGenerations}...`;
			state.progress = ((gen + 0.5) / maxGenerations) * 100;
			callbacks.onProgress({ ...state });

			// Evaluate fitness for each candidate
			for (const candidate of state.population) {
				if (candidate.generation === gen) {
					candidate.fitness = await evaluateFitness(
						candidate,
						target,
						constraints,
					);
				}
			}

			// Sort by fitness (descending)
			state.population.sort((a, b) => b.fitness - a.fitness);

			// Update best
			if (!state.best || state.population[0].fitness > state.best.fitness) {
				state.best = { ...state.population[0] };
			}

			state.history.push(state.best.fitness);

			// Report progress
			state.statusMessage = `Gen ${gen + 1}: Best L/D = ${state.best.fitness.toFixed(1)}`;
			callbacks.onProgress({ ...state });

			// Create next generation
			if (gen < maxGenerations - 1) {
				const newPopulation: OptimizationCandidate[] = [];

				// Elitism: keep best candidates
				for (let i = 0; i < eliteCount; i++) {
					newPopulation.push({
						...state.population[i],
						generation: gen + 1,
					});
				}

				// Create offspring
				while (newPopulation.length < populationSize) {
					const parent1 = selectParent(state.population);
					const parent2 = selectParent(state.population);
					const offspring = createOffspring(
						parent1,
						parent2,
						designSpace,
						gen + 1,
						baseAirfoil,
						mutationRate,
					);
					newPopulation.push(offspring);
				}

				state.population = newPopulation;
			}
		}

		// Complete
		state.running = false;
		state.progress = 100;
		state.statusMessage = `Optimization complete! Best L/D = ${state.best?.fitness.toFixed(1) ?? "N/A"}`;

		if (state.best) {
			callbacks.onComplete(state.best);
		}
	} catch (error) {
		state.running = false;
		callbacks.onError(error instanceof Error ? error : new Error(String(error)));
	}
}

// Export default design space creator
export { createDefaultDesignSpace };
