/**
 * Design CLI Commands
 *
 * GDES-style geometry modification commands for airfoils.
 */

import { createAirfoil, exportAirfoilDat } from "../../core/airfoil";
import { applyModification, blendAirfoils } from "../../core/geometry";
import type { Airfoil } from "../../core/types";

export interface DesignCommandOptions {
	json?: boolean;
	output?: string;
	thickness?: number;
	camber?: number;
	weight?: number;
}

/**
 * Scale airfoil thickness (TFAC command)
 */
export async function scaleThickness(
	airfoilName: string,
	factor: number,
	options: DesignCommandOptions
): Promise<void> {
	const airfoil = createAirfoil(airfoilName);
	const result = applyModification(airfoil, "thickness_scale", {
		thicknessFactor: factor,
	});

	await outputResult(result.airfoil, `Thickness scaled by ${factor}x`, options);
}

/**
 * Set airfoil thickness percentage (TSET command)
 */
export async function setThickness(
	airfoilName: string,
	percentage: number,
	options: DesignCommandOptions
): Promise<void> {
	const airfoil = createAirfoil(airfoilName);
	const result = applyModification(airfoil, "thickness_set", {
		targetThickness: percentage / 100,
	});

	await outputResult(result.airfoil, `Thickness set to ${percentage}%`, options);
}

/**
 * Scale airfoil camber
 */
export async function scaleCamber(
	airfoilName: string,
	factor: number,
	options: DesignCommandOptions
): Promise<void> {
	const airfoil = createAirfoil(airfoilName);
	const result = applyModification(airfoil, "camber_scale", {
		camberFactor: factor,
	});

	await outputResult(result.airfoil, `Camber scaled by ${factor}x`, options);
}

/**
 * Add flap deflection
 */
export async function addFlap(
	airfoilName: string,
	deflection: number,
	hingePosition: number,
	options: DesignCommandOptions
): Promise<void> {
	const airfoil = createAirfoil(airfoilName);
	const result = applyModification(airfoil, "flap_deflection", {
		flapDeflection: deflection,
		flapHingeX: hingePosition,
	});

	await outputResult(
		result.airfoil,
		`Flap ${deflection}° at x/c=${hingePosition}`,
		options
	);
}

/**
 * Blend two airfoils together
 */
export async function blend(
	airfoil1Name: string,
	airfoil2Name: string,
	options: DesignCommandOptions
): Promise<void> {
	const weight = options.weight ?? 0.5;

	const airfoil1 = createAirfoil(airfoil1Name);
	const airfoil2 = createAirfoil(airfoil2Name);

	const result = blendAirfoils(airfoil1, airfoil2, weight);

	if (!result) {
		console.error("Error: Failed to blend airfoils. Make sure both have valid coordinates.");
		process.exit(1);
	}

	await outputResult(
		result,
		`Blend: ${(1 - weight) * 100}% ${airfoil1.name} + ${weight * 100}% ${airfoil2.name}`,
		options
	);
}

/**
 * Rotate airfoil
 */
export async function rotate(
	airfoilName: string,
	angle: number,
	options: DesignCommandOptions
): Promise<void> {
	const airfoil = createAirfoil(airfoilName);
	const result = applyModification(airfoil, "rotate", {
		rotateAngle: angle,
	});

	await outputResult(result.airfoil, `Rotated ${angle}°`, options);
}

/**
 * Set trailing edge gap
 */
export async function setTrailingEdgeGap(
	airfoilName: string,
	gap: number,
	options: DesignCommandOptions
): Promise<void> {
	const airfoil = createAirfoil(airfoilName);
	const result = applyModification(airfoil, "te_gap", {
		teGap: gap / 100, // Convert percentage to fraction
	});

	await outputResult(result.airfoil, `TE gap set to ${gap}%`, options);
}

/**
 * Set leading edge radius
 */
export async function setLeadingEdgeRadius(
	airfoilName: string,
	radius: number,
	options: DesignCommandOptions
): Promise<void> {
	const airfoil = createAirfoil(airfoilName);
	const result = applyModification(airfoil, "le_radius", {
		leRadius: radius / 100, // Convert percentage to fraction
	});

	await outputResult(result.airfoil, `LE radius set to ${radius}%`, options);
}

/**
 * Output the result of a design operation
 */
async function outputResult(
	airfoil: Airfoil,
	description: string,
	options: DesignCommandOptions
): Promise<void> {
	if (options.json) {
		console.log(JSON.stringify(airfoil, null, 2));
	} else if (options.output) {
		const dat = exportAirfoilDat(airfoil);
		const { writeFileSync } = await import("fs");
		writeFileSync(options.output, dat);
		console.log(`Modified: ${airfoil.name}`);
		console.log(`${description}`);
		console.log(`Saved to: ${options.output}`);
	} else {
		console.log(`Modified: ${airfoil.name}`);
		console.log(`${description}`);
		console.log(`Use -o <file>.dat to save or --json for full output`);
	}
}

/**
 * Show available design commands
 */
export function showDesignHelp(): void {
	console.log(`
Design Commands (GDES-style geometry modification):
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  tfac <airfoil> <factor>       Scale thickness
    aerotui tfac "NACA 0012" 1.2 -o thicker.dat

  tset <airfoil> <percent>      Set thickness percentage
    aerotui tset "NACA 0012" 15 -o naca0015.dat

  camber <airfoil> <factor>     Scale camber
    aerotui camber "NACA 2412" 1.5 -o more_camber.dat

  flap <airfoil> <deg> [hinge]  Add flap deflection
    aerotui flap "NACA 0012" 10 0.75 -o flapped.dat

  blend <a1> <a2> [--weight]    Blend two airfoils
    aerotui blend "NACA 0012" "NACA 4412" --weight=0.5

  rotate <airfoil> <deg>        Rotate airfoil
    aerotui rotate "NACA 2412" -2 -o rotated.dat

  tgap <airfoil> <percent>      Set trailing edge gap
    aerotui tgap "NACA 0012" 0.5 -o blunt_te.dat

  lera <airfoil> <percent>      Set leading edge radius
    aerotui lera "NACA 0012" 0.8 -o sharp_le.dat

Options:
  -o, --output <file>   Save to file (.dat format)
  --json                Output as JSON
  --weight <0-1>        Blend weight (default: 0.5)
`);
}
