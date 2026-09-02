import { beforeEach, describe, expect, test } from "bun:test";
import {
	clearOpenFOAMProbeCacheForTests,
	probeOpenFOAMCapabilities,
	type OpenFOAMEnvironmentFacts,
	type OpenFOAMProbeHooks,
} from "../../../integrations/cfd/openfoam/probe";

const foundation: OpenFOAMEnvironmentFacts = {
	activationScript: "/opt/OpenFOAM/OpenFOAM-13/etc/bashrc",
	project: "OpenFOAM",
	projectDir: "/opt/OpenFOAM/OpenFOAM-13",
	version: "13",
	tutorialsDir: "/opt/OpenFOAM/OpenFOAM-13/tutorials",
	executablePaths: {
		foamRun: "/opt/OpenFOAM/OpenFOAM-13/platforms/linux64/bin/foamRun",
		blockMesh: "/opt/OpenFOAM/OpenFOAM-13/platforms/linux64/bin/blockMesh",
		foamToVTK: "/opt/OpenFOAM/OpenFOAM-13/platforms/linux64/bin/foamToVTK",
	},
};

function hooks(
	facts: OpenFOAMEnvironmentFacts | null,
	probe = { executableProbePassed: true, modelProbePassed: true, unsupportedReasons: [] as string[] },
): OpenFOAMProbeHooks {
	return {
		findActivationScript: () => facts?.activationScript ?? null,
		inspectEnvironment: async () => facts,
		runCapabilityProbe: async () => probe,
		canonicalizePath: (path) => `/real${path}`,
		platform: "linux",
		architecture: "x64",
	};
}

beforeEach(() => clearOpenFOAMProbeCacheForTests());

describe("OpenFOAM capability probe", () => {
	test("reports an absent executable as detected=false and unsupported", async () => {
		const report = await probeOpenFOAMCapabilities(hooks(null));
		expect(report.detected).toBe(false);
		expect(report.available).toBe(false);
		expect(report.support).toBe("unsupported");
		expect(report.unsupportedReasons).toEqual(["OpenFOAM activation script was not found"]);
	});

	test("keeps an installed execution-proven version diagnostic-only, never qualified", async () => {
		const report = await probeOpenFOAMCapabilities(hooks(foundation));
		expect(report.detected).toBe(true);
		expect(report.available).toBe(true);
		expect(report.distributionFamily).toBe("foundation");
		expect(report.version).toBe("13");
		expect(report.solverFamilies).toContain("foamRun");
		expect(report.turbulenceModels).toContain("kOmegaSST");
		expect(report.support).toBe("diagnostic-only");
		expect(report.support).not.toBe("qualified");
	});

	test("distinguishes OpenCFD from Foundation", async () => {
		const openCfd: OpenFOAMEnvironmentFacts = {
			...foundation,
			activationScript: "/usr/lib/openfoam/openfoam2312/etc/bashrc",
			projectDir: "/usr/lib/openfoam/openfoam2312",
			version: "2312",
		};
		const report = await probeOpenFOAMCapabilities(hooks(openCfd));
		expect(report.distributionFamily).toBe("opencfd");
	});

	test("fails support closed when the executable or model probe fails", async () => {
		const report = await probeOpenFOAMCapabilities(
			hooks(foundation, {
				executableProbePassed: true,
				modelProbePassed: false,
				unsupportedReasons: ["kOmegaSST probe case failed"],
			}),
		);
		expect(report.detected).toBe(true);
		expect(report.available).toBe(true);
		expect(report.turbulenceModels).toEqual([]);
		expect(report.support).toBe("unsupported");
		expect(report.unsupportedReasons).toContain("kOmegaSST probe case failed");
	});

	test("reuses a probe only for the same canonical executable, family, and version", async () => {
		let facts = foundation;
		let calls = 0;
		const probeHooks: OpenFOAMProbeHooks = {
			...hooks(foundation),
			inspectEnvironment: async () => facts,
			runCapabilityProbe: async () => {
				calls++;
				return { executableProbePassed: true, modelProbePassed: true, unsupportedReasons: [] };
			},
		};

		const first = await probeOpenFOAMCapabilities(probeHooks);
		const second = await probeOpenFOAMCapabilities(probeHooks);
		expect(second).toBe(first);
		expect(calls).toBe(1);

		facts = { ...facts, version: "14" };
		await probeOpenFOAMCapabilities(probeHooks);
		expect(calls).toBe(2);

		facts = {
			...facts,
			executablePaths: { ...facts.executablePaths, foamRun: "/different/bin/foamRun" },
		};
		await probeOpenFOAMCapabilities(probeHooks);
		expect(calls).toBe(3);
	});
});
