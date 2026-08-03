/**
 * Analytical Aerodynamic Estimation Engine
 *
 * Analytical aerodynamic estimation engine using thin airfoil theory,
 * empirical correlations, and semi-empirical methods. Provides fast
 * approximate CL, CD, CM estimates without requiring XFOIL or external tools.
 *
 * Methods used:
 * - Lift: Thin airfoil theory (CL = 2*pi*alpha) with thickness and Re corrections
 * - Drag: Blasius/turbulent skin friction + Hoerner form factor + induced drag
 * - Moment: Quarter-chord thin airfoil approximation
 * - Stall: Sigmoid rolloff model
 * - Compressibility: Prandtl-Glauert correction
 * - Transition: Semi-empirical Re/alpha/thickness model
 *
 * For true ML-based NeuralFoil analysis, use the Python bridge
 * (python-bridge.ts) which calls the real NeuralFoil library.
 */

import type { AeroResult, Airfoil, KulfanParameters } from "../../core/types";

// =============================================================================
// Types
// =============================================================================

export interface NeuralFoilInput {
	/** Kulfan/CST parameters */
	kulfan: KulfanParameters;
	/** Angle of attack [degrees] */
	alpha: number;
	/** Reynolds number */
	Re: number;
	/** Mach number (default 0) */
	Mach?: number;
	/** Critical N-factor for transition (default 9) */
	Ncrit?: number;
}

export interface NeuralFoilOutput extends AeroResult {
	/** Analysis confidence (0-1) */
	analysis_confidence: number;
}

// =============================================================================
// Neural Network Infrastructure
//
// Reserved for future use when trained weights are available.
// Currently unused; the engine uses analytical methods instead.
// These utilities implement standard neural network building blocks
// (activation functions and dense layer forward pass) that can be
// activated once model weights are integrated.
// =============================================================================

/**
 * ReLU activation function
 * @reserved For future neural network integration
 */
function relu(x: number): number {
	return Math.max(0, x);
}

/**
 * Sigmoid activation function
 *
 * Note: Also used by the analytical stall model (estimateCL).
 */
function sigmoid(x: number): number {
	return 1 / (1 + Math.exp(-Math.max(-500, Math.min(500, x))));
}

/**
 * Tanh activation function
 * @reserved For future neural network integration
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function _tanh(x: number): number {
	return Math.tanh(x);
}

/**
 * Dense layer forward pass
 * @reserved For future neural network integration
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function _denseLayer(
	input: number[],
	weights: number[][],
	biases: number[],
	activation: "relu" | "tanh" | "sigmoid" | "linear" = "relu",
): number[] {
	const output: number[] = [];

	for (let i = 0; i < biases.length; i++) {
		let sum = biases[i];
		for (let j = 0; j < input.length; j++) {
			sum += input[j] * weights[j][i];
		}

		switch (activation) {
			case "relu":
				output.push(relu(sum));
				break;
			case "tanh":
				output.push(_tanh(sum));
				break;
			case "sigmoid":
				output.push(sigmoid(sum));
				break;
			case "linear":
				output.push(sum);
				break;
		}
	}

	return output;
}

// =============================================================================
// Normalization Constants
//
// Reserved for future neural network integration. These would be used to
// normalize inputs before feeding them into a trained network. Currently
// unused by the analytical methods below.
// =============================================================================

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const INPUT_MEAN = {
	alpha: 5.0,
	Re: 1e6,
	Mach: 0.0,
	thickness: 0.12,
	camber: 0.02,
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const INPUT_STD = {
	alpha: 10.0,
	Re: 2e6,
	Mach: 0.3,
	thickness: 0.06,
	camber: 0.04,
};

// =============================================================================
// Analytical Aerodynamic Model
//
// These functions compute aerodynamic coefficients using classical
// thin airfoil theory and empirical correlations — not neural network inference.
// =============================================================================

/**
 * Estimate lift coefficient using thin airfoil theory with empirical corrections.
 *
 * Method: CL = 2*pi*(alpha - alpha_L0) with thickness-based lift curve slope
 * reduction, Reynolds number correction, and sigmoid stall rolloff model.
 */
