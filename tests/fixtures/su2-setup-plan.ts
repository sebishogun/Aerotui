import type { Su2SetupPlan } from "../../src/integrations/cfd/su2/setup";
import type { Su2Activation } from "../../src/integrations/cfd/su2/selection";
import { createDependencyReport } from "../../src/integrations/deps/report";
import type { CollectedDependencyReport } from "../../src/integrations/deps/collector";
import type { FeatureId } from "../../src/integrations/deps/catalog";

const hash = "a".repeat(64);
export const setupPlan: Su2SetupPlan = {
	schemaVersion: 1, route: "existing-installation", applicationVersion: "test", platform: "linux", architecture: "x64",
	dataDir: "/private/student data", destination: "/private/student data/setups/su2/active.json", previousRevision: "absent",
	environmentDigest: hash, digest: hash, timeoutMs: 120000,
	solver: { path: "/tools/SU2_CFD", realPath: "/tools/SU2_CFD", metadata: "fixture", bytes: 20, sha256: hash },
	gmsh: { path: "/tools/gmsh", realPath: "/tools/gmsh", metadata: "fixture", bytes: 20, sha256: hash },
	operation: { revision: "su2-owned-naca0012-step-v1", solverVersion: "8.5.0", gmshVersion: "4.15.2",
		geometryDigest: hash, meshSpecDigest: hash, configDigest: hash, iterations: 1, threads: 2 },
};
export const setupActivation: Su2Activation = {
	schemaVersion: 1, generation: "00000000-0000-0000-0000-000000000001", activatedAt: "2026-09-07T00:00:00Z",
	planDigest: setupPlan.digest, qualified: false, solver: setupPlan.solver, gmsh: setupPlan.gmsh,
	verification: { version: "8.5.0", iterations: 1, lastIteration: 0, CL: 0, CD: 0.1, CM: 0,
		residuals: { p: 0.1, U: 0.1, V: 0.1, W: 0.1, nuTilda: 0.1 }, surfacePoints: 100, maximumYPlus: 30 },
};
export function setupReport(feature: FeatureId = "su2"): CollectedDependencyReport {
	return { ...createDependencyReport({ platform: { os: "linux", architecture: "x64" }, features: [feature], observations: [] }),
		collection: { mode: "detect", status: "completed", unsettledDependencies: [] } };
}
