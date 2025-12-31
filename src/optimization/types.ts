/**
 * Airfoil Optimization Types
 * Defines optimization objectives, constraints, and parameters
 */

import type { Airfoil, AeroResult } from "../core/types";

// =============================================================================
// Optimization Objectives
// =============================================================================

export type OptimizationObjective =
	| "maximize_ld" // Maximize L/D at target CL
	| "minimize_drag" // Minimize CD at target CL
	| "maximize_cl" // Maximize CL (stall margin)
	| "maximize_ld_range"; // Maximize L/D over alpha range

export interface OptimizationTarget {
	objective: OptimizationObjective;
	/** Target CL for minimize_drag and maximize_ld objectives */
	targetCL?: number;
	/** Target Reynolds number */
	Re: number;
	/** Mach number */
	Mach: number;
	/** Alpha range for range-based objectives */
	alphaRange?: { min: number; max: number };
}

// =============================================================================
// Design Variables
// =============================================================================

export interface DesignVariable {
	name: string;
	/** Current value */
	value: number;
	/** Lower bound */
	min: number;
	/** Upper bound */
	max: number;
	/** Step size for discrete optimization */
	step: number;
	/** Whether this variable is active in optimization */
	enabled: boolean;
}

export interface DesignSpace {
	/** Thickness scale factor */
	thicknessScale: DesignVariable;
	/** Camber scale factor */
	camberScale: DesignVariable;
	/** Thickness location (x/c) */
	thicknessLocation: DesignVariable;
	/** Camber location (x/c) */
	camberLocation: DesignVariable;
	/** Leading edge radius scale */
	leRadius: DesignVariable;
	/** Trailing edge thickness */
	teThickness: DesignVariable;
}

// =============================================================================
// Constraints
// =============================================================================

export interface OptimizationConstraints {
	/** Minimum thickness ratio t/c */
	minThickness?: number;
	/** Maximum thickness ratio t/c */
	maxThickness?: number;
	/** Minimum CL for cruise */
	minCL?: number;
	/** Maximum CM (pitching moment) */
	maxCM?: number;
}

// =============================================================================
// Optimization State
// =============================================================================

export interface OptimizationCandidate {
	/** Design variables for this candidate */
	variables: Record<string, number>;
	/** Modified airfoil */
	airfoil: Airfoil;
	/** Analysis result at target conditions */
	result: AeroResult | null;
	/** Fitness score (higher is better) */
	fitness: number;
	/** Generation number */
	generation: number;
}

export interface OptimizationState {
	/** Whether optimization is running */
	running: boolean;
	/** Current generation */
	generation: number;
	/** Maximum generations */
	maxGenerations: number;
	/** Population size */
	populationSize: number;
	/** Current population */
	population: OptimizationCandidate[];
	/** Best candidate found */
	best: OptimizationCandidate | null;
	/** Optimization history (best fitness per generation) */
	history: number[];
	/** Progress percentage */
	progress: number;
	/** Status message */
	statusMessage: string;
}

// =============================================================================
// Preset Configurations
// =============================================================================

export interface OptimizationPreset {
	id: string;
	name: string;
	description: string;
	target: OptimizationTarget;
	constraints: OptimizationConstraints;
	/** Which design variables to optimize */
	activeVariables: string[];
}

export const OPTIMIZATION_PRESETS: OptimizationPreset[] = [
	{
		id: "cruise-efficiency",
		name: "Cruise Efficiency",
		description: "Maximize L/D at CL=0.4 for efficient cruise",
		target: {
			objective: "maximize_ld",
			targetCL: 0.4,
			Re: 1000000,
			Mach: 0.0,
		},
		constraints: {
			minThickness: 0.08,
			maxThickness: 0.15,
		},
		activeVariables: ["thicknessScale", "camberScale", "camberLocation"],
	},
	{
		id: "low-speed-climb",
		name: "Low-Speed Climb",
		description: "Maximize CL for climb performance",
		target: {
			objective: "maximize_cl",
			Re: 500000,
			Mach: 0.0,
		},
		constraints: {
			minThickness: 0.10,
			maxCM: -0.05,
		},
		activeVariables: ["camberScale", "camberLocation", "leRadius"],
	},
	{
		id: "min-drag",
		name: "Minimum Drag",
		description: "Minimize drag at CL=0.3 for high-speed cruise",
		target: {
			objective: "minimize_drag",
			targetCL: 0.3,
			Re: 2000000,
			Mach: 0.3,
		},
		constraints: {
			minThickness: 0.09,
			maxThickness: 0.12,
		},
		activeVariables: ["thicknessScale", "thicknessLocation", "leRadius", "teThickness"],
	},
	{
		id: "glider",
		name: "Glider Optimization",
		description: "Maximize L/D range for soaring",
		target: {
			objective: "maximize_ld_range",
			Re: 500000,
			Mach: 0.0,
			alphaRange: { min: 2, max: 8 },
		},
		constraints: {
			minThickness: 0.10,
			minCL: 0.6,
		},
		activeVariables: ["thicknessScale", "camberScale", "camberLocation", "thicknessLocation"],
	},
];

// =============================================================================
// Default Design Space
// =============================================================================

export function createDefaultDesignSpace(): DesignSpace {
	return {
		thicknessScale: {
			name: "Thickness Scale",
			value: 1.0,
			min: 0.7,
			max: 1.5,
			step: 0.05,
			enabled: true,
		},
		camberScale: {
			name: "Camber Scale",
			value: 1.0,
			min: 0.5,
			max: 2.0,
			step: 0.1,
			enabled: true,
		},
		thicknessLocation: {
			name: "Thickness Location",
			value: 0.3,
			min: 0.2,
			max: 0.5,
			step: 0.02,
			enabled: false,
		},
		camberLocation: {
			name: "Camber Location",
			value: 0.4,
			min: 0.2,
			max: 0.6,
			step: 0.02,
			enabled: true,
		},
		leRadius: {
			name: "LE Radius",
			value: 1.0,
			min: 0.5,
			max: 2.0,
			step: 0.1,
			enabled: false,
		},
		teThickness: {
			name: "TE Thickness",
			value: 0.0,
			min: 0.0,
			max: 0.01,
			step: 0.001,
			enabled: false,
		},
	};
}
