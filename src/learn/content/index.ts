/**
 * The Learn course — the in-app aerospace curriculum + tool manuals.
 *
 * Authored as structured content (see ../types.ts) so it is navigable,
 * searchable and annotatable. Modules are added here as they're written; the
 * theory track comes first, tool manuals follow.
 */

import type { Course } from "../types";
import { SOURCES } from "./sources";
import { SETUP } from "./setup";
import { MATH_FOUNDATIONS } from "./math-foundations";
import { STEADY_FLIGHT } from "./steady-flight";
import { STABILITY_CONTROL } from "./stability-control";
import { GOVERNING_EQUATIONS } from "./governing-equations";
import { HOW_WINGS_LIFT } from "./how-wings-lift";
import { CIRCULATION } from "./circulation";
import { BOUNDARY_LAYER } from "./boundary-layer";
import { NUMERICAL_METHODS } from "./numerical-methods";
import { COMPRESSIBILITY } from "./compressibility";
import { CFD_THEORY } from "./cfd-theory";
import { PROBLEMS } from "./problems";
import { WIND_TURBINE } from "./wind-turbine";
import { GENETIC_OPTIMIZATION } from "./genetic-optimization";
import { CAD } from "./cad";
import { XFOIL_MANUAL } from "./xfoil-manual";
import { NEURALFOIL_MANUAL } from "./neuralfoil-manual";
import { OPENVSP_MANUAL } from "./openvsp-manual";
import { CFD_MANUAL } from "./cfd-manual";
import { FEA_MANUAL } from "./fea-manual";
import { GIT_MANUAL } from "./git-manual";

export const COURSE: Course = {
	id: "aerotui-learn",
	title: "AeroTUI — Theory & Tools",
	modules: [
		// Start here.
		SETUP,
		// Foundations: the maths the rest of the course leans on.
		MATH_FOUNDATIONS,
		// The force balance — why we compute lift & drag at all.
		STEADY_FLIGHT,
		STABILITY_CONTROL,
		// Theory track (story order: motivate, then explain lift, then deepen).
		GOVERNING_EQUATIONS,
		HOW_WINGS_LIFT,
		CIRCULATION,
		BOUNDARY_LAYER,
		NUMERICAL_METHODS,
		COMPRESSIBILITY,
		CFD_THEORY,
		// Practice.
		PROBLEMS,
		// Applied use cases.
		WIND_TURBINE,
		GENETIC_OPTIMIZATION,
		CAD,
		// Tool manuals.
		XFOIL_MANUAL,
		NEURALFOIL_MANUAL,
		OPENVSP_MANUAL,
		CFD_MANUAL,
		FEA_MANUAL,
		GIT_MANUAL,
	],
	sources: SOURCES,
};
