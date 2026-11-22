import type { OpenFOAMSetupPlan } from "../../src/integrations/cfd/openfoam/setup";
import type { OpenFOAMActivation } from "../../src/integrations/cfd/openfoam/selection";
import type { SetupAdapters } from "../../src/tui/setup-session";

const hash = "a".repeat(64);
const snapshot = (path: string) => ({ path, realPath: path, metadata: "fixture", bytes: 20, sha256: hash });
export const openfoamSetupPlan: OpenFOAMSetupPlan = {
	schemaVersion: 1, route: "existing-foundation13", applicationVersion: "test", platform: "linux", architecture: "x64",
	dataDir: "/private/student data", destination: "/private/student data/setups/openfoam/active.json", previousRevision: "absent",
	environmentDigest: hash, configurationFingerprint: hash, digest: hash, timeoutMs: 120000,
	activation: snapshot("/tools/OpenFOAM-13/etc/bashrc"), projectDir: "/tools/OpenFOAM-13",
	tools: {
		foamRun: snapshot("/tools/foamRun"), gmsh: snapshot("/tools/gmsh"), gmshToFoam: snapshot("/tools/gmshToFoam"),
		checkMesh: snapshot("/tools/checkMesh"), foamToVTK: snapshot("/tools/foamToVTK"),
	},
	operation: { revision: "foundation13-owned-fields-v2", casePathPolicy: "owned-compatible-alias-v1",
		solverVersion: "13", gmshVersion: "4.15.2", geometryDigest: hash, meshSpecDigest: hash, caseDigest: hash, iterations: 1, fields: ["p", "U"] },
};
export const openfoamSetupActivation: OpenFOAMActivation = {
	schemaVersion: 1, generation: "00000000-0000-0000-0000-000000000001", activatedAt: "2026-09-07T00:00:00Z",
	planDigest: hash, qualified: false, activation: openfoamSetupPlan.activation, tools: openfoamSetupPlan.tools,
	facts: { activationScript: openfoamSetupPlan.activation.realPath, project: "OpenFOAM", projectDir: openfoamSetupPlan.projectDir, version: "13",
		tutorialsDir: "/tools/OpenFOAM-13/tutorials", executablePaths: Object.fromEntries(Object.entries(openfoamSetupPlan.tools).map(([key, tool]) => [key, tool.realPath])) },
	verification: { executableProbePassed: true, modelProbePassed: true, unsupportedReasons: [],
		modelEvidence: { iterations: 1, CL: 0, CD: 0.1, CM: 0 }, fieldExportPassed: true,
		fieldEvidence: { iteration: 1, fields: ["p", "U"], surfacePoints: 172, surfaceElements: 86, volumePoints: 8454, volumeElements: 6895 } },
};
export const openfoamSetupAdapters: SetupAdapters["openfoam"] = {
	paths: async () => ({ activationPath: "", solverPath: "", gmshPath: "" }),
	plan: async () => openfoamSetupPlan,
	apply: async () => openfoamSetupActivation,
};