function estimateCL(
	alpha: number,
	camber: number,
	thickness: number,
	Re: number,
): number {
	// Convert alpha to radians
	const alphaRad = (alpha * Math.PI) / 180;

	// Thin airfoil theory: CL = 2π(α + α_L0)
	// Zero-lift angle approximately -2° per 1% camber
	const alphaL0 = -camber * 100 * 2 * (Math.PI / 180);

	// Lift curve slope (2π for thin airfoil, reduced for thickness)
	const CLalpha = 2 * Math.PI * (1 - 0.3 * thickness);

	// Basic lift coefficient
	let CL = CLalpha * (alphaRad - alphaL0);

	// Reynolds number correction (higher Re = slightly higher CLmax)
	const ReCorrection = 1 + 0.02 * Math.log10(Re / 1e6);
	CL *= ReCorrection;

	// Stall modeling (simple sigmoid rolloff)
	const CLmax = 1.2 + camber * 10 + thickness * 2;
	const stallAlpha = 12 + camber * 100 + thickness * 50;
	const stallSharpness = 0.3;

	if (alpha > stallAlpha - 5) {
		const stallFactor = 1 - sigmoid((alpha - stallAlpha) * stallSharpness);
		const postStallCL =
			CLmax * 0.7 * Math.cos(((alpha - stallAlpha) * Math.PI) / 30);
		CL = CL * stallFactor + postStallCL * (1 - stallFactor);
	}

	// Clamp to reasonable values
	return Math.max(-1.5, Math.min(CLmax * 1.1, CL));
}

/**
 * Estimate drag coefficient using empirical skin friction and form factor correlations.
 *
 * Method: Blasius laminar + turbulent flat plate friction (assuming 30% transition),
 * Hoerner form factor for pressure drag, quadratic induced drag model,
 * and separation drag penalty at high angles of attack.
 */
function estimateCD(
	alpha: number,
	CL: number,
	camber: number,
	thickness: number,
	Re: number,
): number {
	// Zero-lift drag (skin friction + pressure)
	// Blasius: Cf ≈ 1.328 / sqrt(Re) for laminar
	// Turbulent: Cf ≈ 0.074 / Re^0.2
	const CfLaminar = 1.328 / Math.sqrt(Re);
	const CfTurbulent = 0.074 / Re ** 0.2;

	// Assume transition at ~30% chord for typical conditions
	const transitionLoc = 0.3;
	const Cf = CfLaminar * transitionLoc + CfTurbulent * (1 - transitionLoc);

	// Form factor (Hoerner)
	const formFactor = 1 + 2 * thickness + 60 * thickness ** 4;

	// Profile drag
	const CD0 = 2 * Cf * formFactor;

	// Induced drag factor (for 2D, represents pressure drag increase with lift)
	const k = 0.01 + 0.05 * thickness;
	const CDi = k * CL ** 2;

	// Separation drag at high alpha
	const alphaAbs = Math.abs(alpha);
	const separationDrag = alphaAbs > 10 ? 0.001 * (alphaAbs - 10) ** 2 : 0;

	// Total drag
	const CD = CD0 + CDi + separationDrag;

	// Clamp to reasonable values
	return Math.max(0.003, Math.min(0.5, CD));
}

/**
 * Estimate pitching moment coefficient using thin airfoil theory.
 *
 * Method: Quarter-chord moment CM0 = -pi/2 * camber, with a small
 * thickness-dependent variation with lift coefficient.
 */
function estimateCM(
	alpha: number,
	CL: number,
	camber: number,
	thickness: number,
): number {
	// For thin airfoil, CM about quarter chord is approximately -π/2 * camber
	// This is the "aerodynamic center" approximation
	const CM0 = (-Math.PI / 2) * camber;

	// Small variation with lift (due to thickness effects)
	const dCMdCL = -0.02 * thickness;

	const CM = CM0 + dCMdCL * CL;

	return Math.max(-0.3, Math.min(0.1, CM));
}

/**
 * Estimate transition location
 */
