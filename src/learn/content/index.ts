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
import { GOVERNING_EQUATIONS } from "./governing-equations";
import { HOW_WINGS_LIFT } from "./how-wings-lift";
import { BOUNDARY_LAYER } from "./boundary-layer";
import { NUMERICAL_METHODS } from "./numerical-methods";
import { XFOIL_MANUAL } from "./xfoil-manual";

export const COURSE: Course = {
	id: "aerotui-learn",
	title: "AeroTUI — Theory & Tools",
	modules: [
		// Start here.
		SETUP,
		// Theory track (story order: motivate, then explain lift, then deepen).
		GOVERNING_EQUATIONS,
		HOW_WINGS_LIFT,
		BOUNDARY_LAYER,
		NUMERICAL_METHODS,
		// Tool manuals.
		XFOIL_MANUAL,
	],
	sources: SOURCES,
};
