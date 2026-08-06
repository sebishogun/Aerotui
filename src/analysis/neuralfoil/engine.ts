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
import { kulfanToCoordinates } from "../../core/airfoil";
import { extractThicknessCamber } from "../../core/geometry";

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

	// Thin airfoil theory: CL = 2π(α − α_L0)
	// Zero-lift angle ≈ −1.146° per 1% camber (thin-airfoil result for a NACA-type mean
	// line — the old −2°/1% put α_L0 nearly 2× too negative, inflating CL@0).
	const alphaL0 = -camber * 100 * 1.146 * (Math.PI / 180);

	// Lift curve slope (2π for thin airfoil, reduced for thickness)
	const CLalpha = 2 * Math.PI * (1 - 0.3 * thickness);

	// Basic lift coefficient
	let CL = CLalpha * (alphaRad - alphaL0);

	// Reynolds number correction (higher Re = slightly higher CLmax)
	const ReCorrection = 1 + 0.02 * Math.log10(Re / 1e6);
	CL *= ReCorrection;

	// Stall modeling (sigmoid rolloff). CLmax + stall angle are least-squares fits to
	// a live XFOIL dataset (NACA 0009/12/15, 24/44/64-12, 24/44-15 × Re 1e6/3e6; mean
	// |CLmax err| 0.021). The key correction vs the old `1.2 + camber*5 + thickness*2`
	// is the Re term — CLmax rises ~0.4 per decade of Re (0012: 1.44→1.63, 1e6→3e6),
	// which the old constant-in-Re form couldn't express (it fixed cambered CLmax by
	// spending symmetric accuracy — 0012 read 1.37). See scripts/dev/fit-analytical.
	const CLmax = Math.max(
		0.6,
		Math.min(2.2, 1.397 + 0.324 * thickness + 4.49 * camber + 0.411 * Math.log10(Re / 1e6)),
	);
	// Stall angle: mild camber dependence (data shows α_CLmax ~15–18° across camber,
	// NOT the strong advance the old −camber*50 imposed, which also started the
	// post-stall region ~11° too early on cambered foils).
	const stallAlpha = 16 - camber * 20 + thickness * 8;
	const stallSharpness = 0.3;

	if (alpha > stallAlpha - 5) {
		const stallFactor = 1 - sigmoid((alpha - stallAlpha) * stallSharpness);
		// Monotonic post-stall decay toward a flat-plate plateau (~0.55·CLmax). The old
		// cosine went NEGATIVE past stallAlpha+15° — a spurious sign-flip oscillation on
		// deep-stall polars. exp decay is monotone and never changes sign.
		const postStallCL =
			CLmax * (0.55 + 0.45 * Math.exp(-Math.max(0, alpha - stallAlpha) / 15));
		CL = CL * stallFactor + postStallCL * (1 - stallFactor);
	}

	// Clamp the peak to the fitted CLmax (which IS the XFOIL value). The old CLmax*1.1
	// let the linear pre-stall CL plateau ~10% above CLmax before the stall blend, so the
	// observed peak read ~0.14 high vs XFOIL.
	return Math.max(-1.5, Math.min(CLmax, CL));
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
	// Minimum profile drag (skin friction + form). Least-squares fit to the same live
	// XFOIL dataset. The old physics form (2·Cf·Hoerner-form-factor) overpredicted
	// ~15–20% — its form factor grows too fast with thickness. Calibrated for Re 5e5–1e7;
	// the clamp below bounds any extrapolation.
	const CDmin = Math.max(
		0.003,
		0.00258 + 0.02653 * thickness - 0.00121 * Math.log10(Re / 1e6),
	);

	// Drag rises as a parabola about the MIN-DRAG lift, not about CL = 0. A cambered
	// airfoil's drag bucket sits at a positive design CL (≈ 16·camber, fit to XFOIL
	// CDmin locations), so at α=0 — where it is already lifting — the old `k·CL²` charged
	// a large off-design penalty it does not have (6412 CD@0 came out ~2× XFOIL). Centre
	// the bucket on the design CL; symmetric foils (camber 0) are unchanged (pass-10 #7/#8).
	const clMinDrag = 16 * camber;
	const k = 0.009;
	const dCL = CL - clMinDrag;
	const CDbucket = k * dCL * dCL;

	// Separation drag at high alpha
	const alphaAbs = Math.abs(alpha);
	const separationDrag = alphaAbs > 10 ? 0.001 * (alphaAbs - 10) ** 2 : 0;

	// Total drag
	const CD = CDmin + CDbucket + separationDrag;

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

		// Compute EXACT max thickness + camber from the reconstructed geometry. The old
		// Kulfan-weight estimates were 3×/2.6× too large — they were written for the
		// NeuralFoil negative-lower-weight convention, but the app stores positive
		// magnitudes — which poisoned every downstream coefficient (CL@0 was ~4× high).
		const coords = kulfanToCoordinates(kulfan);
		const { thickness: thicknessDist, camber: camberDist } =
			extractThicknessCamber(coords);
		// extractThicknessCamber returns HALF-thickness ((yu−yl)/2); the model wants the
		// full t/c, so double it. camber is already the full mean-line height.
		const thickness = thicknessDist.length
			? 2 * Math.max(...thicknessDist)
			: 0.12;
		// Peak camber KEEPING ITS SIGN — a bare Math.abs stripped it, so reflexed /
		// negative-camber airfoils (UIUC fits, camber-flip mods) got a wrong-sign α_L0 and
		// a positive CL@0 where it should be negative.
		const camber = camberDist.length
			? camberDist.reduce((peak, c) => (Math.abs(c) > Math.abs(peak) ? c : peak), 0)
			: 0;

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
