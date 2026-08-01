/**
 * Shared VSP-tab state — persists across tab switches.
 *
 * getTabContent recreates the VSPTab component every time you switch tabs, so its
 * local signals reset. That threw away the whole session the moment you left the
 * tab: the created model, its parametric wireframe geometry, the VSPAERO results
 * and the current view. Keeping them at module level (exactly like cfdViewerStore)
 * makes them survive — leave the tab and come back and your work is still there.
 *
 * Status stays LOCAL in the component (re-checked on mount — it's the live source
 * of truth for availability); only the user's WORK lives here.
 */
import { createSignal } from "solid-js";
import type {
	VSPAeroResult,
	VSPGeomInfo,
	VSPModel,
} from "../../integrations/openvsp/types";
import type { Triangle } from "../../visualization/stl-wireframe";
import type { VSPView } from "../tabs/vsp-nav";

/** The current OpenVSP model (null = none created/loaded yet). */
export const [vspModel, setVspModel] = createSignal<VSPModel | null>(null);
/** The model's geometries (wing/fuselage/…). */
export const [vspGeoms, setVspGeoms] = createSignal<VSPGeomInfo[]>([]);
/** VSPAERO polar/point results. */
export const [vspResults, setVspResults] = createSignal<VSPAeroResult[]>([]);
/** Which VSP view is showing (status/model/create/analyze/structures/wireframe/…). */
export const [vspView, setVspView] = createSignal<VSPView>("status");
/** Parametric wireframe triangles for the 3D view (built when the model is made). */
export const [vspModelTris, setVspModelTris] = createSignal<Triangle[]>([]);
