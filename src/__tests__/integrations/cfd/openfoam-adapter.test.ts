import { describe, expect, test } from "bun:test";
import type {
	FoamResult,
	FoamRunOptions,
	OpenFOAMPreparedTutorialCase,
} from "../../../integrations/openfoam/service";
import { createOpenFOAMBackend } from "../../../integrations/cfd/backends/openfoam";
import type { CfdCapabilityReport } from "../../../integrations/cfd/backend";
import { CfdError } from "../../../integrations/cfd/errors";
import { createCfdRequest } from "../../../integrations/cfd/types";

const capability: CfdCapabilityReport = {
	backend: "openfoam",
	detected: true,
	available: true,
	distributionFamily: "foundation",
	version: "13",
	executablePaths: { foamRun: "/opt/OpenFOAM/bin/foamRun" },
	solverFamilies: ["foamRun"],
	turbulenceModels: ["kOmegaSST"],
	transitionModels: [],
	meshUtilities: ["blockMesh", "extrudeMesh"],
	fieldConverters: ["foamToVTK"],
	platform: "linux",
	architecture: "x64",
	support: "diagnostic-only",
	testedVersionRange: null,
	supportManifestRevision: "none",
	unsupportedReasons: ["No qualified support-manifest entry exists"],
	activationScript: "/opt/OpenFOAM/etc/bashrc",
	tutorialsDir: "/opt/OpenFOAM/tutorials",
};

const foamResult: FoamResult = {
	Cl: 0.45,
	Cd: 0.0082,
	Cm: -0.004,
	iterations: 100,
	completed: true,
	convergence: {
		state: "converged",
		residuals: { p: 1e-7, U: 2e-7 },
		forceWindowSamples: 2,
		windowSpan: { CL: 0.001, CD: 0.0001, CM: 0.0002 },
		reasons: [],
	},
	metadata: {
		requestedMach: 0,
		speedMps: 50,
		temperatureK: 298,
		speedOfSoundMps: 346,
		actualMach: 50 / 346,
		densityConvention: "force-reference",
		referenceDensityKgPerM3: 1.2,
		dynamicViscosityPaS: 6e-5,
		turbulenceModel: "kOmegaSST",
		wallTreatment: "tutorial-wall-functions",
		templateContractId: "openfoam-foundation-aerofoil-tutorial-v1",
	},
	caseDir: "/tmp/openfoam-case",
	history: [
		{ iter: 99, Cl: 0.449, Cd: 0.0081, Cm: -0.0038 },
		{ iter: 100, Cl: 0.45, Cd: 0.0082, Cm: -0.004 },
	],
	yPlus: { min: 0.2, max: 1.5, average: 0.8 },
};

function preparedCase(options: FoamRunOptions): OpenFOAMPreparedTutorialCase {
	return Object.freeze({
		options,
		caseDir: foamResult.caseDir,
		managed: false,
		script: "foamRun",
		metadata: foamResult.metadata,
	});
}

function backendWithResult(result: FoamResult = foamResult) {
	return createOpenFOAMBackend({
		mode: "tutorial-diagnostic",
		prepareCase: preparedCase,
		executeCase: async () => result,
	});
}

function request() {
	return createCfdRequest({
		geometry: {
			name: "NACA 0012",
			x: [1, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75, 1],
			y: [0, 0.04, 0.07, 0.08, 0, -0.08, -0.07, -0.04, 0],
		},
		alpha: 5,
		reynolds: 1e6,
		mach: 0,
		preset: "low-speed-steady",
		mesh: "medium",
		backend: "openfoam",
		reference: { area: 1 },
	});
}