function estimateTransition(
	alpha: number,
	thickness: number,
	Re: number,
	isUpper: boolean,
): number {
	// Base transition location (depends on Re and pressure gradient)
	const ReLog = Math.log10(Re);
	const baseTransition = 0.1 + 0.15 * (7 - ReLog);

	// Alpha effect (favorable pressure gradient moves transition aft on pressure side)
	const alphaEffect = isUpper
		? -0.01 * alpha // Adverse gradient on upper at positive alpha
		: 0.01 * alpha; // Favorable gradient on lower at positive alpha

	// Thickness effect (thicker = earlier transition)
	const thicknessEffect = thickness * 0.5;

	const transition = baseTransition + alphaEffect + thicknessEffect;

	return Math.max(0.01, Math.min(0.99, transition));
}

/**
 * Calculate analysis confidence based on input validity
 */
function calculateConfidence(
	alpha: number,
	Re: number,
	thickness: number,
	camber: number,
): number {
	let confidence = 1.0;

	// Reduce confidence for extreme angles
	if (Math.abs(alpha) > 15) {
		confidence *= 0.8 - 0.02 * (Math.abs(alpha) - 15);
	}

	// Reduce confidence for very low/high Re
	if (Re < 1e5) {
		confidence *= 0.7;
	} else if (Re > 1e7) {
		confidence *= 0.9;
	}

	// Reduce confidence for extreme geometries
	if (thickness > 0.25 || thickness < 0.04) {
		confidence *= 0.8;
	}
	if (camber > 0.08) {
		confidence *= 0.85;
	}

	return Math.max(0.1, Math.min(1.0, confidence));
}

// =============================================================================
// Main Engine Class
// =============================================================================

/**
 * Analytical aerodynamic estimation engine.
 *
 * Uses thin airfoil theory, empirical correlations, and semi-empirical
 * methods to estimate CL, CD, CM, and transition locations. Provides
 * fast (~1ms) approximate predictions without external dependencies.
 *
 * For ML-based predictions, use the Python bridge (python-bridge.ts)
 * which calls the real NeuralFoil library.
 */
export class AnalyticalEngine {
	private modelSize: string;

	constructor(modelSize: "small" | "medium" | "large" = "medium") {
		this.modelSize = modelSize;
	}

	/**
	 * Analyze airfoil at given conditions using analytical methods.
	 */
	analyze(input: NeuralFoilInput): NeuralFoilOutput {
		const { kulfan, alpha, Re: ReInput, Mach: MachInput = 0 } = input;
		// The analytical model is only valid for Re > 0 and subsonic Mach. Clamp so
		// out-of-range inputs (Re ≤ 0 → NaN in estimateCL/CD; Mach ≥ 1 → sqrt of a
		// negative in the Prandtl-Glauert β below) degrade to a FINITE estimate
		// instead of returning NaN from this always-available fallback engine.
		const Re = Number.isFinite(ReInput) && ReInput > 0 ? ReInput : 1e6;
		const Mach = Number.isFinite(MachInput) ? Math.max(0, Math.min(0.95, MachInput)) : 0;

		// Extract geometry characteristics from Kulfan parameters
		const thickness = this.estimateThickness(kulfan);
		const camber = this.estimateCamber(kulfan);

		// Calculate aerodynamic coefficients
		const CL = estimateCL(alpha, camber, thickness, Re);
		const CD = estimateCD(alpha, CL, camber, thickness, Re);
		const CM = estimateCM(alpha, CL, camber, thickness);

		// Transition locations
		const Top_Xtr = estimateTransition(alpha, thickness, Re, true);
		const Bot_Xtr = estimateTransition(alpha, thickness, Re, false);

		// Confidence
		const analysis_confidence = calculateConfidence(
			alpha,
			Re,
			thickness,
			camber,
		);

		// Mach correction (Prandtl-Glauert for subsonic)
		const beta = Math.sqrt(1 - Mach ** 2);
		const machCorrectedCL = CL / beta;
		const machCorrectedCD = CD / beta; // Simplified

		return {
			alpha,
			CL: Mach > 0.1 ? machCorrectedCL : CL,
			CD: Mach > 0.1 ? machCorrectedCD : CD,
			CM,
			Top_Xtr,
			Bot_Xtr,
			// Thin-airfoil analytical estimate — not the NeuralFoil ML model.
			source: "analytical",
			converged: true,
			analysis_confidence,
		};
	}

