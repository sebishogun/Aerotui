/**
 * Airfoil Optimization Module
 * Exports optimization types, presets, and optimizer
 */

export {
	type DesignSpace,
	type DesignVariable,
	type OptimizationCandidate,
	type OptimizationConstraints,
	type OptimizationObjective,
	type OptimizationPreset,
	type OptimizationState,
	type OptimizationTarget,
	createDefaultDesignSpace,
	OPTIMIZATION_PRESETS,
} from "./types";

export { runOptimization, type OptimizerCallbacks } from "./optimizer";
