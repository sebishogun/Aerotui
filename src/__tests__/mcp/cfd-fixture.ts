import { createCfdResult, type CfdResult } from "../../integrations/cfd/types";

export function cfdFixture(samples = 3): CfdResult {
	const column = (base: number) => Float64Array.from({ length: samples }, (_, i) => base + i / 100_000);
	return createCfdResult({
		requestId: "test-request", backend: "openfoam", status: "completed", support: "diagnostic-only",
		CL: 0.5, CD: 0.01, CM: -0.02,
		convergence: { state: "converged", residuals: { p: 1e-7, U: 1e-7 }, forceWindowSamples: 100, windowSpan: { CL: 0.0001, CD: 0.00001, CM: 0.0001 }, reasons: [] },
		coefficientHistory: { sample: Float64Array.from({ length: samples }, (_, i) => i), CL: column(0.5), CD: column(0.01), CM: column(-0.02) },
		residualHistory: { sample: Float64Array.from({ length: samples }, (_, i) => i * 2), fields: { p: column(1e-7) } },
		artifacts: [{ kind: "volume", path: "/private/solver/case/volume.vtu", format: "vtk", bytes: 1_000_000_000 }],
		provenance: {
			aerotuiVersion: "test", aerotuiCommit: "test", backend: "openfoam", backendFamily: "foundation", backendVersion: "13",
			executable: "/test/foamRun", preset: "low-speed-steady", schemaVersion: 1, physicalContract: "test-contract",
			configDigest: "test-config", geometryDigest: "test-geometry", meshDigest: "test-mesh", meshGenerator: "test-gmsh",
			conditions: { alpha: 5, reynolds: 1e6, mach: 0, actualMach: 0.03 }, reference: { chord: 1, area: 1, momentCenter: [0.25, 0, 0] },
			platform: "linux-x64", startedAt: "2026-09-07T00:00:00Z", finishedAt: "2026-09-07T00:00:02Z",
			command: ["foamRun"], exitCode: 0, exitSignal: null, supportManifestRevision: "none",
		},
	});
}