	/**
	 * Batch analysis for multiple conditions
	 */
	analyzeBatch(
		kulfan: KulfanParameters,
		alphas: number[],
		Re: number,
		Mach = 0,
	): NeuralFoilOutput[] {
		return alphas.map((alpha) => this.analyze({ kulfan, alpha, Re, Mach }));
	}

	/**
	 * Analyze an Airfoil object
	 */
	analyzeAirfoil(
		airfoil: Airfoil,
		alpha: number,
		Re: number,
		Mach = 0,
	): NeuralFoilOutput {
		if (!airfoil.kulfan) {
			throw new Error(
				"Airfoil must have Kulfan parameters for analytical engine analysis",
			);
		}

		return this.analyze({
			kulfan: airfoil.kulfan,
			alpha,
			Re,
			Mach,
		});
	}

	/**
	 * Estimate thickness from Kulfan parameters
	 */
	private estimateThickness(kulfan: KulfanParameters): number {
		// Average of upper and lower weights gives approximate half-thickness
		const upperAvg =
			kulfan.upper_weights.reduce((a, b) => a + b, 0) /
			kulfan.upper_weights.length;
		const lowerAvg =
			kulfan.lower_weights.reduce((a, b) => a + b, 0) /
			kulfan.lower_weights.length;

		// Thickness is roughly 2x the average weight magnitude
		return (upperAvg + lowerAvg) * 1.2;
	}

	/**
	 * Estimate camber from Kulfan parameters
	 */
	private estimateCamber(kulfan: KulfanParameters): number {
		// Camber is roughly proportional to difference between upper and lower weights
		const upperAvg =
			kulfan.upper_weights.reduce((a, b) => a + b, 0) /
			kulfan.upper_weights.length;
		const lowerAvg =
			kulfan.lower_weights.reduce((a, b) => a + b, 0) /
			kulfan.lower_weights.length;

		return Math.max(0, (upperAvg - lowerAvg) * 0.5);
	}
}

// =============================================================================
// Convenience Functions
// =============================================================================

// Default engine instance
let defaultEngine: AnalyticalEngine | null = null;

/**
 * Get or create default engine
 */
export function getEngine(
	modelSize: "small" | "medium" | "large" = "medium",
): AnalyticalEngine {
	if (!defaultEngine) {
		defaultEngine = new AnalyticalEngine(modelSize);
	}
	return defaultEngine;
}

/**
 * Quick analysis function
 */
export function analyze(
	airfoil: Airfoil,
	alpha: number,
	Re: number,
	Mach = 0,
): NeuralFoilOutput {
	return getEngine().analyzeAirfoil(airfoil, alpha, Re, Mach);
}

/**
 * Generate polar (alpha sweep)
 */
export function generatePolar(
	airfoil: Airfoil,
	alphaRange: { start: number; end: number; step: number },
	Re: number,
	Mach = 0,
): NeuralFoilOutput[] {
	if (!airfoil.kulfan) {
		throw new Error("Airfoil must have Kulfan parameters");
	}

	const alphas: number[] = [];
	// step≤0 (or NaN) would loop forever; a tiny step could exhaust memory. Guard both.
	if (!(alphaRange.step > 0)) {
		alphas.push(alphaRange.start);
	} else {
		const MAX_ALPHA_POINTS = 1000;
		for (
			let a = alphaRange.start;
			a <= alphaRange.end && alphas.length < MAX_ALPHA_POINTS;
			a += alphaRange.step
		) {
			alphas.push(a);
		}
	}

	return getEngine().analyzeBatch(airfoil.kulfan, alphas, Re, Mach);
}

// =============================================================================
// Backward Compatibility
// =============================================================================

/**
 * Type alias for backward compatibility.
 * Existing code that imports `NeuralFoilEngine` will continue to work.
 */
export { AnalyticalEngine as NeuralFoilEngine };
