import type { CfdBackend, CfdBackendPreferenceTable } from "./backend";
import { openfoamBackend, openfoamTutorialBackend } from "./backends/openfoam";
import { su2Backend } from "./backends/su2";
import { CfdError } from "./errors";
import { CFD_BACKEND_IDS, type CfdBackendId } from "./types";

const backends = new Map<CfdBackendId, CfdBackend>();

export const CFD_BACKEND_PREFERENCE_BY_PRESET: CfdBackendPreferenceTable = Object.freeze({
	"low-speed-steady": Object.freeze(["openfoam", "su2"] as const),
	"low-re-transition": Object.freeze(["openfoam", "su2"] as const),
	"compressible-steady": Object.freeze(["su2", "openfoam"] as const),
	"unsteady-separated": Object.freeze(["openfoam", "su2"] as const),
	"scale-resolving-3d": Object.freeze([] as const),
});

export function registerCfdBackend(backend: CfdBackend): void {
	if (!CFD_BACKEND_IDS.includes(backend.id)) {
		throw new CfdError("unsupported-request", `Unknown CFD backend: ${backend.id}`, {
			retryable: false,
		});
	}
	if (backends.has(backend.id)) {
		throw new CfdError("unsupported-request", `CFD backend already registered: ${backend.id}`, {
			backend: backend.id,
			retryable: false,
		});
	}
	backends.set(backend.id, backend);
}

export function getCfdBackend(id: CfdBackendId): CfdBackend {
	const backend = backends.get(id);
	if (!backend) {
		throw new CfdError("unsupported-request", `CFD backend is not registered: ${id}`, {
			backend: id,
			retryable: false,
		});
	}
	return backend;
}

export function listCfdBackends(): readonly CfdBackend[] {
	const ordered: CfdBackend[] = [];
	for (const id of CFD_BACKEND_IDS) {
		const backend = backends.get(id);
		if (backend) ordered.push(backend);
	}
	return Object.freeze(ordered);
}

export function getOpenFOAMTutorialBackend(): CfdBackend {
	const registered = getCfdBackend("openfoam");
	return registered === openfoamBackend ? openfoamTutorialBackend : registered;
}

/** Register concrete built-ins without replacing explicitly injected backends. */
export function registerBuiltInCfdBackends(): void {
	if (!backends.has("openfoam")) registerCfdBackend(openfoamBackend);
	if (!backends.has("su2")) registerCfdBackend(su2Backend);
}

/** Test-only reset; production registration remains explicit and process-global. */
export function clearCfdBackendsForTests(): void {
	backends.clear();
}
