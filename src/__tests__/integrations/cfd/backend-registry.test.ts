import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
	CfdBackend,
	CfdCapabilityReport,
	CfdPreparedCase,
	CfdValidation,
} from "../../../integrations/cfd/backend";
import {
	CFD_BACKEND_PREFERENCE_BY_PRESET,
	clearCfdBackendsForTests,
	getCfdBackend,
	listCfdBackends,
	registerCfdBackend,
} from "../../../integrations/cfd/registry";
import type { CfdBackendId, CfdRequest, CfdResult } from "../../../integrations/cfd/types";

function backend(id: CfdBackendId): CfdBackend {
	return {
		id,
		displayName: id === "openfoam" ? "OpenFOAM" : "SU2",
		probe: async (): Promise<CfdCapabilityReport> => ({
			backend: id,
			detected: false,
			available: false,
			distributionFamily: "unknown",
			version: null,
			executablePaths: {},
			solverFamilies: [],
			turbulenceModels: [],
			transitionModels: [],
			meshUtilities: [],
			fieldConverters: [],
			platform: "linux",
			architecture: "x64",
			support: "unsupported",
			testedVersionRange: null,
			supportManifestRevision: "none",
			unsupportedReasons: ["not installed"],
		}),
		validate: (): CfdValidation => ({ supported: false, reasons: ["not installed"] }),
		prepare: async (request: CfdRequest): Promise<CfdPreparedCase> => ({
			backend: id,
			request,
			caseDir: "/tmp/case",
			preparedAt: "2026-09-02T00:00:00.000Z",
		}),
		execute: async (): Promise<CfdResult> => {
			throw new Error("not used");
		},
	};
}

beforeEach(() => clearCfdBackendsForTests());
afterEach(() => clearCfdBackendsForTests());

describe("CFD backend registry", () => {
	test("registers explicit modules and lists them in stable backend order", () => {
		const su2 = backend("su2");
		const openfoam = backend("openfoam");
		registerCfdBackend(su2);
		registerCfdBackend(openfoam);

		expect(getCfdBackend("openfoam")).toBe(openfoam);
		expect(getCfdBackend("su2")).toBe(su2);
		expect(listCfdBackends().map((item) => item.id)).toEqual(["openfoam", "su2"]);
	});

	test("rejects duplicate and missing registrations", () => {
		registerCfdBackend(backend("openfoam"));
		expect(() => registerCfdBackend(backend("openfoam"))).toThrow(/already registered/);
		expect(() => getCfdBackend("su2")).toThrow(/not registered/);
	});

	test("publishes a frozen preference order for every preset", () => {
		expect(Object.keys(CFD_BACKEND_PREFERENCE_BY_PRESET)).toEqual([
			"low-speed-steady",
			"low-re-transition",
			"compressible-steady",
			"unsteady-separated",
			"scale-resolving-3d",
		]);
		expect(CFD_BACKEND_PREFERENCE_BY_PRESET["low-speed-steady"]).toEqual(["openfoam", "su2"]);
		expect(CFD_BACKEND_PREFERENCE_BY_PRESET["compressible-steady"]).toEqual(["su2", "openfoam"]);
		expect(CFD_BACKEND_PREFERENCE_BY_PRESET["scale-resolving-3d"]).toEqual([]);
		expect(Object.isFrozen(CFD_BACKEND_PREFERENCE_BY_PRESET)).toBe(true);
	});

	test("uses a separate built-in backend for the tutorial compatibility path", async () => {
		const registryUrl = new URL("../../../integrations/cfd/registry.ts", import.meta.url).href;
		const module = (await import(registryUrl)) as Readonly<Record<string, unknown>>;
		const registerBuiltIns = module.registerBuiltInCfdBackends as (() => void) | undefined;
		const getTutorial = module.getOpenFOAMTutorialBackend as (() => CfdBackend) | undefined;
		expect(typeof getTutorial).toBe("function");
		if (!getTutorial || !registerBuiltIns) return;

		registerBuiltIns();
		expect(getTutorial()).not.toBe(getCfdBackend("openfoam"));

		clearCfdBackendsForTests();
		const injected = backend("openfoam");
		registerCfdBackend(injected);
		expect(getTutorial()).toBe(injected);
	});
});
