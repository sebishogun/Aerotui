import { FEATURE_CATALOG } from "../deps/catalog";
import type { DependencyObservation, UnifiedDependencyReport } from "../deps/report";
import { CFD_BACKEND_IDS, CFD_PRESET_IDS, type CfdBackendId, type CfdPresetId, type CfdSupportState } from "./types";

/** Owned low-speed configurations require positive Mach; zero belongs to the legacy tutorial convention. */
export const CFD_DEFAULT_OWNED_MACH = 0.15;

/** Product scope is separate from detected installation and reviewed qualification. */
export const CFD_PRODUCT_PRESETS: Readonly<Record<CfdPresetId, { readonly name: string; readonly disabledReason?: string }>> = Object.freeze({
	"low-speed-steady": { name: "Low-speed steady RANS" },
	"low-re-transition": { name: "Low-Re transition", disabledReason: "A qualified transition-model workflow has not been implemented." },
	"compressible-steady": { name: "Compressible steady RANS", disabledReason: "A qualified compressible-flow workflow has not been implemented." },
	"unsteady-separated": { name: "Unsteady separated-flow RANS", disabledReason: "A qualified time-dependent workflow has not been implemented." },
	"scale-resolving-3d": { name: "Scale-resolving 3D", disabledReason: "Disabled until a validated 3D mesh workflow exists." },
});

export interface CfdCatalogBackend {
	readonly backend: CfdBackendId;
	readonly installation: DependencyObservation["state"];
	readonly version: string | null;
	readonly executable: string | null;
	readonly support: CfdSupportState;
	readonly selectable: boolean;
	readonly manifestRevision: string | null;
	readonly reasons: readonly string[];
}

export interface CfdProductPreset {
	readonly id: CfdPresetId;
	readonly name: string;
	readonly backends: readonly CfdCatalogBackend[];
}

/** Pure projection of routine detection. Never launches capability cases or infers qualification from presence. */
export function createCfdProductCatalog(report: UnifiedDependencyReport): readonly CfdProductPreset[] {
	return CFD_PRESET_IDS.map(id => ({
		id, name: CFD_PRODUCT_PRESETS[id].name,
		backends: CFD_BACKEND_IDS.map(backend => {
			const observation = report.dependencies[backend];
			const qualification = observation.qualification?.preset === id ? observation.qualification : undefined;
			const missing = FEATURE_CATALOG[backend].requirements.filter(alternatives => !alternatives.some(dependency => {
				const item = report.dependencies[dependency];
				return (item.state === "detected" || item.state === "operational") && !!item.path
					&& (!item.applicableFeatures || item.applicableFeatures.includes(backend));
			}));
			const reasons = [
				...(CFD_PRODUCT_PRESETS[id].disabledReason ? [CFD_PRODUCT_PRESETS[id].disabledReason!] : []),
				...missing.map(alternatives => alternatives.map(dependency => `${dependency}: ${report.dependencies[dependency].reason ?? report.dependencies[dependency].state}`).join(" or ")),
				...(qualification?.reasons ?? [`Qualification has not been verified for this ${id} installation.`]),
			];
			const support = CFD_PRODUCT_PRESETS[id].disabledReason || missing.length ? "unsupported" : qualification?.status ?? "diagnostic-only";
			const selectable = support === "qualified" ? reasons.length === 0 : support === "diagnostic-only";
			return { backend, installation: observation.state, version: observation.version ?? null, executable: observation.path ?? null,
				support, selectable, manifestRevision: qualification?.manifestRevision ?? null, reasons };
		}),
	}));
}
