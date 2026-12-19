import { beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
		gmsh: "/usr/bin/gmsh",
		blockMesh: "/opt/OpenFOAM/OpenFOAM-13/platforms/linux64/bin/blockMesh",
		gmshToFoam: "/opt/OpenFOAM/OpenFOAM-13/platforms/linux64/bin/gmshToFoam",
		checkMesh: "/opt/OpenFOAM/OpenFOAM-13/platforms/linux64/bin/checkMesh",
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
		expect(report.solverFamilies).toContain("incompressibleFluid");
		expect(report.turbulenceModels).toContain("SpalartAllmaras");
		expect(report.meshUtilities).toEqual(["gmshToFoam", "checkMesh"]);
		expect(report.support).toBe("diagnostic-only");
		expect(report.support).not.toBe("qualified");
	});

	test("opens only the exact tuple returned qualified by the support manifest", async () => {
		let query: unknown;
		const report = await probeOpenFOAMCapabilities({
			...hooks(foundation),
			resolveSupport: async (candidate) => {
				query = candidate;
				return {
					support: "qualified",
					testedVersionRange: "13",
					manifestRevision: "reviewed-manifest",
					reasons: [],
				};
			},
		});

		expect(query).toEqual({
			backend: "openfoam",
			distributionFamily: "foundation",
			backendVersion: "13",
			platform: "linux",
			architecture: "x64",
			preset: "low-speed-steady",
		});
		expect(report.support).toBe("qualified");
		expect(report.testedVersionRange).toBe("13");
		expect(report.supportManifestRevision).toBe("reviewed-manifest");
		expect(report.unsupportedReasons).toEqual([]);
	});

	test("distinguishes OpenCFD from Foundation", async () => {
		const openCfd: OpenFOAMEnvironmentFacts = {
			...foundation,
			activationScript: "/usr/lib/openfoam/openfoam2312/etc/bashrc",
			projectDir: "/usr/lib/openfoam/openfoam2312",
			version: "2312",
			executablePaths: {
				...foundation.executablePaths,
				simpleFoam: "/usr/lib/openfoam/openfoam2312/platforms/linux64/bin/simpleFoam",
			},
		};
		const report = await probeOpenFOAMCapabilities(hooks(openCfd));
		expect(report.distributionFamily).toBe("opencfd");
		expect(report.solverFamilies).toContain("simpleFoam");
	});

	test("names the selected OpenCFD solver when its executable probe fails", async () => {
		const openCfd: OpenFOAMEnvironmentFacts = {
			...foundation,
			activationScript: "/usr/lib/openfoam/openfoam2312/etc/bashrc",
			projectDir: "/usr/lib/openfoam/openfoam2312",
			version: "2312",
			executablePaths: {
				...foundation.executablePaths,
				simpleFoam: "/usr/lib/openfoam/openfoam2312/platforms/linux64/bin/simpleFoam",
			},
		};
		const report = await probeOpenFOAMCapabilities(
			hooks(openCfd, {
				executableProbePassed: false,
				modelProbePassed: false,
				unsupportedReasons: [],
			}),
		);

		expect(report.unsupportedReasons).toContain("simpleFoam executable probe failed");
		expect(report.unsupportedReasons).not.toContain("foamRun executable probe failed");
	});

	test("fails support closed when the executable or model probe fails", async () => {
		const report = await probeOpenFOAMCapabilities(
			hooks(foundation, {
				executableProbePassed: true,
				modelProbePassed: false,
				unsupportedReasons: ["SpalartAllmaras probe case failed"],
			}),
		);
		expect(report.detected).toBe(true);
		expect(report.available).toBe(true);
		expect(report.turbulenceModels).toEqual([]);
		expect(report.support).toBe("unsupported");
		expect(report.unsupportedReasons).toContain("SpalartAllmaras probe case failed");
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

	test("invalidates cached report when a same-version solver binary is replaced and rejects mid-probe mutation", async () => {
		const dir = await mkdtemp(join(tmpdir(), "aerotui-of-probe-"));
		try {
			const etcDir = join(dir, "etc");
			const binDir = join(dir, "bin");
			await mkdir(etcDir, { recursive: true });
			await mkdir(binDir, { recursive: true });
			const bashrc = join(etcDir, "bashrc");
			const foamRun = join(binDir, "foamRun");
			await writeFile(bashrc, "# openfoam bashrc\n");
			await writeFile(foamRun, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

			const localFacts: OpenFOAMEnvironmentFacts = {
				activationScript: bashrc,
				project: "OpenFOAM",
				projectDir: dir,
				version: "13",
				tutorialsDir: join(dir, "tutorials"),
				executablePaths: { foamRun },
			};
			let calls = 0;
			let mutateMidProbe = false;
			const probeHooks: OpenFOAMProbeHooks = {
				findActivationScript: () => bashrc,
				inspectEnvironment: async () => localFacts,
				runCapabilityProbe: async () => {
					calls++;
					if (mutateMidProbe) {
						await writeFile(foamRun, "#!/bin/sh\n# mutated mid-probe\nexit 0\n", { mode: 0o755 });
					}
					return { executableProbePassed: true, modelProbePassed: true, unsupportedReasons: [] };
				},
				platform: "linux",
				architecture: "x64",
			};

			const first = await probeOpenFOAMCapabilities(probeHooks);
			const second = await probeOpenFOAMCapabilities(probeHooks);
			expect(second).toBe(first);
			expect(calls).toBe(1);

			// Replace binary at same path & version -> must invalidate cache and re-probe.
			await writeFile(foamRun, "#!/bin/sh\n# rebuilt binary at same path\nexit 0\n", { mode: 0o755 });
			const third = await probeOpenFOAMCapabilities(probeHooks);
			expect(third.available).toBe(true);
			expect(third).not.toBe(first);
			expect(calls).toBe(2);

			// Mutate binary in-place during capability probe -> must reject and not cache.
			await writeFile(foamRun, "#!/bin/sh\n# pre-race state\nexit 0\n", { mode: 0o755 });
			mutateMidProbe = true;
			const raced = await probeOpenFOAMCapabilities(probeHooks);
			expect(raced.available).toBe(false);
			expect(raced.unsupportedReasons.join(" ")).toMatch(/changed during the check/i);
			expect(calls).toBe(3);

			// Subsequent clean probe succeeds rather than returning a cached raced result.
			mutateMidProbe = false;
			const recovered = await probeOpenFOAMCapabilities(probeHooks);
			expect(recovered.available).toBe(true);
			expect(calls).toBe(4);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
