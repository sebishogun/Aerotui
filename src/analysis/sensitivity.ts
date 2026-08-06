/**
 * Airfoil sensitivity analysis — finite-difference derivatives of CL/CD/(L/D) with
 * respect to NACA geometry parameters (thickness, camber, camber position). Shared
 * by the MCP `sensitivity_analysis` tool and the CLI `sensitivity` command so both
 * compute identically.
 *
 * NACA digit fields quantize the perturbation (camber_pos is a single digit = 0.1
 * resolution), so a small requested delta can round to the same designation → a bogus
 * zero divided by the requested delta. We force a digit change and divide by the
 * delta ACTUALLY applied.
 */

import { createAirfoil } from "../core/airfoil";
import { analyze } from "./router";

export type SensitivityVariable = "thickness" | "camber" | "camber_pos";

export interface SensitivityEntry {
	variable: string;
	dCL: number;
	dCD: number;
	dLD: number;
	/** The perturbation actually applied (after NACA-digit quantization). */
	appliedDelta: number;
}

export interface SensitivityResult {
	airfoil: string;
	alpha: number;
	Re: number;
	/** Requested perturbation size (fraction). */
	delta: number;
	baseline: { CL: number; CD: number; LD: number };
	sensitivities: SensitivityEntry[];
}

const ld = (CL: number, CD: number) => (Number.isFinite(CD) && CD > 0 ? CL / CD : 0);

export async function computeSensitivity(
	airfoilName: string,
	alpha: number,
	Re: number,
	variables: SensitivityVariable[],
	deltaIn = 0.01,
): Promise<SensitivityResult> {
	// A zero/negative/NaN perturbation divides by zero (Infinity/NaN sensitivities)
	// and perturbs nothing — clamp to the default.
	const delta = deltaIn > 0 && Number.isFinite(deltaIn) ? deltaIn : 0.01;

	const nacaMatch = airfoilName.match(/NACA\s*(\d)(\d)(\d{2})/i);
	if (!nacaMatch) {
		throw new Error("Sensitivity analysis requires a NACA 4-digit airfoil (e.g. \"NACA 2412\")");
	}

	const baseAirfoil = createAirfoil(airfoilName);
	const baseResult = await analyze(baseAirfoil, { alpha, Re });
	const baseLD = ld(baseResult.CL, baseResult.CD);

	const [, m, p, t] = nacaMatch;
	const maxCamber = Number.parseInt(m) / 100;
	const camberPos = Number.parseInt(p) / 10;
	const thickness = Number.parseInt(t) / 100;

	const sensitivities: SensitivityEntry[] = [];

	for (const variable of variables) {
		let perturbedDesignation: string;
		let actualDelta = delta;

		if (variable === "thickness") {
			const newT = Math.min(40, Math.max(1, Math.round((thickness + delta) * 100)));
			actualDelta = newT / 100 - thickness;
			perturbedDesignation = `NACA ${m}${p}${String(newT).padStart(2, "0")}`;
		} else if (variable === "camber") {
			const newM = Math.min(9, Math.max(0, Math.round((maxCamber + delta) * 100)));
			actualDelta = newM / 100 - maxCamber;
			perturbedDesignation = `NACA ${newM}${p}${t}`;
		} else if (variable === "camber_pos") {
			let newP = Math.round((camberPos + delta) * 10);
			if (newP === Math.round(camberPos * 10)) newP += delta >= 0 ? 1 : -1; // force a digit move
			newP = Math.min(9, Math.max(1, newP));
			actualDelta = newP / 10 - camberPos;
			perturbedDesignation = `NACA ${m}${newP}${t}`;
		} else {
			continue;
		}

		if (actualDelta === 0) {
			sensitivities.push({ variable, dCL: 0, dCD: 0, dLD: 0, appliedDelta: 0 });
			continue;
		}

		const perturbedResult = await analyze(createAirfoil(perturbedDesignation), { alpha, Re });
		const dCL = (perturbedResult.CL - baseResult.CL) / actualDelta;
		const dCD = (perturbedResult.CD - baseResult.CD) / actualDelta;
		const dLD = (ld(perturbedResult.CL, perturbedResult.CD) - baseLD) / actualDelta;
		sensitivities.push({ variable, dCL, dCD, dLD, appliedDelta: actualDelta });
	}

	return {
		airfoil: airfoilName,
		alpha,
		Re,
		delta,
		baseline: { CL: baseResult.CL, CD: baseResult.CD, LD: baseLD },
		sensitivities,
	};
}