describe("OpenFOAM neutral backend", () => {
	test("passes the immutable request snapshot to the single tutorial execution path", async () => {
		let received: FoamRunOptions | undefined;
		let executions = 0;
		const backend = createOpenFOAMBackend({
			mode: "tutorial-diagnostic",
			prepareCase: (options) => {
				received = options;
				return preparedCase(options);
			},
			executeCase: async () => {
				executions++;
				return foamResult;
			},
			now: () => new Date("2026-09-02T00:00:00.000Z"),
			aerotuiVersion: "test",
			aerotuiCommit: "commit",
		});
		const cfdRequest = request();
		const prepared = await backend.prepare(cfdRequest, capability);
		const result = await backend.execute(prepared);

		expect(received?.alpha).toBe(cfdRequest.alpha);
		expect(received?.reynolds).toBe(cfdRequest.reynolds);
		expect(received?.Mach).toBe(cfdRequest.mach);
		expect(received?.geometrySnapshot).toBe(cfdRequest.geometry);
		expect(received?.geometrySnapshot?.x).toEqual(cfdRequest.geometry.x);
		expect(received?.geometrySnapshot?.y).toEqual(cfdRequest.geometry.y);
		expect(received?.reference).toBe(cfdRequest.reference);
		expect(Object.isFrozen(received)).toBe(true);
		expect(Object.isFrozen(received?.geometrySnapshot)).toBe(true);
		expect(executions).toBe(1);
		expect(result.CL).toBe(foamResult.Cl);
		expect(result.CD).toBe(foamResult.Cd);
		expect(result.CM).toBe(foamResult.Cm);
		expect(result.status).toBe("completed");
		expect(result.convergence.state).toBe("converged");
		expect(result.support).toBe("diagnostic-only");
		expect(Number.isNaN(result.topTransition)).toBe(true);
		expect(Number.isNaN(result.bottomTransition)).toBe(true);
	});

	test("maps one-pass force history into structure-of-arrays columns", async () => {
		const backend = backendWithResult();
		const result = await backend.execute(await backend.prepare(request(), capability));
		expect([...result.coefficientHistory.sample]).toEqual([99, 100]);
		expect([...result.coefficientHistory.CL]).toEqual([0.449, 0.45]);
		expect([...result.coefficientHistory.CD]).toEqual([0.0081, 0.0082]);
		expect([...result.coefficientHistory.CM]).toEqual([-0.0038, -0.004]);
		expect(result.yPlus).toEqual({ minimum: 0.2, maximum: 1.5, average: 0.8 });
	});
	test("maps captured residual histories and retained raw logs without fabricating samples", async () => {
		const backend = backendWithResult({ ...foamResult,
			residualHistory: [99, 100].map(iteration => ({ iteration, residuals: { p: iteration * 1e-8, U: 1e-7, k: 2e-5, omega: 1e-6, h: 2e-6 } })),
			logFiles: ["/tmp/openfoam-case/aerotui-solver.stdout.log"],
		});
		const result = await backend.execute(await backend.prepare(request(), capability));
		expect([...result.residualHistory.sample]).toEqual([99, 100]);
		expect([...result.residualHistory.fields.k]).toEqual([2e-5, 2e-5]);
		expect(result.artifacts).toContainEqual({ kind: "log", path: "/tmp/openfoam-case/aerotui-solver.stdout.log", format: "text/plain" });
	});

	test("populates complete bounded provenance without copying the environment", async () => {
		const backend = createOpenFOAMBackend({
			mode: "tutorial-diagnostic",
			prepareCase: preparedCase,
			executeCase: async () => foamResult,
			now: () => new Date("2026-09-02T00:00:00.000Z"),
			aerotuiVersion: "test",
			aerotuiCommit: "commit",
		});
		const cfdRequest = request();
		const result = await backend.execute(await backend.prepare(cfdRequest, capability));
		expect(result.provenance).toMatchObject({
			aerotuiVersion: "test",
			aerotuiCommit: "commit",
			backend: "openfoam",
			backendFamily: "foundation",
			backendVersion: "13",
			executable: "/opt/OpenFOAM/bin/foamRun",
			preset: "low-speed-steady",
			physicalContract: "openfoam-foundation-aerofoil-tutorial-v1",
			geometryDigest: cfdRequest.geometry.digest,
			conditions: { alpha: 5, reynolds: 1e6, mach: 0, actualMach: 50 / 346 },
			reference: cfdRequest.reference,
			exitCode: 0,
			supportManifestRevision: "none",
		});
		expect(result.provenance.command).toEqual(["foamRun"]);
		expect("env" in result.provenance).toBe(false);
	});

	test("keeps completion, convergence, and support independent", async () => {
		const backend = backendWithResult({
			...foamResult,
			completed: true,
			convergence: { ...foamResult.convergence, state: "unconverged", reasons: ["force drift"] },
		});
		const result = await backend.execute(await backend.prepare(request(), capability));
		expect(result.status).toBe("completed");
		expect(result.convergence.state).toBe("unconverged");
		expect(result.support).toBe("diagnostic-only");
	});

	test("maps the exact process lifecycle independently of convergence", async () => {
		const backend = backendWithResult({
			...foamResult,
			completed: false,
			process: { code: null, signal: "SIGTERM", timedOut: true, cancelled: false },
			convergence: { ...foamResult.convergence, state: "unconverged", reasons: ["incomplete run"] },
		});
		const result = await backend.execute(await backend.prepare(request(), capability));
		expect(result.status).toBe("timed-out");
		expect(result.convergence.state).toBe("unconverged");
		expect(result.provenance.exitCode).toBeNull();
		expect(result.provenance.exitSignal).toBe("SIGTERM");
	});

	test("fails validation before execution for unsupported capability reports", async () => {
		let executions = 0;
		const backend = createOpenFOAMBackend({
			mode: "tutorial-diagnostic",
			prepareCase: preparedCase,
			executeCase: async () => {
				executions++;
				return foamResult;
			},
		});
		await expect(
			backend.prepare(request(), {
				...capability,
				support: "unsupported",
				unsupportedReasons: ["model probe failed"],
			}),
		).rejects.toMatchObject({ code: "unsupported-request", backend: "openfoam" });
		expect(executions).toBe(0);
	});

	test("preserves stable CFD errors from the tutorial parser", async () => {
		const backend = createOpenFOAMBackend({
			mode: "tutorial-diagnostic",
			prepareCase: preparedCase,
			executeCase: async () => {
				throw new CfdError("malformed-output", "non-finite force coefficient", {
					backend: "openfoam",
				});
			},
		});
		await expect(backend.execute(await backend.prepare(request(), capability))).rejects.toMatchObject({
			code: "malformed-output",
			backend: "openfoam",
		});
	});
});
